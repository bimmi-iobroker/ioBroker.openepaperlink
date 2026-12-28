import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
    accentColor,
    collectHistoryRequests,
    collectStateIds,
    compareImages,
    compileLayout,
    isPasswordPlaceholder,
    publicParams,
    publicStates,
    qrPasswords,
    secretOutsideCode,
    secretParamKeys,
    secretStateIds,
    withExamplePassword,
    type QrReport,
    DEFAULT_LIMITS,
    DEFAULT_SHARP_TEXT_BELOW_PX,
    loadFont,
    parsePixelFont,
    parsePixelVlwFileName,
    pixelFontSizes,
    pixelRenderFont,
    pixelVlwFileName,
    type PixelJsonContext,
    isTurnedLayout,
    rasterToRgb,
    turnRaster,
    renderWithSetup,
    subsetPixelFontData,
    type ChartPoint,
    type CompileResult,
    type HistoryRequest,
    type ImageElement,
    type Layout,
    type Raster,
    type RenderFont,
    type RenderSetup,
    type Rgb,
    type RgbImageLike,
    type StateSnapshot,
    type TextEngine,
    type TrendMemory,
    isVlwFontName,
    parseVlw,
    vlwRenderFont,
    aiStateIds,
    resolveElements,
    withAiPaths,
    paramsFromTestValues,
    testValuesForPreview,
    ParamError,
} from '../../../packages/render/src/index';
import {
    decodeImage,
    flatElements,
    layoutFontNames,
    paletteOf,
    readShippedFont,
    readShippedPixelFont,
    SHIPPED,
} from './render-input';
import { encodeJpeg } from '../../../packages/render/src/node/jpeg';
import { encodePng } from '../../../packages/render/src/node/png';
import { unpackVlwFile } from '../../../packages/render/src/node/vlw-file';
import type { ApClient } from '../ap/ap-client';
import type { RequestAttempt } from '../ap/http-queue';
import {
    CONTENT_MODE_EXTERNAL_IMAGE,
    CONTENT_MODE_JSON_TEMPLATE,
    CONTENT_MODE_REMOTE,
    NEVER_TIMESTAMP,
    RUNSTATE_RUN,
    type TagRecord,
    type TagType,
} from '../ap/types';
import { reportsTagAfterSameImage, vlwGzBlocked, type EngineChoice } from '../ap/firmware';
import type { PixelVlwFiles } from './pixel-vlw-files';
import type { DecodedImage } from '../preview/raw-decoder';
import {
    areaBoxes,
    codesAt,
    coverBoxes,
    findCodes,
    QrMemory,
    wifiAreas,
    type AreaFiles,
    type QrArea,
} from './qr-areas';
import { isLedHash } from '../led/led-pattern';
import type { NoticeTarget } from '../notice/notice-service';
import { availability, type MergedTag, type TagRegistry } from '../tags/tag-registry';
import { StuckPendingWatcher, parseTransferError, parseTransferLog, STUCK_TOLERANCE_MS } from './stuck-pending';
import { hasTimeValues, timeNeutralLayout } from '../trigger/time-neutral';
import { DEFAULT_MAX_PRESS_SENDS, dailyLimitOf, inQuiet, parseTrigger, quietEnd } from '../trigger/trigger-config';
import { loadSymbolCatalog } from '../ui/editor-api';
import { isLayoutId } from '../ui/layout-api';
import {
    contentWarningText,
    qrWarningText,
    layoutWarningText,
    parseContentWarning,
    stateWarningText,
    type StateIssues,
    type WarningParts,
} from './content-warning';
import { paramErrorText, resolveTemplate, testParams, type SymbolCatalog } from './template';
import { runtimeTimers, type Timers } from '../timers';
import { errors } from '../report/reporter';
import { parseJsonQuiet } from '../storage/quiet-json';

const PASSWORD_OUTSIDE = 'password used outside the code';
const MIN_SECRET_LENGTH = 4;
const MAX_SECRETS = 50;
const OWN_CONTENT_MODES = [CONTENT_MODE_JSON_TEMPLATE, CONTENT_MODE_EXTERNAL_IMAGE, CONTENT_MODE_REMOTE];

export interface ContentHost {
    namespace: string;
    log: ioBroker.Logger;
    config: ioBroker.AdapterConfig;
    clients: Map<string, ApClient>;
    registry: TagRegistry;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    delStateAsync?(id: string): Promise<void>;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    getForeignStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    /** Object of a state; without it a state without value counts as "no value", never as "missing". */
    getForeignObjectAsync?(id: string): Promise<ioBroker.Object | null | undefined>;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    writeFileAsync(adapter: string, path: string, data: Buffer | string): Promise<void>;
    tagType(hwType: number, preferredAp?: string): Promise<TagType | undefined>;
    writeTarget(merged: MergedTag): string | undefined;
    /** AP that receives contents: a wanted drawing AP if one is set, else `writeTarget` (3.2). */
    contentTarget?(merged: MergedTag): string | undefined;
    /** Called after a content went to an AP. */
    afterContentSent?(mac: string, target: string): Promise<void>;
    /** True while settings of the tag are being written to an AP. */
    isWritingTag?(mac: string): boolean;
    /** Open LED command of the tag: images wait for it (`wait`) or may overtake it after a while (`pass`). */
    ledHold?(mac: string): 'wait' | 'pass' | undefined;
    /** False when a write guard blocks writes to the tag (nothing is rendered, sent or re-triggered then). */
    writeAllowed?(mac: string): boolean;
    /** Text engine of an AP from its firmware; without it the renderer uses the `classic` engine. */
    textEngineOf?(apKey: string | undefined): Promise<EngineChoice>;
    /**
     * `buildversion` of an AP (read in this run, else the state of an earlier run), `undefined` when unknown; without
     * it pixel fonts always go the image way.
     */
    firmwareVersionOf?(apKey: string): Promise<string | undefined>;
    /** Language of "time since" texts; without it English. */
    textLanguage?(): Promise<string>;
    /** Pixel VLW files of the adapter; without it pixel fonts always go the image way. */
    pixelVlw?: PixelVlwFiles;
    /** Private files of the instance: places of Wi-Fi codes and the key of the comparison keys; without it no such code is sent. */
    privateFiles?: AreaFiles & { hashKey(): Promise<Buffer> };
}

/** Page of a content and whether it is the return to the plan page after a press (only `sendAssigned` sets them). */
export interface RenderInner {
    page?: number;
    home?: boolean;
    /** Id of the notice this content shows (only the notice service sets it). */
    notice?: number;
    /** Return after a notice: does not end the notice like other commands. */
    noticeReturn?: boolean;
}

/** Readability of a QR code, without anything of its content. */
export type QrCheck = Pick<QrReport, 'id' | 'kind' | 'size' | 'scale' | 'reason'>;

/** What the content needs from the notices of the tags. */
export interface NoticeHooks {
    /** A notice is sent or shown: other contents wait. */
    held(mac: string): boolean;
    /** Renders and sends the notice again (lost image, changed rotation). */
    resend(mac: string): Promise<RenderAnswer>;
    /** A command sends another content: the notice ends without a return. */
    interrupted(mac: string): Promise<void>;
    /** A content went to the AP or the tag fetched it; `noticeId` of a notice, else `undefined`. */
    contentEvent(mac: string, event: 'sent' | 'shown', noticeId: number | undefined): Promise<void>;
}

export interface ContentOptions {
    /** clock in ms (tests) */
    now?: () => number;
    /** tolerance after a check-in before a pending transfer counts as stuck */
    stuckToleranceMs?: number;
    /** development switch: no layout limits (only in start mode "echt") */
    noLayoutLimits?: boolean;
    /** history reader for `chart` and `trend` (`history`); without it these elements get no data */
    history?: HistorySource;
    /** symbol catalogue for symbol parameters; default the shipped symbol name lists */
    symbols?: () => Promise<SymbolCatalog>;
    /** hands a held back trigger result that may not be sent now (quiet time, AP sleep time) to the scheduler */
    deferTrigger?: (mac: string, at: number, why: string) => void;
    /** sends after button presses the tag may get above its daily limit; default 20 */
    pressLimit?: (mac: string) => number;
    /** an image after a button press may not be sent now and has to be caught up */
    onPressHeld?: (mac: string, held: HeldPress) => Promise<void>;
    /** a content went to the AP, so no image after a press is missing any more */
    onSent?: (mac: string) => Promise<void>;
    /** page of the content `sendAssigned` renders, with layout and parameters of pages 2 to n (pages of a tag) */
    pageAssignment?: (
        mac: string,
        visibleOnly: boolean,
    ) => { page: number; layout?: string; params?: Record<string, unknown> } | undefined;
    /** the tag shows the content of this page now: it went to the AP, or the AP has it already */
    pageShown?: (mac: string, page: number, key: string | undefined) => Promise<void>;
    /** An image after a press for this page was not sent and will not be caught up. */
    pageDropped?: (mac: string, page: number) => Promise<void>;
    /** pictures of AI picture elements; without it they are read like other images */
    ai?: AiImages;
    /** notices of the tags; without them nothing is held */
    notices?: () => NoticeHooks | undefined;
    /** timers (the adapter passes its own, which end with the instance); default the Node.js timers */
    timers?: Timers;
}

/** Image after a button press that may not be sent now. */
export interface HeldPress {
    /** earliest time in ms */
    at: number;
    why: string;
    /** the quiet time of the tag counts for the catch-up */
    quiet: boolean;
}

/** Source of the pictures of AI picture elements (implemented by `AiService`). */
export interface AiImages {
    imageFor(input: {
        element: ImageElement;
        palette: Record<string, Rgb>;
        states?: Record<string, StateSnapshot | undefined>;
        mayGenerate?: boolean;
        writeFile?: boolean;
        scope?: string;
    }): Promise<{ image?: RgbImageLike }>;
}

/** What a render may do with AI picture elements. */
interface AiRenderContext {
    states: Record<string, StateSnapshot | undefined>;
    mayGenerate: boolean;
}

/** History functions the content service uses (implemented by `HistoryReader`). */
export interface HistorySource {
    readChart(request: HistoryRequest, now: number, warn?: (message: string) => void): Promise<ChartPoint[][]>;
    readValueBefore(stateId: string, endMs: number, instance?: string): Promise<number | null>;
}

/** History data of one render: chart series and old trend values by element id, read up to `now`. */
export interface HistoryData {
    now: number;
    series: Record<string, ChartPoint[][]>;
    historyValues: Record<string, number | null>;
    /** Error or warning message by element id (data not readable, or incomplete). */
    errors: Record<string, string>;
    /** Ids of the elements whose data could not be read at all. */
    failed: string[];
}

const IMAGE_CONTENT_MODES = new Set([7, 22, 23, CONTENT_MODE_EXTERNAL_IMAGE]);
const SHOWN_GRACE_MS = 2 * 60_000;
const QUEUED_TIMEOUT_MS = 30 * 60_000;
const SAME_IMAGE_WINDOW_MS = 30_000;
/** Firmware 3.01 sends the tag status within milliseconds after "same image"; longer means it got lost. */
const SAME_IMAGE_CONFIRM_MS = 2_000;
/** Both APs report the same transfer, the second about half a second later. */
const REPEATED_REPORT_MS = 3_000;

/** A "same image" waiting for the next tag message of its AP. */
interface SameImagePending {
    /** Tag of the last "Updating" of the AP. */
    mac: string;
    /** The next tag message of the AP came. */
    decided: boolean;
    /** It named `mac`. */
    confirmed: boolean;
    done?: (confirmed: boolean) => void;
}
/** Wait before "refresh" after a "same image": a connecting AP still handling the upload would overwrite its `nextupdate`. */
const REFRESH_AFTER_SAME_IMAGE_MS = 5_000;
/** Longest wait until an AP has worked off the settings handed over before an upload. */
const HANDOVER_WAIT_MS = 10_000;
const HANDOVER_POLL_MS = 500;
const RESEND_DEDUP_MS = 60_000;
const MAX_RESENDS_PER_DAY = 3;
const MIN_FS_FREE = 31_000;
const IMAGE_ADAPTER = /^(0_userdata\.0|vis(-2)?(\.\d+)?|openepaperlink\.\d+(\.images)?)$/;
const IMAGE_PATH = /^[\w./ -]{1,200}\.(png|jpe?g)$/i;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_SIDE = 2048;

/** Who asked for a render: a command (`cmd.send`, `sendTo render`), the trigger scheduler or a button of the tag. */
export type RenderOrigin = 'command' | 'trigger' | 'press';

const ORIGIN_RANK: Record<RenderOrigin, number> = { trigger: 0, press: 1, command: 2 };

interface Prepared {
    path: 'json' | 'image';
    key: string;
    neutralKey?: string;
    json: string;
    jpeg?: Uint8Array;
    /** Raster in the orientation of the tag type, as sent. */
    raster?: Raster;
    /** Upright raster of a layout for a tag mounted turned by 90 degrees, for previews. */
    upright?: Raster;
    result: CompileResult;
    /** The layout has a Wi-Fi code: comparison keys are made with the key of the installation. */
    secret?: boolean;
    /** Places of the Wi-Fi codes in the image as sent. */
    areas?: QrArea[];
    /** Why QR codes are missing or hard to read. */
    qrReasons?: string[];
    /** Text engine the content was rendered for. */
    engine?: TextEngine;
    /** States of the layout without object or value at this render. */
    stateIssues?: StateIssues;
    /** Page of the tag this content shows (pages of a tag). */
    page?: number;
    /** Return to the plan page after a press: may go above the limit of images after a press, not counted there. */
    home?: boolean;
    /** Id of the notice this content shows. */
    notice?: number;
}

interface TagContent {
    lastKey?: string;
    lastNeutral?: string;
    keyLoaded?: boolean;
    /** `<MAC>.key` exists: a content of this installation went to the tag. */
    keyFound?: boolean;
    /** A Wi-Fi code went to the tag at some time. */
    codeSent?: boolean;
    limitWarnDay?: string;
    anywayWarnDay?: string;
    unchangedLimitDay?: string;
    warningParts?: WarningParts;
    warningWritten?: string;
    lastJson?: string;
    lastTarget?: string;
    /** AP of the last image upload and its rotation at that time; unknown for JSON contents. */
    sentRotation?: { ap: string; rotate: number };
    /** The last content was drawn for a tag mounted turned by 90 degrees. */
    turned?: boolean;
    rotationDay?: string;
    rotationSends?: number;
    lastPrepared?: Prepared;
    state?: 'waiting' | 'sent' | 'shown' | 'error';
    expectedAt?: number;
    queued?: {
        prepared: Prepared;
        since: number;
        origin: RenderOrigin;
        compareNeutral: boolean;
        force?: boolean;
        /** `state` before the first result had to wait. */
        before?: TagContent['state'];
    };
    counterLoaded?: boolean;
    completedWhileSending?: boolean;
    /** "xfer complete" reports of the last transfer: time of the first and the APs that reported it. */
    transferReports?: { at: number; aps: Set<string> };
    sendsToday: number;
    /** automatic sends today (scheduler), part of `sendsToday` */
    autoToday: number;
    /** sends of today after a button press above the daily limit */
    pressToday: number;
    pressLimitDay?: string;
    day: string;
    pendingBeforeSend?: number;
    lowMemory?: boolean;
    awaitingPreview?: boolean;
    /** Set by a send until the content is shown or late: "same image" of `target` belongs to this send. */
    drawCheck?: {
        target: string;
        path: 'json' | 'image';
        refresh: boolean;
        since: number;
        /** Start of the send. */
        sentAt: number;
        /** The AP answered the upload; before that a "xfer complete" belongs to the previous image. */
        uploaded?: boolean;
        /** Time of the "refresh" right after the upload of an unchanged content. */
        refreshAt?: number;
        /** "same image" that came during the send, after that "refresh": AP and time of its "Updating". */
        refreshLostFrom?: { apKey: string; updatingAt: number };
        /** A "same image" of a draw that started before that "refresh" was answered is being checked. */
        refreshLostCheck?: boolean;
    };
    sameImageWhileSending?: string;
    /** `content.state` is `error` because the content was not shown in time (a later "xfer complete" clears it). */
    late?: boolean;
    resendDay?: string;
    resends: number;
    lastResendAt?: number;
    lastResendSeen?: number;
    lastWakeSeen?: number;
    resendAfter?: string;
}

/** Result of `preview`: raster, compile result and where each font came from. */
export interface PreviewResult {
    width: number;
    height: number;
    palette: Record<string, Rgb>;
    bpp?: number;
    states: Record<string, StateSnapshot | undefined>;
    params: Record<string, unknown>;
    fonts: Record<string, string>;
    raster?: Raster;
    result: CompileResult;
    path: 'json' | 'image';
    jpegBytes?: number;
    missingFonts: string[];
}

export interface RenderAnswer {
    ok: boolean;
    error?: string;
    skipped?: string;
    queued?: boolean;
    ap?: string;
    path?: 'json' | 'image';
    bytes?: number;
    jpegBytes?: number;
    elements?: number;
    renderEstimate?: number;
    level?: string;
    reasons?: string[];
    reports?: CompileResult['reports'];
    contentMode?: number;
    expectedAt?: number;
    /** with `skipped: 'apSleep'` or `'pressLimit'`: earliest time of the next try in ms */
    until?: number;
    /** states of the layout without object or value, as in `content.warning` */
    warning?: string;
}

/**
 * Renders layouts and sends them to the drawing AP, as firmware JSON or as image (JPEG), with result comparison,
 * send lock while a transfer is pending, re-trigger of transfers stuck at the drawing AP, re-send of images the AP
 * deleted, self test against the AP preview, daily limit and state tracking up to "xfer complete".
 */
export class ContentService {
    private readonly tags = new Map<string, TagContent>();
    private readonly sending = new Set<string>();
    private readonly ownDailyLimits = new Map<string, number | undefined>();
    private readonly fonts = new Map<string, Promise<RenderFont | undefined>>();
    private readonly fontData = new Map<string, Promise<Uint8Array | undefined>>();
    private readonly pixelFonts = new Map<string, Promise<RenderFont | undefined>>();
    private readonly pixelData = new Map<string, Promise<Uint8Array | undefined>>();
    private readonly previous = new Map<string, Record<string, TrendMemory>>();
    private readonly updating = new Map<string, { mac: string; at: number }>();
    /** Last "Updating" per tag (AP and time), to see whether a "refresh" made the AP draw again. */
    private readonly updatingByTag = new Map<string, { apKey: string; at: number }>();
    private readonly watcher: StuckPendingWatcher;
    private readonly now: () => number;
    private readonly timers: Timers;
    private readonly noLayoutLimits: boolean;
    private readonly retriggering = new Set<string>();
    /** Upload answered, `content.state` not yet written: "same image" waits like during the upload. Value: draw check of that send. */
    private readonly finishing = new Map<string, NonNullable<TagContent['drawCheck']>>();
    /** Upload of `send` running. Value: draw check of that send (`content.drawCheck` may be cleared meanwhile). */
    private readonly sendingChecks = new Map<string, NonNullable<TagContent['drawCheck']>>();
    private readonly sameImagePending = new Map<string, SameImagePending>();
    private readonly guardNoted = new Set<string>();
    private readonly checkingRotation = new Set<string>();
    /** Tags whose waiting result is being handed out right now, before its upload starts. */
    private readonly handing = new Set<string>();
    private readonly history?: HistorySource;
    private readonly symbols: () => Promise<SymbolCatalog>;
    private readonly historyWarned = new Set<string>();
    /** States warned about per tag in this run (`open` while the issue lasts, then `resolved`). */
    private readonly stateWarned = new Map<string, Map<string, 'open' | 'resolved'>>();
    /** Missing assigned layout warned about per tag in this run. */
    private readonly layoutWarned = new Map<string, string>();
    private readonly onDefer?: (mac: string, at: number, why: string) => void;
    private readonly pressLimit: (mac: string) => number;
    private readonly onPressHeld?: (mac: string, held: HeldPress) => Promise<void>;
    private readonly onSent?: (mac: string) => Promise<void>;
    private readonly pageAssignment?: ContentOptions['pageAssignment'];
    private readonly pageShown?: ContentOptions['pageShown'];
    private readonly pageDropped?: ContentOptions['pageDropped'];
    private readonly ai?: AiImages;
    private readonly notices: () => NoticeHooks | undefined;
    private readonly areas?: QrMemory;
    private hashSecret?: Buffer;
    private readonly secrets = new Set<string>();
    /** Reasons of QR codes warned about per tag in this run. */
    private readonly qrWarned = new Map<string, string>();

    /**
     * @param host - adapter
     * @param options - clock, tolerance and development switches
     */
    public constructor(
        private readonly host: ContentHost,
        options: ContentOptions = {},
    ) {
        this.now = options.now ?? Date.now;
        this.timers = options.timers ?? runtimeTimers;
        this.watcher = new StuckPendingWatcher(options.stuckToleranceMs ?? STUCK_TOLERANCE_MS);
        this.noLayoutLimits = options.noLayoutLimits === true;
        this.history = options.history;
        this.symbols = options.symbols ?? loadSymbolCatalog;
        this.onDefer = options.deferTrigger;
        this.pressLimit = options.pressLimit ?? (() => DEFAULT_MAX_PRESS_SENDS);
        this.onPressHeld = options.onPressHeld;
        this.onSent = options.onSent;
        this.pageAssignment = options.pageAssignment;
        this.pageShown = options.pageShown;
        this.pageDropped = options.pageDropped;
        this.ai = options.ai;
        this.notices = options.notices ?? (() => undefined);
        this.areas = host.privateFiles ? new QrMemory(host.privateFiles) : undefined;
    }

    private async putState(id: string, value: ioBroker.StateValue): Promise<void> {
        if (value === null && this.host.delStateAsync) {
            await this.host.delStateAsync(id);
            return;
        }
        await this.host.setState(id, value, true);
    }

    /**
     * Fills in the parameters of a layout (template), symbol codes from the symbol catalogue.
     *
     * @param layout - layout
     * @param params - parameter values
     * @throws {ParamError} when values are missing or invalid
     */
    public async instantiate(layout: Layout, params: Record<string, unknown>): Promise<Layout> {
        return withAiPaths(resolveTemplate(layout, params, await this.symbols()), this.host.namespace);
    }

    private async instantiateWithExamples(
        layout: Layout,
        params: Record<string, unknown>,
        values: Record<string, unknown>,
    ): Promise<Layout> {
        const stateKeys = new Set((layout.params ?? []).filter(def => def.type === 'state').map(def => def.key));
        const hasExample = (key: string): boolean => {
            const example = values[`{{param.${key}}}`];
            return stateKeys.has(key) && example !== undefined && example !== null && example !== '';
        };
        let current = layout;
        for (;;) {
            try {
                return await this.instantiate(current, params);
            } catch (error) {
                if (
                    !(error instanceof ParamError) ||
                    error.problems.length === 0 ||
                    !error.problems.every(problem => problem.reason === 'missing' && hasExample(problem.key))
                ) {
                    throw error;
                }
                const dropped = new Set(error.problems.map(problem => problem.key));
                current = { ...current, params: (current.params ?? []).filter(def => !dropped.has(def.key)) };
            }
        }
    }

    /**
     * Reads the history data of a layout (already instantiated): `readChart` per chart, the value before the window
     * per `trend` with mode `history`. Failed elements are left out and listed in `errors` and `failed`, warnings about
     * incomplete data go to `errors`; with `scope` every message is logged as warning once per scope (tag) and message.
     *
     * @param layout - instantiated layout
     * @param now - end of the time ranges in ms
     * @param scope - tag MAC (or another key) for the warnings; none = no log
     */
    public async historyData(layout: Layout, now: number, scope?: string): Promise<HistoryData> {
        const data: HistoryData = { now, series: {}, historyValues: {}, errors: {}, failed: [] };
        const requests = collectHistoryRequests(layout);
        if (requests.length === 0 || !this.history) {
            return data;
        }
        const history = this.history;
        await Promise.all(
            requests.map(async request => {
                try {
                    if (request.kind === 'chart') {
                        data.series[request.id] = await history.readChart(request, now, warning => {
                            data.errors[request.id] = warning;
                            if (scope !== undefined) {
                                this.warnHistory(scope, request.id, warning);
                            }
                        });
                    } else {
                        data.historyValues[request.id] = await history.readValueBefore(
                            request.stateIds[0],
                            now - (request.windowMin ?? 60) * 60_000,
                            request.instance,
                        );
                    }
                } catch (error) {
                    const message = (error as Error).message;
                    data.errors[request.id] = message;
                    data.failed.push(request.id);
                    if (scope !== undefined) {
                        this.warnHistory(scope, request.id, message);
                    }
                }
            }),
        );
        return data;
    }

    private warnHistory(scope: string, id: string, message: string): void {
        const key = `${scope}|${message}`;
        const text = `Tag ${scope}: history data of element ${id} not readable: ${message}`;
        if (this.historyWarned.has(key)) {
            this.host.log.debug(text);
        } else {
            this.historyWarned.add(key);
            this.host.log.warn(text);
        }
    }

    /**
     * `getChartData`: history data of a layout for the editor preview. The layout is instantiated first with `params`
     * or, without them, with the `param.<key>` test values of the layout.
     *
     * @param input - layout (object, JSON text or layout id) and parameter values
     * @param input.layout - layout
     * @param input.params - parameter values
     * @throws {ParamError} when parameter values are missing or invalid
     */
    public async chartData(input: { layout: unknown; params?: Record<string, unknown> }): Promise<HistoryData> {
        const layout = await this.loadLayout(input.layout);
        const resolved = await this.instantiate(layout, input.params ?? testParams(layout));
        return this.historyData(resolved, this.now());
    }

    /** Nothing to load yet; kept for symmetry with stop(). */
    public async init(): Promise<void> {
        await Promise.resolve();
    }

    /** Clears memory. */
    public stop(): void {
        this.tags.clear();
    }

    /**
     * Logs every upload, command and settings attempt, failed ones included (each one counts as a send).
     *
     * @param apKey - AP
     * @param attempt - attempt of the HTTP queue
     */
    public onAttempt(apKey: string, attempt: RequestAttempt): void {
        const command = attempt.path === '/tag_cmd';
        if (attempt.upload || command || attempt.path === '/save_cfg') {
            const kind = attempt.upload ? 'Upload' : command ? 'Command' : 'Config';
            this.host.log.info(
                `${kind} attempt ${attempt.attempt} ${attempt.path} to AP ${apKey} for ${attempt.mac ?? '?'}: ${attempt.outcome}${attempt.detail ? ` (${attempt.detail})` : ''}`,
            );
        }
    }

    /**
     * True while the adapter itself uploads to the tag (the conflict rule waits).
     *
     * @param mac - tag MAC
     */
    public isSending(mac: string): boolean {
        return this.sending.has(mac) || this.retriggering.has(mac);
    }

    /**
     * True while an image of the adapter is on its way to the tag or waits for it (an LED command waits then).
     *
     * @param mac - tag MAC
     */
    public isTransferOpen(mac: string): boolean {
        const content = this.tags.get(mac);
        return (
            this.isSending(mac) ||
            this.finishing.has(mac) ||
            this.checkingRotation.has(mac) ||
            this.handing.has(mac) ||
            (!!content && (content.state === 'sent' || content.queued !== undefined))
        );
    }

    /**
     * No LED command holds back the images of the tag any more: sends what waited.
     *
     * @param mac - tag MAC
     */
    public async afterLed(mac: string): Promise<void> {
        const merged = this.host.registry.get(mac);
        if (!merged) {
            return;
        }
        const content = this.content(mac);
        const reason = content.resendAfter;
        if (reason && !this.isSending(mac)) {
            content.resendAfter = undefined;
            await this.handOut(mac, () => this.resendImage(merged, reason));
            return;
        }
        await this.sendQueued(merged);
    }

    /**
     * Log line of an AP: transfer signals for the stuck pending rule, "xfer complete", "same image".
     *
     * @param apKey - AP
     * @param text - `logMsg`
     */
    public async onApLog(apKey: string, text: string): Promise<void> {
        const parsed = parseTransferLog(text);
        if (!parsed) {
            return;
        }
        const now = this.now();
        if (parsed.kind === 'updating') {
            this.updating.set(apKey, { mac: parsed.mac, at: now });
            this.updatingByTag.set(parsed.mac, { apKey, at: now });
            return;
        }
        if (parsed.kind === 'sameImage') {
            const last = this.updating.get(apKey);
            if (last && now - last.at < SAME_IMAGE_WINDOW_MS && (await this.sameImageConfirmed(apKey, last.mac))) {
                await this.onSameImage(last.mac, apKey, last.at);
            }
            return;
        }
        const merged = this.host.registry.get(parsed.mac);
        if (parsed.kind === 'newImage') {
            if (merged && apKey === this.drawingOf(merged)) {
                this.watcher.onNewImage(parsed.mac, now);
            }
            return;
        }
        if (parsed.kind === 'fetched') {
            this.watcher.onFetched(parsed.mac, now);
            return;
        }
        const fromLink = !!merged && apKey === merged.linkAp && apKey !== this.drawingOf(merged);
        this.watcher.onTransferComplete(parsed.mac, now, fromLink);
        await this.onTransferComplete(parsed.mac, apKey);
    }

    /**
     * Error line of an AP: deleted uploads ("Not found") and memory fallback ("low on memory").
     *
     * @param apKey - AP
     * @param text - `errMsg`
     */
    public async onApError(apKey: string, text: string): Promise<void> {
        const parsed = parseTransferError(text);
        if (!parsed) {
            const timeout = /([0-9A-F]{16}) xfer timeout/.exec(text);
            if (timeout) {
                this.watcher.onTransferTimeout(timeout[1], this.now());
                await this.onTransferTimeout(timeout[1]);
            }
            return;
        }
        if (parsed.kind === 'lowMemory') {
            const last = this.updating.get(apKey);
            if (last && this.now() - last.at < SAME_IMAGE_WINDOW_MS) {
                this.content(last.mac).lowMemory = true;
                this.host.log.warn(`Tag ${last.mac}: AP ${apKey} reports low memory while rendering (${text})`);
            }
            return;
        }
        const merged = this.host.registry.get(parsed.mac);
        if (!merged || apKey !== this.drawingOf(merged)) {
            return;
        }
        const configured = configuredFile(merged.entries.get(apKey)?.modecfgjson);
        if (configured !== undefined && configured !== parsed.file) {
            this.host.log.debug(`Tag ${parsed.mac}: "Not found" for ${parsed.file}, configured is ${configured}`);
            return;
        }
        if (this.retriggering.has(parsed.mac) || this.sending.has(parsed.mac)) {
            this.content(parsed.mac).resendAfter = `AP ${apKey}: ${text}`;
            return;
        }
        await this.resendImage(merged, `AP ${apKey}: ${text}`);
    }

    /**
     * The conflict rule switched the tag to the content of the AP: a held back result must not be sent any more.
     *
     * @param mac - tag MAC
     */
    public dropQueued(mac: string): void {
        const content = this.tags.get(mac);
        if (content?.queued) {
            content.queued = undefined;
            this.host.log.info(`Tag ${mac}: held back result dropped, the AP content is used now`);
        }
    }

    /**
     * Forgets a removed tag.
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        this.tags.delete(mac);
        this.watcher.forget(mac);
    }

    /**
     * The font list of an AP changed: cached fonts of this AP are read again on the next use.
     *
     * @param apKey - AP key
     */
    public clearFonts(apKey: string): void {
        for (const cache of [this.fonts, this.fontData] as Map<string, unknown>[]) {
            for (const key of [...cache.keys()]) {
                if (key.startsWith(`${apKey}|`)) {
                    cache.delete(key);
                }
            }
        }
    }

    /** Called after a WebSocket reconnect of an AP: fetch messages may have been missed. */
    public onReconnect(): void {
        this.watcher.onReconnect(this.now());
    }

    /**
     * Tag update from an AP: hash reset after a tag restart (image way) and the stuck pending rule.
     *
     * @param merged - merged tag
     * @param apKey - AP that reported
     * @param record - record
     */
    public async onTagUpdate(merged: MergedTag, apKey: string, record: TagRecord): Promise<void> {
        const content = this.content(merged.mac);
        if (
            apKey === merged.linkAp &&
            record.wakeupReason >= 0xe0 &&
            record.lastseen > 0 &&
            content.lastWakeSeen !== record.lastseen
        ) {
            content.lastWakeSeen = record.lastseen;
            await this.resendImage(merged, `tag restarted (wakeup reason 0x${record.wakeupReason.toString(16)})`);
        }
        const current = this.host.registry.get(merged.mac) ?? merged;
        if (await this.sendQueued(current)) {
            return;
        }
        await this.checkStuck(current);
        await this.checkRotation(current);
    }

    /**
     * Sends the image again after the rotation of the tag was changed at the AP. The AP keeps only the finished image
     * (`/current/<MAC>.raw`) and shows that one again without the new rotation. It compares states, so a check that
     * finds the tag busy, the AP asleep or writes blocked changes nothing and the next one catches up. An unknown
     * rotation of the last upload (versions up to 0.8.0) never sends.
     *
     * @param merged - tag
     */
    public async checkRotation(merged: MergedTag): Promise<void> {
        const mac = merged.mac;
        if (merged.isApDisplay || this.checkingRotation.has(mac)) {
            return;
        }
        this.checkingRotation.add(mac);
        try {
            const content = await this.loadedContent(mac);
            if ((await this.host.getStateAsync(`tags.${mac}.content.source`))?.val !== 'layout') {
                return;
            }
            const current = this.host.registry.get(mac) ?? merged;
            const client = current.drawingAp ? this.host.clients.get(current.drawingAp) : undefined;
            if (
                !this.rotationChanged(current, content) ||
                content.queued ||
                !client?.isOnline ||
                this.blocked(current) ||
                this.host.isWritingTag?.(mac) ||
                (this.host.writeAllowed && !this.host.writeAllowed(mac)) ||
                this.sleepTimeBlock(client)
            ) {
                return;
            }
            const today = dayKey(new Date(this.now()));
            if (content.rotationDay !== today) {
                content.rotationDay = today;
                content.rotationSends = 0;
            }
            if ((content.rotationSends ?? 0) >= MAX_RESENDS_PER_DAY) {
                return;
            }
            content.rotationSends = (content.rotationSends ?? 0) + 1;
            content.lastResendAt = this.now();
            const last = content.lastPrepared;
            const engine = this.host.textEngineOf
                ? (await this.host.textEngineOf(current.drawingAp)).engine
                : last?.engine;
            const answer =
                last?.path === 'image' && last.jpeg && last.engine === engine
                    ? await this.send(current, last, 'command')
                    : await this.sendAssigned(mac, { rotated: true });
            if (answer.ok) {
                this.host.log.info(`Tag ${mac}: rotation changed at AP ${current.drawingAp}, image sent again`);
            } else {
                this.host.log.warn(
                    `Tag ${mac}: rotation changed at AP ${current.drawingAp}, image not sent again: ${answer.error}`,
                );
            }
        } finally {
            this.checkingRotation.delete(mac);
        }
    }

    /**
     * Takes over the remembered rotation of the shown image to the AP that draws the tag from now on, so that a later
     * change of the rotation there is noticed.
     *
     * @param mac - tag MAC
     * @param apKey - new drawing AP
     */
    public async moveRotation(mac: string, apKey: string): Promise<void> {
        const content = await this.loadedContent(mac);
        if (content.sentRotation && content.sentRotation.ap !== apKey) {
            content.sentRotation = { ap: apKey, rotate: content.sentRotation.rotate };
            await this.storeKey(mac, content);
        }
    }

    private rotationChanged(merged: MergedTag, content: TagContent): boolean {
        const sent = content.sentRotation;
        const record = merged.drawingAp ? merged.entries.get(merged.drawingAp) : undefined;
        return (
            !!sent &&
            sent.ap === merged.drawingAp &&
            record?.contentMode === CONTENT_MODE_EXTERNAL_IMAGE &&
            Number(record.rotate ?? 0) !== sent.rotate
        );
    }

    /**
     * Whether the tag shows an image of the adapter for a tag mounted turned by 90 degrees (previews turn it back).
     *
     * @param mac - tag MAC
     */
    public async showsTurned(mac: string): Promise<boolean> {
        const merged = this.host.registry.get(mac);
        const drawing = merged?.drawingAp;
        if (!drawing || merged.entries.get(drawing)?.contentMode !== CONTENT_MODE_EXTERNAL_IMAGE) {
            return false;
        }
        return (await this.loadedContent(mac)).turned === true;
    }

    /**
     * Marks the content as shown, starts the self test of the image way and sends a queued newer result. During a send
     * only a report after the upload answer counts, and not the second report of another AP for the same transfer.
     *
     * @param mac - tag MAC
     * @param apKey - AP that reported the transfer
     */
    public async onTransferComplete(mac: string, apKey: string): Promise<void> {
        const content = this.content(mac);
        const now = this.now();
        const reports = content.transferReports;
        const repeated = !!reports && now - reports.at < REPEATED_REPORT_MS && !reports.aps.has(apKey);
        if (repeated) {
            reports.aps.add(apKey);
        } else {
            content.transferReports = { at: now, aps: new Set([apKey]) };
        }
        if (this.sending.has(mac) || this.finishing.has(mac)) {
            if (!repeated && (this.finishing.has(mac) || this.sendingChecks.get(mac)?.uploaded === true)) {
                content.completedWhileSending = true;
            }
            return;
        }
        await this.markShown(mac);
    }

    private async markShown(mac: string): Promise<void> {
        const content = this.content(mac);
        const late = content.state === 'error' && content.late === true;
        if (content.state === 'sent' || content.state === 'waiting' || late) {
            content.drawCheck = undefined;
            content.late = false;
            content.state = 'shown';
            await this.host.setState(`tags.${mac}.content.state`, 'shown', true);
            await this.host.setState(`tags.${mac}.content.lastShown`, this.now(), true);
            if (late) {
                await this.host.setState(`tags.${mac}.content.lastError`, '', true);
            }
            await this.notices()?.contentEvent(mac, 'shown', content.lastPrepared?.notice);
        }
        const merged = this.host.registry.get(mac);
        if (merged) {
            await this.sendQueued(merged);
        }
    }

    private async handOut<T>(mac: string, work: () => Promise<T>): Promise<T> {
        this.handing.add(mac);
        try {
            return await work();
        } finally {
            this.handing.delete(mac);
        }
    }

    private async sendQueued(merged: MergedTag): Promise<boolean> {
        const content = this.content(merged.mac);
        const queued = content.queued;
        if (!queued || this.blocked(merged)) {
            return false;
        }
        content.queued = undefined;
        return this.handOut(merged.mac, () => this.sendWaiting(merged, content, queued));
    }

    private async sendWaiting(
        merged: MergedTag,
        content: TagContent,
        queued: NonNullable<TagContent['queued']>,
    ): Promise<boolean> {
        const same = this.unchanged(merged, content, queued.prepared, queued.compareNeutral);
        if (same) {
            if (!queued.force) {
                return true;
            }
            const { limit } = await this.dailyLimit(merged.mac);
            if (content.sendsToday >= limit) {
                this.unchangedAtLimit(merged.mac, limit);
                return true;
            }
        }
        if (queued.origin === 'trigger') {
            const quietUntil = await this.quietUntil(merged.mac);
            if (quietUntil !== undefined) {
                this.deferTrigger(merged.mac, quietUntil, 'quiet time of the tag');
                return true;
            }
        }
        const daily = dailyLimitOf(this.host.config.maxSendsPerDay, { maxPerDay: this.ownDailyLimits.get(merged.mac) });
        const answer = await this.send(
            merged,
            queued.prepared,
            queued.origin,
            false,
            false,
            daily,
            same,
            queued.force === true,
        );
        if (queued.origin === 'trigger' && answer.skipped === 'apSleep' && answer.until !== undefined) {
            this.deferTrigger(merged.mac, answer.until, 'sleep time of the AP');
        }
        return true;
    }

    private async dailyLimit(mac: string): Promise<{ limit: number; own: boolean }> {
        const parsed = parseTrigger((await this.host.getStateAsync(`tags.${mac}.content.trigger`))?.val);
        const trigger = parsed.ok ? parsed.trigger : undefined;
        this.ownDailyLimits.set(mac, trigger?.maxPerDay);
        return dailyLimitOf(this.host.config.maxSendsPerDay, trigger);
    }

    /**
     * End of the quiet time of a tag, `undefined` outside of it.
     *
     * @param mac - tag MAC
     */
    public async quietUntil(mac: string): Promise<number | undefined> {
        const parsed = parseTrigger((await this.host.getStateAsync(`tags.${mac}.content.trigger`))?.val);
        const quiet = parsed.ok ? parsed.trigger?.quiet : undefined;
        const now = this.now();
        return inQuiet(quiet, now) ? quietEnd(quiet, now) : undefined;
    }

    private deferTrigger(mac: string, at: number, why: string): void {
        this.host.log.info(
            `Tag ${mac}: held back trigger result not sent (${why}), the trigger catches up at ${new Date(at).toLocaleTimeString()}`,
        );
        this.onDefer?.(mac, at, why);
    }

    private warnOnce(text: string): void {
        if (this.historyWarned.has(text)) {
            this.host.log.debug(text);
        } else {
            this.historyWarned.add(text);
            this.host.log.warn(text);
        }
    }

    /**
     * Result of the AP preview after a transfer: compares it with the own raster on the image way.
     *
     * @param mac - tag MAC
     * @param preview - decoded AP preview or the reason why there is none
     * @param preview.image - decoded AP preview
     * @param preview.error - why there is no image
     */
    public async onPreview(mac: string, preview: { image?: DecodedImage; error?: string }): Promise<void> {
        const content = this.content(mac);
        if (!content.awaitingPreview) {
            return;
        }
        content.awaitingPreview = false;
        const raster = content.lastPrepared?.raster;
        if (content.lastPrepared?.path !== 'image' || !raster) {
            await this.putState(`tags.${mac}.preview.pixelMatch`, null);
            return;
        }
        if (content.pendingBeforeSend !== 0) {
            this.host.log.info(
                `Tag ${mac}: pixel match not evaluated, the drawing AP held ${content.pendingBeforeSend ?? '?'} older entries before the send`,
            );
            await this.putState(`tags.${mac}.preview.pixelMatch`, null);
            return;
        }
        if (!preview.image) {
            this.host.log.info(`Tag ${mac}: pixel match not evaluated: ${preview.error ?? 'no AP preview'}`);
            await this.putState(`tags.${mac}.preview.pixelMatch`, null);
            return;
        }
        const own = { width: raster.width, height: raster.height, rgb: rasterToRgb(raster) };
        if (preview.image.width !== own.width || preview.image.height !== own.height) {
            this.host.log.warn(
                `Tag ${mac}: AP preview ${preview.image.width}x${preview.image.height} differs in size from the own image ${own.width}x${own.height}`,
            );
            await this.host.setState(`tags.${mac}.preview.pixelMatch`, false, true);
            return;
        }
        const diff = compareImages(own, preview.image);
        const match = diff.differing === 0 && !content.lowMemory;
        if (match) {
            this.host.log.info(`Tag ${mac}: AP preview equals the own image (${diff.total} pixels)`);
        } else {
            this.host.log.warn(
                `Tag ${mac}: AP preview differs from the own image in ${diff.differing} of ${diff.total} pixels${content.lowMemory ? ' (AP reported low memory)' : ''}`,
            );
        }
        await this.host.setState(`tags.${mac}.preview.pixelMatch`, match, true);
    }

    /**
     * Marks a failed transfer.
     *
     * @param mac - tag MAC
     */
    public async onTransferTimeout(mac: string): Promise<void> {
        const content = this.content(mac);
        if (content.state === 'sent') {
            content.state = 'error';
            await this.host.setState(`tags.${mac}.content.state`, 'error', true);
            await this.host.setState(`tags.${mac}.content.lastError`, 'transfer timeout reported by the AP', true);
        }
    }

    /** Called every minute: stuck transfers, overdue transfers become errors, daily counters reset. */
    public async tick(): Promise<void> {
        const now = this.now();
        const today = dayKey(new Date(now));
        for (const merged of this.host.registry.tags()) {
            if (!merged.isApDisplay) {
                await this.checkStuck(merged);
                await this.checkRotation(merged);
            }
        }
        for (const [mac, content] of this.tags) {
            await this.startDay(mac, content, today);
            if (content.queued) {
                const merged = this.host.registry.get(mac);
                if (merged && (await this.sendQueued(merged))) {
                    continue;
                } else if (now - content.queued.since > QUEUED_TIMEOUT_MS && !this.watcher.limitReached(mac, now)) {
                    content.queued = undefined;
                    content.state = 'error';
                    await this.host.setState(`tags.${mac}.content.state`, 'error', true);
                    await this.host.setState(
                        `tags.${mac}.content.lastError`,
                        'a transfer stayed pending too long, the newer result was dropped',
                        true,
                    );
                }
            }
            if (content.state === 'sent' && content.expectedAt && now > content.expectedAt + SHOWN_GRACE_MS) {
                content.drawCheck = undefined;
                content.late = true;
                content.state = 'error';
                await this.host.setState(`tags.${mac}.content.state`, 'error', true);
                await this.host.setState(
                    `tags.${mac}.content.lastError`,
                    'not shown in time (tag offline or transfer failed)',
                    true,
                );
            }
        }
    }

    private async startDay(mac: string, content: TagContent, today: string): Promise<void> {
        if (content.day === today) {
            return;
        }
        const presses = content.pressToday;
        content.day = today;
        content.sendsToday = 0;
        content.autoToday = 0;
        content.pressToday = 0;
        await this.host.setState(`tags.${mac}.content.sendsToday`, 0, true);
        await this.host.setState(`tags.${mac}.content.sendsTodayAuto`, 0, true);
        if (presses > 0) {
            await this.host.setState(`tags.${mac}.content.sendsTodayPress`, 0, true);
        }
    }

    /**
     * Last JSON sent to the tag (for moving it to another AP).
     *
     * @param mac - tag MAC
     */
    public lastSentJson(mac: string): Promise<string | undefined> {
        return Promise.resolve(this.tags.get(mac)?.lastJson);
    }

    /**
     * Uploads JSON to a given AP (used when the drawing AP is changed).
     *
     * @param mac - tag MAC
     * @param apKey - AP key
     * @param json - firmware JSON
     */
    public async uploadTo(mac: string, apKey: string, json: string): Promise<void> {
        const client = this.host.clients.get(apKey);
        if (!client) {
            throw new Error(`unknown AP ${apKey}`);
        }
        const content = await this.loadedContent(mac);
        const merged = this.host.registry.get(mac);
        this.sending.add(mac);
        try {
            if (merged) {
                await this.handOverSettings(merged, apKey, client);
            }
            content.sendsToday++;
            await client.jsonUpload(mac, json);
            content.lastJson = json;
            content.lastKey = hashKey(`json:${json}`);
            content.lastNeutral = undefined;
            content.lastTarget = apKey;
            content.sentRotation = undefined;
            content.turned = false;
            await this.storeKey(mac, content);
        } finally {
            this.sending.delete(mac);
            await this.host.setState(`tags.${mac}.content.sendsToday`, content.sendsToday, true);
        }
    }

    /**
     * Renders and sends the layout assigned in `content.layout` / `content.params`.
     *
     * @param mac - tag MAC
     * @param extra - additional render options (`force`, `forceImage`)
     */
    public async sendAssigned(mac: string, extra: Record<string, unknown> = {}): Promise<RenderAnswer> {
        const { home, noticeReturn, ...message } = extra;
        const notices = this.notices();
        if (notices?.held(mac) && noticeReturn !== true) {
            if (message.resend === true || message.rotated === true) {
                return notices.resend(mac);
            }
            if (message.origin === 'trigger' || message.origin === 'press') {
                return { ok: true, skipped: 'notice' };
            }
        }
        const page = this.pageAssignment?.(mac, message.resend === true);
        const inner: RenderInner = {
            ...(page ? { page: page.page } : {}),
            ...(home === true ? { home: true } : {}),
            ...(noticeReturn === true ? { noticeReturn: true } : {}),
        };
        const answer = await this.renderAssigned(mac, message, page, inner);
        if (page && message.origin === 'press' && pressDropped(answer)) {
            await this.pageDropped?.(mac, page.page);
        }
        return answer;
    }

    private async renderAssigned(
        mac: string,
        message: Record<string, unknown>,
        page: { page: number; layout?: string; params?: Record<string, unknown> } | undefined,
        inner: RenderInner,
    ): Promise<RenderAnswer> {
        if (page?.layout !== undefined) {
            return this.render(mac, { ...message, layout: page.layout, params: page.params ?? {} }, inner);
        }
        const layoutState = await this.host.getStateAsync(`tags.${mac}.content.layout`);
        const paramsState = await this.host.getStateAsync(`tags.${mac}.content.params`);
        if (!layoutState?.val) {
            return { ok: false, error: 'no layout assigned (content.layout)' };
        }
        let params: Record<string, unknown> = {};
        if (typeof paramsState?.val === 'string' && paramsState.val.trim()) {
            try {
                params = JSON.parse(paramsState.val) as Record<string, unknown>;
            } catch {
                return { ok: false, error: 'content.params is not valid JSON' };
            }
        }
        return this.render(mac, { ...message, layout: layoutState.val, params }, inner);
    }

    /**
     * Sends of today and limits of a tag (pages of a tag: no turning at the limit of images after a press).
     *
     * @param macInput - tag MAC
     */
    public async budgetOf(
        macInput: string,
    ): Promise<{ sendsToday: number; limit: number; pressToday: number; pressLimit: number }> {
        const mac = macInput.toUpperCase();
        const content = await this.loadedContent(mac);
        await this.startDay(mac, content, dayKey(new Date(this.now())));
        const { limit } = await this.dailyLimit(mac);
        return {
            sendsToday: content.sendsToday,
            limit,
            pressToday: content.pressToday,
            pressLimit: this.pressLimit(mac),
        };
    }

    /**
     * Comparison key of the content the tag shows, as stored in `<MAC>.key`.
     *
     * @param macInput - tag MAC
     */
    public async lastKeyOf(macInput: string): Promise<string | undefined> {
        return (await this.loadedContent(macInput.toUpperCase())).lastKey;
    }

    /**
     * Where a notice of the tag would go now (the AP `render` sends to), with the size of the tag type, its accent
     * colour and the start of the next sleep time of that AP; or why a notice may not go there now.
     *
     * @param macInput - tag MAC
     */
    public async noticeTarget(macInput: string): Promise<NoticeTarget> {
        const mac = macInput.toUpperCase();
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        if (this.host.writeAllowed && !this.host.writeAllowed(mac)) {
            return { ok: false, error: `write to tag ${mac} blocked by write guard` };
        }
        if ((await this.host.getStateAsync(`tags.${mac}.content.source`))?.val !== 'layout') {
            return { ok: false, error: 'notice needs content source "layout"' };
        }
        const missing = await this.assignmentProblem(mac);
        if (missing) {
            return { ok: false, error: missing };
        }
        const target = this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged);
        const client = target ? this.host.clients.get(target) : undefined;
        if (!target || !client?.isOnline) {
            return { ok: false, error: 'AP offline' };
        }
        const sleepBlock = this.sleepTimeBlock(client);
        if (sleepBlock) {
            const end = new Date(sleepBlock.until);
            return {
                ok: false,
                error: `AP sleep time until ${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`,
            };
        }
        const type = await this.host.tagType(merged.measurement.hwType, target);
        if (!type || !(type.width > 0 && type.height > 0)) {
            return { ok: false, error: 'tag type unknown' };
        }
        return {
            ok: true,
            width: type.width,
            height: type.height,
            accent: accentColor(paletteOf(type), type.bpp),
            sleepsAt: this.nextSleepStart(client),
        };
    }

    /**
     * Asked while a notice runs: no other content went to the AP since the notice, and no other result waits. After a
     * start the last content is unknown; then only a waiting result counts as another content.
     *
     * @param macInput - tag MAC
     */
    public noticeOnAp(macInput: string): boolean {
        const content = this.tags.get(macInput.toUpperCase());
        if (content?.queued) {
            return false;
        }
        return content?.lastPrepared === undefined || content.lastPrepared.notice !== undefined;
    }

    private nextSleepStart(client: ApClient): number | undefined {
        const config = client.lastApConfig;
        const from = Number(config?.sleeptime1 ?? 0);
        const to = Number(config?.sleeptime2 ?? 0);
        if (from === to) {
            return undefined;
        }
        const start = new Date(this.now());
        start.setHours(from, 0, 0, 0);
        if (start.getTime() <= this.now()) {
            start.setDate(start.getDate() + 1);
            start.setHours(from, 0, 0, 0);
        }
        return start.getTime();
    }

    /**
     * Command `cmd.send` of a tag: sends the assigned layout, also when the content did not change; such a send counts
     * against the daily limit and is skipped above it. A failure is logged as warning and written to
     * `content.lastError`.
     *
     * @param macInput - tag MAC
     */
    public async sendByCommand(macInput: string): Promise<RenderAnswer> {
        const mac = macInput.toUpperCase();
        const answer = await this.sendAssigned(mac, { force: true });
        if (!answer.ok) {
            this.host.log.warn(`Tag ${mac}: command send failed: ${answer.error}`);
            await this.host.setState(`tags.${mac}.content.lastError`, String(answer.error), true);
        }
        return answer;
    }

    /**
     * `sendTo('render')`: renders the layout and sends it to the drawing AP, as JSON or, when the traffic light is red,
     * a limit is exceeded or `forceImage` is set, as image.
     *
     * Renders of the trigger scheduler (`origin: 'trigger'`) also compare the result without time values (3.9, unless
     * `timeOnly`) and do not send when history data could not be read (`skipped: 'historyError'`), the content source
     * is no longer "layout" (`skipped: 'sourceAp'`), the AP sleeps (`skipped: 'apSleep'` with `until`) or the daily
     * limit is reached (`skipped: 'dailyLimit'`). A held back result keeps its origin; a trigger result that replaces a
     * held back command result keeps the origin "command".
     *
     * Renders after a button press (`origin: 'press'`) compare the whole result, also the time values. Above the daily
     * limit only `pressLimit` of them are sent a day (`skipped: 'pressLimit'`); like a trigger they do not send while the
     * AP sleeps or the content source is not "layout". `onPressHeld` gets what has to be caught up.
     *
     * @param macInput - tag MAC
     * @param message - `{layout, params?, force?, forceImage?, origin?, timeOnly?}`; layout is an object, JSON text or a
     * layout file id
     * @param inner - page of the content and return to the plan page; only from `sendAssigned`, never from a message
     */
    public async render(
        macInput: string,
        message: Record<string, unknown>,
        inner: RenderInner = {},
    ): Promise<RenderAnswer> {
        const mac = macInput.toUpperCase();
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        let layout: Layout;
        const params = (message.params ?? {}) as Record<string, unknown>;
        try {
            layout = await this.loadLayout(message.layout);
        } catch (error) {
            return this.fail(mac, `layout not usable: ${(error as Error).message}`);
        }
        let outside = secretOutsideCode(layout, params);
        try {
            layout = await this.instantiate(layout, params);
        } catch (error) {
            return this.fail(mac, paramErrorText(error) ?? `layout not usable: ${(error as Error).message}`);
        }
        outside ||= secretOutsideCode(layout);
        const open = publicParams(params, layout);
        const forceImage = message.forceImage === true || (layout as { forceImage?: boolean }).forceImage === true;
        const origin: RenderOrigin =
            message.origin === 'trigger' || message.origin === 'press' ? message.origin : 'command';
        const compareNeutral = origin === 'trigger' && message.timeOnly !== true;
        let prepared: Prepared;
        try {
            const mayGenerate = hasAiImage(layout) && (await this.mayGenerate(merged, origin, message));
            const history = await this.historyData(layout, this.now(), mac);
            if (origin === 'trigger' && history.failed.length > 0) {
                this.warnOnce(
                    `Tag ${mac}: trigger did not send, history data of ${history.failed.join(', ')} not readable`,
                );
                return { ok: true, skipped: 'historyError' };
            }
            prepared = await this.prepare(merged, layout, open, forceImage, history, mayGenerate);
            prepared.neutralKey = hasTimeValues(layout)
                ? this.keyOf(
                      await this.prepare(merged, timeNeutralLayout(layout), open, forceImage, history, false, false),
                  )
                : this.keyOf(prepared);
        } catch (error) {
            errors.report('render', error);
            return this.fail(mac, `rendering failed: ${(error as Error).message}`);
        }
        if (inner.page !== undefined) {
            prepared.page = inner.page;
        }
        if (inner.home === true && origin === 'press') {
            prepared.home = true;
        }
        if (inner.notice !== undefined) {
            prepared.notice = inner.notice;
        }
        await this.writeResultStates(mac, prepared);
        if (outside) {
            (prepared.qrReasons ??= []).push(PASSWORD_OUTSIDE);
        }
        await this.noteStateIssues(merged, prepared.stateIssues);
        await this.noteQrReasons(merged, prepared.qrReasons ?? []);
        const content = await this.loadedContent(mac);
        if (origin === 'press') {
            await this.startDay(mac, content, dayKey(new Date(this.now())));
        }
        const unchanged = this.unchanged(this.host.registry.get(mac) ?? merged, content, prepared, compareNeutral);
        if (!message.force && unchanged) {
            await this.supersedeQueued(merged, content, prepared);
            if (prepared.page !== undefined) {
                await this.pageShown?.(mac, prepared.page, content.lastKey);
            }
            return { ...this.describe(prepared), ok: true, skipped: 'unchanged' };
        }
        if (message.resend === true) {
            return this.send(merged, prepared, 'command', false, true);
        }
        if (origin !== 'command' && (await this.host.getStateAsync(`tags.${mac}.content.source`))?.val !== 'layout') {
            return { ...this.describe(prepared), ok: true, skipped: 'sourceAp' };
        }
        const daily = await this.dailyLimit(mac);
        if (unchanged && origin === 'command' && content.sendsToday >= daily.limit && !this.blocked(merged)) {
            return { ...this.describe(prepared), ...this.unchangedAtLimit(mac, daily.limit) };
        }
        if (origin === 'command' && inner.notice === undefined && inner.noticeReturn !== true) {
            await this.notices()?.interrupted(mac);
        }
        if (this.blocked(merged)) {
            const held = content.queued;
            const kept = held && ORIGIN_RANK[held.origin] > ORIGIN_RANK[origin] ? held : undefined;
            content.queued = {
                prepared,
                since: this.now(),
                origin: kept?.origin ?? origin,
                compareNeutral: kept ? false : compareNeutral,
                force: message.force === true || kept?.force === true,
                before: held ? held.before : content.state,
            };
            await this.host.setState(`tags.${mac}.content.state`, 'waiting', true);
            this.host.log.info(`Tag ${mac}: transfer pending, newest result is kept and sent after "xfer complete"`);
            return { ...this.describe(prepared), ok: true, queued: true };
        }
        return this.send(merged, prepared, origin, false, false, daily, unchanged, message.force === true);
    }

    /**
     * A new result equals the content on its way, so a waiting result shows an older state. A waiting trigger result,
     * or a press result that equals it also in its time values, is dropped; any other (command, force, press with newer
     * time values) keeps its rank and goes out with the new result.
     *
     * @param merged - tag
     * @param content - content of the tag
     * @param prepared - the new result
     */
    private async supersedeQueued(merged: MergedTag, content: TagContent, prepared: Prepared): Promise<void> {
        const queued = content.queued;
        if (!queued) {
            return;
        }
        const current = this.host.registry.get(merged.mac) ?? merged;
        const dropped =
            !queued.force &&
            queued.origin !== 'command' &&
            (queued.compareNeutral || this.unchanged(current, content, prepared, false));
        if (!dropped) {
            queued.prepared = prepared;
            return;
        }
        content.queued = undefined;
        if ((await this.host.getStateAsync(`tags.${merged.mac}.content.state`))?.val === 'waiting') {
            const before =
                queued.before ??
                (this.blockedByImage(merged, this.host.ledHold?.(merged.mac) ? 1 : 0) ? 'sent' : 'shown');
            content.state = before;
            await this.host.setState(`tags.${merged.mac}.content.state`, before, true);
        }
    }

    private async mayGenerate(
        merged: MergedTag,
        origin: RenderOrigin,
        message: Record<string, unknown>,
    ): Promise<boolean> {
        const mac = merged.mac;
        if (this.host.writeAllowed && !this.host.writeAllowed(mac)) {
            return false;
        }
        if (origin === 'command') {
            return message.resend !== true && message.rotated !== true;
        }
        if ((await this.host.getStateAsync(`tags.${mac}.content.source`))?.val !== 'layout') {
            return false;
        }
        const { limit } = await this.dailyLimit(mac);
        if (this.content(mac).sendsToday >= limit) {
            return false;
        }
        const target = this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged);
        const client = target ? this.host.clients.get(target) : undefined;
        return !client || !this.sleepTimeBlock(client);
    }

    private unchanged(merged: MergedTag, content: TagContent, prepared: Prepared, compareNeutral: boolean): boolean {
        if (prepared.path === 'image' && this.rotationChanged(merged, content)) {
            return false;
        }
        if (content.lastKey !== undefined && content.lastKey === this.keyOf(prepared)) {
            return true;
        }
        return compareNeutral && content.lastNeutral !== undefined && content.lastNeutral === prepared.neutralKey;
    }

    private async storeKey(mac: string, content: TagContent): Promise<void> {
        try {
            await this.host.writeFileAsync(
                `${this.host.namespace}.previews`,
                `${mac}.key`,
                JSON.stringify({
                    key: content.lastKey ?? null,
                    neutral: content.lastNeutral ?? null,
                    ...(content.sentRotation ? { rotation: content.sentRotation } : {}),
                    ...(content.turned ? { turned: true } : {}),
                    ...(content.codeSent ? { code: true } : {}),
                }),
            );
            content.keyFound = true;
        } catch (error) {
            this.host.log.debug(`Tag ${mac}: comparison key not stored: ${(error as Error).message}`);
        }
    }

    private async loadKey(mac: string, content: TagContent): Promise<void> {
        try {
            const file = await this.host.readFileAsync(`${this.host.namespace}.previews`, `${mac}.key`);
            const stored = JSON.parse(file.file.toString()) as {
                key?: unknown;
                neutral?: unknown;
                rotation?: { ap?: unknown; rotate?: unknown };
                turned?: unknown;
                code?: unknown;
            };
            content.keyFound = true;
            content.codeSent ||= stored.code === true;
            const { ap, rotate } = stored.rotation ?? {};
            if (content.sentRotation === undefined && typeof ap === 'string' && typeof rotate === 'number') {
                content.sentRotation = { ap, rotate };
            }
            content.turned ??= stored.turned === true;
            if (content.lastKey === undefined && typeof stored.key === 'string') {
                content.lastKey = stored.key;
                content.lastNeutral = typeof stored.neutral === 'string' ? stored.neutral : undefined;
            }
        } catch {
            return;
        }
    }

    private unchangedAtLimit(mac: string, limit: number): RenderAnswer {
        const content = this.content(mac);
        const today = dayKey(new Date(this.now()));
        const text = `Tag ${mac}: command not sent, content unchanged and daily limit of ${limit} sends reached`;
        if (content.unchangedLimitDay !== today) {
            content.unchangedLimitDay = today;
            this.host.log.info(text);
        } else {
            this.host.log.debug(text);
        }
        return { ok: true, skipped: 'dailyLimit' };
    }

    private async dailyLimitReached(mac: string, limit: number, own = false): Promise<RenderAnswer> {
        const content = this.content(mac);
        const today = dayKey(new Date(this.now()));
        const error = `daily limit of ${limit} sends${own ? ' of this tag' : ''} reached, triggers send again tomorrow (commands still send)`;
        if (content.limitWarnDay !== today) {
            content.limitWarnDay = today;
            this.host.log.warn(`Tag ${mac}: ${error}`);
        } else {
            this.host.log.debug(`Tag ${mac}: ${error}`);
        }
        await this.host.setState(`tags.${mac}.content.lastError`, error, true);
        return { ok: true, skipped: 'dailyLimit' };
    }

    private async pressLimitReached(mac: string, content: TagContent): Promise<RenderAnswer> {
        const now = new Date(this.now());
        const today = dayKey(now);
        const text = `Tag ${mac}: ${content.pressToday} images after a button press above the daily limit sent today, the next one comes tomorrow`;
        if (content.pressLimitDay !== today) {
            content.pressLimitDay = today;
            this.host.log.info(text);
        } else {
            this.host.log.debug(text);
        }
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
        await this.onPressHeld?.(mac, { at: tomorrow, why: 'limit of images after a press', quiet: true });
        return { ok: true, skipped: 'pressLimit', until: tomorrow };
    }

    private describe(prepared: Prepared): RenderAnswer {
        const warning = contentWarningText({
            states: stateWarningText(prepared.stateIssues),
            qr: qrWarningText(prepared.qrReasons ?? []),
        });
        return {
            ok: true,
            path: prepared.path,
            bytes: prepared.result.bytes,
            jpegBytes: prepared.jpeg?.length,
            elements: prepared.result.elements,
            renderEstimate: prepared.result.renderEstimate,
            level: prepared.result.level,
            reasons: prepared.result.reasons,
            reports: prepared.result.reports,
            ...(warning ? { warning } : {}),
        };
    }

    private drawingOf(merged: MergedTag): string | undefined {
        return this.host.writeTarget(merged);
    }

    private blocked(merged: MergedTag): boolean {
        const led = this.host.ledHold?.(merged.mac);
        return led === 'wait' || this.blockedByImage(merged, led === 'pass' ? 1 : 0);
    }

    private blockedByImage(merged: MergedTag, allowed = 0): boolean {
        if (this.sending.has(merged.mac) || this.retriggering.has(merged.mac) || this.watcher.inFlight(merged.mac)) {
            return true;
        }
        const target = this.drawingOf(merged);
        const record = target ? merged.entries.get(target) : undefined;
        if (record) {
            return (record.pending ?? 0) > allowed;
        }
        return Math.max(0, ...[...merged.entries.values()].map(r => r.pending ?? 0)) > allowed;
    }

    private lastSeen(merged: MergedTag): number {
        return Math.max(0, ...[...merged.entries.values()].map(r => (r.lastseen > 0 ? r.lastseen : 0)));
    }

    private async checkStuck(merged: MergedTag): Promise<void> {
        const mac = merged.mac;
        const drawing = merged.drawingAp;
        const link = merged.linkAp;
        if (!drawing || !link || drawing === link || this.retriggering.has(mac) || this.sending.has(mac)) {
            return;
        }
        if (this.host.ledHold?.(mac)) {
            return;
        }
        if (this.host.writeAllowed && !this.host.writeAllowed(mac)) {
            return;
        }
        const drawingRecord = merged.entries.get(drawing);
        const client = this.host.clients.get(drawing);
        if (!drawingRecord || !client || !this.host.clients.has(link)) {
            return;
        }
        if (this.host.config.retriggerStuckPending === false) {
            return;
        }
        const now = this.now();
        const grace = Math.max(1, Number(this.host.config.offlineGraceMin) || 10) * 60;
        if (
            merged.measurement.nextcheckin === NEVER_TIMESTAMP ||
            !availability(merged, Math.floor(now / 1000), grace).available ||
            (client.runstate !== undefined && client.runstate !== RUNSTATE_RUN) ||
            this.sleepTimeBlock(client) !== undefined ||
            (typeof client.lastSys?.littlefsfree === 'number' && client.lastSys.littlefsfree < MIN_FS_FREE)
        ) {
            return;
        }
        const source = await this.host.getStateAsync(`tags.${mac}.content.source`);
        const own = source?.val === 'layout';
        if (!own && IMAGE_CONTENT_MODES.has(drawingRecord.contentMode)) {
            return;
        }
        const decision = this.watcher.evaluate(
            mac,
            { drawingPending: drawingRecord.pending ?? 0, lastseen: this.lastSeen(merged) },
            now,
        );
        if (decision === 'retrigger') {
            await this.retrigger(merged, drawing, client, own);
        } else if (decision === 'clear') {
            await this.clearLeftover(merged, drawing, client);
        } else if (decision === 'limit') {
            const reason = `pending stuck at drawing AP ${drawing}, re-triggered 3 times today`;
            this.host.log.warn(`Tag ${mac}: ${reason}`);
            this.content(mac).state = 'error';
            await this.host.setState(`tags.${mac}.content.state`, 'error', true);
            await this.host.setState(`tags.${mac}.content.lastError`, reason, true);
        }
    }

    private async clearLeftover(merged: MergedTag, drawing: string, client: ApClient): Promise<void> {
        const mac = merged.mac;
        this.retriggering.add(mac);
        this.host.log.warn(
            `Tag ${mac}: AP ${merged.linkAp} reported "xfer complete", but drawing AP ${drawing} still holds an entry (report lost), clearing it (${this.watcher.retriggersToday(mac, this.now())} today)`,
        );
        try {
            await client.tagCmd(mac, 'clear');
        } catch (error) {
            this.host.log.warn(`Tag ${mac}: "clear" failed: ${(error as Error).message}`);
        } finally {
            this.retriggering.delete(mac);
        }
    }

    private async retrigger(merged: MergedTag, drawing: string, client: ApClient, own: boolean): Promise<void> {
        const mac = merged.mac;
        const content = this.content(mac);
        this.retriggering.add(mac);
        this.host.log.warn(
            `Tag ${mac}: transfer pending at drawing AP ${drawing} after a check-in without fetch by AP ${merged.linkAp}, re-triggering (${this.watcher.retriggersToday(mac, this.now())} today)`,
        );
        try {
            try {
                await client.tagCmd(mac, 'clear');
            } catch (error) {
                this.host.log.warn(`Tag ${mac}: re-trigger stopped, "clear" failed: ${(error as Error).message}`);
                return;
            }
            const queued = content.queued;
            const last = content.lastPrepared;
            const upload = queued?.prepared ?? (own && last?.path === 'image' && last.jpeg ? last : undefined);
            if (upload) {
                content.queued = undefined;
                this.retriggering.delete(mac);
                await this.send(merged, upload, 'command', true);
                return;
            }
            content.drawCheck = undefined;
            try {
                await client.tagCmd(mac, 'refresh');
            } catch (error) {
                this.host.log.warn(`Tag ${mac}: re-trigger "refresh" failed: ${(error as Error).message}`);
            }
        } finally {
            this.retriggering.delete(mac);
        }
        const reason = content.resendAfter;
        if (reason) {
            content.resendAfter = undefined;
            await this.resendImage(this.host.registry.get(mac) ?? merged, reason);
        }
    }

    /**
     * A tag message of an AP. Firmware 3.01 sends the status of the tag right after "same image", which confirms the tag
     * that line belongs to. Call it before anything else of the message is handled.
     *
     * @param apKey - AP
     * @param mac - tag of the message
     */
    public noteTagMessage(apKey: string, mac: string): void {
        const pending = this.sameImagePending.get(apKey);
        if (!pending || pending.decided) {
            return;
        }
        pending.decided = true;
        pending.confirmed = pending.mac === mac.toUpperCase();
        pending.done?.(pending.confirmed);
    }

    /**
     * "same image" names no tag; it belongs to the last "Updating" of the AP. With a firmware that sends the tag status
     * right after the line (same task, milliseconds), it counts only when the next tag message of that AP names the same
     * tag (an "Updating" of another tag may have got lost); a message of another tag rejects it, without a message it
     * is dropped after 2 s. Registered before the first `await`, so a tag message right behind the line is not missed.
     *
     * @param apKey - AP that reported "same image"
     * @param mac - tag of the last "Updating" of this AP
     */
    private async sameImageConfirmed(apKey: string, mac: string): Promise<boolean> {
        const pending: SameImagePending = { mac, confirmed: false, decided: false };
        this.sameImagePending.set(apKey, pending);
        try {
            const version = await this.host.firmwareVersionOf?.(apKey);
            if (!reportsTagAfterSameImage(version)) {
                return true;
            }
            const confirmed = pending.decided
                ? pending.confirmed
                : await new Promise<boolean>(resolve => {
                      const timer = this.timers.setTimeout(() => resolve(false), SAME_IMAGE_CONFIRM_MS);
                      pending.done = result => {
                          this.timers.clearTimeout(timer);
                          resolve(result);
                      };
                  });
            if (!confirmed) {
                this.host.log.debug(
                    `Tag ${mac}: "same image" of AP ${apKey} not confirmed by a tag message, ignored (lost "Updating"?)`,
                );
            }
            return confirmed;
        } finally {
            if (this.sameImagePending.get(apKey) === pending) {
                this.sameImagePending.delete(apKey);
            }
        }
    }

    private async onSameImage(mac: string, apKey: string, updatingAt: number): Promise<void> {
        const content = this.content(mac);
        const check = content.drawCheck;
        if (!check || check.target !== apKey || this.retriggering.has(mac)) {
            return;
        }
        if (check.refreshAt !== undefined && updatingAt >= check.sentAt) {
            if (this.sending.has(mac) || this.finishing.has(mac)) {
                check.refreshLostFrom = { apKey, updatingAt };
                return;
            }
            await this.checkRefreshLost(mac, apKey, check, updatingAt);
            return;
        }
        if (updatingAt < check.since) {
            return;
        }
        if (this.sending.has(mac) || this.finishing.has(mac)) {
            content.sameImageWhileSending = apKey;
            return;
        }
        await this.keptOldImage(mac, apKey);
    }

    /**
     * "same image" for an unchanged content that got "refresh" right after the upload. A draw after that "refresh" cannot
     * find the same image ("refresh" clears the stored hash), so the AP drew before it took effect, and the end of that
     * draw sets `nextupdate` far ahead and can undo it (`drawNew`, contentmanager.cpp). The log line may arrive after the
     * answer to "refresh", so its time says nothing. When the AP has not started another draw of the tag within the wait,
     * "refresh" is sent again. On the image way that draw used up the upload: without `/current/<MAC>.raw` the tag shows
     * this image already and the content counts as shown.
     *
     * @param mac - tag MAC
     * @param apKey - drawing AP that reported "same image"
     * @param check - draw check of the send
     * @param updatingAt - time of the "Updating" of the draw that found the same image
     */
    private async checkRefreshLost(
        mac: string,
        apKey: string,
        check: NonNullable<TagContent['drawCheck']>,
        updatingAt: number,
    ): Promise<void> {
        const content = this.content(mac);
        if (check.refreshLostCheck) {
            return;
        }
        check.refreshLostCheck = true;
        await this.timers.delay(REFRESH_AFTER_SAME_IMAGE_MS);
        const busy = (): boolean =>
            content.drawCheck !== check ||
            content.state !== 'sent' ||
            this.sending.has(mac) ||
            this.finishing.has(mac) ||
            this.retriggering.has(mac);
        const drawn = this.updatingByTag.get(mac);
        if (busy() || (drawn && drawn.apKey === apKey && drawn.at > updatingAt)) {
            return;
        }
        const client = this.host.clients.get(apKey);
        if (!client) {
            return;
        }
        if (check.path === 'image' && !(await this.hasCurrentImage(client, mac))) {
            if (!busy()) {
                await this.keptOldImage(mac, apKey);
            }
            return;
        }
        if (busy()) {
            return;
        }
        this.host.log.info(
            `Tag ${mac}: AP ${apKey} drew the content before the "refresh" took effect, sending "refresh" again`,
        );
        try {
            await client.tagCmd(mac, 'refresh');
        } catch (error) {
            this.host.log.warn(`Tag ${mac}: "refresh" failed: ${(error as Error).message}`);
        }
    }

    /**
     * The AP dropped the drawn content as equal to the image the tag confirmed last ("xfer complete" sets that hash), so
     * the tag shows it. An unchanged content got its "refresh" right after the upload already; this covers a changed
     * content that the AP draws the same. After a command with `force` the tag draws it again with "refresh"; on the image
     * way only when the AP keeps `/current/<MAC>.raw`, because the uploaded source is gone. Otherwise the content counts as
     * shown: an extra
     * transfer would only cost battery. A drawing AP whose hash differs from the connecting AP may have missed the last
     * transfer report: then the tag may show something else, so "refresh" (if possible) and no "shown".
     *
     * @param mac - tag MAC
     * @param apKey - drawing AP that reported "same image"
     */
    private async keptOldImage(mac: string, apKey: string): Promise<void> {
        const content = this.content(mac);
        const check = content.drawCheck;
        content.drawCheck = undefined;
        if (!check || content.state !== 'sent') {
            return;
        }
        const linkAp = this.unconfirmedBy(mac, apKey);
        const client = this.host.clients.get(apKey);
        let note = '';
        if ((check.refresh || linkAp) && client) {
            const redraw = check.path === 'json' || (await this.hasCurrentImage(client, mac));
            if (content.drawCheck || content.state !== 'sent' || this.sending.has(mac) || this.retriggering.has(mac)) {
                return;
            }
            if (redraw) {
                await this.timers.delay(REFRESH_AFTER_SAME_IMAGE_MS);
                if (
                    content.drawCheck ||
                    content.state !== 'sent' ||
                    this.sending.has(mac) ||
                    this.retriggering.has(mac)
                ) {
                    return;
                }
                this.host.log.info(
                    `Tag ${mac}: AP ${apKey} kept the old image (same image), sending "refresh" so that the tag draws it again${linkAp ? ` (its hash differs from AP ${linkAp})` : ''}`,
                );
                try {
                    await client.tagCmd(mac, 'refresh');
                    return;
                } catch (error) {
                    this.host.log.warn(`Tag ${mac}: "refresh" failed: ${(error as Error).message}`);
                }
            } else {
                note = `, no /current/${mac}.raw on the AP to draw it again`;
            }
        }
        if (linkAp) {
            this.host.log.info(
                `Tag ${mac}: AP ${apKey} kept the old image (same image), but its hash differs from AP ${linkAp}${note}`,
            );
            return;
        }
        this.host.log.info(
            `Tag ${mac}: AP ${apKey} kept the old image (same image), the tag shows this content${note}`,
        );
        content.state = 'shown';
        await this.host.setState(`tags.${mac}.content.state`, 'shown', true);
        await this.host.setState(`tags.${mac}.content.lastShown`, this.now(), true);
    }

    /**
     * Connecting AP whose hash of the tag differs from the one of the drawing AP (a lost transfer report), else undefined.
     *
     * @param mac - tag MAC
     * @param apKey - drawing AP
     */
    private unconfirmedBy(mac: string, apKey: string): string | undefined {
        const merged = this.host.registry.get(mac);
        const link = merged?.linkAp;
        if (!merged || !link || link === apKey) {
            return undefined;
        }
        const known = (hash: string | undefined): string | undefined =>
            hash && /[1-9a-f]/i.test(hash) && !isLedHash(hash) ? hash.toLowerCase() : undefined;
        const drawing = known(merged.entries.get(apKey)?.hash);
        const linked = known(merged.entries.get(link)?.hash);
        return drawing && linked && drawing !== linked ? link : undefined;
    }

    private hasCurrentImage(client: ApClient, mac: string): Promise<boolean> {
        return client.hasPreviewRaw(mac);
    }

    private async resendImage(merged: MergedTag, reason: string): Promise<void> {
        const mac = merged.mac;
        const content = this.content(mac);
        if (this.sending.has(mac) || this.retriggering.has(mac)) {
            return;
        }
        if (this.host.ledHold?.(mac) === 'wait') {
            content.resendAfter = reason;
            return;
        }
        const source = await this.host.getStateAsync(`tags.${mac}.content.source`);
        const pathState = await this.host.getStateAsync(`tags.${mac}.content.path`);
        if (source?.val !== 'layout' || (content.lastPrepared?.path ?? pathState?.val) !== 'image') {
            return;
        }
        const now = this.now();
        if (content.lastResendAt !== undefined && now - content.lastResendAt < RESEND_DEDUP_MS) {
            return;
        }
        const lastseen = this.lastSeen(merged);
        if (content.lastResendSeen !== undefined && content.lastResendSeen === lastseen) {
            return;
        }
        const today = dayKey(new Date(now));
        if (content.resendDay !== today) {
            content.resendDay = today;
            content.resends = 0;
        }
        if (content.resends >= MAX_RESENDS_PER_DAY) {
            const error = `image deleted at the AP again (${reason}), re-sent ${MAX_RESENDS_PER_DAY} times today`;
            this.host.log.warn(`Tag ${mac}: ${error}`);
            content.state = 'error';
            await this.host.setState(`tags.${mac}.content.state`, 'error', true);
            await this.host.setState(`tags.${mac}.content.lastError`, error, true);
            return;
        }
        content.resends++;
        content.lastResendAt = now;
        content.lastResendSeen = lastseen;
        this.host.log.info(`Tag ${mac}: re-sending the image (${reason})`);
        const target = this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged);
        const engine = this.host.textEngineOf ? (await this.host.textEngineOf(target)).engine : undefined;
        if (
            content.lastPrepared?.path === 'image' &&
            content.lastPrepared.jpeg &&
            content.lastPrepared.engine === engine
        ) {
            await this.send(merged, content.lastPrepared, 'command', false, true);
        } else {
            await this.sendAssigned(mac, { force: true, forceImage: true, resend: true });
        }
    }

    private async send(
        merged: MergedTag,
        prepared: Prepared,
        origin: RenderOrigin,
        retrigger = false,
        resend = false,
        daily?: { limit: number; own: boolean },
        sameContent = false,
        redraw = false,
    ): Promise<RenderAnswer> {
        const mac = merged.mac;
        if (this.host.writeAllowed && !this.host.writeAllowed(mac)) {
            const error = `write to tag ${mac} blocked by write guard`;
            await this.host.setState(`tags.${mac}.content.lastError`, error, true);
            if (!this.guardNoted.has(mac)) {
                this.guardNoted.add(mac);
                this.host.log.info(`Tag ${mac}: not sent, the send guard does not allow this tag`);
            }
            return { ok: false, skipped: 'guard', error };
        }
        this.guardNoted.delete(mac);
        const target = retrigger
            ? this.host.writeTarget(merged)
            : (this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged));
        const client = target ? this.host.clients.get(target) : undefined;
        if (!target || !client) {
            return this.fail(mac, 'no AP available for this tag');
        }
        const blocked = this.sleepTimeBlock(client);
        if (blocked) {
            if (origin !== 'command') {
                await this.host.setState(`tags.${mac}.content.lastError`, blocked.reason, true);
                if (origin === 'press' && !prepared.home) {
                    await this.onPressHeld?.(mac, { at: blocked.until, why: 'sleep time of the AP', quiet: false });
                }
                return { ...this.describe(prepared), ok: true, skipped: 'apSleep', until: blocked.until };
            }
            return this.fail(mac, blocked.reason);
        }
        const content = this.content(mac);
        const counts = !retrigger && !resend;
        const { limit, own } = daily ?? dailyLimitOf(this.host.config.maxSendsPerDay, undefined);
        if (counts && content.sendsToday >= limit) {
            if (origin === 'trigger') {
                return this.dailyLimitReached(mac, limit, own);
            }
            if (origin === 'press' && !prepared.home && content.pressToday >= this.pressLimit(mac)) {
                return this.pressLimitReached(mac, content);
            }
            const text = `Tag ${mac}: daily limit of ${limit} sends reached, sending anyway (${origin === 'press' ? 'button' : 'command'})`;
            const today = dayKey(new Date(this.now()));
            if (content.anywayWarnDay !== today) {
                content.anywayWarnDay = today;
                this.host.log.warn(text);
            } else {
                this.host.log.debug(text);
            }
        }
        this.sending.add(mac);
        this.handing.delete(mac);
        if (prepared.areas?.length && !(await this.rememberAreas(mac, prepared.areas))) {
            this.sending.delete(mac);
            return this.fail(mac, 'not sent: the place of the Wi-Fi code could not be stored');
        }
        content.completedWhileSending = false;
        content.pendingBeforeSend = retrigger ? 0 : (merged.entries.get(target)?.pending ?? 0);
        content.lowMemory = false;
        content.awaitingPreview = false;
        const isImage = prepared.path === 'image' && !!prepared.jpeg;
        content.late = false;
        const check: NonNullable<TagContent['drawCheck']> = {
            target,
            path: isImage ? 'image' : 'json',
            refresh: redraw && origin === 'command' && !retrigger && !resend,
            since: this.now(),
            sentAt: this.now(),
        };
        content.drawCheck = check;
        this.sendingChecks.set(mac, check);
        content.sameImageWhileSending = undefined;
        let record: TagRecord | undefined;
        const rotation = this.rotationFor(this.host.registry.get(mac) ?? merged, target);
        if (prepared.upright && rotation.rotate % 2 === 1) {
            this.warnOnce(
                `Tag ${mac}: rotation ${rotation.rotate * 90}° is set at AP ${target}, a layout for a tag mounted turned by 90° needs 0° or 180°`,
            );
        }
        let uploading = false;
        try {
            if (!retrigger) {
                await this.handOverSettings(this.host.registry.get(mac) ?? merged, target, client);
            }
            uploading = true;
            if (prepared.path === 'image' && prepared.jpeg) {
                await client.imgUpload(mac, prepared.jpeg, rotation.given);
            } else {
                await client.jsonUpload(mac, prepared.json);
            }
            check.uploaded = true;
            if (sameContent && !resend && !retrigger && (!isImage || (await this.hasCurrentImage(client, mac)))) {
                check.refresh = false;
                check.refreshAt = this.now();
                await this.refreshUnchanged(mac, target, client);
                check.since = this.now();
                if (content.drawCheck === check) {
                    content.sameImageWhileSending = undefined;
                }
            }
            record = await client.getTag(mac).catch(() => undefined);
        } catch (error) {
            if (content.drawCheck === check) {
                content.drawCheck = undefined;
                content.sameImageWhileSending = undefined;
            }
            if (counts && uploading) {
                await this.countSend(mac, content, origin, limit, prepared.home);
            }
            errors.report('send', error);
            return this.fail(mac, `upload to AP ${target} failed: ${(error as Error).message}`);
        } finally {
            this.sending.delete(mac);
            this.sendingChecks.delete(mac);
        }
        this.finishing.set(mac, check);
        let shown = false;
        let current = merged;
        try {
            if (record) {
                this.host.registry.update(target, record);
            }
            if (counts) {
                await this.countSend(mac, content, origin, limit, prepared.home);
                await this.onSent?.(mac);
            }
            content.lastKey = record ? this.keyOf(prepared) : undefined;
            content.lastNeutral = record ? prepared.neutralKey : undefined;
            content.sentRotation = isImage ? { ap: target, rotate: rotation.rotate } : undefined;
            content.turned = prepared.upright !== undefined;
            await this.storeKey(mac, content);
            content.lastJson = prepared.path === 'json' && record ? prepared.json : undefined;
            if (prepared.page !== undefined) {
                await this.pageShown?.(mac, prepared.page, content.lastKey);
            }
            content.lastPrepared = prepared;
            content.lastTarget = target;
            if (record) {
                await this.notices()?.contentEvent(mac, 'sent', prepared.notice);
            }
            if (record) {
                await this.host.afterContentSent?.(mac, target);
            }
            if (record && Object.keys(prepared.result.trendValues ?? {}).length > 0) {
                const memory = { ...(this.previous.get(mac) ?? {}) };
                for (const [id, value] of Object.entries(prepared.result.trendValues)) {
                    const old = memory[id];
                    memory[id] = old && old.last === value ? old : { last: value, before: old?.last };
                }
                this.previous.set(mac, memory);
            }
            if (prepared.raster) {
                await this.writePreview(mac, prepared.upright ?? prepared.raster, prepared.result.qr);
            }
            await this.host.setState(`tags.${mac}.content.turned`, content.turned, true);
            content.awaitingPreview = prepared.path === 'image';
            shown = this.takeCompleted(content);
            content.state = shown ? 'shown' : 'sent';
            current = this.host.registry.get(mac) ?? merged;
            const linkRecord = current.linkAp ? current.entries.get(current.linkAp) : record;
            const next = linkRecord?.nextcheckin ?? record?.nextcheckin;
            content.expectedAt = next && next > 0 && next < NEVER_TIMESTAMP ? next * 1000 : undefined;
            const drawingMode = current.settings.contentMode;
            const changedMeanwhile =
                drawingMode !== undefined &&
                drawingMode !== CONTENT_MODE_JSON_TEMPLATE &&
                drawingMode !== CONTENT_MODE_EXTERNAL_IMAGE;
            await this.writeResultStates(mac, prepared);
            await this.host.setState(`tags.${mac}.content.source`, changedMeanwhile ? 'ap' : 'layout', true);
            if (changedMeanwhile) {
                this.host.log.warn(
                    `Tag ${mac}: content mode changed to ${drawingMode} on the AP during the upload, switching content source to "ap"`,
                );
            }
            await this.host.setState(`tags.${mac}.content.state`, content.state, true);
            await this.host.setState(`tags.${mac}.content.lastSent`, this.now(), true);
            if (shown) {
                await this.host.setState(`tags.${mac}.content.lastShown`, this.now(), true);
            }
            await this.host.setState(`tags.${mac}.content.sendsToday`, content.sendsToday, true);
            await this.putState(`tags.${mac}.content.expectedAt`, content.expectedAt ?? null);
            await this.host.setState(
                `tags.${mac}.content.lastError`,
                record ? '' : `sent, but AP ${target} could not be read back`,
                true,
            );
            const expectedMode = prepared.path === 'image' ? CONTENT_MODE_EXTERNAL_IMAGE : CONTENT_MODE_JSON_TEMPLATE;
            if (record && record.contentMode !== expectedMode) {
                this.host.log.warn(
                    `Tag ${mac}: AP ${target} reports content mode ${record.contentMode} after the upload`,
                );
            }
            const what =
                prepared.path === 'image'
                    ? `image sent to AP ${target} (${prepared.jpeg?.length ?? 0} bytes JPEG)`
                    : `layout sent to AP ${target} (${prepared.result.bytes} bytes, ${prepared.result.elements} elements)`;
            this.host.log.info(
                `Tag ${mac}: ${what}${retrigger ? ' as re-trigger' : ''}${resend ? ' as re-send' : ''}, content mode ${record?.contentMode ?? '?'}`,
            );
        } finally {
            if (this.finishing.get(mac) === check) {
                this.finishing.delete(mac);
            }
        }
        if (shown) {
            await this.notices()?.contentEvent(mac, 'shown', prepared.notice);
        }
        const ownCheck = content.drawCheck === check;
        if (ownCheck && !shown && this.takeCompleted(content)) {
            await this.markShown(mac);
            shown = true;
        }
        const sameWhileSending = ownCheck ? content.sameImageWhileSending : undefined;
        if (ownCheck) {
            content.sameImageWhileSending = undefined;
            if (shown) {
                content.drawCheck = undefined;
            } else if (sameWhileSending) {
                await this.keptOldImage(mac, sameWhileSending);
            }
        }
        if (content.drawCheck === check && check.refreshLostFrom) {
            await this.checkRefreshLost(mac, check.refreshLostFrom.apKey, check, check.refreshLostFrom.updatingAt);
        }
        if (content.queued) {
            await this.sendQueued(this.host.registry.get(mac) ?? current);
        }
        return {
            ...this.describe(prepared),
            ok: true,
            ap: target,
            contentMode: record?.contentMode,
            expectedAt: content.expectedAt,
        };
    }

    /**
     * The firmware compares the drawn image with the one the tag shows and drops an equal one without a transfer, at
     * some point after the upload answer. "refresh" clears the stored hash, so the tag fetches the content again. On the
     * image way only with `/current/<MAC>.raw`: with a websocket client and `stopsleep` 1 (default) the AP draws the
     * upload at once, which uses it up (firmware 3.01, `contentmanager.cpp:85`, `takePendingUpload`); a later draw needs
     * that file, otherwise the AP reports "Not found" and the image would be uploaded again.
     *
     * @param mac - tag MAC
     * @param target - AP that got the upload
     * @param client - client of this AP
     */
    private async refreshUnchanged(mac: string, target: string, client: ApClient): Promise<void> {
        this.host.log.info(
            `Tag ${mac}: content unchanged, sending "refresh" to AP ${target} so that the tag draws it again`,
        );
        try {
            await client.tagCmd(mac, 'refresh');
        } catch (error) {
            this.host.log.warn(`Tag ${mac}: "refresh" failed: ${(error as Error).message}`);
        }
    }

    /**
     * Rotation an upload to `target` is drawn with. Another AP than the drawing one gets the rotation of the drawing AP
     * along (`given`), because the APs do not pass it on.
     *
     * @param merged - tag
     * @param target - AP that gets the upload
     */
    private rotationFor(merged: MergedTag, target: string): { rotate: number; given?: number } {
        const own = Number(merged.entries.get(target)?.rotate ?? 0);
        const drawing = merged.drawingAp;
        const wanted = drawing && drawing !== target ? merged.entries.get(drawing)?.rotate : undefined;
        return wanted === undefined || Number(wanted) === own
            ? { rotate: own }
            : { rotate: Number(wanted), given: Number(wanted) };
    }

    /**
     * Writes rotation, look-up table and inversion of the drawing AP to the AP that draws from now on, because the APs
     * do not pass them on and `/jsonupload` does not know them. Content mode 12 ("drawn by another AP") goes along, so
     * that this AP does not draw an old content of its own first. The AP answers 200 also when it stored nothing, so the
     * values are read back; without them nothing is uploaded and the previous AP goes on drawing. An upload during the
     * run of the content runner would be lost, therefore it waits for the end of that run (`nextupdate` far ahead). The
     * runner leaves a tag alone until shortly before its check-in; then there is nothing to wait for.
     *
     * @param merged - tag
     * @param target - AP that gets the upload
     * @param client - client of this AP
     */
    private async handOverSettings(merged: MergedTag, target: string, client: ApClient): Promise<void> {
        const drawing = merged.drawingAp;
        const source = drawing && drawing !== target ? merged.entries.get(drawing) : undefined;
        if (!source) {
            return;
        }
        const wanted = drawSettings(source);
        const matches = (record: TagRecord | undefined): boolean =>
            !!record && JSON.stringify(drawSettings(record)) === JSON.stringify(wanted);
        if (matches(merged.entries.get(target))) {
            return;
        }
        await client.saveCfg(merged.mac, { contentmode: CONTENT_MODE_REMOTE, ...wanted });
        const deadline = this.now() + HANDOVER_WAIT_MS;
        let record: TagRecord | undefined;
        for (let waited = 0; ; waited += HANDOVER_POLL_MS) {
            record = await client.getTag(merged.mac).catch(() => undefined);
            const settled = matches(record) && Number(record?.nextupdate ?? 0) >= NEVER_TIMESTAMP;
            if (settled || waited >= HANDOVER_WAIT_MS || this.now() >= deadline) {
                break;
            }
            await this.timers.delay(HANDOVER_POLL_MS);
        }
        if (!matches(record)) {
            throw new Error(`AP ${target} did not take over rotation, look-up table and inversion from AP ${drawing}`);
        }
    }

    private takeCompleted(content: TagContent): boolean {
        const completed = content.completedWhileSending === true;
        content.completedWhileSending = false;
        return completed;
    }

    private sleepTimeBlock(client: ApClient): { reason: string; until: number } | undefined {
        const config = client.lastApConfig;
        const from = Number(config?.sleeptime1 ?? 0);
        const to = Number(config?.sleeptime2 ?? 0);
        if (from === to) {
            return undefined;
        }
        const now = new Date(this.now());
        const hour = now.getHours();
        const inside = from < to ? hour >= from && hour < to : hour >= from || hour < to;
        if (!inside) {
            return undefined;
        }
        const end = new Date(now);
        end.setHours(to, 0, 0, 0);
        if (end.getTime() <= now.getTime()) {
            end.setDate(end.getDate() + 1);
            end.setHours(to, 0, 0, 0);
        }
        return {
            reason: `AP ${client.key} does not render between ${from}:00 and ${to}:00 (sleeptime)`,
            until: end.getTime(),
        };
    }

    private limits(): { maxBytes: number; maxElements: number; maxRenderSeconds: number } {
        if (this.noLayoutLimits) {
            return { maxBytes: Infinity, maxElements: Infinity, maxRenderSeconds: Infinity };
        }
        const config = this.host.config;
        return {
            maxBytes: positive(config.maxJsonBytes, DEFAULT_LIMITS.maxBytes),
            maxElements: positive(config.maxJsonElements, DEFAULT_LIMITS.maxElements),
            maxRenderSeconds: positive(config.maxRenderSeconds, DEFAULT_LIMITS.maxRenderSeconds),
        };
    }

    private async prepare(
        merged: MergedTag,
        layout: Layout,
        params: Record<string, unknown>,
        forceImage: boolean,
        history: HistoryData,
        mayGenerate = false,
        collectIssues = true,
    ): Promise<Prepared> {
        const target = this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged);
        const type = await this.host.tagType(merged.measurement.hwType, target);
        const width = type?.width ?? 0;
        const height = type?.height ?? 0;
        if (!(width > 0 && height > 0)) {
            throw new Error(`size of tag type ${merged.measurement.hwType} unknown`);
        }
        const states: Record<string, StateSnapshot | undefined> = {};
        const issues: StateIssues = { missing: [], noValue: [] };
        const ownEvent = new RegExp(`^${this.host.namespace.replace('.', '\\.')}\\.tags\\.[0-9A-F]{16}\\.events\\.`);
        for (const id of collectStateIds(layout)) {
            const state = await this.host.getForeignStateAsync(id);
            states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
            const never = ownEvent.test(id);
            if (collectIssues && !never && (state?.val === null || state?.val === undefined)) {
                const known = state ? true : await this.host.getForeignObjectAsync?.(id);
                (known === null ? issues.missing : issues.noValue).push(id);
            }
        }
        for (const secret of [
            ...qrPasswords(layout.elements),
            ...secretStateIds(layout.elements).map(id => states[id]?.val),
        ]) {
            this.noteSecret(secret);
        }
        const turned = isTurnedLayout(layout, width, height);
        const output = await this.renderFor({
            layout,
            params,
            states,
            forceImage,
            width: turned ? height : width,
            height: turned ? width : height,
            turned,
            palette: paletteOf(type),
            bpp: Number(type?.bpp ?? 0) || undefined,
            target,
            apKeys: [...merged.entries.keys()],
            previous: this.previous.get(merged.mac),
            history,
            checkFiles: true,
            ai: { states: publicStates(states, layout.elements), mayGenerate },
            aiScope: merged.mac,
        });
        const codes = output.prepared.result.qr ?? [];
        if (codes.some(code => code.kind === 'wifi')) {
            output.prepared.secret = true;
            output.prepared.areas = wifiAreas(codes, turned ? height : width, turned ? width : height, turned);
            this.hashSecret ??= (await this.host.privateFiles?.hashKey()) ?? randomBytes(32);
        }
        output.prepared.qrReasons = codes.flatMap(code => code.reason ?? []);
        return collectIssues ? { ...output.prepared, stateIssues: issues } : output.prepared;
    }

    /**
     * States of the layout without object or value (only with content source "layout"): part of `content.warning`, a
     * warning per tag and state once per run, an info once when a warned state has a value again.
     *
     * @param merged - tag
     * @param issues - states without object or value at this render
     */
    private async noteStateIssues(merged: MergedTag, issues: StateIssues | undefined): Promise<void> {
        const mac = merged.mac;
        const layoutSource = (await this.host.getStateAsync(`tags.${mac}.content.source`))?.val === 'layout';
        const current = layoutSource && issues ? issues : { missing: [], noValue: [] };
        const label = merged.alias ? `${merged.alias} (${mac})` : mac;
        const warned = this.stateWarned.get(mac) ?? new Map<string, 'open' | 'resolved'>();
        this.stateWarned.set(mac, warned);
        const now = new Set([...current.missing, ...current.noValue]);
        for (const [id, text] of [
            ...current.missing.map(id => [id, 'does not exist'] as const),
            ...current.noValue.map(id => [id, 'has no value yet'] as const),
        ]) {
            if (!warned.has(id)) {
                this.host.log.warn(`Tag ${label}: state ${id} ${text}`);
            }
            if (warned.get(id) !== 'resolved') {
                warned.set(id, 'open');
            }
        }
        for (const [id, mark] of warned) {
            if (mark === 'open' && !now.has(id)) {
                warned.set(id, 'resolved');
                this.host.log.info(`Tag ${label}: state ${id} now has a value`);
            }
        }
        await this.setWarningPart(mac, 'states', stateWarningText(current));
    }

    private async noteQrReasons(merged: MergedTag, reasons: readonly string[]): Promise<void> {
        const mac = merged.mac;
        const layoutSource = (await this.host.getStateAsync(`tags.${mac}.content.source`))?.val === 'layout';
        const text = layoutSource ? qrWarningText(reasons) : '';
        if (text && this.qrWarned.get(mac) !== text) {
            const label = merged.alias ? `${merged.alias} (${mac})` : mac;
            this.host.log.warn(`Tag ${label}: QR code: ${text.slice('qr: '.length)}`);
        }
        this.qrWarned.set(mac, text);
        await this.setWarningPart(mac, 'qr', text);
    }

    private noteSecret(value: unknown): void {
        const text = typeof value === 'number' ? String(value) : value;
        if (typeof text !== 'string' || text.length < MIN_SECRET_LENGTH || isPasswordPlaceholder(text)) {
            return;
        }
        this.secrets.delete(text);
        this.secrets.add(text);
        if (this.secrets.size > MAX_SECRETS) {
            this.secrets.delete([...this.secrets][0]);
        }
    }

    /** Passwords of Wi-Fi codes seen in this run, so that error reports can leave them out. */
    public knownSecrets(): string[] {
        return [...this.secrets];
    }

    private keyOf(prepared: Prepared): string {
        return prepared.secret && this.hashSecret
            ? `hmac:${createHmac('sha256', this.hashSecret).update(prepared.key).digest('hex')}`
            : hashKey(prepared.key);
    }

    private codesPossible(content: TagContent): boolean {
        return content.keyFound !== true || content.codeSent === true;
    }

    private async rememberAreas(mac: string, areas: readonly QrArea[]): Promise<boolean> {
        const content = await this.loadedContent(mac);
        try {
            if (!this.areas) {
                return false;
            }
            await this.areas.remember(mac, areas, this.codesPossible(content));
            content.codeSent = true;
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Copy of an image read from an AP with every Wi-Fi code covered. The image itself decides: an AP may keep an old
     * one for long. Without the remembered places the whole image is searched, but only for contents of the adapter.
     *
     * @param mac - tag MAC
     * @param image - image as sent (not turned back for a tag mounted turned)
     */
    public async coverCodes(mac: string, image: DecodedImage): Promise<DecodedImage> {
        const known = await this.areas?.load(mac);
        const boxes = codesAt(image, known?.areas ?? []);
        const mode = this.host.registry.get(mac)?.settings.contentMode;
        const own = mode === undefined || OWN_CONTENT_MODES.includes(mode);
        const search = known ? known.search === true : this.codesPossible(await this.loadedContent(mac));
        const turned = await this.showsTurned(mac);
        const covered = boxes.length > 0 ? coverBoxes(image, boxes, turned) : image;
        const more = own && search ? findCodes(covered) : [];
        return more.length > 0 ? coverBoxes(covered, more, turned) : covered;
    }

    /**
     * Whether a layout has a secret parameter or the password of a code; true also when it cannot be read.
     *
     * @param input - layout, JSON text or layout id
     */
    public async hasSecrets(input: unknown): Promise<boolean> {
        try {
            const layout = await this.loadLayout(input);
            return secretParamKeys(layout).length > 0 || qrPasswords(layout.elements).length > 0;
        } catch {
            return true;
        }
    }

    /**
     * `checkQr`: how readable the QR codes of a layout are with the values of a tag, without anything of their content.
     *
     * @param input - layout, parameter values and tag
     * @param input.layout - layout, JSON text or layout id
     * @param input.params - parameter values
     * @param input.mac - tag that shows the layout
     * @throws {ParamError} when other parameters are missing or invalid
     */
    public async checkCodes(input: {
        layout: unknown;
        params?: Record<string, unknown>;
        mac?: string;
    }): Promise<QrCheck[]> {
        const layout = await this.instantiate(await this.loadLayout(input.layout), input.params ?? {});
        const { width, height } = await this.targetOf({
            layout,
            mac: input.mac,
            size: typeof layout.size === 'object' ? layout.size : undefined,
        });
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of collectStateIds(layout)) {
            const state = await this.host.getForeignStateAsync(id);
            states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
        }
        const palette = { white: [255, 255, 255], black: [0, 0, 0] } satisfies Record<string, Rgb>;
        const { qr } = compileLayout(layout, { width, height, palette, fonts: {}, states });
        return (qr ?? []).map(({ id, kind, size, scale, reason }) => ({
            id,
            kind,
            ...(size !== undefined ? { size, scale } : {}),
            ...(reason ? { reason } : {}),
        }));
    }

    private async assignmentProblem(mac: string): Promise<string | undefined> {
        const assigned = (await this.host.getStateAsync(`tags.${mac}.content.layout`))?.val;
        const text = typeof assigned === 'string' ? assigned.trim() : '';
        if (!text) {
            return 'notice needs an assigned layout to return to';
        }
        if (!isLayoutId(text)) {
            return undefined;
        }
        try {
            await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${text}.json`);
            return undefined;
        } catch {
            return `assigned layout ${text} does not exist`;
        }
    }

    /**
     * Checks the assigned layout of every tag of the registry: part `layoutMissing` of `content.warning` and one
     * warning per tag and missing layout in this run.
     */
    public async checkAssignments(): Promise<void> {
        for (const merged of this.host.registry.tags()) {
            await this.checkAssignment(merged.mac);
        }
    }

    /**
     * Checks the assigned layout of one tag (content source "layout", layout given as id).
     *
     * @param mac - tag MAC
     */
    public async checkAssignment(mac: string): Promise<void> {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return;
        }
        const source = (await this.host.getStateAsync(`tags.${mac}.content.source`))?.val;
        const assigned = (await this.host.getStateAsync(`tags.${mac}.content.layout`))?.val;
        let missing = '';
        if (source === 'layout' && typeof assigned === 'string' && isLayoutId(assigned.trim())) {
            const id = assigned.trim();
            try {
                await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${id}.json`);
            } catch {
                missing = id;
            }
        }
        if (missing && this.layoutWarned.get(mac) !== missing) {
            const label = merged.alias ? `${merged.alias} (${mac})` : mac;
            this.host.log.warn(`Tag ${label}: assigned layout ${missing} does not exist`);
            this.layoutWarned.set(mac, missing);
        }
        if (!missing) {
            this.layoutWarned.delete(mac);
        }
        await this.setWarningPart(mac, 'layout', missing ? layoutWarningText(missing) : '');
    }

    private async setWarningPart(mac: string, part: keyof WarningParts, text: string): Promise<void> {
        const content = this.content(mac);
        if (!content.warningParts) {
            const stored = (await this.host.getStateAsync(`tags.${mac}.content.warning`))?.val;
            content.warningParts = parseContentWarning(typeof stored === 'string' ? stored : '');
            content.warningWritten = contentWarningText(content.warningParts);
        }
        content.warningParts = { ...content.warningParts, [part]: text };
        const value = contentWarningText(content.warningParts);
        if (content.warningWritten !== value) {
            content.warningWritten = value;
            await this.host.setState(`tags.${mac}.content.warning`, value, true);
        }
    }

    /**
     * Renders a layout for the editor preview with the same steps as before sending: parameters filled in from the
     * `param.<key>` test values, history data of charts and trends, fonts from the drawing AP (or the fonts shipped
     * with the adapter), test values instead of states where given, same path rule.
     *
     * @param input - layout, tag (or size), test values (`<state id>` or `param.<key>`), forced image way
     * @param input.layout - layout object
     * @param input.mac - tag whose type, palette and APs are used
     * @param input.size - size when no tag is given
     * @param input.size.w - width in pixels
     * @param input.size.h - height in pixels
     * @param input.values - test values
     * @param input.forceImage - force the image way
     * @throws {ParamError} when parameter values are missing or invalid
     */
    public async preview(input: {
        layout: Layout;
        mac?: string;
        size?: { w: number; h: number };
        values?: Record<string, ioBroker.StateValue>;
        forceImage?: boolean;
    }): Promise<PreviewResult> {
        const { merged, target, type, width, height, turned } = await this.targetOf(input);
        const values = testValuesForPreview(input.values ?? {}, input.layout.params);
        let params = paramsFromTestValues(values, input.layout.params);
        const states: Record<string, StateSnapshot | undefined> = {};
        let layout = await this.instantiateWithExamples(input.layout, params, values);
        const secret = secretStateIds(layout.elements);
        for (const id of collectStateIds(layout).filter(candidate => !secret.includes(candidate))) {
            if (id in values) {
                states[id] = { val: values[id], ts: 0, lc: 0 };
            } else {
                const state = await this.host.getForeignStateAsync(id);
                states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
            }
        }
        const apKeys = merged ? [...merged.entries.keys()] : [...this.host.clients.keys()];
        const history = await this.historyData(layout, this.now(), merged?.mac ?? 'preview');
        params = publicParams(params, layout);
        layout = withExamplePassword(layout);
        const output = await this.renderFor({
            layout,
            params,
            states,
            forceImage: input.forceImage === true,
            width,
            height,
            turned,
            palette: paletteOf(type),
            bpp: Number(type?.bpp ?? 0) || undefined,
            target: target ?? apKeys[0],
            apKeys,
            previous: merged ? this.previous.get(merged.mac) : undefined,
            noThrow: true,
            history,
            aiScope: merged?.mac,
        });
        return {
            width,
            height,
            palette: output.palette,
            bpp: Number(type?.bpp ?? 0) || undefined,
            states,
            params,
            fonts: output.fontSources,
            raster: output.prepared.upright ?? output.prepared.raster,
            result: output.prepared.result,
            path: output.prepared.path,
            jpegBytes: output.prepared.jpeg?.length,
            missingFonts: output.missingFonts,
        };
    }

    /**
     * Bytes of a TrueType font exactly as the renderer uses it: from the AP when it is there, otherwise the copy
     * shipped with the adapter.
     *
     * @param name - font file name
     * @param apKey - AP to read from (the drawing AP of the tag)
     */
    public async fontFile(name: string, apKey?: string): Promise<{ data: Uint8Array; source: string } | undefined> {
        if (apKey && (await this.fontOnAp(apKey, name))) {
            const data = await this.fontBytes(apKey, name);
            if (data) {
                return { data, source: `ap:${apKey}` };
            }
        }
        const shipped = await this.fontBytes(SHIPPED, name);
        return shipped ? { data: shipped, source: 'shipped' } : undefined;
    }

    /**
     * Target description of the editor preview: the same `RenderSetup` the adapter uses before sending, plus where each
     * font comes from and the images of the layout.
     *
     * @param input - layout and tag (or size)
     * @param input.layout - layout
     * @param input.mac - tag
     * @param input.size - size when no tag is given
     * @param input.size.w - width in pixels
     * @param input.size.h - height in pixels
     */
    public async previewSetup(input: {
        layout: Layout;
        mac?: string;
        size?: { w: number; h: number };
    }): Promise<{ setup: RenderSetup; fontSources: Record<string, string>; images: Record<string, RgbImageLike> }> {
        const { merged, target, type, width, height, turned } = await this.targetOf(input);
        const apKeys = merged ? [...merged.entries.keys()] : [...this.host.clients.keys()];
        const loaded = await this.setupFor({
            layout: withAiPaths(input.layout, this.host.namespace),
            width,
            height,
            turned,
            palette: paletteOf(type),
            bpp: Number(type?.bpp ?? 0) || undefined,
            target: target ?? apKeys[0],
            apKeys,
            previous: merged ? this.previous.get(merged.mac) : undefined,
            aiScope: merged?.mac,
        });
        return { setup: loaded.setup, fontSources: loaded.fontSources, images: loaded.images };
    }

    private async targetOf(input: { layout: Layout; mac?: string; size?: { w: number; h: number } }): Promise<{
        merged?: MergedTag;
        target?: string;
        type?: TagType;
        width: number;
        height: number;
        /** The layout is for the tag mounted turned by 90 degrees; `width` and `height` are swapped then. */
        turned: boolean;
    }> {
        const merged = input.mac ? this.host.registry.get(input.mac.toUpperCase()) : undefined;
        const target = merged ? (this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged)) : undefined;
        const type = merged ? await this.host.tagType(merged.measurement.hwType, target) : undefined;
        const width = type?.width ?? input.size?.w ?? 0;
        const height = type?.height ?? input.size?.h ?? 0;
        if (!(width > 0 && height > 0)) {
            throw new Error('size unknown');
        }
        const turned = !!type && isTurnedLayout(input.layout, width, height);
        return {
            merged,
            target,
            type,
            width: turned ? height : width,
            height: turned ? width : height,
            turned,
        };
    }

    private async renderFor(input: {
        layout: Layout;
        params: Record<string, unknown>;
        states: Record<string, StateSnapshot | undefined>;
        forceImage: boolean;
        width: number;
        height: number;
        palette: Record<string, Rgb>;
        bpp?: number;
        target?: string;
        apKeys: string[];
        previous?: Record<string, TrendMemory>;
        noThrow?: boolean;
        history?: HistoryData;
        checkFiles?: boolean;
        ai?: AiRenderContext;
        aiScope?: string;
        turned?: boolean;
    }): Promise<{
        prepared: Prepared;
        palette: Record<string, Rgb>;
        fontSources: Record<string, string>;
        missingFonts: string[];
    }> {
        const loaded = await this.setupFor(input);
        const { compile, raster } = renderWithSetup(input.layout, loaded.setup, {
            renderFonts: loaded.renderFonts,
            params: input.params,
            states: input.states,
            forceImage: input.forceImage,
            images: loaded.images,
            series: input.history?.series,
            historyValues: input.history?.historyValues,
            now: input.history?.now ?? this.now(),
        });
        const { names, renderFonts, fontSources } = loaded;
        const engine = loaded.setup.textEngine;
        const missingFonts = [...names].filter(name =>
            compile.path === 'image'
                ? !renderFonts[name] || !!renderFonts[name].vlwFont
                : !renderFonts[name] && name.toLowerCase().endsWith('.ttf'),
        );
        if (compile.path === 'json') {
            return {
                prepared: {
                    path: 'json',
                    key: `json:${compile.json}`,
                    json: compile.json,
                    raster,
                    result: compile,
                    engine,
                },
                palette: input.palette,
                fontSources,
                missingFonts,
            };
        }
        if (missingFonts.length > 0 && !input.noThrow) {
            throw new Error(
                `the layout needs the image way, but font(s) ${missingFonts.join(', ')} are not available as TrueType (AP ${input.target ?? '?'} or shipped); VLW fonts cannot be drawn as image`,
            );
        }
        const sent = input.turned ? turnRaster(raster) : raster;
        return {
            prepared: {
                path: 'image',
                key: `image:${createHash('sha1').update(sent.indices).digest('hex')}`,
                json: compile.json,
                jpeg: encodeJpeg(sent),
                raster: sent,
                ...(input.turned ? { upright: raster } : {}),
                result: compile,
                engine,
            },
            palette: input.palette,
            fontSources,
            missingFonts,
        };
    }

    /**
     * Target description, fonts and images of a render, as the editor needs them to render the same raster itself.
     *
     * @param input - layout, size, palette, drawing AP and the APs of the tag
     * @param input.layout - layout
     * @param input.width - width in pixels
     * @param input.height - height in pixels
     * @param input.palette - palette of the tag type
     * @param input.bpp - bits per pixel of the tag type
     * @param input.target - drawing AP
     * @param input.apKeys - APs that may draw the tag
     * @param input.previous - trend values of the last send
     * @param input.checkFiles - before a send: compare the pixel VLW files on the APs (`/check_file`) instead of only
     *   looking at their font lists
     * @param input.ai - states and permissions of a send for AI pictures; without it they show their stored picture
     * @param input.aiScope - tag MAC: AI pictures remember their shown picture per tag
     * @param input.params - parameter values for the `visibleIf` conditions of AI pictures
     * @param input.turned - layout for the tag mounted turned by 90 degrees; `width` and `height` are its own size
     */
    public async setupFor(input: {
        layout: Layout;
        width: number;
        height: number;
        palette: Record<string, Rgb>;
        bpp?: number;
        target?: string;
        apKeys: string[];
        previous?: Record<string, TrendMemory>;
        checkFiles?: boolean;
        ai?: AiRenderContext;
        aiScope?: string;
        params?: Record<string, unknown>;
        turned?: boolean;
    }): Promise<{
        setup: RenderSetup;
        names: Set<string>;
        renderFonts: Record<string, RenderFont>;
        fontSources: Record<string, string>;
        images: Record<string, RgbImageLike>;
    }> {
        const onAll: RenderSetup['onAll'] = {};
        const renderFonts: Record<string, RenderFont> = {};
        const fontSources: Record<string, string> = {};
        const names = layoutFontNames(input.layout);
        const pixelSizes = pixelFontSizes(input.layout.elements);
        const pixelFiles = new Set<string>();
        for (const name of Object.keys(pixelSizes)) {
            const font = await this.pixelRenderFont(name);
            if (!font) {
                continue;
            }
            renderFonts[name] = font;
            const used = new Set<number>();
            for (const size of pixelSizes[name]) {
                const strike = font.metrics.pixel?.strike(size);
                if (strike) {
                    used.add(strike.size);
                    const file = pixelVlwFileName(name, strike.size);
                    if (file) {
                        pixelFiles.add(file);
                    }
                } else {
                    names.add(font.metrics.pixel!.fallback);
                }
            }
            fontSources[name] = `pixel:${[...used].sort((a, b) => a - b).join(',')}`;
        }
        for (const name of names) {
            if (renderFonts[name]?.pixelFont) {
                continue;
            }
            const ttf = name.toLowerCase().endsWith('.ttf');
            if (await this.fontOnAll(input.apKeys, name)) {
                onAll[name] = ttf ? 'ttf' : 'vlw';
            }
            if (ttf) {
                const file = await this.fontFile(name, input.target);
                if (file) {
                    renderFonts[name] = await this.renderFont(file.source, name, file.data);
                    fontSources[name] = file.source;
                }
            } else if (onAll[name] === 'vlw' && input.target && (!name.includes('.') || isVlwFontName(name))) {
                const font = await this.vlwRenderFont(input.target, name);
                if (font) {
                    renderFonts[name] = font;
                    fontSources[name] = `ap:${input.target}`;
                }
            }
        }
        const { engine, notes } = await this.engineFor(input.target, input.apKeys);
        const pixelJson =
            pixelFiles.size > 0 && this.host.pixelVlw && this.host.firmwareVersionOf
                ? await this.pixelJsonFor(
                      this.host.pixelVlw,
                      this.host.firmwareVersionOf.bind(this.host),
                      [...pixelFiles].sort(),
                      input.apKeys,
                      input.checkFiles === true,
                  )
                : undefined;
        return {
            setup: {
                width: input.width,
                height: input.height,
                palette: input.palette,
                bpp: input.bpp,
                onAll,
                limits: this.limits(),
                sharpTextBelowPx: this.sharpTextBelowPx(),
                previous: input.previous,
                textEngine: engine,
                ...(notes.length > 0 ? { notes } : {}),
                ...(pixelJson ? { pixelJson } : {}),
                ...(input.turned ? { turned: true } : {}),
                ...(this.host.textLanguage ? { language: await this.host.textLanguage() } : {}),
            },
            names,
            renderFonts,
            fontSources,
            images: await this.layoutImages(input.layout, input.palette, input.ai, input.aiScope, input.params),
        };
    }

    /**
     * Which pixel VLW files a layout can use on the JSON way: the firmware of every AP of the tag reads `.vlw.gz`, the
     * file lies on every AP (font list; before a send also its content, `/check_file`), no `.vlw` of the same name lies
     * beside it (the firmware would take that one).
     *
     * @param pixel - pixel VLW files of the adapter
     * @param firmwareVersionOf - firmware version of an AP
     * @param files - file names the layout needs, e.g. `BarlowPx1-SB-16.vlw.gz`
     * @param apKeys - APs that may draw the tag
     * @param checkFiles - compare the content on the APs
     */
    private async pixelJsonFor(
        pixel: PixelVlwFiles,
        firmwareVersionOf: (apKey: string) => Promise<string | undefined>,
        files: string[],
        apKeys: string[],
        checkFiles: boolean,
    ): Promise<PixelJsonContext> {
        if (apKeys.length === 0) {
            return { available: [], blocked: 'no AP for the tag' };
        }
        for (const apKey of apKeys) {
            const blocked = vlwGzBlocked(await firmwareVersionOf(apKey), apKey);
            if (blocked) {
                return { available: [], blocked };
            }
        }
        const available: string[] = [];
        const reasons: Record<string, string> = {};
        const missing: Record<string, string[]> = {};
        for (const file of files) {
            const base = file.slice(0, -'.vlw.gz'.length);
            if (!parsePixelVlwFileName(file) || !(await pixel.source(file))) {
                reasons[base] = `${file} could not be built`;
                continue;
            }
            for (const apKey of apKeys) {
                const reason = await this.pixelFileReason(pixel, apKey, file, checkFiles);
                if (reason) {
                    reasons[base] ??= reason;
                    if (reason.startsWith(`${file} missing`)) {
                        (missing[file] ??= []).push(apKey);
                    }
                }
            }
            if (!reasons[base]) {
                available.push(base);
            }
        }
        return {
            available,
            ...(Object.keys(reasons).length > 0 ? { reasons } : {}),
            ...(Object.keys(missing).length > 0 ? { missing } : {}),
        };
    }

    private async pixelFileReason(
        pixel: PixelVlwFiles,
        apKey: string,
        file: string,
        checkFiles: boolean,
    ): Promise<string | undefined> {
        const base = file.slice(0, -'.gz'.length);
        if (await this.fontOnAp(apKey, base)) {
            return `${base} lies beside ${file} on AP ${apKey}`;
        }
        if (!checkFiles) {
            return (await this.fontOnAp(apKey, file)) ? undefined : `${file} missing on AP ${apKey}`;
        }
        const client = this.host.clients.get(apKey);
        if (!client) {
            return `AP ${apKey} not connected`;
        }
        try {
            const found = await pixel.check(apKey, client, file);
            return found === 'same'
                ? undefined
                : found === 'missing'
                  ? `${file} missing on AP ${apKey}`
                  : `${file} differs on AP ${apKey}`;
        } catch (error) {
            return `${file} could not be checked on AP ${apKey}: ${(error as Error).message}`;
        }
    }

    private async engineFor(
        target: string | undefined,
        apKeys: string[],
    ): Promise<{ engine: TextEngine | undefined; notes: string[] }> {
        if (!this.host.textEngineOf) {
            return { engine: undefined, notes: [] };
        }
        const choice = await this.host.textEngineOf(target);
        const notes = choice.note ? [choice.note] : [];
        for (const apKey of apKeys) {
            if (apKey !== target && (await this.host.textEngineOf(apKey)).engine !== choice.engine) {
                notes.push(`the APs of the tag set text differently (firmware), preview as AP ${target ?? '?'}`);
                break;
            }
        }
        return { engine: choice.engine, notes };
    }

    /**
     * Unpacked bytes of a VLW font on an AP (`<name>.vlw`, else `<name>.vlw.gz`, as the firmware looks for it).
     *
     * @param name - font name as used in layouts, with or without `.vlw`
     * @param apKey - AP to read from
     */
    public async vlwFile(name: string, apKey: string | undefined): Promise<Uint8Array | undefined> {
        if (!apKey) {
            return undefined;
        }
        const base = isVlwFontName(name) ? name.slice(0, -4) : name;
        for (const file of [`${base}.vlw`, `${base}.vlw.gz`]) {
            if (await this.fontOnAp(apKey, file)) {
                const data = await this.fontBytes(apKey, file);
                try {
                    return data ? unpackVlwFile(data) : undefined;
                } catch (error) {
                    errors.report('decode', error, 'all');
                    this.host.log.warn(`VLW font ${file} from AP ${apKey} not readable: ${(error as Error).message}`);
                    return undefined;
                }
            }
        }
        return undefined;
    }

    private async vlwRenderFont(apKey: string, name: string): Promise<RenderFont | undefined> {
        const data = await this.vlwFile(name, apKey);
        if (!data) {
            return undefined;
        }
        try {
            return vlwRenderFont(name, parseVlw(data));
        } catch (error) {
            errors.report('decode', error, 'all');
            this.host.log.warn(`VLW font ${name} from AP ${apKey} not readable: ${(error as Error).message}`);
            return undefined;
        }
    }

    private sharpTextBelowPx(): number {
        const raw = (this.host.config as { sharpTextBelowPx?: unknown }).sharpTextBelowPx;
        const value = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
        return Number.isFinite(value) && value >= 0 ? value : DEFAULT_SHARP_TEXT_BELOW_PX;
    }

    private async layoutImages(
        layout: Layout,
        palette: Record<string, Rgb>,
        ai?: AiRenderContext,
        scope?: string,
        params: Record<string, unknown> = {},
    ): Promise<Record<string, RgbImageLike>> {
        const images: Record<string, RgbImageLike> = {};
        const visible = ai ? visibleImageKeys(layout, ai.states, params) : undefined;
        for (const element of flatElements(layout.elements)) {
            if (element.type !== 'image' || element.qr) {
                continue;
            }
            const key = `${element.adapter}/${element.path}`;
            if (images[key]) {
                continue;
            }
            if (element.ai && this.ai) {
                try {
                    const answer = await this.ai.imageFor({
                        element,
                        palette,
                        states: ai?.states,
                        mayGenerate: ai?.mayGenerate === true && visible?.has(key) === true,
                        writeFile: ai !== undefined,
                        scope,
                    });
                    if (answer.image) {
                        images[key] = answer.image;
                    }
                } catch (error) {
                    errors.report('render', error);
                    this.host.log.debug(`AI picture ${key} not available: ${(error as Error).message}`);
                }
                continue;
            }
            if (!String(element.path ?? '').trim()) {
                continue;
            }
            if (!IMAGE_ADAPTER.test(element.adapter) || !IMAGE_PATH.test(element.path) || element.path.includes('..')) {
                this.host.log.warn(`Image ${key} not allowed (only own files, 0_userdata.0 and vis projects)`);
                continue;
            }
            try {
                const file = await this.host.readFileAsync(element.adapter, element.path);
                const data = Buffer.isBuffer(file.file) ? file.file : Buffer.from(file.file, 'binary');
                if (data.length > MAX_IMAGE_BYTES) {
                    throw new Error(`file has ${data.length} bytes, at most ${MAX_IMAGE_BYTES}`);
                }
                images[key] = decodeImage(data, MAX_IMAGE_SIDE);
            } catch (error) {
                this.host.log.debug(`Image ${key} not readable: ${(error as Error).message}`);
            }
        }
        return images;
    }

    private async writePreview(mac: string, raster: Raster, codes: QrReport[] | undefined): Promise<void> {
        try {
            const image = { width: raster.width, height: raster.height, rgb: rasterToRgb(raster) };
            const boxes = areaBoxes(wifiAreas(codes, raster.width, raster.height, false));
            const file = `${mac}.png`;
            await this.host.writeFileAsync(
                `${this.host.namespace}.previews`,
                file,
                encodePng(coverBoxes(image, boxes, false)),
            );
            await this.host.setState(`tags.${mac}.preview.url`, `/files/${this.host.namespace}.previews/${file}`, true);
        } catch (error) {
            this.host.log.debug(`Tag ${mac}: own preview not stored: ${(error as Error).message}`);
        }
    }

    private async fontOnAp(apKey: string, name: string): Promise<boolean> {
        const state = await this.host.getStateAsync(`aps.${apKey}.info.fonts`);
        if (typeof state?.val !== 'string') {
            return false;
        }
        return (JSON.parse(state.val) as { name: string }[]).some(entry => entry.name === name);
    }

    private async fontOnAll(apKeys: string[], name: string): Promise<boolean> {
        const file = name.includes('.') ? name : `${name}.vlw`;
        if (apKeys.length === 0) {
            return false;
        }
        for (const apKey of apKeys) {
            const present =
                (await this.fontOnAp(apKey, file)) ||
                (isVlwFontName(file) && (await this.fontOnAp(apKey, `${file}.gz`)));
            if (!present) {
                return false;
            }
        }
        return true;
    }

    private fontBytes(source: string, name: string): Promise<Uint8Array | undefined> {
        const key = `${source}|${name}`;
        let cached = this.fontData.get(key);
        if (!cached) {
            cached = (async () => {
                try {
                    if (source === SHIPPED) {
                        return await readShippedFont(name);
                    }
                    const client = this.host.clients.get(source);
                    return client ? new Uint8Array(await client.getFile(`/fonts/${name}`)) : undefined;
                } catch (error) {
                    if (source !== SHIPPED) {
                        this.host.log.warn(`Font ${name} from AP ${source} not readable: ${(error as Error).message}`);
                    }
                    this.fontData.delete(key);
                    return undefined;
                }
            })();
            this.fontData.set(key, cached);
        }
        return cached;
    }

    /**
     * Uncompressed bytes of a shipped pixel font, optionally only some sizes (for the editor).
     *
     * @param name - pixel font name
     * @param sizes - sizes to keep; all when omitted
     */
    public async pixelFontData(name: string, sizes?: number[]): Promise<Uint8Array | undefined> {
        const font = await this.pixelRenderFont(name);
        const raw = font ? await this.pixelData.get(name) : undefined;
        if (!raw) {
            return undefined;
        }
        return sizes ? subsetPixelFontData(raw, sizes) : raw;
    }

    private pixelRenderFont(name: string): Promise<RenderFont | undefined> {
        let cached = this.pixelFonts.get(name);
        if (!cached) {
            const data = readShippedPixelFont(name).catch((error: Error) => {
                errors.report('package', error, 'all');
                this.host.log.warn(`Pixel font ${name} not readable: ${error.message}`);
                return undefined;
            });
            this.pixelData.set(name, data);
            cached = data.then(raw => (raw ? pixelRenderFont(parsePixelFont(raw)) : undefined));
            this.pixelFonts.set(name, cached);
        }
        return cached;
    }

    private async renderFont(source: string, name: string, data: Uint8Array): Promise<RenderFont> {
        const key = `${source.replace(/^ap:/, '')}|${name}`;
        let cached = this.fonts.get(key);
        if (!cached) {
            cached = Promise.resolve(loadFont(name, data));
            this.fonts.set(key, cached);
        }
        return (await cached)!;
    }

    /**
     * Element, palette and state values of an AI picture for the editor and scripts (`aiPrompt`, `aiGenerate`): the
     * layout (stored id, JSON or object, also an unsaved draft) is filled with its test parameters and `param.<key>`
     * of `values`; states come from `values` or are read live. Without a tag the palette is black, white and red.
     *
     * @param input - layout, element id, tag and test values
     * @param input.layout - layout id, JSON text or object
     * @param input.element - id of the AI picture element
     * @param input.mac - tag whose palette is used
     * @param input.values - test values (`<state id>` or `param.<key>`)
     */
    public async aiInput(input: {
        layout: unknown;
        element: unknown;
        mac?: string;
        values?: Record<string, ioBroker.StateValue>;
    }): Promise<{
        element: ImageElement;
        palette: Record<string, Rgb>;
        states: Record<string, StateSnapshot | undefined>;
    }> {
        const raw = await this.loadLayout(input.layout);
        const values = testValuesForPreview(input.values ?? {}, raw.params);
        const params = { ...testParams(raw), ...paramsFromTestValues(values, raw.params) };
        const layout = await this.instantiateWithExamples(raw, params, values);
        const element = flatElements(layout.elements).find(
            (candidate): candidate is ImageElement =>
                candidate.type === 'image' && candidate.ai !== undefined && candidate.id === input.element,
        );
        if (!element?.ai) {
            throw new Error(`no AI picture element "${String(input.element)}" in the layout`);
        }
        let palette: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };
        if (input.mac) {
            const merged = this.host.registry.get(input.mac.toUpperCase());
            if (!merged) {
                throw new Error(`unknown tag ${input.mac}`);
            }
            const target = this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged);
            palette = paletteOf(await this.host.tagType(merged.measurement.hwType, target));
        }
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of aiStateIds(element.ai)) {
            if (id in values) {
                states[id] = { val: values[id], ts: 0, lc: 0 };
            } else {
                const state = await this.host.getForeignStateAsync(id);
                states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
            }
        }
        return { element, palette, states: publicStates(states, layout.elements) };
    }

    /**
     * Reads a layout given as object, JSON text or layout file id.
     *
     * @param input - layout, JSON text or id of a file in `<namespace>.layouts`
     */
    public async loadLayout(input: unknown): Promise<Layout> {
        let layout: unknown = input;
        if (typeof input === 'string') {
            const text = input.trim();
            if (text.startsWith('{')) {
                layout = parseJsonQuiet(text);
            } else if (!isLayoutId(text)) {
                throw new Error('invalid layout id');
            } else {
                const file = await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${text}.json`);
                layout = parseJsonQuiet(file.file.toString());
            }
        }
        if (!layout || typeof layout !== 'object' || !Array.isArray((layout as Layout).elements)) {
            throw new Error('layout must be an object with "elements"');
        }
        return layout as Layout;
    }

    private async writeResultStates(mac: string, prepared: Prepared): Promise<void> {
        await this.host.setState(`tags.${mac}.content.path`, prepared.path, true);
        await this.host.setState(
            `tags.${mac}.content.bytes`,
            prepared.path === 'image' ? (prepared.jpeg?.length ?? 0) : prepared.result.bytes,
            true,
        );
        await this.host.setState(`tags.${mac}.content.elements`, prepared.result.elements, true);
        await this.host.setState(`tags.${mac}.content.renderEstimate`, prepared.result.renderEstimate, true);
    }

    private async fail(mac: string, error: string): Promise<RenderAnswer> {
        this.content(mac).state = 'error';
        await this.host.setState(`tags.${mac}.content.state`, 'error', true);
        await this.host.setState(`tags.${mac}.content.lastError`, error, true);
        this.host.log.warn(`Tag ${mac}: ${error}`);
        return { ok: false, error };
    }

    private async loadedContent(mac: string): Promise<TagContent> {
        const content = this.content(mac);
        if (!content.keyLoaded) {
            content.keyLoaded = true;
            await this.loadKey(mac, content);
        }
        if (!content.counterLoaded) {
            content.counterLoaded = true;
            const state = await this.host.getStateAsync(`tags.${mac}.content.sendsToday`);
            if (state && typeof state.val === 'number' && dayKey(new Date(state.ts)) === content.day) {
                content.sendsToday = Math.max(content.sendsToday, state.val);
            }
            const auto = await this.host.getStateAsync(`tags.${mac}.content.sendsTodayAuto`);
            if (auto && typeof auto.val === 'number' && dayKey(new Date(auto.ts)) === content.day) {
                content.autoToday = Math.min(content.sendsToday, Math.max(content.autoToday, auto.val));
            }
            const press = await this.host.getStateAsync(`tags.${mac}.content.sendsTodayPress`);
            if (press && typeof press.val === 'number' && dayKey(new Date(press.ts)) === content.day) {
                content.pressToday = Math.max(content.pressToday, press.val);
            }
        }
        return content;
    }

    private async countSend(
        mac: string,
        content: TagContent,
        origin: RenderOrigin,
        limit: number,
        home = false,
    ): Promise<void> {
        if (origin === 'press' && !home && content.sendsToday >= limit) {
            content.pressToday++;
            await this.host.setState(`tags.${mac}.content.sendsTodayPress`, content.pressToday, true);
        }
        content.sendsToday++;
        await this.host.setState(`tags.${mac}.content.sendsToday`, content.sendsToday, true);
        if (origin === 'trigger') {
            content.autoToday++;
        }
        await this.host.setState(`tags.${mac}.content.sendsTodayAuto`, content.autoToday, true);
    }

    private content(mac: string): TagContent {
        let content = this.tags.get(mac);
        if (!content) {
            content = { sendsToday: 0, autoToday: 0, pressToday: 0, day: dayKey(new Date(this.now())), resends: 0 };
            this.tags.set(mac, content);
        }
        return content;
    }
}

function drawSettings(record: TagRecord): { rotate: number; lut: number; invert: number } {
    return { rotate: Number(record.rotate ?? 0), lut: Number(record.lut ?? 0), invert: Number(record.invert ?? 0) };
}

function configuredFile(modecfgjson: string | undefined): string | undefined {
    if (!modecfgjson) {
        return undefined;
    }
    try {
        const file = (JSON.parse(modecfgjson) as { filename?: unknown }).filename;
        return typeof file === 'string' ? (file.startsWith('/') ? file : `/${file}`) : undefined;
    } catch {
        return undefined;
    }
}

function positive(value: unknown, fallback: number): number {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
}

function hashKey(key: string): string {
    return createHash('sha1').update(key).digest('hex');
}

function dayKey(date: Date): string {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function hasAiImage(layout: Layout): boolean {
    return flatElements(layout.elements).some(element => element.type === 'image' && element.ai !== undefined);
}

/**
 * Keys (`<adapter>/<path>`) of the image elements a send shows: elements hidden by their own `visibleIf` or by a group
 * are left out, so a hidden AI picture never asks for a new picture.
 *
 * @param layout - instantiated layout
 * @param states - state values of the send
 * @param params - parameter values (defaults of the layout added)
 */
function visibleImageKeys(
    layout: Layout,
    states: Record<string, StateSnapshot | undefined>,
    params: Record<string, unknown>,
): Set<string> {
    const defaults: Record<string, unknown> = {};
    for (const param of layout.params ?? []) {
        if (param.default !== undefined) {
            defaults[param.key] = param.default;
        }
    }
    const keys = new Set<string>();
    for (const entry of resolveElements(layout.elements, { states, params: { ...defaults, ...params } })) {
        for (const leaf of entry.leaves) {
            if (leaf.element.type === 'image') {
                keys.add(`${leaf.element.adapter}/${leaf.element.path}`);
            }
        }
    }
    return keys;
}

function pressDropped(answer: RenderAnswer): boolean {
    if (answer.queued) {
        return false;
    }
    return (
        !answer.ok || (answer.skipped !== undefined && answer.skipped !== 'unchanged' && answer.skipped !== 'apSleep')
    );
}

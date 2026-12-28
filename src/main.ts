import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import * as utils from '@iobroker/adapter-core';
import { parseApEntries, type ApEntry } from './lib/ap/ap-config';
import { ApClient, TAG_COMMANDS, WriteBlockedError, type TagCommand } from './lib/ap/ap-client';
import { HttpStatusError } from './lib/ap/http';
import { checkDevMode, devTriggersEnabled, type DevMode } from './lib/ap/dev-mode';
import { readDevSettings, type DevSettings } from './lib/ap/dev-settings';
import { discoverByUdp, discoveryAnswer, fromApItem, mergeDiscovered, type DiscoveredAp } from './lib/ap/discovery';
import { FirmwareRegistry, textEngineForVersion, type EngineChoice } from './lib/ap/firmware';
import {
    DEFAULT_REPO,
    FirmwareHints,
    githubReader,
    githubTestBases,
    radioJsonPath,
    type HintAp,
    type HintTag,
} from './lib/ap/firmware-hints';
import { HealthService, type HealthEnd } from './lib/ap/health-service';
import {
    CONTENT_MODE_EXTERNAL_IMAGE,
    CONTENT_MODE_JSON_TEMPLATE,
    NEVER_TIMESTAMP,
    isDrawingContentMode,
    type ApConfig,
    type ApItem,
    type SysInfo,
    type SysStatus,
    type TagRecord,
    type TagType,
} from './lib/ap/types';
import { packageRoot } from './lib/content/render-input';
import { LatestQueue } from './lib/latest-queue';
import { VisImportApi } from './lib/import/vis-api';
import {
    combineGuards,
    createSendGuard,
    createWriteGuard,
    parseSendAllowlist,
    type WriteGuard,
} from './lib/ap/write-guard';
import { chartBucketMs, type Layout } from '../packages/render/src/index';
import { ContentService } from './lib/content/content-service';
import { PixelVlwFiles } from './lib/content/pixel-vlw-files';
import { paramErrorText, resolveTemplate, type SymbolCatalog } from './lib/content/template';
import { HistoryReader } from './lib/history/history-reader';
import { ButtonActions } from './lib/events/button-actions';
import { buttonsJson, parseButtons, type ButtonMessage, type ButtonsConfig } from './lib/events/button-config';
import { ButtonEvents } from './lib/events/button-events';
import { PressImages } from './lib/events/press-images';
import { encodeLedPattern, LED_STOP, parseLedPattern } from './lib/led/led-pattern';
import { LedQueue, type LedAnswer } from './lib/led/led-queue';
import { LedRules } from './lib/led/led-rule';
import { ledRuleJson, parseLedRule, type LedRuleConfig } from './lib/led/led-rule-config';
import { Notifier, type NotifyInstance, type NotifyResult } from './lib/notify/notifier';
import { NOTIFY_FORMATS } from './lib/notify/formats';
import {
    AP_SETTINGS,
    BUTTON_STATES,
    LED_STATES,
    CHANNEL_NAMES,
    apStateDefs,
    buttonStateDefs,
    ledStateDefs,
    tagStateDefs,
    type StateDef,
} from './lib/objects/object-defs';
import {
    UNREACHABLE_OF,
    syncUnreachable,
    writeReachable,
    type ReachabilityHost,
    type ReachableId,
} from './lib/objects/unreachable';
import { PreviewService } from './lib/preview/preview-service';
import { helpAnswer } from './lib/ui/commands';
import { withTagMac, type NamedTag } from './lib/tags/tag-resolve';
import { acknowledgedNotice } from './lib/notice/notice-command';
import { NoticeService } from './lib/notice/notice-service';
import { getTagImage } from './lib/preview/tag-image';
import type { DecodedImage } from './lib/preview/raw-decoder';
import { TagRegistry, availability, batteryPercent, toMs, type MergedTag } from './lib/tags/tag-registry';
import { normalizeTagMac } from './lib/tags/mac';
import { EditorApi, loadSymbolCatalog } from './lib/ui/editor-api';
import { FontApi } from './lib/ui/font-api';
import { ImageApi } from './lib/ui/image-api';
import { LayoutApi } from './lib/ui/layout-api';
import { rotationsFor } from './lib/ui/tag-helpers';
import { UiApi } from './lib/ui/ui-api';
import type { Clock } from './lib/trigger/clock';
import { parseTrigger, pressLimitOf } from './lib/trigger/trigger-config';
import { TriggerScheduler, type SchedulerHost } from './lib/trigger/trigger-scheduler';
import { PageApi } from './lib/pages/page-api';
import { PageService } from './lib/pages/page-service';
import { adapterTimers } from './lib/timers';
import { BUDGET_FILE, ReportBudget } from './lib/report/budget';
import { DEV_TEST_DELAY_MS, devSentryTests, runDevSentryTests } from './lib/report/dev-test';
import { LIBRARY_LANGUAGE_STATE, updateLibraryLanguage } from './lib/library/language-update';
import { libraryLanguage, type LibraryLanguage } from './lib/library/texts';
import { ErrorReporter, adapterRootFinder, errors, type SentryLike } from './lib/report/reporter';
import type { KnownValues } from './lib/report/scrub';
import { AiApi } from './lib/ai/ai-api';
import { MonitorService, monitorSettings, type MonitorCategory } from './lib/monitor/monitor-service';
import { monitorLanguage, monitorText, type BatteryAdvice } from './lib/monitor/monitor-texts';
import type { MonitorLanguage } from './lib/monitor/monitor-text-table';
import { TagLog } from './lib/monitor/tag-log';
import { tagHealth } from './lib/monitor/tag-health';
import { batteryForecast, measureKind } from './lib/monitor/battery-forecast';
import type { SignalState } from './lib/monitor/signal-check';
import { MONITOR_TAG_STATES } from './lib/objects/object-defs';
import { apLabel } from './lib/monitor/ap-label';
import { AiService } from './lib/ai/ai-service';
import { TagFiles } from './lib/storage/tag-files';

const UNLOAD_FLUSH_MS = 1000;
const NO_LED = 'this tag has no LED';

const TAG_FIELD_MAP: Record<string, 'alias' | 'contentmode' | 'modecfgjson' | 'rotate' | 'lut' | 'invert'> = {
    alias: 'alias',
    contentMode: 'contentmode',
    modeConfig: 'modecfgjson',
    rotate: 'rotate',
    lut: 'lut',
    invert: 'invert',
};
const RECORD_FIELD: Record<string, keyof TagRecord> = {
    alias: 'alias',
    contentmode: 'contentMode',
    modecfgjson: 'modecfgjson',
    rotate: 'rotate',
    lut: 'lut',
    invert: 'invert',
};
const CAPABILITY_WAKE_BUTTON = 0x20;
const CAPABILITY_NFC = 0x40;
const TRIGGER_INPUTS = new Set(['layout', 'params', 'trigger', 'source']);
const CMD_MAP: Record<string, TagCommand> = {
    refresh: 'refresh',
    clear: 'clear',
    reboot: 'reboot',
    scan: 'scan',
    deepSleep: 'deepsleep',
};

/**
 * Checks a tag setting before it goes to the AP and converts it to the `/save_cfg` form value.
 *
 * @param field - field in `/save_cfg` notation
 * @param value - value from a state or a message
 */
function validateTagField(field: string, value: ioBroker.StateValue): string | number | { error: string } {
    if (field === 'invert') {
        return value ? 1 : 0;
    }
    if (field === 'alias') {
        const text = typeof value === 'string' ? value : value === null ? '' : String(value);
        return text.length > 64 ? { error: 'alias longer than 64 characters' } : text;
    }
    if (field === 'modecfgjson') {
        const text = typeof value === 'string' ? value : '';
        if (text.trim() !== '' && text !== 'null') {
            try {
                JSON.parse(text);
            } catch {
                return { error: 'content parameters are not valid JSON' };
            }
        }
        return text;
    }
    const number =
        typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    const max = field === 'contentmode' ? 254 : 3;
    if (!Number.isInteger(number) || number < 0 || number > max) {
        return { error: `value must be an integer from 0 to ${max}` };
    }
    return number;
}

class Openepaperlink extends utils.Adapter {
    public readonly clients = new Map<string, ApClient>();
    public readonly registry = new TagRegistry();
    /** Firmware of the APs (`/sysinfo`), source of the text engine; see `FirmwareRegistry`. */
    public readonly firmware = new FirmwareRegistry();
    /** Restarts, crashes, radio state and silence of the tags per AP; see `HealthService`. */
    public health!: HealthService;
    private hints: FirmwareHints | undefined;
    /** Pixel font VLW files for the JSON way, built from the shipped pixel fonts (3.4, 3.8). */
    public readonly pixelVlw = new PixelVlwFiles();
    public guard: WriteGuard = createWriteGuard();
    private sendAllowlist: string[] | undefined = [];
    public content!: ContentService;
    private ai?: AiService;
    private aiApi?: AiApi;
    public scheduler: TriggerScheduler | undefined;
    public pages: PageService | undefined;
    /** Notices of the tags (spec `oepl-blockly-schriften` 3). */
    public notices: NoticeService | undefined;
    private noticeLanguage = 'en';
    private pageApi?: PageApi;
    public devMode: DevMode = { mode: 'off' };
    private readonly ui = new UiApi(this);
    private readonly fonts = new FontApi(this);
    private readonly images = new ImageApi(this);
    private readonly layoutApi = new LayoutApi(this);
    private readonly editorApi = new EditorApi(this);
    private readonly visApi = new VisImportApi(this);
    public previews!: PreviewService;
    private readonly createdTags = new Set<string>();
    private readonly lastAcknowledged = new Map<string, number>();
    private readonly createdOptional = new Map<string, Set<string>>();
    private triggersOn = false;
    private monitor?: MonitorService;
    private tagLog?: TagLog;
    private monitorLang: MonitorLanguage = 'en';
    private readonly tagAdvice = new Map<string, BatteryAdvice>();
    private readonly possibleChanges = new Map<string, number>();
    private readonly tagDevices = new Set<string>();
    private readonly tagSignal = new Map<string, SignalState>();
    private readonly seenVoltages = new Map<string, number[]>();
    private monitorDay = '';
    private monitorHour = -1;
    /** Presses of the tag buttons; `onPress` reports each one. */
    public readonly buttons = new ButtonEvents({
        log: { warn: text => this.log.warn(text), debug: text => this.log.debug(text) },
        getState: async id => (await this.getStateAsync(id))?.val,
        setState: (id, value) => this.writeOwnState(id, value, true),
        ensureStates: (mac, ids) => this.ensureOptionalStates(mac, ids),
        connected: apKey => this.clients.get(apKey)?.isOnline === true,
    });
    /** Messages through the messaging adapters of the system. */
    public readonly notifier = new Notifier({
        log: { info: text => this.log.info(text) },
        sendTo: (instance, command, message) => this.sendToAsync(instance, command, message as ioBroker.MessagePayload),
        getForeignState: async id => (await this.getForeignStateAsync(id))?.val,
        instanceIds: () => this.messagingInstances(),
        setTimeout: (callback, ms) => this.setTimeout(callback, ms),
        clearTimeout: handle => this.clearTimeout(handle as ioBroker.Timeout | undefined),
    });
    private readonly clock: Clock = {
        now: () => Date.now(),
        setTimeout: (callback, ms) => this.setTimeout(() => this.safe('timer', Promise.resolve().then(callback)), ms),
        clearTimeout: handle => this.clearTimeout(handle as ioBroker.Timeout),
    };
    /** Images after a press of a tag button. */
    public readonly pressImages = new PressImages(
        {
            log: {
                info: text => this.log.info(text),
                debug: text => this.log.debug(text),
                warn: text => this.log.warn(text),
            },
            getState: async id => (await this.getStateAsync(id))?.val,
            setState: (id, value) => this.writeOwnState(id, value, true),
            dueImages: async () =>
                Object.fromEntries(
                    Object.entries((await this.getStatesAsync('tags.*.events.imageDue')) ?? {}).map(([id, state]) => [
                        id.split('.')[3],
                        state?.val ?? null,
                    ]),
                ),
            send: mac => this.content.sendAssigned(mac, { origin: 'press' }),
            drawn: (mac, readAt, unchanged) => this.scheduler?.pressDrawn(mac, readAt, unchanged) ?? Promise.resolve(),
            quietUntil: mac => this.content.quietUntil(mac),
            allowed: mac => this.actionsAllowed(mac),
        },
        this.clock,
    );
    /** LED commands of the tags, one after the other with the images. */
    public readonly led = new LedQueue(
        {
            log: {
                info: text => this.log.info(text),
                debug: text => this.log.debug(text),
                warn: text => this.log.warn(text),
            },
            tag: mac => this.registry.get(mac),
            flash: async (apKey, mac, hex) => {
                const client = this.clients.get(apKey);
                if (!client) {
                    throw new WriteBlockedError(`unknown AP ${apKey}`);
                }
                await client.ledFlash(mac, hex);
            },
            refused: error => error instanceof WriteBlockedError || error instanceof HttpStatusError,
            imageBusy: mac => this.isWritingTag(mac) || this.content.isTransferOpen(mac),
            released: mac => this.content.afterLed(mac),
            imageCompleted: (mac, apKey) => this.transferCompleted(mac, apKey),
            taken: (mac, hex) => this.ledRules.onTaken(mac, hex),
        },
        this.clock,
    );
    /** Rules that let the LED of a tag flash while a condition holds. */
    public readonly ledRules = new LedRules(
        {
            log: {
                info: text => this.log.info(text),
                debug: text => this.log.debug(text),
                warn: text => this.log.warn(text),
            },
            getForeignState: async id => (await this.getForeignStateAsync(id)) ?? undefined,
            subscribe: id => this.watchForeignState(id),
            unsubscribe: id => this.unwatchForeignState(id),
            getState: async id => (await this.getStateAsync(id)) ?? undefined,
            setState: (id, value) => this.writeOwnState(id, value, true),
            flash: (mac, hex) => this.flashLed(mac, hex),
            flashOpen: mac => this.led.busy(mac),
            quiet: async mac => (await this.content.quietUntil(mac)) !== undefined,
            allowed: mac => this.actionsAllowed(mac),
            tag: mac => {
                const measurement = this.registry.get(mac)?.measurement;
                if (!measurement) {
                    return undefined;
                }
                const { hwType, ver, nextcheckin, lastseen } = measurement;
                const known = nextcheckin > lastseen && nextcheckin < NEVER_TIMESTAMP;
                return { hwType, version: ver, checkinMs: known ? (nextcheckin - lastseen) * 1000 : undefined };
            },
        },
        this.clock,
    );
    /** Users per foreign state: the triggers and the LED rules may watch the same one. */
    private readonly foreignWatches = new Map<string, number>();
    private storedTagFiles?: TagFiles;
    /** Actions of the tag buttons. */
    public readonly actions = new ButtonActions({
        log: {
            info: text => this.log.info(text),
            warn: text => this.log.warn(text),
            debug: text => this.log.debug(text),
        },
        setState: async (id, value) => {
            await this.writeOwnState(id, value, true);
            this.noteAcknowledged(id, value);
        },
        getForeignObject: id => this.getForeignObjectAsync(id),
        getForeignState: id => this.getForeignStateAsync(id),
        setForeignState: async (id, value) => {
            await this.setForeignStateAsync(id, { val: value, ack: false });
        },
        send: request => this.notifier.send(request),
        tagName: mac => this.registry.get(mac)?.alias || 'OpenEPaperLink',
        allowed: mac => this.actionsAllowed(mac),
    });
    private readonly reachability: ReachabilityHost = {
        getState: id => this.getStateAsync(id),
        setStateChanged: (id, value) => this.setStateChangedAsync(id, value, true),
    };
    private readonly severalDrawing = new Map<string, string>();
    private readonly wantedAp = new Map<string, string>();
    private readonly radioHint = new Map<string, string>();
    private readonly publishChains = new Map<string, Promise<void>>();
    private readonly createdAps = new Set<string>();
    private apKeys: string[] = [];
    private readonly writingTags = new Map<string, number>();
    private readonly apWriteBuffer = new Map<string, Record<string, ioBroker.StateValue>>();
    private readonly apWriteTimers = new Map<string, ioBroker.Timeout | undefined>();
    private readonly apItems = new Map<string, ApItem[]>();
    private readonly apEnv = new Map<string, string>();
    private readonly sysQueue = new LatestQueue<{ sys: SysStatus; receivedAt: number }>(
        (apKey, item) => this.onSys(apKey, item.sys, item.receivedAt),
        error => {
            this.log.error(`AP status failed: ${(error as Error).message}`);
            errors.report('handler', error);
        },
    );
    private devSettings: Readonly<Record<string, string | undefined>> = {};
    private contentModes: Record<string, string> = {};
    private tickTimer: ioBroker.Interval | undefined;
    private tmpSequence = 0;
    private initialSyncs = new Set<string>();
    private readonly compactMode: boolean;
    private readonly apAliases = new Map<string, string>();
    private reporter: ErrorReporter | undefined;
    private stopDevTests: (() => void) | undefined;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'openepaperlink' });
        this.compactMode = options.compact === true;
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', (id, state) => this.safe('state change', this.onStateChange(id, state)));
        this.on('message', obj => this.safe('message', this.onMessage(obj)));
        this.on('unload', this.onUnload.bind(this));
    }

    private async onReady(): Promise<void> {
        const devSettings = readDevSettings(utils.getAbsoluteInstanceDataDir(this));
        this.devSettings = devSettings;
        this.reporter = this.createReporter(devSettings);
        errors.use(this.reporter);
        this.reporter.install();
        await this.setState('info.connection', false, true);
        const devGuard = createWriteGuard(devSettings);
        if (devGuard.active) {
            this.log.warn(
                'Development write guard active (dev-settings.json: OEPL_WRITE_ALLOWLIST / OEPL_APCFG_ALLOW / OEPL_FILE_ALLOW / OEPL_FILE_ALLOW_FILE)',
            );
        }
        await this.ensureInstanceObjects([
            '',
            'images',
            'settings',
            'settings.sendAllowlist',
            'ai',
            'ai.requestsToday',
            'ai.costToday',
            'ai.lastImage',
            'ai.lastError',
            'ai.blockedUntil',
            LIBRARY_LANGUAGE_STATE,
            'info.monitorOpen',
            'info.monitorSentToday',
            'info.monitorLastMessage',
        ]);
        await this.clearNullStates();
        const listState = await this.getStateAsync('settings.sendAllowlist');
        this.sendAllowlist = parseSendAllowlist(listState?.val ?? '[]');
        this.guard = combineGuards(
            devGuard,
            createSendGuard({ enabled: () => this.config.sendGuard === true, allowlist: () => this.sendAllowlist }),
        );
        if (this.config.sendGuard === true) {
            this.log.warn(`Send guard active, allowed tags: ${this.allowlistText()}`);
        }
        await this.subscribeStatesAsync('settings.sendAllowlist');
        const aps = this.configuredAps();
        for (const note of parseApEntries(this.config.aps).notes) {
            this.log.warn(note);
        }
        this.devMode = checkDevMode(
            devSettings,
            aps.map(ap => ap.host),
        );
        const history = new HistoryReader(
            {
                sendToAsync: (instance, command, message, options) =>
                    this.sendToAsync(instance, command, message as ioBroker.MessagePayload, options),
                getForeignObjectAsync: id => this.getForeignObjectAsync(id),
                getForeignStateAsync: id => this.getForeignStateAsync(id),
            },
            { timers: adapterTimers(this) },
        );
        this.ai = new AiService({
            namespace: this.namespace,
            config: this.config,
            log: this.log,
            readFileAsync: (adapter, path) => this.readFileAsync(adapter, path),
            writeFileAsync: (adapter, path, data) => this.writeFileAsync(adapter, path, data),
            delFileAsync: (adapter, path) => this.delFileAsync(adapter, path),
            getStateAsync: id => this.getStateAsync(id),
            setState: (id, value, ack) => this.writeOwnState(id, value, ack),
            notify: message => this.notify('aiImage', message),
        });
        await this.ai.start();
        this.content = new ContentService(this, {
            ai: this.ai,
            timers: adapterTimers(this),
            noLayoutLimits: this.devMode.noLayoutLimits === true,
            history,
            deferTrigger: (mac, at, why) => void this.scheduler?.defer(mac, at, why),
            pressLimit: mac =>
                pressLimitOf(this.config.maxPressSendsPerDay, this.actions.configOf(mac)?.maxPressSendsPerDay),
            onPressHeld: (mac, held) => this.pressImages.hold(mac, held),
            onSent: mac => this.pressImages.done(mac),
            pageAssignment: (mac, visibleOnly) => this.pageAssignment(mac, visibleOnly),
            pageShown: (mac, page, key) => this.pages?.shown(mac, page, key) ?? Promise.resolve(),
            pageDropped: (mac, page) => this.pages?.dropped(mac, page) ?? Promise.resolve(),
            notices: () => this.notices,
        });
        const symbols = await loadSymbolCatalog();
        this.previews = new PreviewService(this);
        await this.content.init();
        const content = this.content;
        this.aiApi = new AiApi({ ai: this.ai, aiInput: input => content.aiInput(input) });
        const triggersOn = devTriggersEnabled(this.devMode, devSettings);
        this.triggersOn = triggersOn;
        await this.loadButtons();
        await this.loadLedRules();
        this.buttons.onPress(press => this.notices?.onPressBefore(press));
        this.buttons.onPress(async press => {
            await Promise.all([this.ledRules.onPress(press), this.actions.run(press)]);
        });
        this.buttons.onPress(press => this.pages?.onPress(press));
        this.buttons.onPress(press => this.pressImages.onPress(press));
        this.buttons.onPress(press => this.notices?.onPressAfter(press));
        this.scheduler = new TriggerScheduler(this.schedulerHost(), {
            enabled: triggersOn,
            clock: this.clock,
            resolveLayout: (layout, params) => this.resolveForTrigger(layout, params, symbols),
            chartBucketMs: (layout, params) => chartBucketMs(this.resolveForTrigger(layout, params, symbols)),
        });
        await this.takeOverTagFiles();
        this.noticeLanguage = await this.libraryLanguage();
        this.notices = this.createNotices();
        await this.notices.start();
        this.pages = this.createPages();
        const pages = this.pages;
        this.pageApi = new PageApi({
            pages,
            getState: async id => (await this.getStateAsync(id))?.val,
            dailyLimit: async mac => (await content.budgetOf(mac)).limit,
            tagMac: value => {
                const mac = typeof value === 'string' ? normalizeTagMac(value) : undefined;
                return mac && this.registry.get(mac) ? mac : undefined;
            },
        });
        if (!triggersOn) {
            this.log.warn(
                'Development: triggers off (triggers "change"/"interval" and chart redraws need OEPL_DEV_TRIGGERS=1)',
            );
        }
        if (this.devMode.noLayoutLimits) {
            this.log.warn('Development layout limits disabled (OEPL_DEV_NO_LAYOUT_LIMITS)');
        }
        if (this.devMode.error) {
            this.log.error(`Development start mode: ${this.devMode.error}; no access point is contacted`);
            return;
        }
        if (this.devMode.mode !== 'off') {
            this.log.warn(`Development start mode: ${this.devMode.mode}`);
        }
        this.registry.setApOrder(aps.map(ap => ap.key));
        this.apKeys = aps.map(ap => ap.key);
        if (aps.length === 0) {
            this.log.warn('No access point configured');
        }
        const wishes = await this.getStatesAsync('tags.*.settings.drawingApWanted');
        for (const [id, state] of Object.entries(wishes ?? {})) {
            if (typeof state?.val === 'string' && state.val) {
                this.wantedAp.set(id.split('.')[3], state.val);
            }
        }
        await this.changeLibraryLanguage();
        this.health = this.createHealth();
        await this.startMonitor(aps).catch((error: unknown) => {
            this.monitor = undefined;
            this.log.warn(`Monitoring messages not started: ${(error as Error).message}`);
        });
        await this.restoreTagSilence();
        await this.ensureNewTagStates();
        await this.ensureNewApStates();
        this.firmware.subscribe(event => {
            this.pixelVlw.forget(event.apKey);
            if (event.kind === 'read') {
                this.safe('AP health', this.health.onFirmwareRead(event.apKey, event.firmware));
                this.safe('firmware hints', this.hints?.apply() ?? Promise.resolve());
            }
        });
        for (const ap of aps) {
            await this.ensureApObjects(ap);
            await this.health.attach(ap.key);
            await this.restoreApIncidents(ap.key);
            this.startClient(ap);
        }
        const github = githubTestBases(this.devSettings);
        if (github) {
            this.log.warn(`Development: firmware check against ${github.apiBase} and ${github.rawBase}`);
        }
        this.hints = this.createHints(github);
        await this.hints.start(this.config.firmwareCheck === true, github ? 1000 : undefined);
        await this.subscribeStatesAsync('tags.*.settings.*');
        await this.subscribeStatesAsync('tags.*.cmd.*');
        await this.subscribeStatesAsync('tags.*.content.layout');
        await this.subscribeStatesAsync('tags.*.content.params');
        await this.subscribeStatesAsync('tags.*.content.trigger');
        await this.subscribeStatesAsync('tags.*.content.source');
        await this.subscribeStatesAsync('tags.*.content.pages');
        await this.subscribeStatesAsync('tags.*.content.page');
        await this.subscribeStatesAsync('tags.*.events.acknowledged');
        await this.subscribeStatesAsync('aps.*.settings.*');
        await this.subscribeStatesAsync('aps.*.cmd.*');
        this.tickTimer = this.setInterval(() => this.safe('tick', this.tick()), 60_000);
        await this.scheduler.start();
        await this.pages.start();
        await this.pressImages.start();
        this.startDevSentryTests(devSettings);
    }

    private createReporter(devSettings: DevSettings): ErrorReporter {
        const dataDir = utils.getAbsoluteInstanceDataDir(this);
        const budgetFile = join(dataDir, BUDGET_FILE);
        const recordFile = devSettings.OEPL_DEV_MODE ? devSettings.OEPL_DEV_SENTRY_RECORD : undefined;
        const plugin = (): { isActive?: boolean; getSentryObject?: () => unknown } | null =>
            this.getPluginInstance('sentry');
        return new ErrorReporter({
            sentry: () => (plugin()?.getSentryObject?.() as SentryLike | undefined) ?? undefined,
            active: () => plugin()?.isActive === true,
            compact: this.compactMode,
            environment: devSettings.OEPL_DEV_MODE ? 'development' : 'production',
            known: () => this.knownValues(),
            budget: new ReportBudget({
                load: () => {
                    try {
                        return readFileSync(budgetFile, 'utf8');
                    } catch {
                        return undefined;
                    }
                },
                save: text => {
                    mkdirSync(dataDir, { recursive: true });
                    writeFileSync(budgetFile, text);
                },
            }),
            adapterRootOf: adapterRootFinder(),
            record: recordFile ? entry => appendFileSync(recordFile, `${JSON.stringify(entry)}\n`) : undefined,
        });
    }

    private knownValues(): KnownValues {
        const aps = this.configuredAps();
        const tags = this.registry.all();
        return {
            aps: [...aps.map(ap => ap.host), ...aps.map(ap => ap.key), ...this.apAliases.values()],
            macs: tags.map(tag => tag.mac),
            names: [...tags.map(tag => tag.alias).filter(Boolean), hostname(), this.host ?? ''].filter(Boolean),
            ids: this.scheduler?.watchedIds() ?? [],
            secrets: [
                ...[this.config.aiGeminiKey, this.config.aiOpenaiKey].filter(
                    (key): key is string => typeof key === 'string' && key !== '',
                ),
                ...(this.content?.knownSecrets() ?? []),
            ],
        };
    }

    private startDevSentryTests(devSettings: DevSettings): void {
        const kinds = devSentryTests(devSettings);
        if (kinds.length === 0 || this.devMode.mode === 'off') {
            return;
        }
        this.setTimeout(() => {
            const tag = this.registry.all()[0];
            const mac = tag?.mac ?? '0000021C8E7A3B10';
            this.stopDevTests = runDevSentryTests(
                kinds,
                {
                    report: (area, error, mode) => errors.report(area, error, mode),
                    warn: text => this.log.warn(text),
                    later: (callback, ms) => {
                        const timer = this.setTimeout(callback, ms);
                        return () => this.clearTimeout(timer);
                    },
                },
                {
                    apHost: this.configuredAps()[0]?.host ?? '127.0.0.1',
                    mac,
                    name: tag?.alias || 'Test tag',
                    stateId: `${this.namespace}.tags.${mac}.content.state`,
                    hostname: hostname(),
                },
                devSettings.OEPL_DEV_SENTRY_PROBE || 'default',
            );
        }, DEV_TEST_DELAY_MS);
    }

    private async restoreTagSilence(): Promise<void> {
        const silent = await this.getStatesAsync('tags.*.status.noCheckin');
        for (const [id, state] of Object.entries(silent ?? {})) {
            if (state?.val !== true) {
                continue;
            }
            const base = id.slice(0, -'.noCheckin'.length);
            const lastSeen = (await this.getForeignStateAsync(`${base}.lastSeen`))?.val;
            const mac = id.split('.')[3];
            this.health.restoreTagSilence(mac, typeof lastSeen === 'number' ? lastSeen : undefined);
            const alias = (await this.getStateAsync(`tags.${mac}.settings.alias`))?.val;
            this.monitor?.restore({
                kind: 'tagSilent',
                apKey:
                    this.homeAp(mac) ||
                    String((await this.getStateAsync(`tags.${mac}.status.linkAp`))?.val ?? '') ||
                    String((await this.getStateAsync(`tags.${mac}.status.drawingAp`))?.val ?? ''),
                mac,
                alias: typeof alias === 'string' ? alias : '',
                lastCheckinMs: typeof lastSeen === 'number' ? lastSeen : Date.now(),
            });
        }
    }

    private async restoreApIncidents(apKey: string): Promise<void> {
        const value = async (id: string): Promise<ioBroker.StateValue | undefined> =>
            (await this.getStateAsync(`aps.${apKey}.health.${id}`))?.val;
        if ((await value('noCheckin')) === true) {
            const last = await value('lastCheckin');
            this.monitor?.restore({
                kind: 'apNoCheckin',
                apKey,
                watched: Number(await value('watchedTags')) || 0,
                lastCheckinMs: typeof last === 'number' ? last : undefined,
            });
        }
        if ((await value('radioDown')) === true) {
            this.monitor?.restore({ kind: 'apRadioDown', apKey, sinceMs: Date.now() });
        }
    }

    private monitorFiles(): {
        read: (path: string) => Promise<string | undefined>;
        write: (path: string, text: string) => Promise<void>;
        remove: (path: string) => Promise<void>;
    } {
        const dataDir = utils.getAbsoluteInstanceDataDir(this);
        return {
            read: async path => {
                try {
                    return await readFile(join(dataDir, path), 'utf8');
                } catch {
                    return undefined;
                }
            },
            write: async (path, text) => {
                const file = join(dataDir, path);
                await mkdir(dirname(file), { recursive: true });
                const temporary = `${file}.tmp`;
                await writeFile(temporary, text);
                await rename(temporary, file);
            },
            remove: path => rm(join(dataDir, path), { force: true }),
        };
    }

    private async startMonitor(aps: ApEntry[]): Promise<void> {
        const files = this.monitorFiles();
        await this.refreshMonitorLanguage();
        const devices = await this.getObjectViewAsync('system', 'device', {
            startkey: `${this.namespace}.tags.`,
            endkey: `${this.namespace}.tags.\u9999`,
        });
        for (const row of devices?.rows ?? []) {
            this.tagDevices.add(row.id.slice(this.namespace.length + 1).split('.')[1]);
        }
        this.tagLog = new TagLog({ clock: this.clock, ...files, log: this.log });
        await this.tagLog.load();
        this.monitor = new MonitorService({
            clock: this.clock,
            log: this.log,
            bell: (category, message) => this.notify(category, message),
            send: request => this.notifier.send(request),
            alive: async instance =>
                (await this.getForeignStateAsync(`system.adapter.${instance}.alive`))?.val === true,
            load: () => files.read('monitor/incidents.json'),
            save: text => files.write('monitor/incidents.json', text),
            language: () => this.monitorLang,
            instanceName: this.namespace,
            addressFilter: () => ({
                names: [hostname(), ...this.configuredAps().map(ap => ap.host.replace(/:\d+$/, ''))],
            }),
            apLabel: apKey => apLabel(this.configuredAps(), apKey),
            setInfo: async (id, value) => {
                await this.setStateChangedAsync(`info.${id}`, value, true);
            },
            known: subject => (subject.mac ? this.knownTag(subject.mac) : this.apKeys.includes(subject.apKey)),
            apNormal: apKey => this.health.runsNormally(apKey),
            lowBatVoltage: () => Number(this.config.lowBatVoltage) || 2.4,
        });
        const pollMs =
            this.config.connectionMode === 'poll' ? Math.max(10, Number(this.config.pollInterval) || 60) * 1000 : 0;
        await this.monitor.start(
            monitorSettings(this.config),
            aps.map(ap => ap.key),
            pollMs,
        );
        this.monitorDay = localDay(Date.now());
        this.monitorHour = new Date().getHours();
    }

    private knownTag(mac: string): boolean {
        const merged = this.registry.get(mac);
        return merged ? !merged.isApDisplay : this.tagDevices.has(mac);
    }

    private homeAp(mac: string): string {
        const merged = this.registry.get(mac);
        return merged?.linkAp || merged?.drawingAp || [...(merged?.entries.keys() ?? [])][0] || '';
    }

    private monitorResolved(
        of: HealthEnd,
        subject: { apKey: string; mac?: string; alias?: string },
        durationMs?: number,
    ): void {
        const key = of === 'tagSilent' ? `tagSilent:${subject.mac}` : `${of}:${subject.apKey}`;
        const apKey = subject.apKey || (subject.mac ? this.homeAp(subject.mac) : '');
        this.monitor?.resolve(
            key,
            durationMs === undefined
                ? undefined
                : { kind: 'back', of, apKey, mac: subject.mac, alias: subject.alias, durationMs },
        );
    }

    private noteMonitorBattery(mac: string, alias: string, hwType: number, mv: number): void {
        if (!this.monitor || !mv || mv === 1337) {
            return;
        }
        const seen = this.seenVoltages.get(mac) ?? [];
        const changed = seen[seen.length - 1] !== mv;
        if (changed) {
            this.seenVoltages.set(mac, [...seen.filter(value => value !== mv), mv].slice(-20));
        }
        const kind = measureKind(hwType, this.seenVoltages.get(mac) ?? [mv]);
        const quick = batteryForecast(kind, [], localDay(Date.now()), mv);
        const advice = quick.type === 'level' ? quick : (this.tagAdvice.get(mac) ?? quick);
        this.monitor.noteBattery({ mac, alias, apKey: this.homeAp(mac), mv, steps: kind === 'steps', advice });
        if (changed && seen.length > 0) {
            this.safe('tag health', this.updateTagHealth(mac));
        }
    }

    private async logTag(mac: string, record: TagRecord): Promise<void> {
        if (!this.tagLog || record.isexternal || !this.knownTag(mac)) {
            return;
        }
        const changed = await this.tagLog.note(mac, {
            lastseen: record.lastseen,
            batteryMv: record.batteryMv,
            temperature: record.temperature,
            rssi: record.RSSI,
            lqi: record.LQI,
            wakeupReason: record.wakeupReason,
        });
        if (changed !== undefined) {
            this.log.info(`Tag ${mac}: battery change detected (${(changed / 1000).toFixed(2)} V)`);
            this.monitor?.batteryChanged(mac, changed);
            this.tagAdvice.delete(mac);
            await this.updateTagHealth(mac);
        }
    }

    private async updateTagHealth(mac: string): Promise<void> {
        const merged = this.registry.get(mac);
        if (!this.tagLog || !merged || merged.isApDisplay || !this.createdTags.has(mac)) {
            return;
        }
        const previous = this.tagSignal.get(mac) ?? (await this.getStateAsync(`tags.${mac}.status.signalCheck`))?.val;
        const mv = merged.measurement.batteryMv;
        const result = tagHealth({
            days: await this.tagLog.days(mac),
            allDays: await this.tagLog.allDays(mac),
            latestMv: mv && mv !== 1337 ? mv : undefined,
            hwType: merged.measurement.hwType,
            seen: this.seenVoltages.get(mac) ?? [],
            previousSignal: previous === 'weak' || previous === 'ok' ? previous : 'unknown',
            changedAt: await this.tagLog.changedAt(mac),
            today: localDay(Date.now()),
            language: this.monitorLang,
        });
        this.tagAdvice.set(mac, result.advice);
        const possible = await this.tagLog.possibleChangeAt(mac);
        if (possible === undefined) {
            this.possibleChanges.delete(mac);
        } else {
            this.possibleChanges.set(mac, possible);
        }
        this.tagSignal.set(mac, result.signal);
        for (const [id, value] of Object.entries(result.states)) {
            await this.writeOwnState(`tags.${mac}.${id}`, value, true, true);
        }
    }

    private async updateAllTagHealth(): Promise<void> {
        for (const tag of this.registry.tags()) {
            await this.updateTagHealth(tag.mac);
        }
    }

    private async monitorTick(): Promise<void> {
        this.monitor?.tick();
        if (!this.tagLog) {
            return;
        }
        const now = Date.now();
        const day = localDay(now);
        const hour = new Date(now).getHours();
        if (day !== this.monitorDay) {
            this.monitorDay = day;
            await this.tagLog.rollover();
            await this.updateAllTagHealth();
        } else if (hour !== this.monitorHour) {
            await this.tagLog.saveToday();
        }
        this.monitorHour = hour;
    }

    private async refreshMonitorLanguage(): Promise<void> {
        this.monitorLang = monitorLanguage((await this.getForeignObjectAsync('system.config'))?.common?.language);
    }

    private async monitorHint(): Promise<string> {
        const view = await this.getObjectViewAsync('system', 'instance', {
            startkey: 'system.adapter.notification-manager.',
            endkey: 'system.adapter.notification-manager.\u9999',
        });
        return (view?.rows ?? []).length > 0 ? monitorText(this.monitorLang, 'hintManager') : '';
    }

    private createHealth(): HealthService {
        return new HealthService({
            log: this.log,
            getState: async id => (await this.getStateAsync(id))?.val,
            setState: (id, value) => this.writeOwnState(id, value, true, true),
            confirmDefault: async (id, value) => {
                const current = await this.getStateAsync(id);
                if (!current || current.q === 0x20) {
                    await this.setStateAsync(id, { val: value, ack: true });
                }
            },
            prepareTag: async mac => {
                const merged = this.registry.get(mac);
                if (!merged || merged.isApDisplay) {
                    return false;
                }
                await this.ensureTagObjects(merged);
                return true;
            },
            notify: (category, message, facts) =>
                this.monitor ? this.monitor.notifyOld(category, message, facts) : this.notify(category, message),
            resolved: (of, subject, durationMs) => this.monitorResolved(of, subject, durationMs),
            readLog: async (apKey, file) => {
                const client = this.clients.get(apKey);
                if (!client) {
                    return '';
                }
                try {
                    return await client.getLogFile(file);
                } catch (error) {
                    if (file === '/logold.txt') {
                        return '';
                    }
                    throw error;
                }
            },
            requestFirmwareRead: (apKey, at) => this.firmware.request(apKey, at),
            maxSleepMin: apKey => {
                const raw = this.clients.get(apKey)?.lastApConfig?.maxsleep;
                const value = raw === undefined || raw === '' ? NaN : Number(raw);
                return Number.isFinite(value) ? value : undefined;
            },
            pollMode: () => this.config.connectionMode === 'poll',
            tagName: mac => this.registry.get(mac)?.alias ?? '',
            watchSetting: () => {
                const value = Number(this.config.checkinWatchMin);
                return Number.isFinite(value) ? value : 0;
            },
        });
    }

    private createHints(bases?: { apiBase: string; rawBase: string }): FirmwareHints {
        const version = String(this.version ?? '');
        return new FirmwareHints(
            {
                log: this.log,
                getState: async id => (await this.getStateAsync(id))?.val,
                setState: (id, value) => this.writeOwnState(id, value, true, true),
                aps: () => this.hintAps(),
                tags: () => this.hintTags(),
                hintedTags: async () => {
                    const states = await this.getStatesAsync('tags.*.info.firmwareLatest');
                    return Object.entries(states ?? {})
                        .filter(([, state]) => state?.val !== null && state?.val !== undefined)
                        .map(([id]) => id.split('.')[3]);
                },
                getJson: githubReader(`ioBroker.openepaperlink/${version || 'dev'}`),
                setTimeout: (callback, ms) => this.setTimeout(callback, ms),
                clearTimeout: handle => this.clearTimeout(handle as ioBroker.Timeout | undefined),
                now: () => Date.now(),
            },
            bases,
        );
    }

    private apText(config: Record<string, unknown> | undefined, key: string): string {
        const value = config?.[key];
        return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    }

    private hintAps(): HintAp[] {
        return [...this.clients.entries()].map(([apKey, client]) => {
            const config = client.lastApConfig as Record<string, unknown> | undefined;
            const firmware = this.firmware.get(apKey);
            const env = this.apText(config, 'env') || this.apEnv.get(apKey) || '';
            return {
                apKey,
                repo: this.apText(config, 'repo') || DEFAULT_REPO,
                env,
                radioJson: radioJsonPath(config),
                version: firmware?.version,
                radioVersion: firmware?.radioVersion,
            };
        });
    }

    private hintTags(): HintTag[] {
        const result: HintTag[] = [];
        for (const tag of this.registry.tags()) {
            if (tag.isApDisplay || !this.createdTags.has(tag.mac)) {
                continue;
            }
            const apKey = tag.linkAp ?? tag.drawingAp;
            const config = apKey
                ? (this.clients.get(apKey)?.lastApConfig as Record<string, unknown> | undefined)
                : undefined;
            result.push({
                mac: tag.mac,
                hwType: tag.measurement.hwType,
                ver: tag.measurement.ver,
                repo: this.apText(config, 'repo') || DEFAULT_REPO,
            });
        }
        return result;
    }

    /**
     * Sends an ioBroker notification of the adapter (scope `openepaperlink`, categories in `io-package.json`); without
     * the notification system (old js-controller) only the states and the log show the event.
     *
     * @param category - category
     * @param message - text
     */
    private notify(category: MonitorCategory | 'aiImage', message: string): void {
        const register = this.registerNotification as unknown as
            ((scope: string, category: string, message: string) => Promise<void>) | undefined;
        if (typeof register !== 'function') {
            return;
        }
        register
            .call(this, 'openepaperlink', category, message)
            .catch((error: unknown) => this.log.debug(`Notification not sent: ${(error as Error).message}`));
    }

    private resolveForTrigger(layout: Layout, params: Record<string, unknown>, symbols: SymbolCatalog): Layout {
        try {
            return resolveTemplate(layout, params, symbols);
        } catch (error) {
            const text = paramErrorText(error);
            throw text ? new Error(text) : error;
        }
    }

    /** Font files present on every AP, as the font selection of the editor shows them. */
    public async fontsOnAllAps(): Promise<string[]> {
        return (await this.fonts.getFonts()).onAllAps;
    }

    private schedulerHost(): SchedulerHost {
        return {
            namespace: this.namespace,
            log: this.log,
            config: this.config,
            getStateAsync: id => this.getStateAsync(id),
            getStatesAsync: pattern => this.getStatesAsync(pattern),
            setState: (id, value, ack) => this.writeOwnState(id, value, ack),
            getForeignStateAsync: id => this.getForeignStateAsync(id),
            subscribeForeignStatesAsync: id => this.watchForeignState(id),
            unsubscribeForeignStatesAsync: id => this.unwatchForeignState(id),
            loadLayout: input => this.content.loadLayout(input),
            sendAssigned: (mac, extra) => this.content.sendAssigned(mac, extra),
            maxSleepMin: mac => {
                const merged = this.registry.get(mac);
                const target = merged ? this.writeTarget(merged) : undefined;
                const raw = target ? this.clients.get(target)?.lastApConfig?.maxsleep : undefined;
                const value = raw === undefined || raw === '' ? NaN : Number(raw);
                return Number.isFinite(value) && value >= 0 ? value : undefined;
            },
            nextCheckin: mac => {
                const merged = this.registry.get(mac);
                const record = merged?.linkAp ? merged.entries.get(merged.linkAp) : undefined;
                const next = record?.nextcheckin ?? merged?.measurement.nextcheckin;
                return next && next > 0 && next < NEVER_TIMESTAMP ? next * 1000 : undefined;
            },
            pageAssignment: (mac, first) => {
                const assigned = this.pages?.assignment(mac);
                const armed = assigned ? this.pages?.triggerOf(mac, first) : undefined;
                return assigned && armed && armed.page === assigned.page
                    ? { ...assigned, trigger: armed.trigger }
                    : undefined;
            },
            pageChangeDue: async mac => (await this.pages?.changeDue(mac)) ?? false,
        };
    }

    private pageAssignment(
        mac: string,
        visibleOnly: boolean,
    ): { page: number; layout?: string; params?: Record<string, unknown> } | undefined {
        if (!this.pages?.known(mac)) {
            return undefined;
        }
        return this.pages.assignment(mac, visibleOnly) ?? { page: 1 };
    }

    /** Private files the content keeps per tag. */
    public readonly privateFiles = {
        read: (mac: string): Promise<string | undefined> => this.tagFiles.read(mac, 'qr'),
        write: (mac: string, text: string): Promise<void> => this.tagFiles.write(mac, 'qr', text),
        hashKey: (): Promise<Buffer> => this.tagFiles.hashKey(),
    };

    private get tagFiles(): TagFiles {
        this.storedTagFiles ??= new TagFiles(utils.getAbsoluteInstanceDataDir(this));
        return this.storedTagFiles;
    }

    private async takeOverTagFiles(): Promise<void> {
        const folder = `${this.namespace}.previews`;
        await this.tagFiles.takeOver(
            {
                list: async () => (await this.readDirAsync(folder, '')).map(entry => entry.file),
                read: async name => {
                    const file = await this.readFileAsync(folder, name);
                    return Buffer.isBuffer(file.file) ? file.file.toString('utf8') : String(file.file);
                },
                remove: name => this.delFileAsync(folder, name),
            },
            name => this.log.warn(`Remembered state ${name} could not be moved to the instance data folder`),
        );
    }

    private createNotices(): NoticeService {
        const files = this.tagFiles;
        return new NoticeService(
            {
                log: this.log,
                getState: id => this.getStateAsync(id),
                setState: (id, value) => this.writeOwnState(id, value, true),
                readMemory: mac => files.read(mac, 'notice'),
                writeMemory: (mac, text) => files.write(mac, 'notice', text),
                deleteMemory: mac => files.remove(mac, 'notice'),
                tagsWithNotice: () => files.macs('notice'),
                tagMacs: () =>
                    this.registry
                        .tags()
                        .filter(tag => !tag.isApDisplay)
                        .map(tag => tag.mac),
                maxPerDay: () => this.config.maxNoticesPerDay,
                language: () => this.noticeLanguage,
                target: mac => this.content.noticeTarget(mac),
                quietUntil: mac => this.content.quietUntil(mac),
                render: (mac, message, inner) => this.content.render(mac, message, inner),
                returnTo: mac =>
                    this.pages
                        ? this.pages.afterNotice(mac)
                        : this.content.sendAssigned(mac, { origin: 'command', force: true, noticeReturn: true }),
                noticeOnAp: mac => this.content.noticeOnAp(mac),
                flash: (mac, hex) => this.flashLed(mac, hex),
                dropLed: (mac, hex) => this.led.dropWaiting(mac, hex),
            },
            this.clock,
        );
    }

    private createPages(): PageService {
        const files = this.tagFiles;
        return new PageService(
            {
                log: this.log,
                getState: async id => (await this.getStateAsync(id))?.val,
                setState: (id, value) => this.writeOwnState(id, value, true),
                getForeignState: id => this.getForeignStateAsync(id),
                subscribeForeign: id => this.watchForeignState(id),
                unsubscribeForeign: id => this.unwatchForeignState(id),
                tagsWithPages: async () => {
                    const withPages = Object.entries((await this.getStatesAsync('tags.*.content.pages')) ?? {})
                        .filter(([, state]) => typeof state?.val === 'string' && state.val.trim() !== '')
                        .map(([id]) => id.split('.')[3]);
                    return [...new Set([...withPages, ...(await files.macs('page'))])];
                },
                readMemory: mac => files.read(mac, 'page'),
                writeMemory: (mac, text) => files.write(mac, 'page', text),
                deleteMemory: mac => files.remove(mac, 'page'),
                layoutExists: id =>
                    this.content.loadLayout(id).then(
                        () => true,
                        () => false,
                    ),
                sendAssigned: (mac, extra) => this.content.sendAssigned(mac, extra),
                budget: mac => this.content.budgetOf(mac),
                lastKey: mac => this.content.lastKeyOf(mac),
                rearm: async mac => {
                    await this.scheduler?.refresh(mac);
                },
                minIntervalMin: mac => this.scheduler?.minIntervalMin(mac) ?? 0,
                allowed: mac => this.writeAllowed(mac),
                pageButtonsChanged: (mac, buttons) => this.actions.setPageButtons(mac, buttons),
                noticeHeld: mac => this.notices?.held(mac) === true,
            },
            this.clock,
        );
    }

    private async watchForeignState(id: string): Promise<void> {
        const users = this.foreignWatches.get(id) ?? 0;
        this.foreignWatches.set(id, users + 1);
        if (users === 0) {
            await this.subscribeForeignStatesAsync(id);
        }
    }

    private async unwatchForeignState(id: string): Promise<void> {
        const users = this.foreignWatches.get(id) ?? 0;
        if (users > 1) {
            this.foreignWatches.set(id, users - 1);
            return;
        }
        this.foreignWatches.delete(id);
        await this.unsubscribeForeignStatesAsync(id);
    }

    private configuredAps(): ApEntry[] {
        return parseApEntries(this.config.aps).entries;
    }

    private startClient(ap: ApEntry): void {
        const client = new ApClient(ap.key, ap.host, {
            mode: this.config.connectionMode === 'poll' ? 'poll' : 'ws',
            pollIntervalMs: Math.max(10, Number(this.config.pollInterval) || 60) * 1000,
            guard: this.guard,
            onAttempt: attempt => this.content.onAttempt(ap.key, attempt),
            timers: adapterTimers(this),
        });
        this.clients.set(ap.key, client);
        client.on('fullSync', tags => this.safe('full sync', this.onFullSync(ap.key, tags)));
        client.on('tag', tag => this.safe('tag update', this.onTag(ap.key, tag)));
        client.on('sys', sys => void this.sysQueue.push(ap.key, { sys, receivedAt: Date.now() }));
        client.on('apConfig', config => this.safe('AP settings', this.onApConfig(ap.key, config)));
        client.on('online', online => {
            this.safe('AP online', this.onOnline(ap.key, online));
            this.health.onOnline(ap.key, online);
            this.monitor?.noteApOnline(ap.key, online);
            this.firmware.resetUptime(ap.key);
            if (online) {
                this.content.onReconnect();
                this.safe('notice return', this.notices?.retryPending() ?? Promise.resolve());
                this.safe('AP info', this.readApInfo(ap.key, client));
            }
        });
        client.on('log', text => this.safe('AP log', this.onApLog(ap.key, text)));
        client.on('apError', text => this.safe('AP error', this.onApError(ap.key, text)));
        client.on('apitem', item => this.apItems.get(ap.key)?.push(item));
        client.on('warning', text => this.log.warn(text));
        client.on('info', text => this.log.info(text));
        client.on('debug', text => this.log.debug(text));
        client.start();
    }

    /**
     * Runs an event handler and logs instead of leaving the rejection unhandled.
     *
     * @param what - short description for the log
     * @param task - running handler
     */
    public safe(what: string, task: Promise<unknown>): void {
        task.catch(error => {
            this.log.error(`${what} failed: ${(error as Error).message}`);
            errors.report('handler', error);
        });
    }

    /**
     * Text engine of an AP for rendering: from its firmware read in this run, else from the stored state of an earlier
     * run, else unknown (`tinyttf` with a note).
     *
     * @param apKey - AP key
     */
    public async textEngineOf(apKey: string | undefined): Promise<EngineChoice> {
        if (apKey === undefined || this.firmware.get(apKey)) {
            return this.firmware.engineOf(apKey);
        }
        const stored = await this.getStateAsync(`aps.${apKey}.info.firmware`);
        return this.firmware.engineOf(apKey, typeof stored?.val === 'string' ? stored.val : undefined);
    }

    /**
     * Firmware version of an AP for the pixel font files: read in this run, else the state of an earlier run.
     *
     * @param apKey - AP key
     */
    public async firmwareVersionOf(apKey: string): Promise<string | undefined> {
        const read = this.firmware.get(apKey);
        if (read) {
            return read.version;
        }
        const stored = await this.getStateAsync(`aps.${apKey}.info.firmware`);
        return typeof stored?.val === 'string' ? stored.val : undefined;
    }

    private async systemLibraryLanguage(): Promise<LibraryLanguage | undefined> {
        if (this.config.libraryEnglish === true) {
            return 'en';
        }
        const system = await this.getForeignObjectAsync('system.config');
        return system ? libraryLanguage(system.common?.language) : undefined;
    }

    /** Language of the texts of the library templates: English when wished, else the system language. */
    public async libraryLanguage(): Promise<LibraryLanguage> {
        return (await this.systemLibraryLanguage()) ?? 'en';
    }

    /** Language of "time since" texts: the system language as far as the library has it, else English. */
    public async textLanguage(): Promise<LibraryLanguage> {
        return libraryLanguage((await this.getForeignObjectAsync('system.config'))?.common?.language);
    }

    private async changeLibraryLanguage(): Promise<void> {
        try {
            const language = await this.systemLibraryLanguage();
            if (!language) {
                return;
            }
            await updateLibraryLanguage(
                {
                    namespace: this.namespace,
                    log: this.log,
                    readDirAsync: (adapter, path) => this.readDirAsync(adapter, path),
                    readFileAsync: (adapter, path) => this.readFileAsync(adapter, path),
                    getStateAsync: id => this.getStateAsync(id),
                    setState: (id, value, ack) => this.setState(id, value, ack),
                    saveLayout: async (layout, expectedVersion) =>
                        (await this.layoutApi.handle('saveLayout', { layout, expectedVersion })) ?? { ok: false },
                },
                language,
            );
        } catch (error) {
            errors.report('handler', error);
            this.log.warn(`Texts of the library templates not changed: ${(error as Error).message}`);
        }
    }

    /** Layout commands, VIS import and library call this after a layout was stored or deleted. */
    public layoutsChanged(): void {
        this.safe('layout check', this.content.checkAssignments());
    }

    /** Stored layouts (for the pixel font files they need). */
    public async storedLayouts(): Promise<Layout[]> {
        const dir = `${this.namespace}.layouts`;
        let entries: { file: string; isDir: boolean }[] = [];
        try {
            entries = await this.readDirAsync(dir, '');
        } catch {
            return [];
        }
        const layouts: Layout[] = [];
        for (const entry of entries.filter(e => !e.isDir && e.file.endsWith('.json'))) {
            try {
                const file = await this.readFileAsync(dir, entry.file);
                const layout = JSON.parse(file.file.toString()) as Layout;
                if (Array.isArray(layout?.elements)) {
                    layouts.push(layout);
                }
            } catch {
                continue;
            }
        }
        return layouts;
    }

    private async readApInfo(key: string, client: ApClient): Promise<void> {
        if (this.firmware.mayReadNow(key)) {
            await this.readSysInfo(key, client);
        }
        await this.readApLists(key, client);
    }

    private async readSysInfo(key: string, client: ApClient): Promise<void> {
        try {
            const info: SysInfo = await client.getSysInfo();
            const previous = this.firmware.get(key);
            const firmware = this.firmware.update(key, info);
            const engine = textEngineForVersion(firmware.version, key).engine;
            if (previous && textEngineForVersion(previous.version, key).engine !== engine) {
                this.log.info(`AP ${key}: firmware ${firmware.version || '?'} now, text engine ${engine}`);
            }
            await this.setStateChangedAsync(`aps.${key}.info.alias`, String(info.alias ?? ''), true);
            if (info.alias) {
                this.apAliases.set(key, String(info.alias));
            }
            await this.setStateChangedAsync(`aps.${key}.info.firmware`, String(info.buildversion ?? ''), true);
            await this.setStateChangedAsync(`aps.${key}.info.sha`, String(info.sha ?? ''), true);
            await this.setStateChangedAsync(`aps.${key}.info.env`, String(info.env ?? ''), true);
            this.apEnv.set(key, String(info.env ?? ''));
            if (firmware.radioVersion !== undefined && !firmware.radioPending) {
                await this.setStateChangedAsync(`aps.${key}.info.radioVersion`, firmware.radioVersion, true);
                await this.writeOwnState(`aps.${key}.info.radioRead`, firmware.radioReadAt ?? null, true, true);
            }
            if (info.alias) {
                await this.extendObjectAsync(`aps.${key}`, { common: { name: String(info.alias) } });
            }
        } catch (error) {
            this.firmware.readFailed(key);
            this.log.warn(`AP ${key}: /sysinfo failed: ${(error as Error).message}`);
        }
    }

    private async readApLists(key: string, client: ApClient): Promise<void> {
        try {
            if (Object.keys(this.contentModes).length === 0) {
                const cards = await client.getContentCards();
                this.contentModes = Object.fromEntries(
                    cards.map(card => [
                        String(card.id),
                        card.name || (card.id === 0 ? 'not configured' : String(card.id)),
                    ]),
                );
                for (const mac of this.createdTags) {
                    await this.extendObjectAsync(`tags.${mac}.settings.contentMode`, {
                        common: { states: this.contentModes },
                    });
                }
            }
        } catch (error) {
            this.log.warn(`AP ${key}: content modes not readable: ${(error as Error).message}`);
        }
        try {
            await this.refreshApFonts(key);
        } catch (error) {
            this.log.debug(`AP ${key}: font list not readable: ${(error as Error).message}`);
        }
    }

    /**
     * Reads the font list of an AP (`/edit?list=/fonts`) into `aps.<apKey>.info.fonts`.
     *
     * @param key - AP key
     */
    public async refreshApFonts(key: string): Promise<void> {
        const client = this.clients.get(key);
        if (!client) {
            return;
        }
        const fonts = await client.listFiles('/fonts');
        const list = JSON.stringify(fonts.filter(f => f.type === 'file').map(f => ({ name: f.name, size: f.size })));
        const previous = await this.getStateAsync(`aps.${key}.info.fonts`);
        if (previous?.val !== list) {
            this.content.clearFonts(key);
        }
        await this.setStateChangedAsync(`aps.${key}.info.fonts`, list, true);
    }

    /**
     * Takes over the full tag list of one AP.
     *
     * @param apKey - AP key
     * @param tags - all records of the AP
     */
    public async onFullSync(apKey: string, tags: TagRecord[]): Promise<void> {
        const before = new Map(
            tags.map(tag => {
                const merged = this.registry.get(tag.mac);
                return [
                    tag.mac.toUpperCase(),
                    {
                        drawing: merged?.drawingAp,
                        mode: merged?.drawingAp ? merged.entries.get(merged.drawingAp)?.contentMode : undefined,
                        updates: merged?.entries.get(apKey)?.updatecount,
                    },
                ];
            }),
        );
        const affected = this.registry.replaceAll(apKey, tags);
        for (const tag of tags) {
            const merged = this.registry.get(tag.mac);
            if (merged) {
                this.safe('button event', this.buttons.note(apKey, tag, merged, true));
            }
        }
        await this.health.onFullSync(apKey, tags, Date.now());
        for (const mac of affected) {
            try {
                await this.publishTag(mac);
            } catch (error) {
                this.log.warn(`Tag ${mac}: states not written: ${(error as Error).message}`);
            }
            const merged = this.registry.get(mac);
            const previous = before.get(mac);
            if (!merged || merged.isApDisplay || !previous) {
                continue;
            }
            await this.checkConflict(merged, previous.drawing, previous.mode);
            const updates = merged.entries.get(apKey)?.updatecount;
            if (previous.updates !== undefined && updates !== undefined && updates > previous.updates) {
                const first = this.led.complete(mac, apKey, merged.entries.get(apKey)?.hash ?? '');
                if (first === 'image' || updates - previous.updates > 1) {
                    await this.content.onTransferComplete(mac, apKey);
                    await this.previews.onTransferComplete(mac);
                }
            }
            await this.led.onTag(mac, apKey);
        }
        for (const tag of tags) {
            this.safe('tag log', this.logTag(tag.mac, tag));
        }
        await this.setStateChangedAsync(`aps.${apKey}.info.tagCount`, tags.length, true);
        if (!this.initialSyncs.has(apKey)) {
            this.initialSyncs.add(apKey);
            if (this.initialSyncs.size === this.clients.size) {
                this.monitor?.markReady();
                this.safe('tag health', this.updateAllTagHealth());
                await this.markUnknownTags();
                await this.content.checkAssignments();
                this.safe('firmware hints', this.hints?.apply() ?? Promise.resolve());
                void this.previews.updateAll(this.registry.tags().map(tag => tag.mac));
            }
        }
    }

    private async onTag(apKey: string, record: TagRecord): Promise<void> {
        this.content.noteTagMessage(apKey, record.mac);
        const before = this.registry.get(record.mac);
        const previousMode = before?.drawingAp ? before.entries.get(before.drawingAp)?.contentMode : undefined;
        const previousDrawing = before?.drawingAp;
        const merged = this.registry.update(apKey, record);
        this.safe('button event', this.buttons.note(apKey, record, merged));
        await this.health.onTag(apKey, record, Date.now());
        await this.publishTag(merged.mac);
        this.safe('tag log', this.logTag(merged.mac, record));
        if (!merged.isApDisplay) {
            await this.checkConflict(merged, previousDrawing, previousMode);
            await this.content.onTagUpdate(merged, apKey, record);
            await this.led.onTag(merged.mac, apKey);
        }
    }

    private async checkConflict(
        merged: MergedTag,
        previousDrawing: string | undefined,
        previousMode: number | undefined,
    ): Promise<void> {
        if (this.writingTags.has(merged.mac) || this.content.isSending(merged.mac)) {
            return;
        }
        const drawing = merged.drawingAp;
        if (!drawing) {
            return;
        }
        const mode = merged.entries.get(drawing)?.contentMode;
        if (drawing === previousDrawing && mode === previousMode) {
            return;
        }
        if (mode === CONTENT_MODE_JSON_TEMPLATE || mode === CONTENT_MODE_EXTERNAL_IMAGE) {
            return;
        }
        const source = await this.getStateAsync(`tags.${merged.mac}.content.source`);
        if (source?.val === 'layout') {
            this.content.dropQueued(merged.mac);
            await this.setState(`tags.${merged.mac}.content.source`, 'ap', true);
            await this.scheduler?.refresh(merged.mac);
            this.log.warn(
                `Tag ${merged.mac}: content mode changed to ${mode} on the AP, switching content source to "ap" (no further sends)`,
            );
        }
    }

    private async markUnknownTags(): Promise<void> {
        const devices = await this.getDevicesAsync();
        for (const device of devices) {
            const parts = device._id.split('.');
            if (parts[2] !== 'tags') {
                continue;
            }
            const mac = parts[3];
            if (!this.registry.get(mac) && (await this.getObjectAsync(`tags.${mac}.status.available`))) {
                await this.writeReachable(`tags.${mac}`, 'status.available', false);
            }
        }
    }

    private async tick(): Promise<void> {
        this.reporter?.install();
        this.safe('monitoring', this.monitorTick());
        const now = Math.floor(Date.now() / 1000);
        const grace = Math.max(1, Number(this.config.offlineGraceMin) || 10) * 60;
        for (const tag of this.registry.tags()) {
            const state = availability(tag, now, grace);
            await this.writeReachable(`tags.${tag.mac}`, 'status.available', state.available);
        }
        await this.content.tick();
        await this.led.tick();
        this.safe('AP health', this.health.tick(Date.now()));
        for (const [apKey, client] of this.clients) {
            if (client.isOnline && this.firmware.due(apKey)) {
                await this.readSysInfo(apKey, client);
            }
        }
    }

    /**
     * Writes all states of one merged tag (or AP display).
     *
     * @param mac - tag MAC
     */
    public publishTag(mac: string): Promise<void> {
        const previous = this.publishChains.get(mac) ?? Promise.resolve();
        const next = previous.then(
            () => this.writeTagStates(mac),
            () => this.writeTagStates(mac),
        );
        this.publishChains.set(mac, next);
        const cleanup = (): void => {
            if (this.publishChains.get(mac) === next) {
                this.publishChains.delete(mac);
            }
        };
        next.then(cleanup, cleanup);
        return next;
    }

    private async writeTagStates(mac: string): Promise<void> {
        const merged = this.registry.get(mac);
        if (!merged) {
            return;
        }
        if (merged.isApDisplay) {
            const key = merged.displayOf;
            if (!key || !this.createdAps.has(key)) {
                return;
            }
            const own = merged.entries.get(key) ?? merged.measurement;
            await this.setStateChangedAsync(`aps.${key}.display.mac`, merged.mac, true);
            await this.setStateChangedAsync(`aps.${key}.display.alias`, merged.alias, true);
            await this.setStateChangedAsync(`aps.${key}.display.contentMode`, own.contentMode, true);
            const seen = toMs(own.lastseen);
            if (seen !== undefined) {
                await this.setStateChangedAsync(`aps.${key}.display.lastSeen`, seen, true);
            }
            return;
        }
        await this.ensureTagObjects(merged);
        const m = merged.measurement;
        const s = merged.settings;
        const base = `tags.${merged.mac}`;
        const grace = Math.max(1, Number(this.config.offlineGraceMin) || 10) * 60;
        const avail = availability(merged, Math.floor(Date.now() / 1000), grace);
        const lowBatV = Number(this.config.lowBatVoltage) || 2.4;
        const several = merged.drawingAps.length > 1 ? [...merged.drawingAps].sort().join(', ') : '';
        if (several !== (this.severalDrawing.get(merged.mac) ?? '')) {
            this.severalDrawing.set(merged.mac, several);
            if (several) {
                const counts =
                    merged.linkAp && merged.drawingAps.includes(merged.linkAp)
                        ? `the connecting AP ${merged.linkAp} counts as drawing AP`
                        : `AP ${merged.drawingAp ?? '?'} (reported last) counts as drawing AP`;
                this.log.warn(
                    `Tag ${merged.mac}: APs ${several} all have a drawing content mode (a "takes control" message between the APs was lost); ${counts}`,
                );
            }
        }
        const voltage = m.batteryMv && m.batteryMv !== 1337 ? m.batteryMv / 1000 : null;
        this.noteMonitorBattery(merged.mac, merged.alias, m.hwType, m.batteryMv);
        const values: Record<string, ioBroker.StateValue> = {
            'info.mac': merged.mac,
            'info.hwType': m.hwType,
            'info.firmware': m.ver !== undefined ? String(m.ver) : null,
            'info.hasNfc': (m.capabilities & CAPABILITY_NFC) !== 0,
            'status.available': avail.available,
            'status.unreachable': !avail.available,
            'status.lastSeen': avail.lastSeen !== undefined ? avail.lastSeen * 1000 : null,
            'status.nextCheckin': toMs(m.nextcheckin) ?? null,
            'status.nextUpdate': toMs(s.nextupdate) ?? null,
            'status.battery': batteryPercent(m.batteryMv) ?? null,
            'status.batteryVoltage': voltage,
            'status.lowBat': voltage !== null ? voltage < lowBatV : false,
            'status.rssi': m.RSSI,
            'status.lqi': m.LQI,
            'status.temperature': m.temperature,
            'status.pending': Math.max(...[...merged.entries.values()].map(r => r.pending ?? 0)),
            'status.updateCount': Math.max(...[...merged.entries.values()].map(r => r.updatecount ?? 0)),
            'status.wakeupReason': m.wakeupReason,
            'status.linkAp': merged.linkAp ?? '',
            'status.drawingAp': merged.drawingAp ?? '',
            'content.turned': await this.content.showsTurned(merged.mac),
        };
        if (!this.writingTags.has(merged.mac)) {
            Object.assign(values, {
                'settings.alias': merged.alias,
                'settings.contentMode': s.contentMode,
                'settings.modeConfig': s.modecfgjson ?? '',
                'settings.rotate': s.rotate,
                'settings.lut': s.lut,
                'settings.invert': s.invert === 1,
                'settings.drawingAp': merged.drawingAp ?? '',
            });
        }
        const wanted = this.wantedAp.get(merged.mac);
        if (wanted && merged.drawingAp === wanted) {
            this.wantedAp.delete(merged.mac);
            values['settings.drawingApWanted'] = '';
            this.log.info(`Tag ${merged.mac}: AP ${wanted} draws the tag now as wanted`);
        }
        values['status.suggestedDrawingAp'] = await this.radioPathHint(merged);
        for (const [id, val] of Object.entries(values)) {
            await this.writeOwnState(`${base}.${id}`, val, true, true);
        }
        await this.extendObjectAsync(base, { common: { name: merged.alias || merged.mac } });
        await this.updateTagType(merged);
    }

    private async radioPathHint(merged: MergedTag): Promise<string> {
        const source = await this.getStateAsync(`tags.${merged.mac}.content.source`);
        const hint =
            source?.val === 'layout' && merged.linkAp && merged.drawingAp && merged.linkAp !== merged.drawingAp
                ? merged.linkAp
                : '';
        if (hint !== (this.radioHint.get(merged.mac) ?? '')) {
            this.radioHint.set(merged.mac, hint);
            if (hint) {
                this.log.info(
                    `Tag ${merged.mac}: connected to AP ${hint}, drawn by AP ${merged.drawingAp}; switching to ${hint} is suggested (no notification between the APs needed), only on request`,
                );
            }
        }
        return hint;
    }

    private async updateTagType(merged: MergedTag): Promise<void> {
        const type = await this.tagType(merged.measurement.hwType, merged.linkAp ?? merged.drawingAp);
        const hasButton =
            (type?.options ?? []).includes('button') ||
            (merged.measurement.capabilities & CAPABILITY_WAKE_BUTTON) !== 0;
        if (hasButton) {
            await this.ensureOptionalStates(merged.mac, BUTTON_STATES);
            await this.setStateChangedAsync(`tags.${merged.mac}.info.hasButton`, true, true);
        }
        if ((type?.options ?? []).includes('led')) {
            await this.ensureOptionalStates(merged.mac, LED_STATES);
        }
        if (!type) {
            return;
        }
        const base = `tags.${merged.mac}`;
        await this.setStateChangedAsync(`${base}.info.model`, String(type.name ?? ''), true);
        await this.setStateChangedAsync(`${base}.info.width`, type.width, true);
        await this.setStateChangedAsync(`${base}.info.height`, type.height, true);
        await this.setStateChangedAsync(`${base}.info.palette`, JSON.stringify(type.colortable ?? {}), true);
        await this.setStateChangedAsync(`${base}.info.hasLed`, (type.options ?? []).includes('led'), true);
        await this.setStateChangedAsync(`${base}.info.hasButton`, hasButton, true);
    }

    private async ensureOptionalStates(mac: string, ids: string[]): Promise<void> {
        const created = this.createdOptional.get(mac) ?? new Set<string>();
        const missing = ids.filter(id => !created.has(id));
        const merged = this.registry.get(mac);
        if (missing.length === 0 || !merged) {
            return;
        }
        await this.ensureTagObjects(merged);
        await this.createStates(
            `tags.${mac}`,
            [...buttonStateDefs(), ...ledStateDefs()].filter(def => missing.includes(def.id)),
        );
        missing.forEach(id => created.add(id));
        this.createdOptional.set(mac, created);
    }

    private async messagingInstances(): Promise<string[]> {
        const ids: string[] = [];
        for (const name of Object.keys(NOTIFY_FORMATS)) {
            const view = await this.getObjectViewAsync('system', 'instance', {
                startkey: `system.adapter.${name}.`,
                endkey: `system.adapter.${name}.\u9999`,
            });
            ids.push(...(view?.rows ?? []).map(row => row.id));
        }
        return ids;
    }

    /**
     * True when presses and rules may act for this tag: not in the development mode without triggers and not against the
     * write guards.
     *
     * @param mac - tag MAC
     */
    public actionsAllowed(mac: string): boolean {
        return this.triggersOn && this.writeAllowed(mac);
    }

    private async loadButtons(): Promise<void> {
        const states = await this.getStatesAsync('tags.*.settings.buttons');
        for (const [id, state] of Object.entries(states ?? {})) {
            const mac = id.split('.')[3];
            const parsed = parseButtons(state?.val);
            if (parsed.ok) {
                this.actions.configure(mac, parsed.config);
            } else {
                this.log.warn(`Tag ${mac}: settings.buttons ignored (${parsed.error})`);
            }
        }
        for (const [id, state] of Object.entries((await this.getStatesAsync('tags.*.events.acknowledged')) ?? {})) {
            this.noteAcknowledged(id, state?.val);
        }
    }

    private noteAcknowledged(id: string, value: unknown): void {
        const mac = /(?:^|\.)tags\.([^.]+)\.events\.acknowledged$/.exec(id)?.[1];
        if (mac && typeof value === 'number' && value > 0) {
            this.lastAcknowledged.set(mac, value);
        }
    }

    /**
     * Checks and stores the actions of the buttons of a tag (`settings.buttons`). A state to write must exist and fit.
     *
     * @param mac - tag MAC
     * @param value - JSON text or object
     */
    public async setButtons(mac: string, value: unknown): Promise<{ ok: boolean; error?: string }> {
        const parsed = parseButtons(value);
        if (!parsed.ok) {
            return { ok: false, error: parsed.error };
        }
        for (const [button, action] of Object.entries(parsed.config.actions)) {
            const problem = action.set ? await this.actions.checkSet(action.set) : undefined;
            if (problem) {
                return { ok: false, error: `button ${button}: ${problem}` };
            }
        }
        await this.ensureOptionalStates(mac, BUTTON_STATES);
        this.actions.configure(mac, parsed.config);
        await this.setState(`tags.${mac}.settings.buttons`, buttonsJson(parsed.config), true);
        return { ok: true };
    }

    private async loadLedRules(): Promise<void> {
        const states = await this.getStatesAsync('tags.*.settings.led');
        for (const [id, state] of Object.entries(states ?? {})) {
            const mac = id.split('.')[3];
            const parsed = parseLedRule(state?.val);
            if (!parsed.ok) {
                this.log.warn(`Tag ${mac}: settings.led ignored (${parsed.error})`);
            } else if (parsed.rule) {
                await this.ledRules.configure(mac, parsed.rule, true);
            }
        }
    }

    /**
     * Checks and stores the LED rule of a tag (`settings.led`).
     *
     * @param mac - tag MAC
     * @param value - JSON text or object, empty or `{}` removes the rule
     */
    public async setLedRule(mac: string, value: unknown): Promise<{ ok: boolean; error?: string }> {
        const parsed = parseLedRule(value);
        if (!parsed.ok) {
            return { ok: false, error: parsed.error };
        }
        if (parsed.rule && (await this.lacksLed(mac))) {
            return { ok: false, error: NO_LED };
        }
        await this.ensureOptionalStates(mac, LED_STATES);
        await this.setState(`tags.${mac}.settings.led`, ledRuleJson(parsed.rule), true);
        await this.ledRules.configure(mac, parsed.rule);
        return { ok: true };
    }

    /**
     * Actions of the buttons of a tag.
     *
     * @param mac - tag MAC
     */
    public buttonsOf(mac: string): ButtonsConfig | undefined {
        return this.actions.configOf(mac);
    }

    /**
     * LED rule of a tag.
     *
     * @param mac - tag MAC
     */
    public ledRuleOf(mac: string): LedRuleConfig | undefined {
        return this.ledRules.ruleOf(mac);
    }

    /** Instances of the supported messaging adapters. */
    public notifyInstances(): Promise<NotifyInstance[]> {
        return this.notifier.instances();
    }

    /**
     * Sends the message of a button now.
     *
     * @param mac - tag MAC
     * @param message - message
     * @param button - button number for the placeholder
     */
    public sendButtonMessage(mac: string, message: ButtonMessage, button: number): Promise<NotifyResult> {
        return this.actions.sendMessage(mac, message, button, Date.now());
    }

    private async lacksLed(mac: string): Promise<boolean> {
        const merged = this.registry.get(mac);
        const type = merged && (await this.tagType(merged.measurement.hwType, merged.linkAp ?? merged.drawingAp));
        return type !== undefined && !(type.options ?? []).includes('led');
    }

    /**
     * Open LED command of a tag, see `LedQueue.holds`.
     *
     * @param mac - tag MAC
     */
    public ledHold(mac: string): 'wait' | 'pass' | undefined {
        return this.led.holds(mac);
    }

    /**
     * Returns the tag type, read from the given AP or any other.
     *
     * @param hwType - hardware type
     * @param preferredAp - AP to ask first
     */
    public async tagType(hwType: number, preferredAp?: string): Promise<TagType | undefined> {
        const order = [preferredAp, ...this.clients.keys()].filter((key): key is string => !!key);
        for (const key of order) {
            const type = await this.clients.get(key)?.getTagType(hwType);
            if (type) {
                return type;
            }
        }
        return undefined;
    }

    private async ensureApObjects(ap: ApEntry): Promise<void> {
        const base = `aps.${ap.key}`;
        await this.extendObjectAsync(base, { type: 'device', common: { name: ap.key }, native: { host: ap.host } });
        await this.createStates(base, apStateDefs());
        await this.setStateChangedAsync(`${base}.info.host`, ap.host, true);
        await this.writeReachable(base, 'info.online', false);
        this.createdAps.add(ap.key);
        this.apItems.set(ap.key, []);
    }

    /**
     * States added in a later version (`content.warning`, `status.unreachable`) for every existing tag device, also
     * for tags no AP knows any more, before any of them is written. `status.unreachable` starts as the opposite of the
     * stored `status.available`.
     */
    private async ensureNewTagStates(): Promise<void> {
        const added = new Set([
            'content.warning',
            UNREACHABLE_OF['status.available'],
            'content.pages',
            'content.page',
            'content.pageCount',
            'content.pageName',
            'cmd.pageNext',
            'cmd.pagePrev',
            'cmd.pageHome',
            'content.notice',
            'content.noticesToday',
            'cmd.notice',
            ...MONITOR_TAG_STATES.map(def => def.id),
        ]);
        const defs = tagStateDefs([...this.clients.keys()], this.contentModes).filter(def => added.has(def.id));
        await this.ensureNewDeviceStates('tags', defs, 'status.available');
    }

    /**
     * `info.unreachable` (added in 0.6.0) for every existing AP device, also for APs no longer configured, starting
     * as the opposite of the stored `info.online`.
     */
    private async ensureNewApStates(): Promise<void> {
        const defs = apStateDefs().filter(def => def.id === UNREACHABLE_OF['info.online']);
        await this.ensureNewDeviceStates('aps', defs, 'info.online');
    }

    private async ensureNewDeviceStates(folder: string, defs: StateDef[], reachableId: ReachableId): Promise<void> {
        const view = await this.getObjectViewAsync('system', 'device', {
            startkey: `${this.namespace}.${folder}.`,
            endkey: `${this.namespace}.${folder}.\u9999`,
        });
        for (const row of view?.rows ?? []) {
            const key = row.id.slice(this.namespace.length + 1).split('.')[1];
            if (key) {
                await this.createStates(`${folder}.${key}`, defs);
                await syncUnreachable(this.reachability, `${folder}.${key}`, reachableId);
            }
        }
    }

    private writeReachable(base: string, reachableId: ReachableId, reachable: boolean): Promise<void> {
        return writeReachable(this.reachability, base, reachableId, reachable);
    }

    private async ensureTagObjects(merged: MergedTag): Promise<void> {
        if (this.createdTags.has(merged.mac)) {
            return;
        }
        if (normalizeTagMac(merged.mac) !== merged.mac) {
            throw new Error(`unexpected MAC format: ${JSON.stringify(merged.mac).slice(0, 40)}`);
        }
        const base = `tags.${merged.mac}`;
        await this.extendObjectAsync(base, {
            type: 'device',
            common: { name: merged.alias || merged.mac },
            native: { mac: merged.mac },
        });
        await this.createStates(base, tagStateDefs([...this.clients.keys()], this.contentModes));
        this.createdTags.add(merged.mac);
    }

    private async createStates(base: string, defs: StateDef[]): Promise<void> {
        const channels = new Set(defs.map(def => def.id.split('.')[0]));
        for (const channel of channels) {
            await this.extendObjectAsync(`${base}.${channel}`, {
                type: 'channel',
                common: { name: CHANNEL_NAMES[channel] ?? channel },
                native: {},
            });
        }
        for (const def of defs) {
            const common: ioBroker.StateCommon = {
                name: def.name,
                type: def.type,
                role: def.role,
                read: def.read ?? true,
                write: def.write ?? false,
            };
            if (def.unit) {
                common.unit = def.unit;
            }
            if (def.states) {
                common.states = def.states;
            }
            if (def.def !== undefined) {
                common.def = def.def;
            }
            await this.extendObjectAsync(`${base}.${def.id}`, { type: 'state', common, native: {} });
        }
    }

    private async onSys(apKey: string, sys: SysStatus, receivedAt: number): Promise<void> {
        const base = `aps.${apKey}.info`;
        const map: [string, unknown][] = [
            ['heap', sys.heap],
            ['fsFree', sys.littlefsfree],
            ['psFree', sys.psfree],
            ['uptime', sys.uptime],
            ['wifiRssi', sys.rssi],
            ['apState', sys.apstate],
            ['runState', sys.runstate],
            ['lowBatteryCount', sys.lowbattcount],
            ['timeoutCount', sys.timeoutcount],
        ];
        for (const [id, value] of map) {
            if (typeof value === 'number') {
                await this.setStateChangedAsync(`${base}.${id}`, value, true);
            }
        }
        const now = receivedAt;
        await this.setState(`${base}.lastSeen`, now, true);
        const client = this.clients.get(apKey);
        if (typeof sys.apstate === 'number') {
            this.firmware.noteRadioState(apKey, sys.apstate, now);
        }
        const due =
            typeof sys.uptime === 'number'
                ? this.firmware.noteUptime(apKey, sys.uptime, now)
                : this.firmware.due(apKey, now);
        await this.health.onSys(apKey, sys, now);
        if (due && client) {
            this.log.debug(`AP ${apKey}: reading the firmware again`);
            await this.readSysInfo(apKey, client);
        }
    }

    private async onApConfig(apKey: string, config: ApConfig): Promise<void> {
        for (const setting of AP_SETTINGS) {
            const raw = config[setting.key];
            if (raw === undefined) {
                continue;
            }
            const value =
                setting.kind === 'switch' ? Number(raw) === 1 : setting.kind === 'text' ? String(raw) : Number(raw);
            await this.setStateChangedAsync(`aps.${apKey}.settings.${setting.key}`, value, true);
        }
        if (config.stopsleep !== undefined || config.maxsleep !== undefined) {
            const warning = Number(config.stopsleep) === 1 || Number(config.maxsleep) < 2;
            const previous = await this.getStateAsync(`aps.${apKey}.info.sleepWarning`);
            await this.setStateChangedAsync(`aps.${apKey}.info.sleepWarning`, warning, true);
            if (warning && previous?.val !== true) {
                this.log.warn(
                    `AP ${apKey}: stopsleep=${config.stopsleep}, maxsleep=${config.maxsleep} keeps tags awake and drains their batteries; recommended: stopsleep 0, maxsleep 10`,
                );
            }
        }
        if (typeof config.apstate === 'string' || typeof config.apstate === 'number') {
            await this.setStateChangedAsync(`aps.${apKey}.info.apState`, Number(config.apstate), true);
            if (this.config.connectionMode === 'poll') {
                this.firmware.noteRadioState(apKey, Number(config.apstate));
                await this.health.onRadioState(apKey, Number(config.apstate), Date.now());
            }
        }
    }

    private async onOnline(apKey: string, online: boolean): Promise<void> {
        await this.writeReachable(`aps.${apKey}`, 'info.online', online);
        const all = this.apKeys.every(key => this.clients.get(key)?.isOnline === true);
        await this.setStateChangedAsync('info.connection', this.apKeys.length > 0 && all, true);
    }

    private async onApLog(apKey: string, text: string): Promise<void> {
        this.log.debug(`AP ${apKey}: ${text}`);
        const match = /^([0-9A-F]{16}) reports xfer complete/.exec(text);
        if (!match) {
            await this.content.onApLog(apKey, text);
        } else if (this.led.complete(match[1], apKey) === 'image') {
            await this.transferCompleted(match[1], apKey);
        }
    }

    private async transferCompleted(mac: string, apKey: string): Promise<void> {
        await this.content.onApLog(apKey, `${mac} reports xfer complete`);
        await this.led.afterImage(mac);
        if (this.registry.get(mac)?.linkAp === apKey) {
            await this.previews.onTransferComplete(mac);
        }
    }

    private async onApError(apKey: string, text: string): Promise<void> {
        this.log.info(`AP ${apKey} error: ${text}`);
        this.health.onApError(apKey, text, Date.now());
        await this.content.onApError(apKey, text);
    }

    /**
     * Passes the decoded AP preview to the self test of the image way.
     *
     * @param mac - tag MAC
     * @param result - decoded image or reason
     * @param result.image - decoded AP preview
     * @param result.error - why there is no image
     */
    public async onPreviewDecoded(mac: string, result: { image?: DecodedImage; error?: string }): Promise<void> {
        await this.content.onPreview(mac, result);
    }

    /**
     * Copy of an image of a tag with Wi-Fi codes covered.
     *
     * @param mac - tag MAC
     * @param image - image as the AP has it
     */
    public coverCodes(mac: string, image: DecodedImage): Promise<DecodedImage> {
        return this.content.coverCodes(mac, image);
    }

    /**
     * Writes a state of this instance; `null` removes the value instead, because the object types (number, boolean)
     * do not allow `null` as a value.
     *
     * @param id - id relative to the namespace
     * @param value - new value, `null` for "no value"
     * @param ack - acknowledge flag
     * @param onlyChanged - write only when the value changed
     */
    private async writeOwnState(
        id: string,
        value: ioBroker.StateValue,
        ack: boolean,
        onlyChanged = false,
    ): Promise<void> {
        if (value === null) {
            if (await this.getStateAsync(id)) {
                await this.delStateAsync(id);
            }
            return;
        }
        if (onlyChanged) {
            await this.setStateChangedAsync(id, value, ack);
        } else {
            await this.setState(id, value, ack);
        }
    }

    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        this.scheduler?.onStateChange(id, state);
        this.pages?.onStateChange(id, state);
        await this.ledRules.onStateChange(id, state);
        if (!state || !id.startsWith(`${this.namespace}.`)) {
            return;
        }
        const parts = id.split('.');
        if (parts[2] === 'settings' && parts[3] === 'sendAllowlist') {
            if (!state.ack) {
                await this.writeSendAllowlist(state.val);
            }
            return;
        }
        if (state.ack) {
            if (parts[2] === 'tags' && parts[4] === 'content' && TRIGGER_INPUTS.has(parts[5])) {
                await this.scheduler?.refresh(parts[3]);
            }
            if (parts[2] === 'tags' && parts[4] === 'content' && (parts[5] === 'layout' || parts[5] === 'source')) {
                await this.content.checkAssignment(parts[3]);
            }
            return;
        }
        if (parts[2] === 'tags') {
            const mac = parts[3];
            if (parts[4] === 'settings') {
                await this.writeTagSetting(mac, parts[5], state.val, id);
            } else if (parts[4] === 'cmd' && parts[5] === 'led') {
                await this.runLedCommand(mac, state.val, id);
            } else if (parts[4] === 'cmd' && parts[5] === 'notice') {
                await this.runNoticeCommand(mac, state.val, id);
            } else if (parts[4] === 'cmd' && state.val) {
                await this.runTagCommand(mac, parts[5], id);
            } else if (parts[4] === 'content' && parts[5] === 'trigger') {
                await this.writeTrigger(mac, state.val, id);
            } else if (parts[4] === 'content' && parts[5] === 'pages') {
                await this.writePages(mac, state.val, id);
            } else if (parts[4] === 'content' && parts[5] === 'page') {
                await this.writePage(mac, state.val, id);
            } else if (parts[4] === 'events' && parts[5] === 'acknowledged') {
                await this.writeAcknowledged(mac, state.val, id);
            } else if (parts[4] === 'content') {
                await this.setState(id, state.val, true);
            }
        } else if (parts[2] === 'aps') {
            const key = parts[3];
            if (parts[4] === 'settings') {
                this.queueApSetting(key, parts[5], state.val, id);
            } else if (parts[4] === 'cmd' && state.val) {
                await this.runApCommand(key, parts[5], id);
            }
        }
    }

    private async ensureInstanceObjects(ids: string[]): Promise<void> {
        const ioPackage = JSON.parse(readFileSync(join(packageRoot(), 'io-package.json'), 'utf8')) as {
            instanceObjects?: (ioBroker.Object & { _id: string })[];
        };
        const definitions = ioPackage.instanceObjects ?? [];
        for (const id of ids) {
            const definition = definitions.find(entry => entry._id === id);
            if (definition) {
                const { _id, ...object } = definition;
                if (_id === '') {
                    await this.setForeignObjectNotExistsAsync(String(this.namespace), object);
                } else {
                    await this.setObjectNotExistsAsync(_id, object);
                }
            }
        }
        for (const definition of definitions) {
            const name = definition.common?.name;
            const id = definition._id === '' ? String(this.namespace) : `${this.namespace}.${definition._id}`;
            const existing = name ? await this.getForeignObjectAsync(id) : null;
            if (existing && JSON.stringify(existing.common?.name) !== JSON.stringify(name)) {
                await this.extendForeignObjectAsync(id, { common: { name } });
            }
        }
        if ((await this.getStateAsync('settings.sendAllowlist')) === null) {
            await this.setState('settings.sendAllowlist', '[]', true);
        }
    }

    /** Removes `null` values written by versions up to 0.3.0 (the object types do not allow `null`). */
    private async clearNullStates(): Promise<void> {
        const states = await this.getStatesAsync('*');
        for (const [id, state] of Object.entries(states ?? {})) {
            if (state && state.val === null) {
                await this.delForeignStateAsync(id);
            }
        }
    }

    private allowlistText(): string {
        return this.sendAllowlist === undefined ? 'none (list invalid)' : this.sendAllowlist.join(', ') || 'none';
    }

    private async writeSendAllowlist(value: ioBroker.StateValue): Promise<void> {
        const parsed = parseSendAllowlist(value);
        if (!parsed) {
            this.log.warn(
                `settings.sendAllowlist not accepted (expected a JSON list of 16-digit MACs), keeping: ${this.allowlistText()}`,
            );
            await this.setState('settings.sendAllowlist', JSON.stringify(this.sendAllowlist ?? []), true);
            return;
        }
        this.sendAllowlist = parsed;
        await this.setState('settings.sendAllowlist', JSON.stringify(parsed), true);
        this.log.info(`Send guard allowlist: ${this.allowlistText()}${this.config.sendGuard ? '' : ' (guard off)'}`);
    }

    private async writeAcknowledged(mac: string, value: ioBroker.StateValue, id: string): Promise<void> {
        if (value === null || value === '' || value === 0) {
            this.lastAcknowledged.delete(mac);
            await this.writeOwnState(id, null, true);
            return;
        }
        const time = typeof value === 'number' ? value : new Date(String(value)).getTime();
        if (Number.isFinite(time) && time > 0) {
            this.lastAcknowledged.set(mac, time);
            await this.setState(id, time, true);
            return;
        }
        this.log.warn(`Tag ${mac}: events.acknowledged not accepted, expected a time in ms`);
        await this.writeOwnState(id, this.lastAcknowledged.get(mac) ?? null, true);
    }

    private async writePages(mac: string, value: ioBroker.StateValue, id: string): Promise<void> {
        if (!this.pages) {
            return;
        }
        const written = await this.pages.write(mac, value);
        if (written.ok) {
            return;
        }
        const reason = `content.pages not accepted: ${written.error}`;
        this.log.warn(`Tag ${mac}: ${reason}`);
        await this.setState(`tags.${mac}.content.lastError`, reason, true);
        await this.setState(id, written.text, true);
    }

    private async writePage(mac: string, value: ioBroker.StateValue, id: string): Promise<void> {
        const answer = await this.pages?.command(mac, value);
        if (answer && !answer.ok && answer.error) {
            this.log.warn(`Tag ${mac}: content.page not accepted: ${answer.error}`);
        }
        await this.setState(id, this.pages?.visibleOf(mac) ?? 1, true);
    }

    private async writeTrigger(mac: string, value: ioBroker.StateValue, id: string): Promise<void> {
        const parsed = parseTrigger(value);
        if (parsed.ok) {
            await this.setState(id, JSON.stringify(parsed.trigger), true);
            return;
        }
        const reason = `content.trigger not accepted: ${parsed.error}`;
        this.log.warn(`Tag ${mac}: ${reason}`);
        await this.setState(`tags.${mac}.content.lastError`, reason, true);
        await this.setState(id, this.scheduler?.validTrigger(mac) ?? '{"mode":"command"}', true);
    }

    /**
     * Target AP for writes to a tag: the drawing AP, without one the linked AP (rule of 3.2, E5).
     *
     * @param merged - merged tag
     */
    public writeTarget(merged: MergedTag): string | undefined {
        return merged.drawingAp ?? merged.linkAp;
    }

    /**
     * Target AP for contents: the wanted drawing AP when it is the AP the tag is connected to, differs from the drawing
     * AP and accepts writes (the content goes there directly and that AP takes control, 3.2), else `writeTarget`.
     *
     * @param merged - merged tag
     */
    public contentTarget(merged: MergedTag): string | undefined {
        const wanted = this.wantedAp.get(merged.mac);
        const usable =
            !!wanted &&
            wanted === merged.linkAp &&
            wanted !== merged.drawingAp &&
            this.clients.get(wanted)?.writable === true;
        return usable ? wanted : this.writeTarget(merged);
    }

    /**
     * Called by the content service after a content went to an AP: when that was the wanted drawing AP, all APs are
     * read back so that the registry knows who draws now, and a fulfilled wish is cleared.
     *
     * @param mac - tag MAC
     * @param target - AP that got the content
     */
    public async afterContentSent(mac: string, target: string): Promise<void> {
        if (this.wantedAp.get(mac) !== target) {
            return;
        }
        for (const [key, client] of this.clients) {
            const record = await client.getTag(mac).catch(() => undefined);
            if (record) {
                this.registry.update(key, record);
            }
        }
        await this.publishTag(mac);
    }

    /**
     * True when the write guards allow writes to this tag (send guard of the instance and development guard).
     *
     * @param mac - tag MAC
     */
    public writeAllowed(mac: string): boolean {
        return this.guard.allowTag(mac);
    }

    /**
     * Stores the wanted drawing AP of a tag (empty = none). It takes effect with the next send of a layout.
     *
     * @param mac - tag MAC
     * @param value - AP key or empty
     */
    public async setWantedDrawingAp(mac: string, value: string): Promise<{ ok: boolean; error?: string }> {
        const merged = this.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        if (value && value !== merged.linkAp) {
            return {
                ok: false,
                error: `only the AP the tag is connected to (${merged.linkAp ?? 'none'}) can be the wanted drawing AP`,
            };
        }
        const wanted = value === merged.drawingAp ? '' : value;
        if (wanted) {
            this.wantedAp.set(mac, wanted);
        } else {
            this.wantedAp.delete(mac);
        }
        await this.setState(`tags.${mac}.settings.drawingApWanted`, wanted, true);
        return { ok: true };
    }

    /**
     * Writes tag settings to the AP that draws the tag, reads them back and acknowledges.
     *
     * @param mac - tag MAC
     * @param fields - settings in `/save_cfg` notation
     */
    public async writeTagConfig(
        mac: string,
        fields: Partial<Record<'alias' | 'contentmode' | 'modecfgjson' | 'rotate' | 'lut' | 'invert', string | number>>,
    ): Promise<{ ok: boolean; ap?: string; mismatch?: string[]; record?: TagRecord; error?: string }> {
        const merged = this.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        const target = this.writeTarget(merged);
        const client = target ? this.clients.get(target) : undefined;
        if (!target || !client) {
            return { ok: false, error: `no AP for tag ${mac}` };
        }
        const previousDrawing = merged.drawingAp;
        const previousMode = previousDrawing ? merged.entries.get(previousDrawing)?.contentMode : undefined;
        this.writingTags.set(mac, (this.writingTags.get(mac) ?? 0) + 1);
        try {
            await client.saveCfg(mac, fields);
            const record = await client.getTag(mac);
            if (!record) {
                return { ok: false, ap: target, error: 'tag not found after writing' };
            }
            this.registry.update(target, record);
            const mismatch = Object.entries(fields)
                .filter(([field, value]) => String(record[RECORD_FIELD[field]]) !== String(value))
                .map(([field]) => field);
            return { ok: mismatch.length === 0, ap: target, mismatch, record };
        } catch (error) {
            return { ok: false, ap: target, error: (error as Error).message };
        } finally {
            const count = (this.writingTags.get(mac) ?? 1) - 1;
            if (count <= 0) {
                this.writingTags.delete(mac);
            } else {
                this.writingTags.set(mac, count);
            }
            await this.publishTag(mac);
            const after = this.registry.get(mac);
            if (after && count <= 0) {
                await this.checkConflict(after, previousDrawing, previousMode);
                await this.content.checkRotation(this.registry.get(mac) ?? after);
            }
        }
    }

    /**
     * True while settings of a tag are being written to an AP.
     *
     * @param mac - tag MAC
     */
    public isWritingTag(mac: string): boolean {
        return this.writingTags.has(mac);
    }

    /**
     * Whether the tag shows an image for a tag mounted turned by 90 degrees.
     *
     * @param mac - tag MAC
     */
    public showsTurned(mac: string): Promise<boolean> {
        return this.content.showsTurned(mac);
    }

    private async rotationProblem(mac: string, value: string | number): Promise<string | undefined> {
        const merged = this.registry.get(mac);
        if (!merged || Number(value) === Number(merged.settings.rotate ?? 0)) {
            return undefined;
        }
        const type = await this.tagType(merged.measurement.hwType, merged.linkAp ?? merged.drawingAp);
        return !type || rotationsFor(type.width, type.height).includes(Number(value))
            ? undefined
            : 'only 0 and 2 (0° and 180°) work on a display that is not square; for a tag mounted turned by 90° use a layout with swapped width and height';
    }

    private async writeTagSetting(mac: string, setting: string, value: ioBroker.StateValue, id: string): Promise<void> {
        if (setting === 'drawingApWanted') {
            const result = await this.setWantedDrawingAp(mac, String(value ?? ''));
            if (!result.ok) {
                this.log.warn(`Tag ${mac}: drawingApWanted not accepted: ${result.error}`);
                await this.setState(id, this.wantedAp.get(mac) ?? '', true);
            }
            return;
        }
        if (setting === 'drawingAp') {
            const result = await this.changeDrawingAp(mac, String(value ?? ''));
            if (!result.ok) {
                this.log.warn(`Tag ${mac}: changing the drawing AP failed: ${result.error}`);
                await this.setState(`tags.${mac}.content.lastError`, String(result.error), true);
            }
            await this.publishTag(mac);
            return;
        }
        if (setting === 'buttons') {
            const result = await this.setButtons(mac, value);
            if (!result.ok) {
                this.log.warn(`Tag ${mac}: settings.buttons not accepted: ${result.error}`);
                await this.setState(id, buttonsJson(this.actions.configOf(mac) ?? { actions: {} }), true);
            }
            return;
        }
        if (setting === 'led') {
            const result = await this.setLedRule(mac, value);
            if (!result.ok) {
                this.log.warn(`Tag ${mac}: settings.led not accepted: ${result.error}`);
                await this.setState(id, ledRuleJson(this.ledRules.ruleOf(mac)), true);
            }
            return;
        }
        const field = TAG_FIELD_MAP[setting];
        if (!field) {
            return;
        }
        const checked = validateTagField(field, value);
        const problem =
            typeof checked === 'object'
                ? checked.error
                : field === 'rotate'
                  ? await this.rotationProblem(mac, checked)
                  : undefined;
        if (typeof checked === 'object' || problem) {
            this.log.warn(`Tag ${mac}: ${setting} not written: ${problem}`);
            const merged = this.registry.get(mac);
            if (merged) {
                await this.setState(id, this.settingValue(merged, setting), true);
            }
            return;
        }
        const result = await this.writeTagConfig(mac, { [field]: checked });
        if (result.ok) {
            this.log.info(`Tag ${mac}: ${setting} written to AP ${result.ap} and read back`);
        } else {
            const reason =
                result.error ?? `AP ${result.ap} reports a different value for ${result.mismatch?.join(', ')}`;
            this.log.warn(`Tag ${mac}: writing ${setting} failed: ${reason}`);
            await this.setState(`tags.${mac}.content.lastError`, reason, true);
            const merged = this.registry.get(mac);
            if (merged) {
                await this.setState(id, this.settingValue(merged, setting), true);
            }
        }
    }

    private settingValue(merged: MergedTag, setting: string): ioBroker.StateValue {
        const s = merged.settings;
        switch (setting) {
            case 'alias':
                return merged.alias;
            case 'contentMode':
                return s.contentMode;
            case 'modeConfig':
                return s.modecfgjson ?? '';
            case 'invert':
                return s.invert === 1;
            default:
                return (s as unknown as Record<string, ioBroker.StateValue>)[setting] ?? null;
        }
    }

    /**
     * Makes another AP the drawing AP: the settings of the current drawing AP are saved there (or the last sent
     * JSON is uploaded there when the content comes from a layout).
     *
     * @param mac - tag MAC
     * @param target - AP key
     */
    public async changeDrawingAp(mac: string, target: string): Promise<{ ok: boolean; error?: string }> {
        const merged = this.registry.get(mac);
        const client = this.clients.get(target);
        if (!merged || !client || !merged.entries.has(target)) {
            return { ok: false, error: `AP ${target} does not know tag ${mac}` };
        }
        if (merged.drawingAp === target) {
            if (this.wantedAp.delete(mac)) {
                await this.setState(`tags.${mac}.settings.drawingApWanted`, '', true);
            }
            return { ok: true };
        }
        const source = merged.settings;
        const previousDrawing = merged.drawingAp;
        const previousMode = previousDrawing ? merged.entries.get(previousDrawing)?.contentMode : undefined;
        const layoutJson = await this.content.lastSentJson(mac);
        const sourceState = await this.getStateAsync(`tags.${mac}.content.source`);
        const useLayout = sourceState?.val === 'layout' && !!layoutJson;
        if (!useLayout && !isDrawingContentMode(source.contentMode)) {
            return { ok: false, error: 'no AP draws this tag yet; choose a content mode first' };
        }
        this.writingTags.set(mac, (this.writingTags.get(mac) ?? 0) + 1);
        try {
            if (useLayout) {
                await this.content.uploadTo(mac, target, layoutJson);
            } else {
                await client.saveCfg(mac, {
                    contentmode: source.contentMode,
                    modecfgjson: source.modecfgjson ?? '',
                    rotate: source.rotate,
                    lut: source.lut,
                    invert: source.invert,
                });
            }
            for (const [key, apClient] of this.clients) {
                const record = await apClient.getTag(mac).catch(() => undefined);
                if (record) {
                    this.registry.update(key, record);
                }
            }
            const after = this.registry.get(mac);
            if (after?.drawingAp === target) {
                await this.content.moveRotation(mac, target);
            }
            if (after?.drawingAp === target && this.wantedAp.delete(mac)) {
                await this.setState(`tags.${mac}.settings.drawingApWanted`, '', true);
            }
            return after?.drawingAp === target
                ? { ok: true }
                : { ok: false, error: `drawing AP is ${after?.drawingAp ?? 'none'} after writing` };
        } catch (error) {
            return { ok: false, error: (error as Error).message };
        } finally {
            const count = (this.writingTags.get(mac) ?? 1) - 1;
            if (count <= 0) {
                this.writingTags.delete(mac);
            } else {
                this.writingTags.set(mac, count);
            }
            const after = this.registry.get(mac);
            if (after && count <= 0) {
                await this.checkConflict(after, previousDrawing, previousMode);
            }
        }
    }

    /**
     * Runs a tag command at the right AP: refresh at the drawing AP, the others at the linked AP.
     *
     * @param mac - tag MAC
     * @param command - command name of the state (`refresh`, `clear`, `reboot`, `scan`, `deepSleep`)
     */
    public async tagCommand(mac: string, command: string): Promise<{ ok: boolean; ap?: string; error?: string }> {
        const merged = this.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        const cmd = CMD_MAP[command] ?? (TAG_COMMANDS as readonly string[]).find(c => c === command);
        if (!cmd) {
            return { ok: false, error: `unknown command ${command}` };
        }
        const target = cmd === 'refresh' ? this.writeTarget(merged) : (merged.linkAp ?? this.writeTarget(merged));
        const client = target ? this.clients.get(target) : undefined;
        if (!client) {
            return { ok: false, error: 'no AP available' };
        }
        if ((cmd === 'reboot' || cmd === 'scan') && !merged.linkAp) {
            return { ok: false, error: `${cmd} needs a locally connected tag` };
        }
        try {
            await client.tagCmd(mac, cmd);
            return { ok: true, ap: target };
        } catch (error) {
            return { ok: false, ap: target, error: (error as Error).message };
        }
    }

    private tagImage(mac: string, message: Record<string, unknown>): Promise<Record<string, unknown>> {
        const folder = `${this.namespace}.previews`;
        const dataDir = utils.getAbsoluteInstanceDataDir(this);
        const previews = this.previews;
        return getTagImage(
            {
                namespace: this.namespace,
                tagName: tag => {
                    const merged = this.registry.get(tag);
                    return merged && !merged.isApDisplay ? merged.alias || tag : undefined;
                },
                contentState: async tag => (await this.getStateAsync(`tags.${tag}.content.state`))?.val,
                lastImage: tag => previews?.lastImage(tag),
                read: async tag => previews?.read(tag),
                writeFile: (name, data) => this.writeFileAsync(folder, name, data),
                writeDataFile: async (name, data) => {
                    const file = join(dataDir, name);
                    await mkdir(dirname(file), { recursive: true });
                    const temporary = `${file}.${process.pid}-${++this.tmpSequence}.tmp`;
                    await writeFile(temporary, data);
                    await rename(temporary, file);
                    return file;
                },
            },
            mac,
            message,
        );
    }

    private async forgetTagImages(mac: string): Promise<void> {
        const folder = `${this.namespace}.previews`;
        const dataDir = utils.getAbsoluteInstanceDataDir(this);
        for (let scale = 1; scale <= 4; scale++) {
            if (await this.fileExistsAsync(folder, `${mac}-image-${scale}.png`)) {
                await this.delFileAsync(folder, `${mac}-image-${scale}.png`);
            }
            await rm(join(dataDir, 'tag-image', `${mac}-${scale}.png`), { force: true });
        }
    }

    private async runNoticeCommand(mac: string, value: ioBroker.StateValue, id: string): Promise<void> {
        const text =
            typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value);
        let answer: { ok: boolean; error?: string } | undefined;
        if (!this.notices) {
            answer = { ok: false, error: 'notices not ready' };
        } else if (text === '') {
            answer = await this.notices.end(mac, 'ended by cmd.notice');
        } else if (text.startsWith('{')) {
            let message: unknown;
            try {
                message = JSON.parse(text);
            } catch {
                message = undefined;
            }
            answer =
                message && typeof message === 'object' && !Array.isArray(message)
                    ? await this.notices.show(mac, message as Record<string, unknown>)
                    : { ok: false, error: 'cmd.notice is not valid JSON' };
        } else {
            answer = await this.notices.show(mac, { text });
        }
        if (!answer.ok) {
            this.log.warn(`Tag ${mac}: notice failed: ${answer.error}`);
            await this.writeOwnState(`tags.${mac}.content.lastError`, String(answer.error), true);
        }
        await this.setState(id, await acknowledgedNotice(value, layout => this.content.hasSecrets(layout)), true);
    }

    private async runLedCommand(mac: string, value: ioBroker.StateValue, id: string): Promise<void> {
        if (typeof value === 'string' && value.trim() !== '') {
            const result = await this.ledCommand(mac, value);
            if (!result.ok) {
                this.log.warn(`Tag ${mac}: command led failed: ${result.error}`);
            }
        }
        await this.setState(id, value, true);
    }

    /**
     * Flashes the LED of a tag.
     *
     * @param mac - tag MAC
     * @param value - pattern as JSON text or object, see `parseLedPattern`
     */
    public async ledCommand(mac: string, value: unknown): Promise<LedAnswer> {
        const parsed = parseLedPattern(value);
        return parsed.ok ? this.flashLed(mac, encodeLedPattern(parsed.pattern)) : parsed;
    }

    /**
     * Gives an LED pattern to a tag, after an open transfer.
     *
     * @param mac - tag MAC
     * @param hex - pattern as hex text
     */
    public async flashLed(mac: string, hex: string): Promise<LedAnswer> {
        if (await this.lacksLed(mac)) {
            return { ok: false, error: NO_LED };
        }
        return this.led.request(mac, hex);
    }

    private async runTagCommand(mac: string, command: string, id: string): Promise<void> {
        try {
            if (command === 'send') {
                await this.content.sendByCommand(mac);
                return;
            }
            const pageCommands: Record<string, string> = { pageNext: 'next', pagePrev: 'prev', pageHome: 'home' };
            if (pageCommands[command]) {
                const answer = await this.pages?.command(mac, pageCommands[command]);
                if (answer && !answer.ok) {
                    this.log.warn(`Tag ${mac}: command ${command} failed: ${answer.error}`);
                }
                return;
            }
            const result =
                command === 'ledStop' ? await this.flashLed(mac, LED_STOP) : await this.tagCommand(mac, command);
            if (!result.ok) {
                this.log.warn(`Tag ${mac}: command ${command} failed: ${result.error}`);
                await this.setState(`tags.${mac}.content.lastError`, String(result.error), true);
            }
        } catch (error) {
            this.log.warn(`Tag ${mac}: command ${command} failed: ${(error as Error).message}`);
        } finally {
            await this.setState(id, false, true);
        }
    }

    private queueApSetting(key: string, setting: string, value: ioBroker.StateValue, id: string): void {
        const def = AP_SETTINGS.find(s => s.key === setting);
        if (!def || !def.writable) {
            this.log.warn(`AP ${key}: setting ${setting} is not writable via states`);
            void this.restoreApSetting(key, setting, id);
            return;
        }
        const buffer = this.apWriteBuffer.get(key) ?? {};
        buffer[setting] = value;
        this.apWriteBuffer.set(key, buffer);
        if (this.apWriteTimers.get(key)) {
            this.clearTimeout(this.apWriteTimers.get(key));
        }
        this.apWriteTimers.set(
            key,
            this.setTimeout(() => {
                this.apWriteTimers.set(key, undefined);
                void this.flushApSettings(key);
            }, 1000),
        );
    }

    private async restoreApSetting(key: string, setting: string, id: string): Promise<void> {
        const raw = this.clients.get(key)?.lastApConfig?.[setting];
        if (raw !== undefined) {
            const def = AP_SETTINGS.find(s => s.key === setting);
            const value = def?.kind === 'switch' ? Number(raw) === 1 : def?.kind === 'text' ? String(raw) : Number(raw);
            await this.setState(id, value, true);
        }
    }

    /**
     * Writes buffered AP settings in one `/save_apcfg` call, reads back and acknowledges.
     *
     * @param key - AP key
     */
    public async flushApSettings(
        key: string,
    ): Promise<{ ok: boolean; written?: Record<string, string | number>; mismatch?: string[]; error?: string }> {
        const buffer = this.apWriteBuffer.get(key) ?? {};
        this.apWriteBuffer.delete(key);
        const client = this.clients.get(key);
        if (!client || Object.keys(buffer).length === 0) {
            return { ok: false, error: 'nothing to write' };
        }
        const fields: Record<string, string | number> = {};
        for (const [setting, value] of Object.entries(buffer)) {
            const def = AP_SETTINGS.find(s => s.key === setting)!;
            fields[setting] =
                def.kind === 'switch' ? (value ? 1 : 0) : def.kind === 'text' ? String(value ?? '') : Number(value);
        }
        if ('sleeptime1' in fields !== 'sleeptime2' in fields) {
            const other = 'sleeptime1' in fields ? 'sleeptime2' : 'sleeptime1';
            const current = client.lastApConfig?.[other];
            if (current === undefined) {
                this.log.warn(`AP ${key}: ${other} unknown, sleep time not written`);
                await this.onApConfig(key, client.lastApConfig ?? {});
                return { ok: false, error: `${other} unknown` };
            }
            fields[other] = Number(current);
        }
        try {
            this.log.info(`AP ${key}: writing settings ${JSON.stringify(fields)}`);
            await client.saveApCfg(fields);
            const after = await client.getApConfig();
            const mismatch = Object.entries(fields)
                .filter(([setting, value]) => String(after[setting]) !== String(value))
                .map(([setting]) => setting);
            if (mismatch.length > 0) {
                this.log.warn(`AP ${key}: read back differs for ${mismatch.join(', ')}`);
            } else {
                this.log.info(`AP ${key}: settings written and read back`);
            }
            return { ok: mismatch.length === 0, written: fields, mismatch };
        } catch (error) {
            const message = error instanceof WriteBlockedError ? error.message : (error as Error).message;
            this.log.warn(`AP ${key}: writing settings failed: ${message}`);
            if (client.lastApConfig) {
                await this.onApConfig(key, client.lastApConfig);
            }
            for (const setting of Object.keys(fields)) {
                await this.restoreApSetting(key, setting, `aps.${key}.settings.${setting}`);
            }
            return { ok: false, error: message };
        }
    }

    private async runApCommand(key: string, command: string, id: string): Promise<void> {
        if (command === 'discover') {
            const found = await this.discover();
            this.log.info(`AP search: ${found.map(ap => `${ap.ip} (${ap.alias})`).join(', ') || 'nothing found'}`);
        } else if (command === 'reboot') {
            if (this.guard.active && !this.guard.allowApConfig(['reboot'])) {
                this.log.warn(`AP ${key}: reboot blocked by the write guard`);
            } else {
                const client = this.clients.get(key);
                try {
                    await client?.queue.enqueue({ method: 'POST', path: '/reboot' });
                    this.log.info(`AP ${key}: reboot requested`);
                } catch (error) {
                    this.log.warn(`AP ${key}: reboot failed: ${(error as Error).message}`);
                }
            }
        }
        await this.setState(id, false, true);
    }

    private async clientIps(): Promise<Set<string>> {
        const ips = new Set<string>();
        for (const client of this.clients.values()) {
            const host = client.address.split(':')[0];
            ips.add(host);
            if (!isIP(host)) {
                try {
                    ips.add((await lookup(host)).address);
                } catch {
                    continue;
                }
            }
        }
        return ips;
    }

    /** Searches APs by UDP list request and by `apitem` messages of the configured APs. */
    public async discover(): Promise<DiscoveredAp[]> {
        if (this.devMode.mode === 'mock') {
            throw new Error('AP search is disabled in mock mode');
        }
        for (const items of this.apItems.values()) {
            items.length = 0;
        }
        const viaAps = Promise.all([...this.clients.values()].map(client => client.refreshApConfig()));
        const timeoutMs = Math.max(1, Number(this.config.discoveryTimeout) || 3) * 1000;
        const udp = await discoverByUdp(
            { port: Number(this.config.discoveryPort) || 16033, timeoutMs, timers: adapterTimers(this) },
            text => this.log.info(text),
        ).catch(error => {
            this.log.warn(`UDP search failed: ${(error as Error).message}`);
            return [] as DiscoveredAp[];
        });
        await viaAps;
        const items = [...this.apItems.values()].flat().map(fromApItem);
        return mergeDiscovered(udp, items);
    }

    private async onMessage(obj: ioBroker.Message): Promise<void> {
        if (typeof obj !== 'object' || obj === null) {
            return;
        }
        if (!obj.command) {
            if (obj.callback) {
                this.sendTo(obj.from, '', { ok: false, error: 'no command' }, obj.callback);
            }
            return;
        }
        if (obj.command === 'getMonitorInstances') {
            const list = (await this.notifier.instances()).map(instance => ({
                label: instance.alive ? instance.id : `${instance.id} (not running)`,
                value: instance.id,
            }));
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, list, obj.callback);
            }
            return;
        }
        let answer: Record<string, unknown>;
        try {
            const resolved = await withTagMac((obj.message ?? {}) as Record<string, unknown>, () => this.namedTags());
            answer = resolved.ok
                ? await this.handleCommand(obj.command, resolved.message)
                : { ok: false, error: resolved.error };
        } catch (error) {
            errors.report('command', error);
            answer = { ok: false, error: (error as Error).message };
        }
        if (obj.callback) {
            this.sendTo(obj.from, obj.command, answer, obj.callback);
        }
    }

    private async namedTags(): Promise<NamedTag[]> {
        const tags = new Map<string, Set<string>>();
        for (const merged of this.registry.tags()) {
            if (merged.isApDisplay) {
                continue;
            }
            const names = new Set<string>([merged.alias]);
            for (const record of merged.entries.values()) {
                if (typeof record.alias === 'string') {
                    names.add(record.alias);
                }
            }
            tags.set(merged.mac, names);
        }
        const objects = await this.getForeignObjectsAsync(`${this.namespace}.tags.*`, 'device');
        for (const [id, object] of Object.entries(objects)) {
            const mac = normalizeTagMac(id.split('.').pop());
            const name = object?.common?.name;
            if (mac && !tags.has(mac) && typeof name === 'string') {
                tags.set(mac, new Set([name]));
            }
        }
        return [...tags].map(([mac, names]) => ({ mac, names: [...names] }));
    }

    private async handleCommand(command: string, message: Record<string, unknown>): Promise<Record<string, unknown>> {
        const mac = typeof message.mac === 'string' ? message.mac.toUpperCase() : '';
        const ai = await this.aiApi?.handle(command, message);
        if (ai) {
            return ai;
        }
        const fonts = await this.fonts.handle(command, message);
        if (fonts) {
            return fonts;
        }
        const uploaded = await this.images.handle(command, message);
        if (uploaded) {
            return uploaded;
        }
        const ui = await this.ui.handle(command, message);
        if (ui) {
            return ui;
        }
        const vis = await this.visApi.handle(command, message);
        if (vis) {
            return vis;
        }
        const pageAnswer = await this.pageApi?.handle(command, message);
        if (pageAnswer) {
            return pageAnswer;
        }
        const layouts =
            (await this.layoutApi.handle(command, message)) ?? (await this.editorApi.handle(command, message));
        if (layouts) {
            if (layouts.ok && (command === 'saveLayout' || command === 'deleteLayout')) {
                const changed = command === 'saveLayout' ? (message.layout as { id?: unknown } | null)?.id : message.id;
                if (typeof changed === 'string') {
                    await this.scheduler?.layoutChanged(changed);
                }
            }
            return layouts;
        }
        switch (command) {
            case 'discover': {
                const found = await this.discover();
                const answer = discoveryAnswer(found, await this.clientIps(), message.aps);
                this.log.info(`AP search: ${found.map(ap => `${ap.ip} (${ap.alias})`).join(', ') || 'nothing found'}`);
                return { ...answer };
            }
            case 'getAps':
                return {
                    ok: true,
                    aps: [...this.clients.values()].map(client => ({
                        key: client.key,
                        host: client.address,
                        online: client.isOnline,
                        config: client.lastApConfig ?? null,
                    })),
                };
            case 'tagCmd':
                return this.tagCommand(mac, typeof message.cmd === 'string' ? message.cmd : '');
            case 'led':
                return this.ledCommand(mac, message);
            case 'ledStop':
                return this.flashLed(mac, LED_STOP);
            case 'render':
                return { ...(await this.content.render(mac, message)) };
            case 'send':
                return mac ? { ...(await this.content.sendByCommand(mac)) } : { ok: false, error: 'mac or tag needed' };
            case 'notice':
                if (!this.notices) {
                    return { ok: false, error: 'notices not ready' };
                }
                return mac ? { ...(await this.notices.show(mac, message)) } : { ok: false, error: 'mac or tag needed' };
            case 'noticeEnd':
                if (!this.notices) {
                    return { ok: false, error: 'notices not ready' };
                }
                return mac ? { ...(await this.notices.end(mac)) } : { ok: false, error: 'mac or tag needed' };
            case 'getTagImage':
                return mac ? this.tagImage(mac, message) : { ok: false, error: 'mac or tag needed' };
            case 'sendMonitorTest': {
                const instance =
                    typeof message.instance === 'string' && message.instance.trim()
                        ? message.instance.trim()
                        : this.config.monitorInstance;
                const recipient =
                    typeof message.recipient === 'string' ? message.recipient.trim() : this.config.monitorRecipient;
                if (!instance || !this.monitor) {
                    return { error: 'No messaging instance selected' };
                }
                const result = await this.monitor.sendTest(instance, recipient);
                return result.ok ? { result: result.confirmed ? 'sent' : 'unconfirmed' } : { error: result.error };
            }
            case 'monitorSummary':
                await this.refreshMonitorLanguage();
                return { text: this.monitor?.summaryText() ?? '' };
            case 'monitorHint':
                await this.refreshMonitorLanguage();
                return { text: await this.monitorHint() };
            case 'help':
                return helpAnswer();
            default:
                return { ok: false, error: 'not implemented' };
        }
    }

    /**
     * Forgets that the objects of a tag exist (after they were deleted).
     *
     * @param mac - tag MAC
     */
    public forgetTag(mac: string): void {
        this.createdTags.delete(mac);
        this.createdOptional.delete(mac);
        this.actions.configure(mac, undefined);
        this.lastAcknowledged.delete(mac);
        this.buttons.forget(mac);
        this.severalDrawing.delete(mac);
        this.content.forget(mac);
        this.health?.forgetTag(mac);
        this.monitor?.forgetTag(mac);
        this.safe('tag log', this.tagLog?.forget(mac) ?? Promise.resolve());
        this.tagAdvice.delete(mac);
        this.possibleChanges.delete(mac);
        this.tagDevices.delete(mac);
        this.tagSignal.delete(mac);
        this.seenVoltages.delete(mac);
        void this.scheduler?.forget(mac);
        void this.pages?.forget(mac);
        void this.notices?.forget(mac);
        this.previews?.forget(mac);
        this.safe('tag images', this.forgetTagImages(mac));
        this.pressImages.forget(mac);
        this.led.forget(mac);
        void this.ledRules.forget(mac);
    }

    /** Names of the content modes from the AP web interface. */
    public contentModeNames(): Record<string, string> {
        return this.contentModes;
    }

    /**
     * Battery forecast and possible battery change of a tag from the monitoring.
     *
     * @param mac - tag MAC
     */
    public tagHealthOf(mac: string): { advice?: BatteryAdvice; possibleChange?: number } {
        return { advice: this.tagAdvice.get(mac), possibleChange: this.possibleChanges.get(mac) };
    }

    /**
     * Minimum interval of a tag without its own value (instance value or sleep time of the AP), in minutes.
     *
     * @param mac - tag MAC
     */
    public baseMinIntervalMin(mac: string): number | undefined {
        return this.scheduler?.baseMinIntervalMin(mac);
    }

    /**
     * `setTagConfig`: writes tag settings (and the drawing AP) with the rules of 3.2.
     *
     * @param mac - tag MAC
     * @param message - settings
     */
    public async setTagConfigMessage(mac: string, message: Record<string, unknown>): Promise<Record<string, unknown>> {
        if (typeof message.drawingAp === 'string') {
            const result = await this.changeDrawingAp(mac, message.drawingAp);
            if (!result.ok) {
                return result;
            }
        }
        const fields: Partial<
            Record<'alias' | 'contentmode' | 'modecfgjson' | 'rotate' | 'lut' | 'invert', string | number>
        > = {};
        const input: [keyof typeof fields, unknown][] = [
            ['alias', message.alias],
            ['contentmode', message.contentMode],
            [
                'modecfgjson',
                message.modeConfig === undefined || typeof message.modeConfig === 'string'
                    ? message.modeConfig
                    : JSON.stringify(message.modeConfig),
            ],
            ['rotate', message.rotate],
            ['lut', message.lut],
            ['invert', message.invert],
        ];
        for (const [field, raw] of input) {
            if (raw === undefined) {
                continue;
            }
            const checked = validateTagField(field, raw as ioBroker.StateValue);
            if (typeof checked === 'object') {
                return { ok: false, error: `${field}: ${checked.error}` };
            }
            const problem = field === 'rotate' ? await this.rotationProblem(mac, checked) : undefined;
            if (problem) {
                return { ok: false, error: `${field}: ${problem}` };
            }
            fields[field] = checked;
        }
        if (Object.keys(fields).length === 0) {
            return { ok: true };
        }
        const result = await this.writeTagConfig(mac, fields);
        return { ok: result.ok, ap: result.ap, mismatch: result.mismatch, error: result.error };
    }

    private onUnload(callback: () => void): void {
        const flushed = Promise.all([
            this.reporter?.flush(UNLOAD_FLUSH_MS) ?? Promise.resolve(true),
            this.monitor?.stop(),
            this.tagLog?.saveToday(),
        ]).catch(() => undefined);
        const done = (): void => {
            errors.use(undefined);
            void flushed.finally(callback);
        };
        try {
            this.stopDevTests?.();
            this.pressImages.stop();
            this.led.stop();
            this.ledRules.stop();
            if (this.tickTimer) {
                this.clearInterval(this.tickTimer);
            }
            for (const timer of this.apWriteTimers.values()) {
                if (timer) {
                    this.clearTimeout(timer);
                }
            }
            for (const client of this.clients.values()) {
                client.stop();
            }
            this.ai?.stop();
            this.content?.stop();
            this.pages?.stop();
            this.notices?.stop();
            this.scheduler?.stop();
            this.hints?.stop();
            done();
        } catch {
            done();
        }
    }
}

function localDay(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export type { Openepaperlink };

if (require.main !== module) {
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Openepaperlink(options);
} else {
    (() => new Openepaperlink())();
}

/**
 * Message contract between the admin components (`src-admin/components`) and the adapter (`sendTo`).
 * This file contains types only, so it can be imported by the browser build and by the adapter.
 */
import type { Condition } from '../../../packages/render/src/model';
import type { ButtonAction } from '../events/button-config';
import type { BatteryAdvice } from '../monitor/monitor-texts';

export type Translatable = string | Record<string, string>;

/** Answer of every UI command. `error` is a short English text, `code` a machine readable reason. */
export interface UiAnswer {
    ok: boolean;
    error?: string;
    code?: 'blocked' | 'confirm' | 'invalid' | 'unknown' | 'failed' | 'conflict';
}

export type ContentStateName = 'waiting' | 'sent' | 'shown' | 'error' | '';

/** Battery forecast and radio check of a tag (since 0.10). */
export interface TagHealthView {
    /** Forecast as computed by the adapter in this run, null before the first computation. */
    advice: BatteryAdvice | null;
    /** Time of the last detected battery change (ms). */
    batteryChanged: number | null;
    /** Time of a rise of at least 0.1 V without a restart after the last change (ms). */
    possibleChange: number | null;
    signal: 'ok' | 'weak' | 'unknown';
    /** Median RSSI of the last 7 days (dBm). */
    rssiMedian: number | null;
}

export interface TagView {
    mac: string;
    alias: string;
    room: { id: string; name: Translatable } | null;
    batteryPercent: number | null;
    batteryMv: number | null;
    lowBat: boolean;
    /** Last check-in in ms since epoch */
    lastSeen: number | null;
    available: boolean;
    linkAp: string | null;
    drawingAp: string | null;
    /** AP keys that know the tag */
    knownAt: string[];
    contentMode: number;
    contentModeName: string;
    source: 'ap' | 'layout' | '';
    contentState: ContentStateName;
    sendsToday: number;
    /** Automatic sends today (`content.sendsTodayAuto`), part of `sendsToday`; `null` without a value of today. */
    sendsTodayAuto: number | null;
    /** Sends after a press above the daily limit today (`content.sendsTodayPress`), not part of `sendsToday`. */
    sendsTodayPress: number;
    /** Minimum interval without the own value of the tag (instance value or sleep time of the AP), null when unknown. */
    baseMinIntervalMin: number | null;
    /** Daily limit of automatic sends of this tag (own `maxPerDay` or the instance value). */
    dailyLimit: number;
    /** Mode of the trigger (`content.trigger`). */
    triggerMode: 'change' | 'interval' | 'command';
    lastSent: number | null;
    lastShown: number | null;
    expectedAt: number | null;
    lastError: string;
    /** Id of the assigned layout when it does not exist (content source "layout"), else null. */
    layoutMissing: string | null;
    /** `content.warning`: missing layout, states without object or value; empty without warning. */
    contentWarning: string;
    pending: number;
    /** The content on the tag comes from the adapter (layout assigned and still set at the drawing AP). */
    adapterContent: boolean;
    /** Preview image as URL below the admin (`/files/...`) or null */
    previewUrl: string | null;
    /** Origin of the preview: decoded AP preview or the own preview of the adapter. */
    previewKind: 'ap' | 'adapter' | null;
    /** The image on the tag is for mounting turned by 90 degrees, the preview is upright (`content.turned`). */
    turned?: boolean;
    /** Why the AP preview could not be decoded, empty without error. */
    previewError: string;
    hwType: number;
    model: string;
    width: number;
    height: number;
    ghost: boolean;
    /** Battery forecast and radio check (since 0.10). */
    health?: TagHealthView;
}

export interface ApView {
    key: string;
    alias: string;
    host: string;
    online: boolean;
    firmware: string;
    channel: number | null;
    tagCount: number;
    sleepWarning: boolean;
    fsFree: number | null;
    fonts: { name: string; size?: number }[];
    /** No watched tag checked in in time (`health.noCheckin`), with the time of the last check-in. */
    noCheckin: boolean;
    lastCheckin: number | null;
    /** Tags watched at this AP (`health.watchedTags`). */
    watchedTags: number;
    /** The running start follows a crash (`health.crashed`), with time and text. */
    crashed: boolean;
    lastCrash: number | null;
    lastCrashText: string;
    /** Radio longer than 10 min not online (`health.radioDown`). */
    radioDown: boolean;
    /** Newer AP firmware available (`update.firmwareAvailable`), empty otherwise. */
    firmwareUpdate: string;
}

/** `getTags` */
export interface GetTagsAnswer extends UiAnswer {
    tags: TagView[];
    aps: ApView[];
    maxSendsPerDay: number;
}

export interface TagSettings {
    alias: string;
    contentMode: number;
    /** Content parameters as object (parsed `modecfgjson`) */
    modeConfig: Record<string, unknown>;
    rotate: number;
    lut: number;
    invert: number;
}

export type UiTagCommand =
    | 'refresh'
    | 'clear'
    | 'reboot'
    | 'scan'
    | 'deepsleep'
    | 'reset'
    | 'ledflash'
    | 'ledflash_long'
    | 'ledflash_stop'
    | 'del';

/** A button in the tag dialog. */
export interface TagButtonView {
    button: number;
    lastPress: number | null;
    action: ButtonAction;
}

/** LED rule as stored in `settings.led`; `{}` without one. */
export interface TagLedRule {
    when?: Condition;
    color?: string | string[];
    count?: number;
    speed?: number;
    pause?: number;
    maxMinutesPerDay?: number;
    quiet?: boolean;
}

/** Sections "Buttons" and "LED" of the tag dialog, `null` without the ability. */
export interface TagActionsView {
    buttons: {
        /** Stored actions as text; `setTagActions` gets it back as `buttonsBefore`. */
        stored: string;
        list: TagButtonView[];
        /** Own limit of images after a press above the daily limit, `null` = instance value. */
        maxPressSendsPerDay: number | null;
        acknowledged: number | null;
        lastError: string;
    } | null;
    led: {
        /** Stored rule as text; `setTagActions` gets it back as `ledBefore`. */
        stored: string;
        rule: TagLedRule;
        active: boolean;
        minutesToday: number;
        /** A pattern plays on across check-ins and ends with a press. */
        playsOn: boolean;
        /** Firmware version of the tag from which patterns play on, `null` when it has it or never gets it. */
        needsVersion: number | null;
    } | null;
}

/** `setTagActions` with `{mac, buttons?, buttonsBefore?, led?, ledBefore?}` */
export interface SetTagActionsAnswer extends UiAnswer {
    /** What the dialog shows after saving. */
    actions?: TagActionsView;
}

/** `getNotifyInstances` */
export interface GetNotifyInstancesAnswer extends UiAnswer {
    instances: { id: string; adapter: string; alive: boolean }[];
}

/** `sendTestMessage` with `{mac, button, message}` */
export interface SendTestMessageAnswer extends UiAnswer {
    /** The messaging adapter answered. */
    confirmed?: boolean;
}

/** `getTag` with `{mac}` */
export interface GetTagAnswer extends UiAnswer {
    tag: TagView;
    /** Settings at the AP that receives writes (drawing AP, else linked AP) */
    settings: TagSettings;
    writeAp: string | null;
    /** Settings as read at every AP that knows the tag */
    perAp: Record<string, TagSettings>;
    commands: UiTagCommand[];
    /** Commands that need a confirmation (`confirm: true`) */
    confirmCommands: UiTagCommand[];
    contentIds: number[];
    /** Rotation values that fit the display (0, 2 for wide displays, all four for square ones) */
    rotations: number[];
    /** The assigned layout is for a tag mounted turned by 90 degrees; rotation 0 and 2 are the two directions. */
    turned?: boolean;
    hasLed: boolean;
    actions: TagActionsView;
    assignment: { layout: string; params: string };
    /** Pages of the tag (`content.pages`), empty without; page 1 is `assignment`. */
    pages?: string;
    /** Page the tag shows (`content.page`). */
    page?: number;
    /** Wanted drawing AP (`settings.drawingApWanted`), empty without one */
    drawingApWanted: string;
    /** Data points of the tag with settings of other adapters (`common.custom`); `del` keeps them without `deleteCustom` */
    customStates: string[];
}

export interface ContentCardParam {
    key: string;
    name: string;
    desc?: string;
    type: string;
    options?: Record<string, string>;
}

export interface ContentCardView {
    id: number;
    name: string;
    desc?: string;
    param: ContentCardParam[];
}

/** `getContentCards` with `{mac}` */
export interface GetContentCardsAnswer extends UiAnswer {
    cards: ContentCardView[];
}

/** `setTagConfig` with `{mac, alias?, contentMode?, modeConfig?, rotate?, lut?, invert?, drawingAp?}` */
export interface SetTagConfigAnswer extends UiAnswer {
    ap?: string;
    mismatch?: string[];
    /** Settings read back at every AP after writing */
    perAp?: Record<string, TagSettings>;
}

export type ApFieldKind = 'text' | 'select' | 'hour' | 'timezone';

export interface ApFieldSchema {
    key: string;
    kind: ApFieldKind;
    /** Allowed values of a select field */
    options?: number[];
    /** Radio and discovery fields need a confirmation when they change */
    radio: boolean;
    maxLength?: number;
}

/** `getApConfig` with `{ap, live?}` */
export interface GetApConfigAnswer extends UiAnswer {
    ap: ApView;
    values: Record<string, string | number>;
    schema: ApFieldSchema[];
    build: Record<string, string | number>;
    /** Time of the cached read in ms */
    readAt: number | null;
    writable: boolean;
}

/** `setApConfig` with `{ap, values, confirm?: string[]}` */
export interface SetApConfigAnswer extends UiAnswer {
    /** Keys actually sent to the AP */
    sent?: string[];
    mismatch?: string[];
    /** Radio keys that changed and still need confirmation */
    needConfirm?: string[];
    invalid?: Record<string, string>;
    values?: Record<string, string | number>;
}

/** `rebootAp` with `{ap, confirm: true}` */
export type RebootApAnswer = UiAnswer;

/** `tagCommand` with `{mac, cmd, confirm?}` */
export interface TagCommandAnswer extends UiAnswer {
    ap?: string;
    /** `del`: data points that stayed because of settings of other adapters */
    keptStates?: string[];
}

/** `sendProbe` with `{mac}` */
export interface SendProbeAnswer extends UiAnswer {
    queued?: boolean;
    skipped?: string;
    ap?: string;
    path?: 'json' | 'image';
    bytes?: number;
    jpegBytes?: number;
    /** estimated render time at the AP in s */
    renderEstimate?: number;
    /** states of the layout without object or value, as in `content.warning` */
    warning?: string;
    expectedAt?: number | null;
}

/** `setAssignment` with `{mac, source?, layout?, params?}` */
export type SetAssignmentAnswer = UiAnswer;

export interface LayoutFile {
    id: string;
    name: string;
    size: number;
    width: number | null;
    height: number | null;
}

/** `listLayouts` */
export interface ListLayoutsAnswer extends UiAnswer {
    layouts: LayoutFile[];
}

export interface GhostObject {
    mac: string;
    alias: string;
    lastSeen: number | null;
    /** ids of data points with settings of other adapters (`common.custom`); they stay unless `deleteCustom` is sent */
    customStates?: string[];
}

export interface GhostApEntry {
    mac: string;
    ap: string;
    alias: string;
    lastSeen: number | null;
}

/** `getGhosts` */
export interface GetGhostsAnswer extends UiAnswer {
    ghostDays: number;
    objects: GhostObject[];
    apEntries: GhostApEntry[];
}

/** `removeGhosts` with `{objects: string[], apEntries: {mac, ap}[], confirm: true, deleteCustom?: true}` */
export interface RemoveGhostsAnswer extends UiAnswer {
    removedObjects: string[];
    removedEntries: { mac: string; ap: string }[];
    /** data points that stayed because of settings of other adapters (without `deleteCustom`) */
    keptStates?: string[];
    failed: { mac: string; ap?: string; error: string }[];
}

/** Font file on an AP, from `aps.<apKey>.info.fonts`. */
export interface ApFontFile {
    name: string;
    size: number | null;
}

/** Fonts and free file system space of one AP. */
export interface ApFontsView {
    apKey: string;
    fonts: ApFontFile[];
    fsFree: number | null;
    /** The font list of this AP was read at least once; without it `fonts` is empty and says nothing. */
    known: boolean;
}

/** Stored layout in a list. */
export interface LayoutRef {
    id: string;
    name: string;
}

/** Font of one AP compared with the shipped file or the other APs, by name and size. */
export type FontOverviewState = 'ok' | 'missing' | 'different' | 'outdated' | 'unknown';

/** Font on one AP; `files` holds `x.vlw` and `x.vlw.gz` when both are there. */
export interface FontOverviewAp {
    apKey: string;
    state: FontOverviewState;
    files: ApFontFile[];
}

/** One font across all APs. */
export interface FontOverviewRow {
    name: string;
    /** Shipped with the adapter, built by it (pixel font file) or put on the AP by someone else. */
    kind: 'bundled' | 'generated' | 'foreign';
    /** Size of the file the adapter would upload, for other files the size on the first AP that has it. */
    bytes: number | null;
    /** Pixel font file of an older version, no longer used. */
    outdated: boolean;
    /** The adapter can upload the font. */
    uploadable: boolean;
    /** Stored layouts that use the font. */
    usedBy: LayoutRef[];
    aps: FontOverviewAp[];
    /** The font is missing on an AP or another file there. */
    differs: boolean;
}

/** Font bundled with the adapter (`fonts/<folder>/<name>.ttf`). */
export interface BundledFontView {
    name: string;
    bytes: number;
    md5: string;
    licenseDir: string;
    licenseFiles: string[];
    missingOn: string[];
    differentOn: string[];
}

/** Pixel font VLW file for the JSON way (`BarlowPx<version>-<cut>-<size>.vlw.gz`), built by the adapter. */
export interface PixelFileView {
    name: string;
    /** Pixel font, e.g. `BarlowPixel-SemiBold`. */
    font: string;
    size: number;
    /** Older version than the one this adapter builds: no layout uses it any more. */
    outdated: boolean;
    /** Packed and unpacked size of the file this adapter builds; null for an outdated file. */
    bytes: number | null;
    unpackedBytes: number | null;
    /** Stored layouts that need the file (ids). */
    neededBy: string[];
    presentOn: string[];
    missingOn: string[];
}

/** `getFonts` */
export interface GetFontsAnswer extends UiAnswer {
    aps: ApFontsView[];
    onAllAps: string[];
    bundled: BundledFontView[];
    /** Pixel font files stored layouts need or that lie on an AP. */
    pixelFiles?: PixelFileView[];
    /** All fonts side by side for every AP. */
    overview?: FontOverviewRow[];
}

export type FontPlanState = 'upload' | 'replace' | 'present' | 'conflict' | 'noSpace' | 'unknownSpace' | 'blocked';

/** Plan of a font upload for one AP. */
export interface FontPlanAp {
    apKey: string;
    fsFree: number | null;
    fsFreeAfter: number | null;
    existing: { filesize: number; md5: string } | null;
    state: FontPlanState;
}

/** `planFontUpload` with `{name}` */
export interface PlanFontUploadAnswer extends UiAnswer {
    name: string;
    path: string;
    bytes: number;
    md5: string;
    minFreeAfter: number;
    aps: FontPlanAp[];
    /** Confirmation token for `uploadFont`, valid for this plan (name, MD5, APs) for a few minutes. */
    token?: string;
}

export type FontUploadResult = 'uploaded' | 'present' | 'conflict' | 'noSpace' | 'blocked' | 'error' | 'skipped';

/** Result of a font upload on one AP. */
export interface FontUploadApResult {
    apKey: string;
    result: FontUploadResult;
    message?: string;
    /** An earlier version shipped by the adapter was deleted before the upload. */
    replaced?: boolean;
}

/** `uploadFont` with `{name, token}` */
export interface UploadFontAnswer extends UiAnswer {
    name: string;
    path: string;
    bytes: number;
    md5: string;
    results: FontUploadApResult[];
}

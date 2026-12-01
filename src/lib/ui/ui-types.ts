/**
 * Message contract between the admin components (`src-admin/components`) and the adapter (`sendTo`).
 * This file contains types only, so it can be imported by the browser build and by the adapter.
 */

export type Translatable = string | Record<string, string>;

/** Answer of every UI command. `error` is a short English text, `code` a machine readable reason. */
export interface UiAnswer {
    ok: boolean;
    error?: string;
    code?: 'blocked' | 'confirm' | 'invalid' | 'unknown' | 'failed';
}

export type ContentStateName = 'waiting' | 'sent' | 'shown' | 'error' | '';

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
    lastSent: number | null;
    lastShown: number | null;
    expectedAt: number | null;
    lastError: string;
    pending: number;
    /** Preview image as URL below the admin (`/files/...`) or null */
    previewUrl: string | null;
    hwType: number;
    model: string;
    width: number;
    height: number;
    ghost: boolean;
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
    hasLed: boolean;
    assignment: { layout: string; params: string };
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
}

/** `sendProbe` with `{mac}` */
export interface SendProbeAnswer extends UiAnswer {
    queued?: boolean;
    skipped?: string;
    ap?: string;
    path?: 'json' | 'image';
    bytes?: number;
    jpegBytes?: number;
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

/** `removeGhosts` with `{objects: string[], apEntries: {mac, ap}[], confirm: true}` */
export interface RemoveGhostsAnswer extends UiAnswer {
    removedObjects: string[];
    removedEntries: { mac: string; ap: string }[];
    failed: { mac: string; ap?: string; error: string }[];
}

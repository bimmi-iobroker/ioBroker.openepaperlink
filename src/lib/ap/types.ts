export const NEVER_TIMESTAMP = 3216153600;

export const CONTENT_MODE_NONE = 0;
export const CONTENT_MODE_REMOTE = 12;
export const CONTENT_MODE_JSON_TEMPLATE = 19;
export const CONTENT_MODE_AP_INFO = 21;
export const CONTENT_MODE_EXTERNAL_IMAGE = 24;
export const CONTENT_MODE_DELETED = 255;

export const HW_TYPE_AP_DISPLAY = 0xe0;
export const RUNSTATE_RUN = 2;

export interface TagRecord {
    mac: string;
    hash: string;
    lastseen: number;
    nextupdate: number;
    nextcheckin: number;
    pending: number;
    alias: string;
    contentMode: number;
    LQI: number;
    RSSI: number;
    temperature: number;
    batteryMv: number;
    hwType: number;
    wakeupReason: number;
    capabilities: number;
    modecfgjson: string;
    isexternal: boolean;
    apip: string;
    rotate: number;
    lut: number;
    invert: number;
    updatecount: number;
    updatelast: number;
    ch: number;
    ver: number;
}

export interface SysInfo {
    alias?: string;
    env?: string;
    buildtime?: string;
    buildversion?: string;
    sha?: string;
    ap_version?: number;
    [key: string]: unknown;
}

export interface SysStatus {
    currtime?: number;
    heap?: number;
    recordcount?: number;
    dbsize?: number;
    littlefsfree?: number;
    psfree?: number;
    apstate?: number;
    runstate?: number;
    rssi?: number;
    uptime?: number;
    lowbattcount?: number;
    timeoutcount?: number;
    [key: string]: unknown;
}

export type ApConfig = Record<string, string | number>;

export interface ApItem {
    ip: string;
    alias: string;
    count?: number;
    channel?: number;
    version?: string | number;
}

export interface TagType {
    name?: string;
    width: number;
    height: number;
    rotatebuffer?: number;
    bpp?: number;
    colortable?: Record<string, [number, number, number]>;
    highlight_color?: number;
    zlib_compression?: string | number;
    g5_compression?: string | number;
    options?: string[];
    contentids?: number[];
    [key: string]: unknown;
}

export interface ContentCard {
    id: number;
    name: string;
    param?: {
        key: string;
        name?: string;
        type?: string;
        [key: string]: unknown;
    }[];
    [key: string]: unknown;
}

export interface WsMessage {
    sys?: SysStatus;
    tags?: TagRecord[];
    logMsg?: string;
    errMsg?: string;
    apitem?: ApItem;
}

/**
 * Returns true when the content mode means that this AP draws the tag itself.
 *
 * @param contentMode - content mode reported by the AP
 */
export function isDrawingContentMode(contentMode: number | undefined): boolean {
    return (
        contentMode !== undefined &&
        contentMode !== CONTENT_MODE_NONE &&
        contentMode !== CONTENT_MODE_REMOTE &&
        contentMode !== CONTENT_MODE_DELETED
    );
}

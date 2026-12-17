import { EventEmitter } from 'node:events';
import { HttpStatusError, parseHostPort, type HttpResponse } from './http';
import { HttpQueue, type QueueTiming, type RequestAttempt, type Transport } from './http-queue';
import type { WriteGuard } from './write-guard';
import { normalizeTagMac } from '../tags/mac';
import { runtimeTimers, type Timers } from '../timers';
import {
    RUNSTATE_RUN,
    type ApConfig,
    type ApItem,
    type ContentCard,
    type SysInfo,
    type SysStatus,
    type TagRecord,
    type TagType,
    type WsMessage,
} from './types';

export const TAG_COMMANDS = ['refresh', 'clear', 'reboot', 'scan', 'deepsleep'] as const;
export type TagCommand = (typeof TAG_COMMANDS)[number];

export const TAG_CONFIG_FIELDS = ['alias', 'contentmode', 'modecfgjson', 'rotate', 'lut', 'invert'] as const;
export type TagConfigField = (typeof TAG_CONFIG_FIELDS)[number];

export const AP_CONFIG_WRITABLE = [
    'alias',
    'led',
    'tft',
    'language',
    'maxsleep',
    'stopsleep',
    'preview',
    'nightlyreboot',
    'lock',
    'sleeptime1',
    'sleeptime2',
    'timezone',
    'showtimestamp',
] as const;

export const AP_CONFIG_UI_WRITABLE = [
    ...AP_CONFIG_WRITABLE,
    'channel',
    'subghzchannel',
    'ble',
    'wifipower',
    'discovery',
] as const;

export const UI_TAG_COMMANDS = [...TAG_COMMANDS, 'reset', 'ledflash', 'ledflash_long', 'ledflash_stop'] as const;
export type UiTagCommandName = (typeof UI_TAG_COMMANDS)[number];
const CONFIRMED_TAG_COMMANDS: readonly string[] = ['reset'];

const GET_DB_PAGE_WARN = 200;
const AP_FILE_PATH = /^\/fonts\/[A-Za-z0-9._-]{1,20}\.ttf$/;
const AP_PIXEL_VLW_PATH = /^\/fonts\/BarlowPx[1-9a-z]-(SB|R|SBS)-([1-3][0-9]|40)\.vlw\.gz$/;
const FILE_WRITTEN = 'Ok, file written';

/** Result of `/check_file`: size 0 and an empty MD5 when the file does not exist. */
export interface ApFileCheck {
    filesize: number;
    md5: string;
}

/**
 * True for the only paths the adapter writes on the AP file system (the LittleFS path limit of the AP is 32
 * characters): `/fonts/<name>.ttf` with a short, plain name, and the pixel font VLW files it builds,
 * `/fonts/BarlowPx<version>-<SB|R|SBS>-<10..40>.vlw.gz`.
 *
 * @param path - absolute path on the AP
 */
export function isAllowedApFilePath(path: string): boolean {
    return AP_FILE_PATH.test(path) || AP_PIXEL_VLW_PATH.test(path);
}
const TAGTYPE_FALLBACK_URL =
    'https://raw.githubusercontent.com/OpenEPaperLink/OpenEPaperLink/master/resources/tagtypes/';

export interface ApClientOptions {
    mode: 'ws' | 'poll';
    pollIntervalMs: number;
    configIntervalMs: number;
    reconnectMinMs: number;
    reconnectMaxMs: number;
    silenceMs: number;
    /** A connection that worked and is lost for this long is reported as warning. */
    unreachableWarnMs: number;
    /** After the start an AP not connected for this long (or after two failed attempts) is reported as warning. */
    unreachableStartMs: number;
    timing?: Partial<QueueTiming>;
    guard?: WriteGuard;
    transport?: Transport;
    fetchFallback?: (url: string) => Promise<unknown>;
    onAttempt?: (attempt: RequestAttempt) => void;
    timers?: Timers;
}

export const DEFAULT_CLIENT_OPTIONS: ApClientOptions = {
    mode: 'ws',
    pollIntervalMs: 60_000,
    configIntervalMs: 15 * 60_000,
    reconnectMinMs: 5_000,
    reconnectMaxMs: 60_000,
    silenceMs: 90_000,
    unreachableWarnMs: 5 * 60_000,
    unreachableStartMs: 30_000,
};

export class WriteBlockedError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = 'WriteBlockedError';
    }
}

export interface ApClientEvents {
    tag: [TagRecord];
    sys: [SysStatus];
    log: [string];
    apError: [string];
    apitem: [ApItem];
    online: [boolean];
    fullSync: [TagRecord[]];
    apConfig: [ApConfig];
    warning: [string];
    info: [string];
    debug: [string];
}

interface Reachability {
    startedAt: number;
    everOnline: boolean;
    failures: number;
    reason: string;
    downSince?: number;
    warned: boolean;
    timer?: unknown;
}

/**
 * Client for one OpenEPaperLink access point: serial HTTP queue, WebSocket with reconnect and a full
 * resynchronisation after every reconnect, polling as fallback.
 */
export class ApClient extends EventEmitter<ApClientEvents> {
    public readonly queue: HttpQueue;
    public runstate: number | undefined;
    public isOnline = false;
    public lastApConfig: ApConfig | undefined;
    public lastSys: SysStatus | undefined;
    public lastApConfigAt: number | undefined;
    private readonly options: ApClientOptions;
    private readonly timers: Timers;
    private socket: WebSocket | undefined;
    private reconnectDelay: number;
    private reconnectTimer: unknown;
    private pollTimer: unknown;
    private configTimer: unknown;
    private stopped = true;
    private lastMessageAt = 0;
    private watchdogTimer: unknown;
    private readonly tagTypes = new Map<number, Promise<TagType | undefined>>();
    private readonly rejectedMacs = new Set<string>();
    private reach: Reachability = { startedAt: 0, everOnline: false, failures: 0, reason: '', warned: false };
    private failureReason: string | undefined;

    /**
     * @param key - AP key used in object ids
     * @param address - "host" or "host:port"
     * @param options - client options
     */
    public constructor(
        public readonly key: string,
        public readonly address: string,
        options: Partial<ApClientOptions> = {},
    ) {
        super();
        this.options = { ...DEFAULT_CLIENT_OPTIONS, ...options };
        this.reconnectDelay = this.options.reconnectMinMs;
        this.timers = this.options.timers ?? runtimeTimers;
        this.queue = new HttpQueue(
            address,
            this.options.timing,
            this.options.onAttempt,
            this.options.transport,
            this.timers,
        );
    }

    /** Starts WebSocket or polling and the periodic AP settings read. */
    public start(): void {
        this.stopped = false;
        this.reach = { startedAt: Date.now(), everOnline: false, failures: 0, reason: '', warned: false };
        this.armReachCheck(this.options.unreachableStartMs);
        if (this.options.mode === 'ws') {
            this.connectSocket();
            this.watchdogTimer = this.timers.setInterval(
                () => this.checkSilence(),
                Math.max(1000, this.options.silenceMs / 3),
            );
        } else {
            void this.pollOnce();
            this.pollTimer = this.timers.setInterval(() => void this.pollOnce(), this.options.pollIntervalMs);
        }
        this.configTimer = this.timers.setInterval(() => void this.refreshApConfig(), this.options.configIntervalMs);
    }

    /** Stops all timers and closes the WebSocket. */
    public stop(): void {
        this.stopped = true;
        this.timers.clearTimeout(this.reconnectTimer);
        this.timers.clearInterval(this.pollTimer);
        this.timers.clearInterval(this.configTimer);
        this.timers.clearInterval(this.watchdogTimer);
        this.timers.clearTimeout(this.reach.timer);
        this.queue.close();
        if (this.socket) {
            this.socket.onclose = null;
            this.socket.onmessage = null;
            this.socket.close();
            this.socket = undefined;
        }
        this.removeAllListeners();
    }

    private checkSilence(): void {
        if (this.socket && this.isOnline && Date.now() - this.lastMessageAt > this.options.silenceMs) {
            this.emit(
                'warning',
                `AP ${this.key}: no WebSocket message for ${this.options.silenceMs / 1000} s, reconnecting`,
            );
            this.socket.close();
            this.handleClose();
        }
    }

    /** Reads all tag records page by page (`/get_db?pos=N`). */
    public async getDbAll(): Promise<TagRecord[]> {
        const all: TagRecord[] = [];
        let pos = 0;
        for (;;) {
            const page = (await this.getJson(`/get_db?pos=${pos}`)) as { tags?: unknown; continu?: number };
            const tags = Array.isArray(page.tags) ? page.tags : [];
            all.push(...this.validTags(tags));
            const next = page.continu;
            if (tags.length === 0 || next === undefined || next <= pos) {
                break;
            }
            pos = next;
        }
        if (all.length >= GET_DB_PAGE_WARN) {
            this.emit('warning', `AP ${this.key} reports ${all.length} entries, pagination may break above 255`);
        }
        return all;
    }

    /**
     * Reads one tag record.
     *
     * @param mac - tag MAC
     */
    public async getTag(mac: string): Promise<TagRecord | undefined> {
        const result = (await this.getJson(`/get_db?mac=${encodeURIComponent(mac)}`)) as { tags?: unknown };
        return Array.isArray(result.tags) ? this.validTags(result.tags.slice(0, 1))[0] : undefined;
    }

    /**
     * Keeps the records whose MAC is a valid tag MAC (stored in upper case) and warns once per rejected value.
     *
     * @param records - tag records as received from the AP
     */
    private validTags(records: unknown[]): TagRecord[] {
        const valid: TagRecord[] = [];
        for (const record of records) {
            const raw = (record as { mac?: unknown } | null)?.mac;
            const mac = normalizeTagMac(raw);
            if (mac) {
                valid.push({ ...(record as TagRecord), mac });
                continue;
            }
            const shown = JSON.stringify(raw ?? null).slice(0, 40);
            if (!this.rejectedMacs.has(shown) && this.rejectedMacs.size < 100) {
                this.rejectedMacs.add(shown);
                this.emit('warning', `AP ${this.key}: ignoring tag with unexpected MAC format: ${shown}`);
            }
        }
        return valid;
    }

    /** Reads `/sysinfo`. */
    public async getSysInfo(): Promise<SysInfo> {
        return (await this.getJson('/sysinfo')) as SysInfo;
    }

    /** Reads `/get_ap_config` (also starts an AP search on the AP, answers arrive as `apitem`). */
    public async getApConfig(): Promise<ApConfig> {
        const config = (await this.getJson('/get_ap_config')) as ApConfig;
        this.lastApConfig = config;
        this.lastApConfigAt = Date.now();
        this.emit('apConfig', config);
        return config;
    }

    /** Reads the content mode definitions of the AP web interface. */
    public async getContentCards(): Promise<ContentCard[]> {
        return (await this.getJson('/content_cards.json')) as ContentCard[];
    }

    /**
     * Reads a tag type from the AP, falls back to the public OpenEPaperLink repository.
     *
     * @param hwType - hardware type
     */
    public getTagType(hwType: number): Promise<TagType | undefined> {
        let cached = this.tagTypes.get(hwType);
        if (!cached) {
            cached = this.loadTagType(hwType);
            this.tagTypes.set(hwType, cached);
            cached.then(
                type => {
                    if (!type) {
                        this.tagTypes.delete(hwType);
                    }
                },
                () => this.tagTypes.delete(hwType),
            );
        }
        return cached;
    }

    /**
     * Downloads a file from the AP file system (e.g. a font).
     *
     * @param path - absolute path on the AP, e.g. `/fonts/Signika-SB.ttf`
     */
    public async getFile(path: string): Promise<Buffer> {
        const response = await this.queue.enqueue({
            method: 'GET',
            path: `/edit?download=${encodeURIComponent(path)}`,
        });
        return response.body;
    }

    /**
     * Reads a text file of the AP over the file editor (`/edit?edit=`), e.g. the AP log `/log.txt`.
     *
     * @param path - absolute path on the AP
     */
    public async getLogFile(path: string): Promise<string> {
        const response = await this.queue.enqueue({
            method: 'GET',
            path: `/edit?edit=${encodeURIComponent(path)}`,
        });
        return response.body.toString('utf8');
    }

    /**
     * Lists files on the AP file system.
     *
     * @param dir - directory, e.g. `/fonts`
     */
    public async listFiles(dir: string): Promise<{ type: string; name: string; size?: number }[]> {
        return (await this.getJson(`/edit?list=${encodeURIComponent(dir)}`)) as {
            type: string;
            name: string;
            size?: number;
        }[];
    }

    /**
     * Reads the raw preview of a tag (`/current/<MAC>.raw`).
     *
     * @param mac - tag MAC
     */
    public async getPreviewRaw(mac: string): Promise<Buffer> {
        const response = await this.queue.enqueue({ method: 'GET', path: `/current/${mac}.raw` });
        return response.body;
    }

    /**
     * Whether the AP keeps the raw preview of a tag (`/current/<MAC>.raw`, only with preview on). Reads only the
     * answer headers, not the file. Any error counts as no file.
     *
     * @param mac - tag MAC
     */
    public async hasPreviewRaw(mac: string): Promise<boolean> {
        try {
            const response = await this.queue.enqueue({
                method: 'GET',
                path: `/current/${mac}.raw`,
                headersOnly: true,
            });
            const length = response.headers['content-length'];
            return response.status === 200 && (length === undefined || Number(length) > 0);
        } catch {
            return false;
        }
    }

    /**
     * Writes tag settings (`/save_cfg`). Only the given fields are sent.
     *
     * @param mac - tag MAC
     * @param fields - fields to change
     */
    public async saveCfg(mac: string, fields: Partial<Record<TagConfigField, string | number>>): Promise<string> {
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`write to tag ${mac} blocked by write guard`);
        }
        const form: Record<string, string | number> = { mac };
        for (const field of TAG_CONFIG_FIELDS) {
            const value = fields[field];
            if (value !== undefined) {
                form[field] = value;
            }
        }
        return (await this.queue.enqueue({ method: 'POST', path: '/save_cfg', form })).body.toString('utf8');
    }

    /**
     * Writes AP settings (`/save_apcfg`). Only whitelisted keys are accepted, `sleeptime1` and `sleeptime2`
     * always together.
     *
     * @param fields - settings to change
     */
    public async saveApCfg(fields: Record<string, string | number>): Promise<string> {
        this.assertWritable();
        const keys = Object.keys(fields);
        const forbidden = keys.filter(key => !(AP_CONFIG_WRITABLE as readonly string[]).includes(key));
        if (forbidden.length > 0) {
            throw new WriteBlockedError(`AP setting(s) not writable: ${forbidden.join(', ')}`);
        }
        if ('sleeptime1' in fields !== 'sleeptime2' in fields) {
            throw new WriteBlockedError('sleeptime1 and sleeptime2 must be written together');
        }
        if (keys.length === 0) {
            throw new Error('no AP settings given');
        }
        if (this.options.guard && !this.options.guard.allowApConfig(keys)) {
            throw new WriteBlockedError(`AP setting(s) ${keys.join(', ')} blocked by write guard`);
        }
        return (await this.queue.enqueue({ method: 'POST', path: '/save_apcfg', form: fields })).body.toString('utf8');
    }

    /**
     * Writes AP settings from the admin dialog (`/save_apcfg`). Besides the state keys it accepts the radio and
     * discovery fields of the AP configuration tab (the dialog asks before they change); never `repo` or `env`.
     * `sleeptime1` and `sleeptime2` always together. The development guard applies.
     *
     * @param fields - changed settings
     */
    public async saveApCfgUi(fields: Record<string, string | number>): Promise<string> {
        this.assertWritable();
        const keys = Object.keys(fields);
        const forbidden = keys.filter(key => !(AP_CONFIG_UI_WRITABLE as readonly string[]).includes(key));
        if (forbidden.length > 0) {
            throw new WriteBlockedError(`AP setting(s) not writable: ${forbidden.join(', ')}`);
        }
        if ('sleeptime1' in fields !== 'sleeptime2' in fields) {
            throw new WriteBlockedError('sleeptime1 and sleeptime2 must be written together');
        }
        if (keys.length === 0) {
            throw new Error('no AP settings given');
        }
        if (this.options.guard && !this.options.guard.allowApConfig(keys)) {
            throw new WriteBlockedError(`AP setting(s) ${keys.join(', ')} blocked by write guard`);
        }
        return (await this.queue.enqueue({ method: 'POST', path: '/save_apcfg', form: fields })).body.toString('utf8');
    }

    /** Restarts the AP (`/reboot`). The development guard treats it like the AP setting `reboot`. */
    public async rebootAp(): Promise<void> {
        if (this.options.guard && !this.options.guard.allowApConfig(['reboot'])) {
            throw new WriteBlockedError(`AP ${this.key}: reboot blocked by write guard`);
        }
        await this.queue.enqueue({ method: 'POST', path: '/reboot' });
    }

    /**
     * Deletes a tag entry (`tag_cmd del`); the AP removes it on all APs by UDP (01 1.5). Only after a
     * confirmation in the admin dialog.
     *
     * @param mac - tag MAC
     * @param options - confirmation of the user
     * @param options.confirmed - the user confirmed the deletion
     */
    public async deleteTag(mac: string, options: { confirmed: boolean }): Promise<string> {
        if (!options.confirmed) {
            throw new WriteBlockedError(`deleting tag ${mac} needs a confirmation`);
        }
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`deleting tag ${mac} blocked by write guard`);
        }
        return (
            await this.queue.enqueue({ method: 'POST', path: '/tag_cmd', form: { mac, cmd: 'del' } })
        ).body.toString('utf8');
    }

    /**
     * Sends a command of the tag dialog: the state commands plus `reset` (confirmation needed) and the LED
     * patterns. Never `del` (see `deleteTag`) or `purge`.
     *
     * @param mac - tag MAC
     * @param cmd - command
     * @param options - confirmation of the user
     * @param options.confirmed - the user confirmed the command
     */
    public async tagCmdUi(mac: string, cmd: UiTagCommandName, options: { confirmed: boolean }): Promise<string> {
        if (!(UI_TAG_COMMANDS as readonly string[]).includes(cmd)) {
            throw new WriteBlockedError(`tag command not allowed: ${String(cmd)}`);
        }
        if (CONFIRMED_TAG_COMMANDS.includes(cmd) && !options.confirmed) {
            throw new WriteBlockedError(`${cmd} needs a confirmation`);
        }
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`command to tag ${mac} blocked by write guard`);
        }
        return (await this.queue.enqueue({ method: 'POST', path: '/tag_cmd', form: { mac, cmd } })).body.toString(
            'utf8',
        );
    }

    /**
     * Sends a tag command (`/tag_cmd`). `del` and `purge` are never sent.
     *
     * @param mac - tag MAC
     * @param cmd - command
     */
    public async tagCmd(mac: string, cmd: TagCommand): Promise<string> {
        this.assertWritable();
        if (!(TAG_COMMANDS as readonly string[]).includes(cmd)) {
            throw new WriteBlockedError(`tag command not allowed: ${String(cmd)}`);
        }
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`command to tag ${mac} blocked by write guard`);
        }
        return (await this.queue.enqueue({ method: 'POST', path: '/tag_cmd', form: { mac, cmd } })).body.toString(
            'utf8',
        );
    }

    /**
     * Gives an LED pattern to a tag (`/led_flash`); the tag fetches it with its next check-in. Must go to the AP the tag
     * is connected to. The request is never repeated, because a second one would count as a second transfer.
     *
     * @param mac - tag MAC
     * @param hex - pattern, twelve bytes as hex text
     */
    public async ledFlash(mac: string, hex: string): Promise<string> {
        this.assertWritable();
        if (!/^[0-9a-f]{24}$/i.test(hex)) {
            throw new WriteBlockedError('LED pattern must have twelve bytes');
        }
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`command to tag ${mac} blocked by write guard`);
        }
        return (
            await this.queue.enqueue({
                method: 'GET',
                path: `/led_flash?mac=${encodeURIComponent(mac)}&pattern=${hex}`,
                once: true,
            })
        ).body.toString('utf8');
    }

    /**
     * Uploads a JSON template (`/jsonupload`); the AP switches the tag to content mode 19.
     *
     * @param mac - tag MAC
     * @param json - firmware JSON template
     */
    public async jsonUpload(mac: string, json: string): Promise<string> {
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`upload to tag ${mac} blocked by write guard`);
        }
        const response = await this.queue.enqueue({
            method: 'POST',
            path: '/jsonupload',
            form: { mac, json },
            upload: true,
        });
        return response.body.toString('utf8');
    }

    /**
     * Uploads a JPEG image (`/imgupload`, multipart with `mac` before the file, `dither=0`). LUT, inversion and alias
     * are not sent, so these tag settings stay as they are; the AP switches the tag to content mode 24.
     *
     * @param mac - tag MAC
     * @param jpeg - baseline JPEG in the native size of the tag
     * @param rotate - rotation to set at the AP (only when another AP starts to draw the tag); unset keeps its value
     */
    public async imgUpload(mac: string, jpeg: Uint8Array, rotate?: number): Promise<string> {
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowTag(mac)) {
            throw new WriteBlockedError(`upload to tag ${mac} blocked by write guard`);
        }
        const response = await this.queue.enqueue({
            method: 'POST',
            path: '/imgupload',
            multipart: {
                fields: [
                    ['mac', mac],
                    ['dither', '0'],
                    ...(rotate === undefined ? [] : [['rotate', String(rotate)] as [string, string]]),
                ],
                file: { field: 'file', filename: `${mac}.jpg`, contentType: 'image/jpeg', data: jpeg },
            },
            upload: true,
        });
        return response.body.toString('utf8');
    }

    /**
     * Writes a font file to the AP file system (`/littlefs_put`, multipart with `path` before the file, because the
     * firmware reads the target path with the first data block). Only paths of `isAllowedApFilePath`, only while the AP runs,
     * only when the development guard allows it; never repeated (POST). The firmware answers an empty 200 whether the
     * file was written or not, so callers check the result with `checkFile`.
     *
     * @param path - target path, e.g. `/fonts/oepl-mdi.ttf`
     * @param data - file content
     */
    public async putFile(path: string, data: Uint8Array): Promise<void> {
        if (!isAllowedApFilePath(path)) {
            throw new WriteBlockedError(`file path not allowed: ${path}`);
        }
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowFile(this.key, path)) {
            throw new WriteBlockedError(
                `file upload of ${path} to AP ${this.key} blocked by write guard (OEPL_FILE_ALLOW / OEPL_FILE_ALLOW_FILE)`,
            );
        }
        const filename = path.slice(path.lastIndexOf('/') + 1);
        this.emit('info', `File upload attempt ${path} (${data.length} bytes) to AP ${this.key}`);
        let answer: string;
        try {
            const response = await this.queue.enqueue({
                method: 'POST',
                path: '/littlefs_put',
                multipart: {
                    fields: [['path', path]],
                    file: { field: 'file', filename, contentType: 'application/octet-stream', data },
                },
                maxConflictRetries: 0,
            });
            answer = response.body.toString('utf8');
        } catch (error) {
            if (error instanceof HttpStatusError && error.status === 507) {
                throw new Error(`AP ${this.key}: ${path} not written, disk full (HTTP 507)`);
            }
            throw error;
        }
        if (answer.trim() !== '' && !answer.includes(FILE_WRITTEN)) {
            throw new Error(`AP ${this.key}: unexpected answer to the upload of ${path}: "${answer.slice(0, 80)}"`);
        }
    }

    /**
     * Deletes a font file on the AP (`DELETE /edit`, form field `path` without the leading slash, because the firmware
     * prepends one). Same rules as `putFile`: only paths of `isAllowedApFilePath`, only while the AP runs, only when the
     * development guard allows this path; never repeated. Callers check the result with `checkFile`.
     *
     * @param path - path on the AP, e.g. `/fonts/Barlow-SemiBold.ttf`
     */
    public async deleteFile(path: string): Promise<void> {
        if (!isAllowedApFilePath(path)) {
            throw new WriteBlockedError(`file path not allowed: ${path}`);
        }
        this.assertWritable();
        if (this.options.guard && !this.options.guard.allowFile(this.key, path)) {
            throw new WriteBlockedError(
                `file delete of ${path} on AP ${this.key} blocked by write guard (OEPL_FILE_ALLOW / OEPL_FILE_ALLOW_FILE)`,
            );
        }
        this.emit('info', `File delete attempt ${path} on AP ${this.key}`);
        const response = await this.queue.enqueue({
            method: 'DELETE',
            path: '/edit',
            form: { path: path.slice(1) },
            maxConflictRetries: 0,
        });
        const answer = response.body.toString('utf8');
        if (!answer.startsWith('DELETE:')) {
            throw new Error(`AP ${this.key}: unexpected answer to the delete of ${path}: "${answer.slice(0, 80)}"`);
        }
    }

    /**
     * Reads size and MD5 of a font file on the AP (`/check_file`).
     *
     * @param path - path on the AP, e.g. `/fonts/oepl-mdi.ttf`
     */
    public async checkFile(path: string): Promise<ApFileCheck> {
        if (!isAllowedApFilePath(path)) {
            throw new WriteBlockedError(`file path not allowed: ${path}`);
        }
        const result = (await this.getJson(`/check_file?path=${encodeURIComponent(path)}`)) as Partial<ApFileCheck>;
        return {
            filesize: typeof result.filesize === 'number' ? result.filesize : 0,
            md5: typeof result.md5 === 'string' ? result.md5.toLowerCase() : '',
        };
    }

    /** Re-reads the AP settings and reports errors as warning. */
    public async refreshApConfig(): Promise<void> {
        try {
            await this.getApConfig();
        } catch (error) {
            this.emit('warning', `AP ${this.key}: reading settings failed: ${(error as Error).message}`);
        }
    }

    /** Reads all tags once and emits `fullSync`. */
    public async fullSync(): Promise<void> {
        const tags = await this.getDbAll();
        this.emit('fullSync', tags);
    }

    /** True while the AP accepts writes: run state RUN, or radio online when the run state is unknown. */
    public get writable(): boolean {
        try {
            this.assertWritable();
            return true;
        } catch {
            return false;
        }
    }

    private assertWritable(): void {
        if (this.runstate !== undefined) {
            if (this.runstate !== RUNSTATE_RUN) {
                throw new WriteBlockedError(`AP ${this.key} is not in run state (${this.runstate})`);
            }
            return;
        }
        const apstate = this.lastApConfig?.apstate;
        if (apstate === undefined || String(apstate) !== '1') {
            throw new WriteBlockedError(`AP ${this.key}: state unknown or radio not online, not writing`);
        }
    }

    private async loadTagType(hwType: number): Promise<TagType | undefined> {
        const name = `${hwType.toString(16).toUpperCase().padStart(2, '0')}.json`;
        try {
            return (await this.getJson(`/tagtypes/${name}`)) as TagType;
        } catch (error) {
            this.emit('warning', `AP ${this.key}: tag type ${name} not readable (${(error as Error).message})`);
        }
        const fetcher = this.options.fetchFallback ?? defaultFetchJson;
        try {
            return (await fetcher(`${TAGTYPE_FALLBACK_URL}${name}`)) as TagType;
        } catch (error) {
            this.emit('warning', `tag type ${name} not available: ${(error as Error).message}`);
            return undefined;
        }
    }

    private async getJson(path: string): Promise<unknown> {
        const response: HttpResponse = await this.queue.enqueue({ method: 'GET', path });
        return JSON.parse(response.body.toString('utf8'));
    }

    private setOnline(online: boolean): void {
        if (this.isOnline !== online) {
            this.isOnline = online;
            if (online) {
                this.noteReachable();
            } else {
                this.noteLost();
            }
            this.emit('online', online);
        }
    }

    private noteReachable(): void {
        const reach = this.reach;
        this.timers.clearTimeout(reach.timer);
        if (reach.warned) {
            const minutes = Math.max(1, Math.round((Date.now() - (reach.downSince ?? reach.startedAt)) / 60_000));
            this.emit('info', `AP ${this.key} reachable again after ${minutes} min`);
        }
        this.reach = { ...reach, everOnline: true, failures: 0, reason: '', downSince: undefined, warned: false };
    }

    private noteLost(): void {
        this.reach.downSince = Date.now();
        this.reach.failures = 0;
        this.armReachCheck(this.options.unreachableWarnMs);
    }

    private noteFailure(reason: string): void {
        this.reach.failures++;
        this.reach.reason = reason;
        this.emit('debug', `AP ${this.key} (${this.address}): connection attempt failed: ${reason}`);
        this.checkReach();
    }

    private armReachCheck(delayMs: number): void {
        this.timers.clearTimeout(this.reach.timer);
        this.reach.timer = this.timers.setTimeout(() => this.checkReach(), delayMs);
    }

    private checkReach(): void {
        const reach = this.reach;
        if (this.stopped || this.isOnline || reach.warned) {
            return;
        }
        const reason = reach.reason || 'no connection';
        const now = Date.now();
        if (!reach.everOnline) {
            if (reach.failures >= 2 || now - reach.startedAt >= this.options.unreachableStartMs) {
                reach.warned = true;
                this.emit('warning', `AP ${this.key} (${this.address}) not reachable: ${reason}; retrying`);
            }
            return;
        }
        if (reach.downSince !== undefined && now - reach.downSince >= this.options.unreachableWarnMs) {
            reach.warned = true;
            const minutes = Math.max(1, Math.round(this.options.unreachableWarnMs / 60_000));
            this.emit(
                'warning',
                `AP ${this.key} (${this.address}) not reachable for ${minutes} min: ${reason}; retrying`,
            );
        }
    }

    private async pollOnce(): Promise<void> {
        try {
            await this.fullSync();
            if (!this.lastApConfig) {
                await this.getApConfig();
            }
            this.setOnline(true);
        } catch (error) {
            this.setOnline(false);
            this.noteFailure(`polling failed: ${(error as Error).message}`);
        }
    }

    private connectSocket(): void {
        if (this.stopped) {
            return;
        }
        const { host, port } = parseHostPort(this.address);
        let socket: WebSocket;
        try {
            socket = new WebSocket(`ws://${host}:${port}/ws`);
        } catch (error) {
            this.noteFailure(`WebSocket failed: ${(error as Error).message}`);
            this.scheduleReconnect();
            return;
        }
        this.socket = socket;
        socket.onopen = () => {
            this.lastMessageAt = Date.now();
            void this.afterConnect();
        };
        socket.onmessage = event => {
            this.lastMessageAt = Date.now();
            this.handleMessage(String(event.data));
        };
        socket.onerror = () => {
            if (socket === this.socket && socket.readyState === socket.CONNECTING) {
                this.handleClose();
            }
        };
        socket.onclose = () => this.handleClose();
    }

    private handleClose(): void {
        if (this.socket) {
            this.socket.onclose = null;
            this.socket.onmessage = null;
            this.socket.onerror = null;
        }
        this.socket = undefined;
        this.runstate = undefined;
        const reason = this.failureReason ?? 'no connection';
        this.failureReason = undefined;
        if (this.isOnline) {
            this.setOnline(false);
        } else {
            this.noteFailure(reason);
        }
        this.scheduleReconnect();
    }

    private async afterConnect(): Promise<void> {
        try {
            await this.fullSync();
            await this.getApConfig();
            this.reconnectDelay = this.options.reconnectMinMs;
            this.setOnline(true);
        } catch (error) {
            if (this.stopped) {
                return;
            }
            this.failureReason = `synchronisation failed: ${(error as Error).message}`;
            this.socket?.close();
        }
    }

    private scheduleReconnect(): void {
        if (this.stopped) {
            return;
        }
        this.timers.clearTimeout(this.reconnectTimer);
        const delayMs = this.reconnectDelay;
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.options.reconnectMaxMs);
        this.reconnectTimer = this.timers.setTimeout(() => this.connectSocket(), delayMs);
    }

    /**
     * Handles one WebSocket text message of the AP.
     *
     * @param text - raw message
     */
    public handleMessage(text: string): void {
        let message: WsMessage;
        try {
            message = JSON.parse(text) as WsMessage;
        } catch {
            return;
        }
        if (message.sys) {
            if (typeof message.sys.runstate === 'number') {
                this.runstate = message.sys.runstate;
            }
            this.lastSys = { ...this.lastSys, ...message.sys };
            this.emit('sys', message.sys);
        }
        if (Array.isArray(message.tags)) {
            for (const tag of this.validTags(message.tags)) {
                this.emit('tag', tag);
            }
        }
        if (typeof message.logMsg === 'string') {
            this.emit('log', message.logMsg);
        }
        if (typeof message.errMsg === 'string') {
            this.emit('apError', message.errMsg);
        }
        if (message.apitem) {
            this.emit('apitem', message.apitem);
        }
    }
}

async function defaultFetchJson(url: string): Promise<unknown> {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
}

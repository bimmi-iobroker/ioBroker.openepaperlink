import { createHash } from 'node:crypto';
import * as dgram from 'node:dgram';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import * as path from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import * as jpeg from 'jpeg-js';
import type { TagRecord, TagType } from '../../src/lib/ap/types';
import { turnTimers } from '../turn-timers';
import { acceptUpgrade, type MiniWsConnection } from './ws-server';

export const FIXTURES = path.join(__dirname, '..', 'fixtures');

export interface MockCall {
    method: string;
    path: string;
    form: Record<string, string>;
    time: number;
}

export interface QueueItem {
    md5: string;
    raw: Buffer;
    /** LED pattern (hex) of a command; a command has no image. */
    led?: string;
}

/** Restart of the mock AP as `MockAp.restart` plays it. */
export interface MockRestart {
    /** `resetreason` after the start, default `Software`. */
    reason?: string;
    /** `crashed` after the start, default false. */
    crashed?: boolean;
    /** Lines appended to `/log.txt` (with time stamps of the AP clock). */
    logLines?: string[];
    /** `clean`: `errMsg` REBOOTING, then close; `silent`: connection dropped without notice; `none`: stays connected. */
    close?: 'clean' | 'silent' | 'none';
    /** Uptime the AP reports right after the restart (s), default 50. */
    uptimeSec?: number;
    /** Radio answers only after this time: `apstate` 6 and `ap_version` 0 before. */
    radioDelayMs?: number;
    /** Fields of `/sysinfo` after the start (e.g. a new `buildversion`). */
    sysinfo?: Record<string, unknown>;
}

/** Size at which the AP moves `/log.txt` to `/logold.txt`. */
export const LOG_ROTATE_BYTES = 10 * 1024;

export interface MockApOptions {
    name: string;
    fakeIp: string;
    tags?: TagRecord[];
    apConfig?: Record<string, string | number>;
    sysinfo?: Record<string, unknown>;
    pageSize?: number;
}

const HEX16 = /^[0-9A-F]{16}$/;

/**
 * Small HTTP, WebSocket and UDP double of an OpenEPaperLink access point for tests.
 */
export class MockAp {
    public readonly name: string;
    public readonly fakeIp: string;
    public readonly tags = new Map<string, TagRecord>();
    public apConfig: Record<string, string | number>;
    public sysinfo: Record<string, unknown>;
    public readonly files = new Map<string, Buffer>();
    public readonly previews = new Map<string, Buffer>();
    public readonly tagTypes = new Map<number, unknown>();
    public contentCards: unknown = [];
    public readonly calls: MockCall[] = [];
    public readonly conflicts = new Map<string, number>();
    public readonly hangPaths = new Set<string>();
    public doubleResponse = true;
    public pageSize: number;
    public network: MockNetwork | undefined;
    public port = 0;
    public udpPort = 0;
    public runstate = 2;
    public reboots = 0;
    public readonly queues = new Map<string, QueueItem[]>();
    public lowMemoryNext = false;
    public uploadCounter = 0;
    public fsFree = 5_000_000;
    public readonly md5Overrides = new Map<string, string>();
    /** Like the firmware, draw later in the content runner instead of during the request (released by `drawDeferred`). */
    public deferRender = false;
    /** Like the firmware, compare the drawn pixels (md5 of the raw), not the JSON text, when a JSON renderer is set. */
    public hashPixels = false;
    /**
     * Like the firmware content runner: draws only in `drawDeferred` and only tags whose `nextupdate` is due; uploads,
     * `save_cfg` and `refresh` only set `nextupdate` to 0. `refresh` keeps the queue like the firmware. After each draw the
     * end of `drawNew` sets `nextupdate` far ahead while the config is unchanged (`contentmanager.cpp`).
     */
    public firmwareRunner = false;
    /** With `firmwareRunner`: hold the end of `drawNew` until `releaseDrawTail` (the AP still finishes the draw). */
    public holdDrawTail = false;
    /** Leave `nextupdate` at 0 for content mode 12, like the firmware while the next check-in is more than 5 min away. */
    public holdRemoteContent = false;
    /** Fields `/save_cfg` answers with 200 but does not store. */
    public readonly ignoredConfigFields = new Set<string>();
    /** Called with the path of each request before the AP handles it (e.g. a content runner pass in between). */
    public beforeRequest?: (path: string) => void;
    private readonly deferredRenders = new Set<string>();
    private readonly drawTails: { mac: string; config: string }[] = [];
    public putStatus: number | undefined;
    /** False: the free space after an upload only comes with the next regular status message, as at a real AP. */
    public reportSpaceAfterUpload = true;
    /** Start of the AP (ms); `uptime` in the status messages counts from here. */
    public bootAtMs = Date.now() - 3_600_000;
    /** Offset of the AP clock (`currtime`) against the real clock (s). */
    public clockOffsetSec = 0;
    /** Radio state reported in the status messages. */
    public apstate = 1;
    /** Send `uptime` in the status messages (off: like a firmware without it). */
    public reportUptime = false;
    /** WebSocket connections accepted so far. */
    public connects = 0;
    private sysTimer: NodeJS.Timeout | undefined;
    private server: http.Server | undefined;
    private udp: dgram.Socket | undefined;
    private readonly sockets = new Set<Socket>();
    private readonly clients = new Set<MiniWsConnection>();

    public constructor(options: MockApOptions) {
        this.name = options.name;
        this.fakeIp = options.fakeIp;
        for (const tag of options.tags ?? []) {
            this.tags.set(tag.mac, { ...tag });
        }
        this.apConfig = { ...(options.apConfig ?? { alias: options.name, stopsleep: 1, maxsleep: 0, channel: 11 }) };
        this.sysinfo = { ...(options.sysinfo ?? { alias: options.name, buildversion: '2.85' }) };
        this.pageSize = options.pageSize ?? 5;
        for (const file of fs.readdirSync(path.join(FIXTURES, 'tagtypes'))) {
            const hw = parseInt(file.replace('.json', ''), 16);
            this.tagTypes.set(hw, JSON.parse(fs.readFileSync(path.join(FIXTURES, 'tagtypes', file), 'utf8')));
        }
        this.contentCards = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'content-cards.json'), 'utf8'));
    }

    public get address(): string {
        return `127.0.0.1:${this.port}`;
    }

    public get wsClientCount(): number {
        return this.clients.size;
    }

    public async start(port = 0): Promise<void> {
        this.server = http.createServer((req, res) => void this.handle(req, res));
        this.server.on('connection', socket => {
            this.sockets.add(socket);
            socket.on('close', () => this.sockets.delete(socket));
        });
        this.server.on('upgrade', (req, socket) => {
            if (req.url !== '/ws') {
                socket.destroy();
                return;
            }
            const conn = acceptUpgrade(req, socket, c => this.clients.delete(c));
            if (conn) {
                this.clients.add(conn);
                this.connects++;
                this.sendSys();
            }
        });
        await new Promise<void>(resolve => this.server!.listen(port, '127.0.0.1', resolve));
        this.port = (this.server.address() as AddressInfo).port;
        this.udp = dgram.createSocket('udp4');
        this.udp.on('message', (msg, rinfo) => this.onUdp(msg, rinfo));
        await new Promise<void>(resolve => this.udp!.bind(0, '127.0.0.1', resolve));
        this.udpPort = this.udp.address().port;
    }

    /**
     * Sends status messages periodically, as the AP does every 5 s.
     *
     * @param ms - interval
     */
    public startSysTimer(ms: number): void {
        clearInterval(this.sysTimer);
        this.sysTimer = setInterval(() => this.sendSys(), ms);
        this.sysTimer.unref();
    }

    public async stop(): Promise<void> {
        clearInterval(this.sysTimer);
        for (const client of this.clients) {
            client.terminate();
        }
        for (const socket of this.sockets) {
            socket.destroy();
        }
        await new Promise<void>(resolve => (this.server ? this.server.close(() => resolve()) : resolve()));
        await new Promise<void>(resolve => (this.udp ? this.udp.close(() => resolve()) : resolve()));
    }

    /** Drops all WebSocket clients (simulates a connection loss). */
    public dropClients(): void {
        for (const client of this.clients) {
            client.terminate();
        }
    }

    /** Current time of the AP clock (s). */
    public apTime(): number {
        return now() + this.clockOffsetSec;
    }

    /** Sends a status message (`sys`) as the AP does every 5 s. */
    public sendSys(): void {
        const sys: Record<string, number> = {
            currtime: this.apTime(),
            runstate: this.runstate,
            apstate: this.apstate,
            heap: 100000,
            littlefsfree: this.fsFree,
        };
        if (this.reportUptime) {
            sys.uptime = Math.floor((Date.now() - this.bootAtMs) / 1000);
        }
        this.send({ sys });
    }

    /**
     * Appends lines to the AP log, with the time stamp of the AP clock, and rotates like the firmware.
     *
     * @param lines - log texts without time
     */
    public appendLog(lines: string[]): void {
        for (const line of lines) {
            const stamp = new Date(this.apTime() * 1000).toISOString().replace('T', ' ').slice(0, 19);
            const current = this.files.get('/log.txt') ?? Buffer.alloc(0);
            if (current.length > LOG_ROTATE_BYTES) {
                this.files.set('/logold.txt', current);
                this.files.set('/log.txt', Buffer.from(`${stamp} ${line}\n`));
            } else {
                this.files.set('/log.txt', Buffer.concat([current, Buffer.from(`${stamp} ${line}\n`)]));
            }
        }
    }

    /**
     * Plays a restart of the AP: connection, log lines, `/sysinfo` and a late radio.
     *
     * @param restart - how the AP restarts
     */
    public restart(restart: MockRestart = {}): void {
        if (restart.close === 'clean') {
            this.send({ errMsg: 'REBOOTING' });
        }
        if (restart.close !== 'none') {
            this.dropClients();
        }
        this.bootAtMs = Date.now() - (restart.uptimeSec ?? 50) * 1000;
        this.appendLog(restart.logLines ?? []);
        Object.assign(this.sysinfo, { resetreason: restart.reason ?? 'Software', crashed: restart.crashed ?? false });
        Object.assign(this.sysinfo, restart.sysinfo ?? {});
        if (restart.radioDelayMs) {
            const radio = this.sysinfo.ap_version;
            this.apstate = 6;
            this.sysinfo.ap_version = 0;
            setTimeout(() => {
                this.apstate = 1;
                this.sysinfo.ap_version = radio;
                this.sendSys();
            }, restart.radioDelayMs).unref();
        }
        if (restart.close === 'none') {
            this.sendSys();
        }
    }

    public send(message: unknown): void {
        const text = JSON.stringify(message);
        for (const client of this.clients) {
            client.send(text);
        }
    }

    public emitTag(mac: string): void {
        const tag = this.tags.get(mac);
        if (tag) {
            this.send({ tags: [tag] });
        }
    }

    public log(text: string): void {
        this.send({ logMsg: text });
    }

    public callsTo(pathPrefix: string): MockCall[] {
        return this.calls.filter(call => call.path.startsWith(pathPrefix));
    }

    /** Number of `/littlefs_put` requests received (answered or not). */
    public get putRequests(): number {
        return this.callsTo('/littlefs_put').length;
    }

    private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        const url = new URL(req.url ?? '/', 'http://mock');
        const raw = await readBody(req);
        const contentType = String(req.headers['content-type'] ?? '');
        const multipart = contentType.startsWith('multipart/form-data') ? parseMultipart(raw, contentType) : undefined;
        const form = multipart ? multipart.fields : Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
        this.calls.push({ method: req.method ?? 'GET', path: url.pathname + url.search, form, time: Date.now() });
        this.beforeRequest?.(url.pathname);
        if (this.hangPaths.has(url.pathname)) {
            return;
        }
        const conflictsLeft = this.conflicts.get(url.pathname) ?? 0;
        if (conflictsLeft > 0) {
            this.conflicts.set(url.pathname, conflictsLeft - 1);
            reply(res, 409, 'come back later');
            return;
        }
        if (req.method === 'GET') {
            this.handleGet(url, res);
        } else if (req.method === 'DELETE' && url.pathname === '/edit') {
            this.deleteFile(form, res);
        } else {
            this.handlePost(url.pathname, form, res, multipart);
        }
    }

    private handleGet(url: URL, res: http.ServerResponse): void {
        const p = url.pathname;
        if (p === '/get_db') {
            const mac = url.searchParams.get('mac');
            if (mac !== null) {
                const tag = this.tags.get(mac);
                replyJson(res, { tags: tag ? [tag] : [] });
                return;
            }
            const pos = Number(url.searchParams.get('pos') ?? 0);
            const all = [...this.tags.values()];
            const page = all.slice(pos, pos + this.pageSize);
            replyJson(res, page.length > 0 ? { tags: page, continu: pos + page.length } : { tags: [] });
            return;
        }
        if (p === '/led_flash') {
            const mac = url.searchParams.get('mac') ?? '';
            const led = url.searchParams.get('pattern') ?? '';
            const tag = this.tags.get(mac);
            if (!tag || !/^[0-9a-f]{24}$/i.test(led)) {
                reply(res, 400, 'parameters are missing');
                return;
            }
            const queue = this.queues.get(mac) ?? [];
            queue.push({ md5: led.slice(0, 16), raw: Buffer.alloc(0), led });
            this.queues.set(mac, queue);
            tag.pending = (tag.pending ?? 0) + 1;
            reply(res, 200, 'ok, request transmitted');
            this.emitTag(mac);
            this.network?.scheduleTransfer(this, mac);
            return;
        }
        if (p === '/sysinfo') {
            replyJson(res, this.sysinfo);
            return;
        }
        if (p === '/get_ap_config') {
            replyJson(res, { apstate: '1', ...this.apConfig });
            this.network?.announceAps(this);
            return;
        }
        if (p === '/content_cards.json') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
            res.end(gzipSync(JSON.stringify(this.contentCards)));
            return;
        }
        const tagType = /^\/tagtypes\/([0-9A-F]{2})\.json$/.exec(p);
        if (tagType) {
            const data = this.tagTypes.get(parseInt(tagType[1], 16));
            if (data) {
                replyJson(res, data);
            } else {
                reply(res, 404, 'Not found');
            }
            return;
        }
        const preview = /^\/current\/([0-9A-F]{16})\.raw$/.exec(p);
        if (preview) {
            const data = this.previews.get(preview[1]);
            if (data) {
                res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length });
                res.end(data);
            } else {
                reply(res, 404, 'Not found');
            }
            return;
        }
        if (p === '/check_file') {
            const filePath = url.searchParams.get('path');
            if (filePath === null) {
                reply(res, 400, '');
                return;
            }
            const data = this.files.get(filePath);
            replyJson(
                res,
                data
                    ? {
                          filesize: data.length,
                          md5: this.md5Overrides.get(filePath) ?? createHash('md5').update(data).digest('hex'),
                      }
                    : { filesize: 0, md5: '' },
            );
            return;
        }
        if (p === '/edit') {
            const edit = url.searchParams.get('edit');
            if (edit !== null) {
                const data = this.files.get(`/${edit}`.replace(/^\/+/, '/'));
                if (data) {
                    res.writeHead(200, { 'Content-Type': 'text/plain' });
                    res.end(data);
                } else {
                    reply(res, 404, 'Not found');
                }
                return;
            }
            const download = url.searchParams.get('download');
            const list = url.searchParams.get('list');
            if (download !== null) {
                const data = this.files.get(download);
                if (data) {
                    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
                    res.end(data);
                } else {
                    reply(res, 404, 'Not found');
                }
                return;
            }
            if (list !== null) {
                const dir = list.replace(/\/+$/, '');
                const entries = [...this.files.entries()]
                    .filter(([name]) => path.posix.dirname(name) === dir)
                    .map(([name, data]) => ({ type: 'file', name: path.posix.basename(name), size: data.length }));
                replyJson(res, entries);
                return;
            }
        }
        reply(res, 404, 'Not found');
    }

    private handlePost(
        p: string,
        form: Record<string, string>,
        res: http.ServerResponse,
        multipart?: ParsedMultipart,
    ): void {
        if (p === '/save_cfg') {
            this.saveCfg(form, res);
            return;
        }
        if (p === '/littlefs_put') {
            this.putFile(res, multipart);
            return;
        }
        if (p === '/save_apcfg') {
            for (const [key, value] of Object.entries(form)) {
                this.apConfig[key] = /^-?\d+$/.test(value) ? Number(value) : value;
            }
            reply(res, 200, 'Ok, saved');
            return;
        }
        if (p === '/tag_cmd') {
            if (!HEX16.test(form.mac ?? '')) {
                return;
            }
            const tag = this.tags.get(form.mac);
            if (tag && form.cmd === 'del') {
                if (this.network) {
                    this.network.deleteEverywhere(form.mac);
                } else {
                    this.tags.delete(form.mac);
                }
            }
            if (tag && form.cmd === 'clear') {
                this.queues.set(form.mac, []);
                tag.pending = 0;
            }
            if (tag && form.cmd === 'refresh') {
                if (!this.firmwareRunner) {
                    this.queues.set(form.mac, []);
                    tag.pending = 0;
                }
                tag.hash = '0'.repeat(32);
                tag.nextupdate = 0;
            }
            reply(res, 200, 'Ok, done');
            if (tag && form.cmd === 'clear') {
                this.emitTag(form.mac);
                this.network?.mirrorPending(this, form.mac);
            }
            if (tag && form.cmd === 'refresh') {
                this.emitTag(form.mac);
                this.renderTag(form.mac);
            }
            return;
        }
        if (p === '/reboot') {
            this.reboots++;
            reply(res, 200, 'OK Reboot');
            return;
        }
        if (p === '/jsonupload') {
            if (!HEX16.test(form.mac ?? '')) {
                return;
            }
            const tag = this.tags.get(form.mac);
            if (!tag) {
                reply(res, 400, 'mac not found');
                return;
            }
            const filename = `/current/${form.mac}.json`;
            this.files.set(filename, Buffer.from(form.json ?? '', 'utf8'));
            tag.contentMode = 19;
            tag.modecfgjson = JSON.stringify({ filename, interval: 0 });
            tag.nextupdate = 0;
            reply(res, 200, 'Ok, saved');
            this.emitTag(form.mac);
            this.network?.afterUserConfig(this, form.mac);
            this.renderTag(form.mac);
            return;
        }
        if (p === '/imgupload') {
            if (!multipart || multipart.fields.mac === undefined || !multipart.macBeforeFile || !multipart.file) {
                reply(res, 400, 'no mac before the file');
                return;
            }
            const mac = multipart.fields.mac;
            const tag = this.tags.get(mac);
            if (!tag) {
                reply(res, 400, 'mac not found');
                return;
            }
            this.uploadCounter++;
            const filename = `/temp/${mac}_${100000 + this.uploadCounter}.jpg`;
            this.files.set(filename, multipart.file);
            tag.contentMode = multipart.fields.contentmode !== undefined ? Number(multipart.fields.contentmode) : 24;
            tag.modecfgjson = JSON.stringify({
                filename,
                timetolive: '0',
                dither: multipart.fields.dither ?? '1',
                delete: '1',
            });
            for (const key of ['rotate', 'lut', 'invert'] as const) {
                if (multipart.fields[key] !== undefined) {
                    tag[key] = Number(multipart.fields[key]);
                }
            }
            tag.nextupdate = 0;
            reply(res, 200, 'Ok, saved');
            this.emitTag(mac);
            this.network?.afterUserConfig(this, mac);
            this.renderTag(mac);
            return;
        }
        reply(res, 404, 'Not found');
    }

    /**
     * Firmware behaviour of `DELETE /edit`: removes `"/" + path` without checking that it exists and answers
     * `DELETE: <path>`; without `path` it answers 404.
     *
     * @param form - form fields
     * @param res - response
     */
    private deleteFile(form: Record<string, string>, res: http.ServerResponse): void {
        if (form.path === undefined) {
            reply(res, 404, 'Not found');
            return;
        }
        const target = `/${form.path}`;
        const data = this.files.get(target);
        if (data) {
            this.files.delete(target);
            this.fsFree += data.length;
            this.send({ sys: { littlefsfree: this.fsFree } });
        }
        reply(res, 200, `DELETE: ${form.path}`);
    }

    /**
     * Firmware behaviour of `/littlefs_put`: the target path must arrive before the file data, otherwise nothing is
     * written. Both cases answer an empty 200 (measured at a real AP); only `/check_file` tells whether the file is
     * there. A full file system answers 507.
     *
     * @param res - response
     * @param multipart - parsed body
     */
    private putFile(res: http.ServerResponse, multipart?: ParsedMultipart): void {
        const target = multipart?.fields.path;
        if (!multipart?.file || target === undefined || !multipart.pathBeforeFile) {
            reply(res, 200, '');
            return;
        }
        const previous = this.files.get(target)?.length ?? 0;
        const needed = multipart.file.length - previous;
        if (this.putStatus !== undefined || needed > this.fsFree) {
            this.files.set(target, Buffer.alloc(0));
            reply(res, this.putStatus ?? 507, 'Error. Disk full?');
            return;
        }
        this.files.set(target, multipart.file);
        this.fsFree -= needed;
        reply(res, 200, '');
        if (this.reportSpaceAfterUpload) {
            this.send({ sys: { littlefsfree: this.fsFree } });
        }
    }

    private saveCfg(form: Record<string, string>, res: http.ServerResponse): void {
        const mac = form.mac ?? '';
        if (!HEX16.test(mac)) {
            reply(res, 200, 'Ok, saved');
            return;
        }
        const tag = this.tags.get(mac);
        if (!tag) {
            this.replyTwice(res, 'Error while saving: mac not found', 'Ok, saved');
            return;
        }
        if (form.contentmode !== undefined) {
            tag.contentMode = Number(form.contentmode);
        }
        if (form.alias !== undefined) {
            tag.alias = form.alias;
        }
        if (form.modecfgjson !== undefined) {
            tag.modecfgjson = form.modecfgjson;
        }
        tag.nextupdate = 0;
        for (const key of ['rotate', 'lut', 'invert'] as const) {
            if (form[key] !== undefined && !this.ignoredConfigFields.has(key)) {
                tag[key] = Number(form[key]);
            }
        }
        this.replyTwice(res, 'Ok, saved', 'Ok, saved');
        this.emitTag(mac);
        this.network?.afterUserConfig(this, mac);
        this.renderTag(mac);
    }

    /**
     * Firmware behaviour of the drawing AP after a change: render, compare with the hash of the tag, queue the image,
     * notify the connecting AP once by UDP.
     *
     * @param mac - tag MAC
     */
    public renderTag(mac: string): void {
        if (this.deferRender || this.firmwareRunner) {
            this.deferredRenders.add(mac);
            return;
        }
        this.renderNow(mac);
    }

    /** Runs the draws held back by `deferRender`, each tag once, like one pass of the firmware content runner. */
    public drawDeferred(): void {
        const macs = [...this.deferredRenders];
        this.deferredRenders.clear();
        for (const mac of macs) {
            if (this.firmwareRunner) {
                const tag = this.tags.get(mac);
                if (!tag || (tag.nextupdate ?? 0) > now()) {
                    continue;
                }
                tag.nextupdate = now() + 60;
                this.renderNow(mac);
                this.endDraw(mac, tag.modecfgjson ?? '');
            } else {
                this.renderNow(mac);
            }
        }
    }

    /** Ends the draws held by `holdDrawTail`, like the end of the firmware `drawNew`. */
    public releaseDrawTail(): void {
        this.holdDrawTail = false;
        for (const tail of this.drawTails.splice(0)) {
            this.applyDrawTail(tail.mac, tail.config);
        }
    }

    private endDraw(mac: string, config: string): void {
        if (this.holdDrawTail) {
            this.drawTails.push({ mac, config });
        } else {
            this.applyDrawTail(mac, config);
        }
    }

    private applyDrawTail(mac: string, config: string): void {
        const tag = this.tags.get(mac);
        if (tag && (tag.modecfgjson ?? '') === config) {
            tag.nextupdate = tag.contentMode === 19 ? now() + 600 : 3216153600;
        }
    }

    private renderNow(mac: string): void {
        const tag = this.tags.get(mac);
        if (tag?.contentMode === 12 && !this.holdRemoteContent) {
            tag.nextupdate = 3216153600;
        }
        if (!tag || tag.contentMode === 0 || tag.contentMode === 12) {
            return;
        }
        this.log(`Updating ${mac}`);
        const type = this.tagTypes.get(tag.hwType) as TagType | undefined;
        let indices: Uint8Array | undefined;
        let key: string;
        if (tag.contentMode === 19) {
            key = `json:${this.files.get(`/current/${mac}.json`)?.toString('utf8') ?? ''}`;
            indices = this.network?.jsonRenderer?.(
                this.files.get(`/current/${mac}.json`)?.toString('utf8') ?? '',
                type,
                this,
            );
        } else if (tag.contentMode === 24 || tag.contentMode === 22 || tag.contentMode === 23) {
            const config = JSON.parse(tag.modecfgjson || '{}') as { filename?: string; delete?: string };
            const file = config.filename ? this.files.get(config.filename) : undefined;
            if (!config.filename || !file) {
                tag.nextupdate = 3216153600;
                if (this.resendCurrentImage(mac)) {
                    return;
                }
                this.send({ errMsg: `Not found: ${config.filename ?? ''}` });
                return;
            }
            try {
                indices = type ? decodeJpegToPalette(file, type) : undefined;
            } catch {
                indices = undefined;
            }
            key = `img:${createHash('md5')
                .update(indices ?? file)
                .digest('hex')}`;
            if (config.delete === '1') {
                this.files.delete(config.filename);
            }
        } else {
            key = `mode:${tag.contentMode}:${tag.modecfgjson}`;
        }
        if (this.hashPixels && tag.contentMode === 19 && indices) {
            key = `img:${createHash('md5').update(indices).digest('hex')}`;
        }
        if (this.lowMemoryNext && indices && type) {
            this.lowMemoryNext = false;
            this.send({ errMsg: 'low on memory. Fallback to 1bpp' });
            const colors = Object.keys(type.colortable ?? {});
            const red = colors.indexOf('red');
            indices = indices.map(i => (i === red ? 0 : i));
        }
        const raw = type ? encodeRaw(type, indices, Number(tag.rotate ?? 0)) : Buffer.alloc(0);
        const md5 = createHash('md5')
            .update(key.startsWith('img:') && indices && type ? raw : key)
            .digest('hex')
            .toUpperCase()
            .slice(0, 16);
        if (tag.hash?.slice(0, 16).toUpperCase() === md5) {
            this.log('new image is the same as current image. not updating tag.');
            this.emitTag(mac);
            return;
        }
        const queue = this.queues.get(mac) ?? [];
        queue.push({ md5, raw });
        this.queues.set(mac, queue);
        tag.pending = queue.length;
        tag.nextupdate = 3216153600;
        this.log(`new image: /current/${mac}_${Date.now() % 1000000}.pending`);
        this.emitTag(mac);
        this.network?.notify(this, mac, { md5, raw });
    }

    /**
     * Firmware `resendCurrentImage` (contentmanager.cpp): the source of an uploaded image is gone, so the AP sends the
     * image the tag got last (`/current/<MAC>.raw`, only kept with preview on) again, without the line "new image".
     *
     * @param mac - tag MAC
     */
    private resendCurrentImage(mac: string): boolean {
        const raw = this.previews.get(mac);
        const tag = this.tags.get(mac);
        if (!raw || !tag) {
            if (tag) {
                this.send({ errMsg: `Can't resend image, /current/${mac}.raw not found (preview off?)` });
            }
            return false;
        }
        const md5 = createHash('md5').update(raw).digest('hex').toUpperCase().slice(0, 16);
        if (tag.hash?.slice(0, 16).toUpperCase() === md5) {
            this.log('new image is the same as current image. not updating tag.');
            this.emitTag(mac);
            return true;
        }
        const queue = this.queues.get(mac) ?? [];
        queue.push({ md5, raw });
        this.queues.set(mac, queue);
        tag.pending = queue.length;
        this.emitTag(mac);
        this.network?.notify(this, mac, { md5, raw });
        return true;
    }

    private replyTwice(res: http.ServerResponse, first: string, second: string): void {
        if (!this.doubleResponse) {
            reply(res, 200, first);
            return;
        }
        const raw = (text: string): string =>
            `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`;
        const socket = res.socket;
        if (!socket) {
            return;
        }
        socket.write(raw(first) + raw(second));
        socket.end();
    }

    private onUdp(msg: Buffer, rinfo: dgram.RemoteInfo): void {
        if (msg[0] !== 0x80) {
            return;
        }
        const reply = Buffer.alloc(41);
        reply[0] = 0x81;
        this.fakeIp.split('.').forEach((octet, i) => (reply[1 + i] = Number(octet)));
        Buffer.from(String(this.apConfig.alias ?? this.name).slice(0, 31), 'utf8').copy(reply, 5);
        reply[37] = Number(this.apConfig.channel ?? 0);
        reply[38] = this.tags.size;
        reply.writeUInt16LE(31, 39);
        this.udp?.send(reply, rinfo.port, rinfo.address);
    }
}

/**
 * Links several mock APs: shared radio, drawing AP takeover and transfer simulation like the firmware.
 */
export class MockNetwork {
    public readonly aps: MockAp[] = [];
    public xferDelayMs = 30;
    public autoTransfer = true;
    public readonly transfers: { mac: string; drawing: string; time: number }[] = [];
    /** LED patterns the tags took. */
    public readonly ledsTaken: { mac: string; pattern: string }[] = [];
    /** Number of UDP notifications to the connecting AP that get lost (-1: all). */
    public dropNotifications = 0;
    /** Number of "xfer complete" reports to the drawing AP that get lost. */
    public dropTransferReports = 0;
    /** Hold the "xfer complete" of the drawing AP until `releaseTransferReports` (it comes later than the one of the link AP). */
    public holdTransferReports = false;
    private readonly heldReports: { ap: MockAp; mac: string }[] = [];
    public jsonRenderer:
        ((json: string, type: TagType | undefined, drawing: MockAp) => Uint8Array | undefined) | undefined;

    public add(...aps: MockAp[]): void {
        for (const ap of aps) {
            ap.network = this;
            this.aps.push(ap);
        }
    }

    /** Firmware rule: a user config at an AP that draws the tag makes all other APs switch to 12. */
    public afterUserConfig(source: MockAp, mac: string): void {
        const tag = source.tags.get(mac);
        if (!tag || tag.contentMode === 0 || tag.contentMode === 12) {
            return;
        }
        for (const ap of this.aps) {
            if (ap === source) {
                continue;
            }
            const other = ap.tags.get(mac);
            if (!other) {
                continue;
            }
            other.alias = tag.alias;
            if (other.contentMode !== 12) {
                other.contentMode = 12;
                ap.log(`Remote AP at ${source.fakeIp} takes control over tag ${mac}`);
            }
            ap.emitTag(mac);
        }
    }

    /** Firmware rule: `tag_cmd del` removes the entry at every AP (UDP delete). */
    public deleteEverywhere(mac: string): void {
        for (const ap of this.aps) {
            ap.tags.delete(mac);
        }
    }

    public announceAps(source: MockAp): void {
        for (const ap of this.aps) {
            source.send({
                apitem: {
                    ip: ap.fakeIp,
                    alias: String(ap.apConfig.alias ?? ap.name),
                    count: ap.tags.size,
                    channel: Number(ap.apConfig.channel ?? 0),
                    version: '001f',
                },
            });
        }
    }

    public linkApOf(mac: string): MockAp | undefined {
        return this.aps.find(ap => ap.tags.get(mac)?.isexternal === false);
    }

    public drawingApOf(mac: string): MockAp | undefined {
        return this.aps.find(ap => {
            const mode = ap.tags.get(mac)?.contentMode;
            return mode !== undefined && mode !== 0 && mode !== 12;
        });
    }

    /**
     * UDP notification from the drawing AP: the connecting AP fetches the image at once and queues it; afterwards the
     * tag status of the drawing AP (with its pending count) is copied to the connecting AP.
     *
     * @param drawing - drawing AP
     * @param mac - tag MAC
     * @param item - queued image
     */
    public notify(drawing: MockAp, mac: string, item: QueueItem): void {
        const link = this.linkApOf(mac);
        if (link && link !== drawing) {
            if (this.dropNotifications !== 0) {
                if (this.dropNotifications > 0) {
                    this.dropNotifications--;
                }
                this.mirrorPending(drawing, mac);
                return;
            }
            link.log(`prepareExternalDataAvail GET http://${drawing.fakeIp}/getdata?mac=${mac}&md5=${item.md5}`);
            const queue = link.queues.get(mac) ?? [];
            queue.push(item);
            link.queues.set(mac, queue);
            const record = link.tags.get(mac);
            if (record) {
                record.pending = queue.length;
            }
            this.mirrorPending(drawing, mac);
        }
        this.scheduleTransfer(drawing, mac);
    }

    /** Firmware rule: the drawing AP sends its tag status, the other APs take over its pending count. */
    public mirrorPending(drawing: MockAp, mac: string): void {
        const source = drawing.tags.get(mac);
        if (!source || source.contentMode === 0 || source.contentMode === 12) {
            return;
        }
        for (const ap of this.aps) {
            const record = ap.tags.get(mac);
            if (ap !== drawing && record) {
                record.pending = source.pending;
                ap.emitTag(mac);
            }
        }
    }

    public scheduleTransfer(drawing: MockAp, mac: string): void {
        if (!this.autoTransfer) {
            return;
        }
        turnTimers.setTimeout(() => this.completeTransfer(drawing, mac), this.xferDelayMs);
    }

    /**
     * Lets the tag check in at its connecting AP, which transfers the oldest queued image.
     *
     * @param drawing - drawing AP (unused, kept for older tests)
     * @param mac - tag MAC
     */
    public completeTransfer(drawing: MockAp, mac: string): void {
        const link = this.linkApOf(mac) ?? drawing;
        this.checkIn(mac, link);
    }

    /**
     * Simulates a check-in of a tag at the given AP; a queued image is transferred (oldest first, like the firmware),
     * the drawing AP drops its oldest entry on "xfer complete". A wakeup reason from 0xE0 resets the hash.
     *
     * @param mac - tag MAC
     * @param link - connecting AP
     * @param wakeupReason - wakeup reason reported by the tag
     * @param at - time of the check-in in unix seconds (default now)
     */
    public checkIn(mac: string, link: MockAp, wakeupReason = 0, at = now()): void {
        const time = at;
        for (const ap of this.aps) {
            const record = ap.tags.get(mac);
            if (!record) {
                continue;
            }
            record.lastseen = time + ap.clockOffsetSec;
            record.nextcheckin = time + ap.clockOffsetSec + 60;
            record.wakeupReason = wakeupReason;
            record.isexternal = ap !== link;
            record.apip = ap === link ? '0.0.0.0' : link.fakeIp;
        }
        const linkQueue = link.queues.get(mac) ?? [];
        const item = linkQueue.shift();
        if (item) {
            this.transfer(mac, link, item);
        } else {
            for (const ap of this.aps) {
                ap.emitTag(mac);
            }
        }
        if (wakeupReason >= 0xe0) {
            for (const ap of this.aps) {
                const record = ap.tags.get(mac);
                if (record && (record.pending ?? 0) === 0) {
                    record.hash = '0'.repeat(32);
                    record.nextupdate = 0;
                }
            }
            this.drawingApOf(mac)?.renderTag(mac);
        }
    }

    /** Sends the held "xfer complete" reports of the drawing APs. */
    public releaseTransferReports(): void {
        for (const { ap, mac } of this.heldReports.splice(0)) {
            ap.log(`${mac} reports xfer complete`);
        }
    }

    /**
     * Simulates a short check-in (tag asks for data without its measurements): each AP only sets a new `lastseen` with
     * its own clock and keeps the old wakeup reason.
     *
     * @param mac - tag MAC
     * @param at - time of the check-in in unix seconds (default now)
     */
    public shortCheckIn(mac: string, at = now()): void {
        for (const ap of this.aps) {
            const record = ap.tags.get(mac);
            if (record) {
                record.lastseen = at + ap.clockOffsetSec;
                record.nextcheckin = at + ap.clockOffsetSec + 60;
                ap.emitTag(mac);
            }
        }
    }

    private transfer(mac: string, link: MockAp, item: QueueItem): void {
        const time = now();
        const drawing = this.drawingApOf(mac) ?? link;
        if (item.led) {
            this.ledsTaken.push({ mac, pattern: item.led });
        } else {
            link.previews.set(mac, item.raw);
            this.transfers.push({ mac, drawing: drawing.name, time: Date.now() });
        }
        const linkRecord = link.tags.get(mac);
        if (linkRecord) {
            linkRecord.pending = link.queues.get(mac)?.length ?? 0;
        }
        link.log(`${mac} reports xfer complete`);
        const reportLost = drawing !== link && this.dropTransferReports > 0;
        if (reportLost) {
            this.dropTransferReports--;
        }
        if (drawing !== link && !reportLost) {
            if (this.holdTransferReports) {
                this.heldReports.push({ ap: drawing, mac });
            } else {
                drawing.log(`${mac} reports xfer complete`);
            }
            const dequeued = drawing.queues.get(mac)?.shift();
            if (dequeued) {
                drawing.previews.set(mac, dequeued.raw);
            }
            const record = drawing.tags.get(mac);
            if (record) {
                record.pending = drawing.queues.get(mac)?.length ?? 0;
                if (dequeued || !item.led) {
                    record.hash = `${(dequeued ?? item).md5}${'0'.repeat(16)}`;
                }
            }
        }
        for (const ap of this.aps) {
            const record = ap.tags.get(mac);
            if (!record) {
                continue;
            }
            record.updatecount = (record.updatecount ?? 0) + 1;
            record.updatelast = time;
            if (ap === link) {
                record.hash = `${item.md5}${'0'.repeat(16)}`;
            }
        }
        if (!reportLost) {
            this.mirrorPending(drawing, mac);
        }
        for (const ap of this.aps) {
            ap.emitTag(mac);
        }
    }
}

/**
 * Creates two linked mock APs from the anonymised fixtures.
 *
 * @param pageSize - entries per `/get_db` page
 * @param ports - fixed HTTP ports (0: any free port)
 */
export async function startMockPair(
    pageSize = 5,
    ports: [number, number] = [0, 0],
): Promise<{ ap1: MockAp; ap2: MockAp; network: MockNetwork }> {
    const load = (file: string): unknown => JSON.parse(fs.readFileSync(path.join(FIXTURES, file), 'utf8'));
    const ap1 = new MockAp({
        name: 'ap1',
        fakeIp: '192.0.2.10',
        tags: load('ap1-tags.json') as TagRecord[],
        apConfig: load('ap1-apconfig.json') as Record<string, string | number>,
        sysinfo: load('ap1-sysinfo.json') as Record<string, unknown>,
        pageSize,
    });
    const ap2 = new MockAp({
        name: 'ap2',
        fakeIp: '192.0.2.11',
        tags: load('ap2-tags.json') as TagRecord[],
        apConfig: load('ap2-apconfig.json') as Record<string, string | number>,
        sysinfo: load('ap2-sysinfo.json') as Record<string, unknown>,
        pageSize,
    });
    const network = new MockNetwork();
    network.add(ap1, ap2);
    await ap1.start(ports[0]);
    await ap2.start(ports[1]);
    return { ap1, ap2, network };
}

function now(): number {
    return Math.floor(Date.now() / 1000);
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
    return new Promise(resolve => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks)));
    });
}

interface ParsedMultipart {
    fields: Record<string, string>;
    file?: Buffer;
    macBeforeFile: boolean;
    pathBeforeFile: boolean;
}

function parseMultipart(body: Buffer, contentType: string): ParsedMultipart {
    const boundary = /boundary=([^;]+)/.exec(contentType)?.[1] ?? '';
    const result: ParsedMultipart = { fields: {}, macBeforeFile: false, pathBeforeFile: false };
    const marker = Buffer.from(`--${boundary}`);
    let pos = body.indexOf(marker);
    while (pos >= 0) {
        const start = pos + marker.length;
        if (body.subarray(start, start + 2).toString() === '--') {
            break;
        }
        const headerEnd = body.indexOf('\r\n\r\n', start);
        const next = body.indexOf(marker, headerEnd);
        if (headerEnd < 0 || next < 0) {
            break;
        }
        const headers = body.subarray(start, headerEnd).toString('utf8');
        const content = body.subarray(headerEnd + 4, next - 2);
        const name = /name="([^"]*)"/.exec(headers)?.[1] ?? '';
        if (/filename="/.test(headers)) {
            result.file = Buffer.from(content);
        } else {
            result.fields[name] = content.toString('utf8');
            if (name === 'mac' && !result.file) {
                result.macBeforeFile = true;
            }
            if (name === 'path' && !result.file) {
                result.pathBeforeFile = true;
            }
        }
        pos = next;
    }
    return result;
}

/**
 * Decodes a JPEG and maps every pixel to the nearest colour of the tag palette (as the AP does with `dither=0`).
 *
 * @param data - JPEG file
 * @param type - tag type
 */
export function decodeJpegToPalette(data: Buffer, type: TagType): Uint8Array | undefined {
    const image = jpeg.decode(data, { useTArray: true });
    if (image.width !== type.width || image.height !== type.height) {
        return undefined;
    }
    const palette = Object.values(type.colortable ?? { white: [255, 255, 255], black: [0, 0, 0] });
    const out = new Uint8Array(image.width * image.height);
    for (let i = 0; i < out.length; i++) {
        let best = 0;
        let bestDistance = Infinity;
        palette.forEach((color, index) => {
            const dr = image.data[i * 4] - color[0];
            const dg = image.data[i * 4 + 1] - color[1];
            const db = image.data[i * 4 + 2] - color[2];
            const distance = dr * dr + dg * dg + db * db;
            if (distance < bestDistance) {
                bestDistance = distance;
                best = index;
            }
        });
        out[i] = best;
    }
    return out;
}

/**
 * Encodes upright palette indices as AP preview (`.raw`): rotated into the buffer orientation, zlib with header and
 * one plane per colour bit, like the decoder of the adapter expects. Without indices a white image is written.
 *
 * @param type - tag type
 * @param upright - palette indices in the logical orientation (or undefined)
 * @param rotate - tag rotation
 */
export function encodeRaw(type: TagType, upright: Uint8Array | undefined, rotate: number): Buffer {
    const width = type.width;
    const height = type.height;
    const source = upright ?? new Uint8Array(width * height);
    const turns = (Number(type.rotatebuffer ?? 0) + rotate) % 4;
    let current = { width, height, data: source };
    for (let t = 0; t < (4 - turns) % 4; t++) {
        const out = new Uint8Array(current.data.length);
        for (let y = 0; y < current.height; y++) {
            for (let x = 0; x < current.width; x++) {
                out[x * current.height + (current.height - 1 - y)] = current.data[y * current.width + x];
            }
        }
        current = { width: current.height, height: current.width, data: out };
    }
    const pixels = current.width * current.height;
    const planeBytes = Math.ceil(pixels / 8);
    const planes = Buffer.alloc(planeBytes * 2);
    for (let i = 0; i < pixels; i++) {
        const index = current.data[i];
        const mask = 0x80 >> (i & 7);
        if (index === 1 || index === 3) {
            planes[i >> 3] |= mask;
        }
        if (index === 2 || index === 3) {
            planes[planeBytes + (i >> 3)] |= mask;
        }
    }
    const header = Buffer.from([
        6,
        current.width & 0xff,
        current.width >> 8,
        current.height & 0xff,
        current.height >> 8,
        2,
    ]);
    const inflated = Buffer.concat([header, planes]);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(inflated.length);
    return Buffer.concat([length, deflateSync(inflated)]);
}

function reply(res: http.ServerResponse, status: number, text: string): void {
    res.writeHead(status, { 'Content-Type': 'text/plain' });
    res.end(text);
}

function replyJson(res: http.ServerResponse, data: unknown): void {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
}

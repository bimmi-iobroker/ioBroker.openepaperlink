import * as dgram from 'node:dgram';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { TagRecord } from '../../src/lib/ap/types';
import { acceptUpgrade, type MiniWsConnection } from './ws-server';

export const FIXTURES = path.join(__dirname, '..', 'fixtures');

export interface MockCall {
    method: string;
    path: string;
    form: Record<string, string>;
    time: number;
}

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
                this.send({
                    sys: {
                        currtime: now(),
                        runstate: this.runstate,
                        apstate: 1,
                        heap: 100000,
                        littlefsfree: 5_000_000,
                    },
                });
            }
        });
        await new Promise<void>(resolve => this.server!.listen(port, '127.0.0.1', resolve));
        this.port = (this.server.address() as AddressInfo).port;
        this.udp = dgram.createSocket('udp4');
        this.udp.on('message', (msg, rinfo) => this.onUdp(msg, rinfo));
        await new Promise<void>(resolve => this.udp!.bind(0, '127.0.0.1', resolve));
        this.udpPort = this.udp.address().port;
    }

    public async stop(): Promise<void> {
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

    private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        const url = new URL(req.url ?? '/', 'http://mock');
        const body = await readBody(req);
        const form = Object.fromEntries(new URLSearchParams(body));
        this.calls.push({ method: req.method ?? 'GET', path: url.pathname + url.search, form, time: Date.now() });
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
        } else {
            this.handlePost(url.pathname, form, res);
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
                res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
                res.end(data);
            } else {
                reply(res, 404, 'Not found');
            }
            return;
        }
        if (p === '/edit') {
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

    private handlePost(p: string, form: Record<string, string>, res: http.ServerResponse): void {
        if (p === '/save_cfg') {
            this.saveCfg(form, res);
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
                tag.pending = 0;
            }
            if (tag && form.cmd === 'refresh') {
                tag.hash = '0'.repeat(32);
                tag.nextupdate = 0;
            }
            reply(res, 200, 'Ok, done');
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
            tag.pending = (tag.pending ?? 0) + 1;
            reply(res, 200, 'JSON uploaded');
            this.emitTag(form.mac);
            this.network?.afterUserConfig(this, form.mac);
            this.network?.scheduleTransfer(this, form.mac);
            return;
        }
        reply(res, 404, 'Not found');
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
            if (form[key] !== undefined) {
                tag[key] = Number(form[key]);
            }
        }
        this.replyTwice(res, 'Ok, saved', 'Ok, saved');
        this.emitTag(mac);
        this.network?.afterUserConfig(this, mac);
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

    public scheduleTransfer(drawing: MockAp, mac: string): void {
        if (!this.autoTransfer) {
            return;
        }
        setTimeout(() => this.completeTransfer(drawing, mac), this.xferDelayMs);
    }

    public completeTransfer(drawing: MockAp, mac: string): void {
        const tag = drawing.tags.get(mac);
        if (!tag) {
            return;
        }
        const time = now();
        tag.pending = 0;
        tag.updatecount = (tag.updatecount ?? 0) + 1;
        tag.updatelast = time;
        tag.hash = `${time.toString(16).padStart(16, '0')}${'0'.repeat(16)}`;
        this.transfers.push({ mac, drawing: drawing.name, time: Date.now() });
        const link = this.linkApOf(mac) ?? drawing;
        link.log(`${mac} reports xfer complete`);
        for (const ap of this.aps) {
            const record = ap.tags.get(mac);
            if (record && ap !== drawing) {
                record.updatecount = tag.updatecount;
                record.updatelast = time;
            }
            ap.emitTag(mac);
        }
    }

    /** Simulates a check-in of a tag at the given AP. */
    public checkIn(mac: string, link: MockAp, wakeupReason = 0): void {
        const time = now();
        for (const ap of this.aps) {
            const record = ap.tags.get(mac);
            if (!record) {
                continue;
            }
            record.lastseen = time;
            record.nextcheckin = time + 60;
            record.wakeupReason = wakeupReason;
            record.isexternal = ap !== link;
            record.apip = ap === link ? '0.0.0.0' : link.fakeIp;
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

function readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise(resolve => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
}

function reply(res: http.ServerResponse, status: number, text: string): void {
    res.writeHead(status, { 'Content-Type': 'text/plain' });
    res.end(text);
}

function replyJson(res: http.ServerResponse, data: unknown): void {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
}

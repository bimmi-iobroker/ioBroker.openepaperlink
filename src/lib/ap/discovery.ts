import * as dgram from 'node:dgram';
import { toIdPart } from '../objects/object-defs';
import { runtimeTimers, type Timers } from '../timers';
import type { ApItem } from './types';

export const DISCOVERY_PORT = 16033;
export const DISCOVERY_GROUP = '239.10.0.1';
export const DISCOVERY_BROADCAST = '255.255.255.255';
const PKT_APLIST_REQ = 0x80;
const PKT_APLIST_REPLY = 0x81;
const APLIST_SIZE = 40;

export interface DiscoveredAp {
    ip: string;
    alias: string;
    channel?: number;
    tagCount?: number;
    version?: number | string;
    source: 'udp' | 'apitem';
}

export interface UdpDiscoveryOptions {
    port: number;
    targets: { address: string; port: number }[];
    timeoutMs: number;
    bindAddress?: string;
    timers?: Timers;
}

export const DEFAULT_UDP_DISCOVERY: UdpDiscoveryOptions = {
    port: DISCOVERY_PORT,
    targets: [
        { address: DISCOVERY_BROADCAST, port: DISCOVERY_PORT },
        { address: DISCOVERY_GROUP, port: DISCOVERY_PORT },
    ],
    timeoutMs: 3000,
};

/**
 * Builds the AP list request packet (`PKT_APLIST_REQ` followed by an empty `APlist` structure).
 */
export function buildApListRequest(): Buffer {
    const packet = Buffer.alloc(1 + APLIST_SIZE);
    packet[0] = PKT_APLIST_REQ;
    return packet;
}

/**
 * Parses an AP list reply (`PKT_APLIST_REPLY`): source IP, alias (32 bytes), channel, tag count, version.
 *
 * @param packet - received UDP payload
 */
export function parseApListReply(packet: Buffer): DiscoveredAp | undefined {
    if (packet.length < 1 + APLIST_SIZE || packet[0] !== PKT_APLIST_REPLY) {
        return undefined;
    }
    const ip = `${packet[1]}.${packet[2]}.${packet[3]}.${packet[4]}`;
    const aliasBytes = packet.subarray(5, 37);
    const end = aliasBytes.indexOf(0);
    const alias = aliasBytes.subarray(0, end === -1 ? aliasBytes.length : end).toString('utf8');
    return {
        ip,
        alias,
        channel: packet[37],
        tagCount: packet[38],
        version: packet.readUInt16LE(39),
        source: 'udp',
    };
}

/**
 * Sends an AP list request via UDP (broadcast and multicast group) and collects the answers. If the
 * discovery port is in use, a random port is used; then only APs in multicast mode can answer.
 *
 * @param options - ports, targets and waiting time
 * @param warn - receives a warning text, e.g. when the port is busy
 */
export async function discoverByUdp(
    options: Partial<UdpDiscoveryOptions> = {},
    warn: (text: string) => void = () => undefined,
): Promise<DiscoveredAp[]> {
    const opts = { ...DEFAULT_UDP_DISCOVERY, ...options };
    const found = new Map<string, DiscoveredAp>();
    const onMessage = (msg: Buffer): void => {
        const ap = parseApListReply(msg);
        if (ap) {
            found.set(ap.ip, ap);
        }
    };
    let socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    try {
        await bindSocket(socket, opts.port, opts.bindAddress).catch(async (error: NodeJS.ErrnoException) => {
            warn(`UDP port ${opts.port} not available (${error.code ?? error.message}), using a random port`);
            socket.close();
            socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
            await bindSocket(socket, 0, opts.bindAddress);
        });
        socket.on('message', onMessage);
        socket.on('error', error => warn(`UDP socket error: ${error.message}`));
        socket.setBroadcast(true);
        const request = buildApListRequest();
        for (const target of opts.targets) {
            await new Promise<void>(resolve => {
                socket.send(request, target.port, target.address, error => {
                    if (error) {
                        warn(`UDP request to ${target.address} failed: ${error.message}`);
                    }
                    resolve();
                });
            });
        }
        await (opts.timers ?? runtimeTimers).delay(opts.timeoutMs);
    } finally {
        socket.close();
    }
    return [...found.values()];
}

/**
 * Converts a WebSocket `apitem` message to a discovery result.
 *
 * @param item - `apitem` content
 */
export function fromApItem(item: ApItem): DiscoveredAp {
    return {
        ip: item.ip,
        alias: item.alias,
        channel: item.channel,
        tagCount: item.count,
        version: item.version,
        source: 'apitem',
    };
}

/**
 * Merges discovery results by IP; UDP answers and `apitem` messages describe the same AP.
 *
 * @param lists - results of the different ways
 */
export function mergeDiscovered(...lists: DiscoveredAp[][]): DiscoveredAp[] {
    const merged = new Map<string, DiscoveredAp>();
    for (const list of lists) {
        for (const ap of list) {
            if (!ap.ip || ap.ip === '0.0.0.0') {
                continue;
            }
            const known = merged.get(ap.ip);
            merged.set(ap.ip, known ? { ...ap, ...known, alias: known.alias || ap.alias } : ap);
        }
    }
    return [...merged.values()].sort((a, b) => a.ip.localeCompare(b.ip, 'en', { numeric: true }));
}

function bindSocket(socket: dgram.Socket, port: number, address?: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const handlers: { error?: (error: Error) => void; listening?: () => void } = {};
        handlers.error = error => {
            socket.off('listening', handlers.listening!);
            reject(error);
        };
        handlers.listening = () => {
            socket.off('error', handlers.error!);
            resolve();
        };
        socket.once('error', handlers.error);
        socket.once('listening', handlers.listening);
        socket.bind(port, address);
    });
}

/** Row of the access point table of the instance settings. */
export interface ApRow {
    host: string;
    key: string;
}

/** Answer of the command `discover` to the instance settings. */
export interface DiscoveryAnswer {
    ok: true;
    aps: (DiscoveredAp & { configured: boolean })[];
    result: string;
    args?: number[];
    native?: { aps: ApRow[] };
}

function tableRows(rows: unknown): ApRow[] {
    if (!Array.isArray(rows)) {
        return [];
    }
    return (rows as (Partial<ApRow> | null)[])
        .filter((row): row is Partial<ApRow> => !!row && typeof row === 'object')
        .map(row => ({ host: String(row.host ?? ''), key: String(row.key ?? '') }));
}

/**
 * Answer of the AP search to the instance settings: the rows of the table plus the new APs (`native.aps`, saved only
 * by the user), the result text `found` with the number of found and new APs. An AP is new when its IP is neither the
 * address of a row (also `host:port`) nor the IP of a running client; its key comes from its alias, valid and unique.
 *
 * @param found - found APs
 * @param clientIps - IPs of the running clients (host names resolved)
 * @param rows - rows of the access point table in the form
 */
export function discoveryAnswer(found: DiscoveredAp[], clientIps: Set<string>, rows: unknown): DiscoveryAnswer {
    const list = found.map(ap => ({ ...ap, configured: clientIps.has(ap.ip) }));
    const table = tableRows(rows);
    const known = new Set(table.map(row => row.host.trim().split(':')[0]));
    const keys = new Set(table.map(row => toIdPart(row.key || row.host)));
    const added: ApRow[] = [];
    for (const ap of found) {
        if (known.has(ap.ip) || clientIps.has(ap.ip)) {
            continue;
        }
        let key = toIdPart(ap.alias || ap.ip);
        while (keys.has(key)) {
            key = `${key}_2`;
        }
        keys.add(key);
        known.add(ap.ip);
        added.push({ host: ap.ip, key });
    }
    return {
        ok: true,
        aps: list,
        result: 'found',
        args: [found.length, added.length],
        native: { aps: [...table, ...added] },
    };
}

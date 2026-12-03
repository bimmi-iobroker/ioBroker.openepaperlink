import type { TextEngine } from '../../../packages/render/src/index';
import type { SysInfo } from './types';

/** Firmware of one AP as read from `/sysinfo`. */
export interface ApFirmware {
    /** `buildversion`, e.g. `3.01`; empty when the AP did not report one. */
    version: string;
    sha: string;
    radioVersion?: number;
    /** Time of the read in ms. */
    readAt: number;
}

/** Text engine of an AP and, when it is a guess, why. */
export interface EngineChoice {
    engine: TextEngine;
    /** Set when the engine is not taken from a known firmware version. */
    note?: string;
}

/** Event of the registry: the firmware of an AP was read, or its uptime went back (restart, read again). */
export type FirmwareEvent =
    | { kind: 'read'; apKey: string; firmware: ApFirmware; previous?: ApFirmware }
    | { kind: 'restart'; apKey: string; uptime: number; before: number };

const FIRST_TINYTTF: [number, number] = [2, 95];
const RETRY_MS = 60_000;

/**
 * Text engine for a firmware version: `classic` below 2.95 (measured at 2.85, same code up to 2.92), `tinyttf` from
 * 2.95 on (measured at 3.01). Major and minor are compared as integers (`2.100` is after `2.95`), a suffix such as
 * `-dev` is ignored. `undefined` means the firmware could not be read: `tinyttf` (current state) with a note. An
 * empty version means `/sysinfo` answered without `buildversion` (firmware before 2.85): `classic` with a note.
 *
 * @param version - `buildversion` of `/sysinfo`, `''` without one, `undefined` when unknown
 * @param apKey - AP key for the notes
 */
export function textEngineForVersion(version: string | undefined, apKey = '?'): EngineChoice {
    if (version === undefined) {
        return { engine: 'tinyttf', note: `firmware of AP ${apKey} unknown, text set as from firmware 2.95` };
    }
    const match = /^\s*(\d+)\.(\d+)/.exec(version);
    if (!match) {
        return {
            engine: 'classic',
            note: `AP ${apKey} reports no firmware version (before 2.85), text set as up to firmware 2.92`,
        };
    }
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const tinyttf = major > FIRST_TINYTTF[0] || (major === FIRST_TINYTTF[0] && minor >= FIRST_TINYTTF[1]);
    return { engine: tinyttf ? 'tinyttf' : 'classic' };
}

/**
 * Firmware of the APs, read from `/sysinfo` when an AP comes online and again when its uptime goes back (a restart
 * the connection did not notice). The single place for firmware versions: the renderer asks it for the text engine
 * of the drawing AP; listeners (`subscribe`) get every read and every restart, e.g. for version warnings.
 */
export class FirmwareRegistry {
    private readonly firmware = new Map<string, ApFirmware>();
    private readonly uptimes = new Map<string, number>();
    private readonly unread = new Map<string, number>();
    private readonly listeners = new Set<(event: FirmwareEvent) => void>();

    /**
     * Stores a `/sysinfo` answer.
     *
     * @param apKey - AP key
     * @param info - answer of `/sysinfo`
     * @param now - time of the read in ms
     */
    public update(apKey: string, info: SysInfo, now = Date.now()): ApFirmware {
        const firmware: ApFirmware = {
            version: String(info.buildversion ?? ''),
            sha: String(info.sha ?? ''),
            radioVersion: typeof info.ap_version === 'number' ? info.ap_version : undefined,
            readAt: now,
        };
        const previous = this.firmware.get(apKey);
        this.firmware.set(apKey, firmware);
        this.unread.delete(apKey);
        this.emit({ kind: 'read', apKey, firmware, previous });
        return firmware;
    }

    /**
     * Notes the uptime of an AP status message; true when the firmware has to be read (again): the uptime went back
     * (the AP restarted) or the last read failed (`readFailed`) at least a minute ago.
     *
     * @param apKey - AP key
     * @param uptime - uptime in seconds
     * @param now - time in ms
     */
    public noteUptime(apKey: string, uptime: number, now = Date.now()): boolean {
        const before = this.uptimes.get(apKey);
        this.uptimes.set(apKey, uptime);
        if (before !== undefined && uptime < before) {
            this.emit({ kind: 'restart', apKey, uptime, before });
            return true;
        }
        const failedAt = this.unread.get(apKey);
        if (failedAt !== undefined && now - failedAt >= RETRY_MS) {
            this.unread.set(apKey, now);
            return true;
        }
        return false;
    }

    /**
     * Notes that reading the firmware of an AP failed; the next status message asks for a new read.
     *
     * @param apKey - AP key
     * @param now - time in ms
     */
    public readFailed(apKey: string, now = Date.now()): void {
        this.unread.set(apKey, now);
    }

    /**
     * Forgets the uptime of an AP (after a reconnect the next status starts a new comparison).
     *
     * @param apKey - AP key
     */
    public resetUptime(apKey: string): void {
        this.uptimes.delete(apKey);
    }

    /**
     * Firmware of an AP as last read, if any.
     *
     * @param apKey - AP key
     */
    public get(apKey: string): ApFirmware | undefined {
        return this.firmware.get(apKey);
    }

    /**
     * Text engine of an AP: from the firmware read in this run, else from `stored` (the state of an earlier run),
     * else unknown (see `textEngineForVersion`).
     *
     * @param apKey - AP key
     * @param stored - `aps.<key>.info.firmware` of an earlier run
     */
    public engineOf(apKey: string | undefined, stored?: string): EngineChoice {
        if (apKey === undefined) {
            return textEngineForVersion(undefined, 'none');
        }
        const read = this.firmware.get(apKey);
        return textEngineForVersion(read ? read.version : stored, apKey);
    }

    /**
     * Calls `listener` for every read and restart until the returned function is called.
     *
     * @param listener - event handler
     */
    public subscribe(listener: (event: FirmwareEvent) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private emit(event: FirmwareEvent): void {
        for (const listener of this.listeners) {
            listener(event);
        }
    }
}

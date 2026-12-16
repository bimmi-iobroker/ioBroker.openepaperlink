import type { TextEngine } from '../../../packages/render/src/index';
import type { SysInfo } from './types';

/** Firmware of one AP as read from `/sysinfo`. */
export interface ApFirmware {
    /** `buildversion`, e.g. `3.01`; empty when the AP did not report one. */
    version: string;
    sha: string;
    /** Version of the radio module; an answer without one (`ap_version` 0) keeps the version read before. */
    radioVersion?: number;
    /** Time of the last read with a radio version in ms. */
    radioReadAt?: number;
    /** The radio had not answered yet (`ap_version` 0: starting, being flashed or testing itself). */
    radioPending: boolean;
    /** `resetreason` of the running start, e.g. `Software` or `Panic`. */
    resetReason?: string;
    /** The running start follows a crash (`crashed`). */
    crashed?: boolean;
    /** Type of the radio module (`ap_type`). */
    apType?: number;
    /** Time of the read in ms. */
    readAt: number;
}

interface ReadPlan {
    wantedAt?: number;
    lastActivity?: number;
    lastRead?: number;
    reads: number[];
    radioRetries: number;
    apState?: number;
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
const HOURLY_MS = 3_600_000;
const MAX_READS_PER_HOUR = 6;
const RADIO_RETRIES = 5;
const RADIO_ONLINE = 1;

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

const FIRST_VLW_GZ: [number, number] = [3, 1];

/**
 * Why an AP cannot draw the pixel font VLW files (`.vlw.gz`), or undefined when it can: only a known firmware 3.01 or
 * later reads packed VLW files (later versions count like 3.01 until a measurement shows otherwise).
 *
 * @param version - `buildversion` of `/sysinfo`, `''` without one, `undefined` when unknown
 * @param apKey - AP key for the reason
 */
export function vlwGzBlocked(version: string | undefined, apKey = '?'): string | undefined {
    const match = version === undefined ? null : /^\s*(\d+)\.(\d+)/.exec(version);
    if (!match) {
        return `firmware of AP ${apKey} unknown or below 3.01`;
    }
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const reads = major > FIRST_VLW_GZ[0] || (major === FIRST_VLW_GZ[0] && minor >= FIRST_VLW_GZ[1]);
    return reads ? undefined : `firmware of AP ${apKey} unknown or below 3.01`;
}

/**
 * True when the firmware sends the status of the tag right after "new image is the same as current image" (measured at
 * 3.01: `prepareDataAvail` calls `wsSendTaginfo` after the log line). Unknown and older versions: false.
 *
 * @param version - `buildversion` of `/sysinfo`, `''` without one, `undefined` when unknown
 */
export function reportsTagAfterSameImage(version: string | undefined): boolean {
    return vlwGzBlocked(version) === undefined;
}

/**
 * Firmware of the APs, read from `/sysinfo`. The single place for firmware versions: the renderer asks it for the text
 * engine of the drawing AP; listeners (`subscribe`) get every read and every restart. When to read (`due`): when the
 * uptime goes back (a restart the connection did not notice), when the radio reports online again after another
 * state, 60 s after an answer without radio version (at most 5 times), 60 s after a failed read, on `request` and once
 * an hour; never twice within a minute and at most 6 times an hour per AP. The read when an AP comes online is made by
 * the adapter itself and counts as well.
 */
export class FirmwareRegistry {
    private readonly firmware = new Map<string, ApFirmware>();
    private readonly uptimes = new Map<string, number>();
    private readonly plans = new Map<string, ReadPlan>();
    private readonly listeners = new Set<(event: FirmwareEvent) => void>();

    /**
     * Stores a `/sysinfo` answer.
     *
     * @param apKey - AP key
     * @param info - answer of `/sysinfo`
     * @param now - time of the read in ms
     */
    public update(apKey: string, info: SysInfo, now = Date.now()): ApFirmware {
        const previous = this.firmware.get(apKey);
        const radio = typeof info.ap_version === 'number' && info.ap_version > 0 ? info.ap_version : undefined;
        const firmware: ApFirmware = {
            version: String(info.buildversion ?? ''),
            sha: String(info.sha ?? ''),
            radioVersion: radio ?? previous?.radioVersion,
            radioReadAt: radio !== undefined ? now : previous?.radioReadAt,
            radioPending: info.ap_version === 0,
            readAt: now,
        };
        if (typeof info.resetreason === 'string') {
            firmware.resetReason = info.resetreason;
        }
        if (typeof info.crashed === 'boolean') {
            firmware.crashed = info.crashed;
        }
        if (typeof info.ap_type === 'number') {
            firmware.apType = info.ap_type;
        }
        this.firmware.set(apKey, firmware);
        const plan = this.planOf(apKey);
        plan.lastRead = now;
        plan.lastActivity = now;
        plan.reads.push(now);
        if (plan.wantedAt !== undefined && plan.wantedAt <= now) {
            plan.wantedAt = undefined;
        }
        if (firmware.radioPending && plan.radioRetries < RADIO_RETRIES) {
            plan.radioRetries++;
            plan.wantedAt = Math.min(plan.wantedAt ?? Infinity, now + RETRY_MS);
        } else if (!firmware.radioPending) {
            plan.radioRetries = 0;
        }
        this.emit({ kind: 'read', apKey, firmware, previous });
        return firmware;
    }

    /**
     * Asks for a read of the firmware, not before `at` (e.g. once the AP has finished starting).
     *
     * @param apKey - AP key
     * @param at - earliest time in ms
     */
    public request(apKey: string, at = Date.now()): void {
        const plan = this.planOf(apKey);
        plan.wantedAt = plan.wantedAt === undefined ? at : Math.max(plan.wantedAt, at);
    }

    /**
     * Notes the radio state (`apstate` of the status messages); online again after another state asks for a read.
     *
     * @param apKey - AP key
     * @param apState - `apstate`, 1 is online
     * @param now - time in ms
     */
    public noteRadioState(apKey: string, apState: number, now = Date.now()): void {
        const plan = this.planOf(apKey);
        const before = plan.apState;
        plan.apState = apState;
        if (before !== undefined && before !== RADIO_ONLINE && apState === RADIO_ONLINE) {
            this.request(apKey, now);
        }
    }

    /**
     * True when a read now stays within 6 reads an hour (for the read when an AP connects, which does not wait for
     * the minute spacing); otherwise the read is asked for and follows through `due`.
     *
     * @param apKey - AP key
     * @param now - time in ms
     */
    public mayReadNow(apKey: string, now = Date.now()): boolean {
        const plan = this.planOf(apKey);
        plan.reads = plan.reads.filter(time => now - time < HOURLY_MS);
        if (plan.reads.length < MAX_READS_PER_HOUR) {
            return true;
        }
        this.request(apKey, now);
        return false;
    }

    /**
     * True when the firmware of an AP should be read now (see the class description); marks the attempt.
     *
     * @param apKey - AP key
     * @param now - time in ms
     */
    public due(apKey: string, now = Date.now()): boolean {
        const plan = this.plans.get(apKey);
        if (!plan) {
            return false;
        }
        plan.reads = plan.reads.filter(time => now - time < HOURLY_MS);
        if (plan.reads.length >= MAX_READS_PER_HOUR) {
            return false;
        }
        if (plan.lastActivity !== undefined && now - plan.lastActivity < RETRY_MS) {
            return false;
        }
        const wanted = plan.wantedAt !== undefined && now >= plan.wantedAt;
        const hourly = plan.lastRead !== undefined && now - plan.lastRead >= HOURLY_MS;
        if (wanted || hourly) {
            plan.lastActivity = now;
            return true;
        }
        return false;
    }

    /**
     * Notes the uptime of an AP status message; a step back is a restart (event `restart`, read asked for). Returns
     * `due`: true when the firmware has to be read now.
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
            this.request(apKey, now);
        }
        return this.due(apKey, now);
    }

    /**
     * Notes that reading the firmware of an AP failed; the next status message asks for a new read.
     *
     * @param apKey - AP key
     * @param now - time in ms
     */
    public readFailed(apKey: string, now = Date.now()): void {
        const plan = this.planOf(apKey);
        plan.lastActivity = now;
        plan.reads.push(now);
        plan.wantedAt = now + RETRY_MS;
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

    private planOf(apKey: string): ReadPlan {
        let plan = this.plans.get(apKey);
        if (!plan) {
            plan = { reads: [], radioRetries: 0 };
            this.plans.set(apKey, plan);
        }
        return plan;
    }

    private emit(event: FirmwareEvent): void {
        for (const listener of this.listeners) {
            listener(event);
        }
    }
}

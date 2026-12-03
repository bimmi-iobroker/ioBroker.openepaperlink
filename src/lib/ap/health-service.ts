import {
    CheckinTracker,
    bootTimeOf,
    checkinBufferSec,
    classifyRestart,
    isRestart,
    parseApLog,
    RESTART_TOLERANCE_MS,
    type LogBoot,
} from './ap-health';
import type { ApFirmware } from './firmware';
import type { SysStatus, TagRecord } from './types';

/** Categories of the ioBroker notifications of the adapter (`io-package.json`, scope `openepaperlink`). */
export type HealthCategory = 'apNoCheckin' | 'apCrash' | 'apRadioDown';

/** Uptime from which a restart is evaluated: the start line and the crash flag exist only after the time sync. */
/** Seconds `uptime` may go back without counting as a restart (rounding between two status messages). */
const UPTIME_JITTER_SEC = 5;

export const EVALUATE_AFTER_MS = 45_000;
/** Radio state other than online for this long sets `health.radioDown`. */
export const RADIO_DOWN_MS = 10 * 60_000;
/** At most this many reads of the AP log per hour and AP. */
export const MAX_LOG_READS_PER_HOUR = 2;
const ANNOUNCE_MS = 2 * 60_000;
const HOUR_MS = 3_600_000;
const RADIO_ONLINE = 1;

/** What the health service needs from the adapter. */
export interface HealthHost {
    log: { info: (text: string) => void; warn: (text: string) => void; debug: (text: string) => void };
    /** Reads a state of the instance (relative id, e.g. `aps.ap1.health.bootTime`). */
    getState: (id: string) => Promise<ioBroker.StateValue | undefined>;
    /** Writes a state of the instance (relative id, acknowledged, only when changed). */
    setState: (id: string, value: ioBroker.StateValue) => Promise<void>;
    /** Sends an ioBroker notification. */
    notify: (category: HealthCategory, message: string) => void;
    /** Reads a log file of the AP (`/log.txt`, `/logold.txt`); empty when missing. */
    readLog: (apKey: string, file: '/log.txt' | '/logold.txt') => Promise<string>;
    /** Asks for a firmware read of the AP, not before `atMs`. */
    requestFirmwareRead: (apKey: string, atMs: number) => void;
    /** `maxsleep` of the AP in minutes. */
    maxSleepMin: (apKey: string) => number | undefined;
    /** Instance setting `checkinWatchMin`. */
    watchSetting: () => number;
    /** Connection mode is polling (no status messages, no uptime). */
    pollMode: () => boolean;
}

interface PendingRestart {
    bootTime: number;
    detectedAt: number;
    firstRun: boolean;
    previousVersion?: string;
    previousSha?: string;
}

interface ApState {
    loaded: boolean;
    online: boolean;
    sawUptime: boolean;
    lastUptime?: number;
    bootTime?: number;
    logMark: string;
    /** Crash time stored by an earlier run of the adapter; a start within the tolerance was already reported. */
    storedCrash?: number;
    crashCount: number;
    noCheckin: boolean;
    radioDown: boolean;
    radioOffSince?: number;
    silentSince?: number;
    version?: string;
    sha?: string;
    crashed?: boolean;
    firmware?: ApFirmware;
    pending?: PendingRestart;
    evaluating: boolean;
    logReads: number[];
    unloggedCrashes: number;
    synced: boolean;
    apClock?: { currtime: number; at: number };
    announcedAt?: number;
}

function num(value: ioBroker.StateValue | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function timeText(ms: number): string {
    return new Date(ms)
        .toISOString()
        .replace('T', ' ')
        .replace(/\.\d+Z$/, ' UTC');
}

function minutesText(ms: number): string {
    return `${Math.round(ms / 60_000)} min`;
}

/**
 * Health of the APs: restarts and crashes (boot time, `/sysinfo`, AP log), silence of the tags per AP and a radio that
 * stays offline. Writes the `health.*` states, a warning and one notification per fault, an info line otherwise. Reads
 * only: `/sysinfo` through the firmware registry, the AP log at most twice an hour; never writes to an AP.
 */
export class HealthService {
    public readonly tracker = new CheckinTracker();
    private readonly aps = new Map<string, ApState>();

    public constructor(private readonly host: HealthHost) {}

    /**
     * Loads the stored health states of an AP; call once before its client starts.
     *
     * @param apKey - AP key
     */
    public async attach(apKey: string): Promise<void> {
        const get = (id: string): Promise<ioBroker.StateValue | undefined> => this.host.getState(`aps.${apKey}.${id}`);
        const state: ApState = {
            loaded: true,
            online: false,
            sawUptime: false,
            bootTime: num(await get('health.bootTime')),
            logMark: String((await get('health.logMark')) ?? ''),
            storedCrash: num(await get('health.lastCrash')),
            crashCount: num(await get('health.crashCount')) ?? 0,
            noCheckin: (await get('health.noCheckin')) === true,
            radioDown: (await get('health.radioDown')) === true,
            version: String((await get('info.firmware')) ?? '') || undefined,
            sha: String((await get('info.sha')) ?? '') || undefined,
            evaluating: false,
            logReads: [],
            unloggedCrashes: 0,
            synced: false,
        };
        this.aps.set(apKey, state);
        await this.set(apKey, 'health.crashCount', state.crashCount);
        await this.set(apKey, 'health.noCheckin', state.noCheckin);
        await this.set(apKey, 'health.radioDown', state.radioDown);
        if ((await get('health.crashed')) == null) {
            await this.set(apKey, 'health.crashed', false);
        }
    }

    /**
     * Connection state of an AP.
     *
     * @param apKey - AP key
     * @param online - connected
     */
    public onOnline(apKey: string, online: boolean): void {
        const state = this.aps.get(apKey);
        if (state) {
            state.online = online;
            if (!online) {
                state.radioOffSince = undefined;
                state.apClock = undefined;
            }
        }
    }

    /**
     * Status message of an AP (every 5 s over the WebSocket).
     *
     * @param apKey - AP key
     * @param sys - status
     * @param receivedAt - time of receipt in ms (clock of the adapter)
     */
    public async onSys(apKey: string, sys: SysStatus, receivedAt: number): Promise<void> {
        const state = this.aps.get(apKey);
        if (!state) {
            return;
        }
        if (typeof sys.currtime === 'number') {
            state.apClock = { currtime: sys.currtime, at: receivedAt };
        }
        if (typeof sys.uptime === 'number') {
            state.sawUptime = true;
            const uptimeBack = state.lastUptime !== undefined && sys.uptime + UPTIME_JITTER_SEC < state.lastUptime;
            state.lastUptime = sys.uptime;
            this.noteBoot(apKey, state, bootTimeOf(receivedAt, sys.uptime), receivedAt, uptimeBack);
            const pending = state.pending;
            if (pending && state.firmware && state.firmware.readAt >= pending.bootTime + EVALUATE_AFTER_MS) {
                await this.evaluate(apKey, state, pending, state.firmware);
            }
        }
        if (typeof sys.apstate === 'number') {
            await this.onRadioState(apKey, sys.apstate, receivedAt);
        }
        await this.evaluateCheckins(apKey, receivedAt);
    }

    /**
     * Radio state of an AP (`apstate`): from the status messages or from the AP settings in poll mode.
     *
     * @param apKey - AP key
     * @param apState - `apstate`, 1 is online
     * @param now - time in ms
     */
    public async onRadioState(apKey: string, apState: number, now: number): Promise<void> {
        const state = this.aps.get(apKey);
        if (!state) {
            return;
        }
        if (apState === RADIO_ONLINE) {
            state.radioOffSince = undefined;
            if (state.radioDown) {
                state.radioDown = false;
                await this.set(apKey, 'health.radioDown', false);
                this.host.log.info(`AP ${apKey}: radio online again`);
            }
            return;
        }
        state.radioOffSince ??= now;
        await this.checkRadio(apKey, state, now);
    }

    /**
     * A tag record of an AP (full sync or update).
     *
     * @param apKey - AP key
     * @param record - tag record
     * @param now - time in ms
     */
    public async onTag(apKey: string, record: TagRecord, now: number): Promise<void> {
        this.tracker.note(apKey, record);
        await this.evaluateCheckins(apKey, now);
    }

    /**
     * Full tag list of an AP (after connecting); the check-in watch starts only after the first one.
     *
     * @param apKey - AP key
     * @param records - all records of the AP
     * @param now - time in ms
     */
    public async onFullSync(apKey: string, records: TagRecord[], now: number): Promise<void> {
        for (const record of records) {
            this.tracker.note(apKey, record);
        }
        const state = this.aps.get(apKey);
        if (state) {
            state.synced = true;
        }
        await this.evaluateCheckins(apKey, now);
    }

    /**
     * Error text of an AP (`errMsg`); `REBOOTING` announces a nightly restart or one on request.
     *
     * @param apKey - AP key
     * @param text - text
     * @param now - time in ms
     */
    public onApError(apKey: string, text: string, now: number): void {
        const state = this.aps.get(apKey);
        if (state && /REBOOTING/.test(text)) {
            state.announcedAt = now;
        }
    }

    /**
     * Result of a firmware read (`/sysinfo`); evaluates a pending restart once the AP runs for 45 s.
     *
     * @param apKey - AP key
     * @param firmware - firmware as read
     */
    public async onFirmwareRead(apKey: string, firmware: ApFirmware): Promise<void> {
        const state = this.aps.get(apKey);
        if (!state) {
            return;
        }
        const crashedBefore = state.firmware?.crashed;
        state.firmware = firmware;
        if (this.host.pollMode() && !state.pending) {
            const assumedBoot = firmware.readAt - EVALUATE_AFTER_MS;
            if (state.logMark === '') {
                state.pending = this.pendingFor(state, assumedBoot, firmware.readAt, true);
            } else if (crashedBefore === false && firmware.crashed === true) {
                state.pending = this.pendingFor(state, assumedBoot, firmware.readAt, false);
            }
        }
        const pending = state.pending;
        if (pending && firmware.readAt >= pending.bootTime + EVALUATE_AFTER_MS) {
            await this.evaluate(apKey, state, pending, firmware);
        } else if (!pending && state.version === undefined) {
            state.version = firmware.version || undefined;
            state.sha = firmware.sha || undefined;
        }
    }

    /**
     * Minute tick: silence of the tags and radio state, also without status messages.
     *
     * @param now - time in ms
     */
    public async tick(now: number): Promise<void> {
        for (const [apKey, state] of this.aps) {
            await this.checkRadio(apKey, state, now);
            await this.evaluateCheckins(apKey, now);
        }
    }

    /**
     * Forgets a tag deleted at the APs.
     *
     * @param mac - tag MAC
     */
    public forgetTag(mac: string): void {
        this.tracker.forget(mac);
    }

    private noteBoot(apKey: string, state: ApState, bootTime: number, now: number, uptimeBack = false): void {
        if (state.bootTime === undefined) {
            state.bootTime = bootTime;
            state.pending = this.pendingFor(state, bootTime, now, state.logMark === '');
        } else if (uptimeBack || isRestart(state.bootTime, bootTime)) {
            const earlier = state.pending;
            state.bootTime = bootTime;
            state.pending = this.pendingFor(state, bootTime, now, false);
            if (earlier && !earlier.firstRun) {
                state.pending.previousVersion = earlier.previousVersion;
                state.pending.previousSha = earlier.previousSha;
            }
        } else {
            return;
        }
        if (!state.firmware || state.firmware.readAt < bootTime + EVALUATE_AFTER_MS) {
            this.host.requestFirmwareRead(apKey, bootTime + EVALUATE_AFTER_MS);
        }
    }

    private pendingFor(state: ApState, bootTime: number, now: number, firstRun: boolean): PendingRestart {
        return { bootTime, detectedAt: now, firstRun, previousVersion: state.version, previousSha: state.sha };
    }

    private async evaluate(
        apKey: string,
        state: ApState,
        pending: PendingRestart,
        firmware: ApFirmware,
    ): Promise<void> {
        if (state.evaluating) {
            return;
        }
        state.evaluating = true;
        try {
            const read = await this.readLog(apKey, state, firmware.readAt);
            if (state.pending !== pending) {
                return;
            }
            const log = typeof read === 'object' ? read : undefined;
            if (pending.firstRun && read === 'budget') {
                this.host.requestFirmwareRead(apKey, (state.logReads[0] ?? firmware.readAt) + HOUR_MS);
                return;
            }
            state.pending = undefined;
            state.version = firmware.version || state.version;
            state.sha = firmware.sha || state.sha;
            await this.set(apKey, 'health.bootTime', pending.bootTime);
            const noMark = state.logMark === '';
            const parsed = log ? parseApLog(log.old, log.text, state.logMark) : undefined;
            if (parsed && (noMark || parsed.mark !== state.logMark)) {
                state.logMark = parsed.mark;
                await this.set(apKey, 'health.logMark', state.logMark);
            }
            if (pending.firstRun) {
                this.host.log.debug(`AP ${apKey}: first run, start of the AP noted, older log entries not reported`);
                return;
            }
            const boots = parsed?.boots ?? [];
            const versionChanged =
                (pending.previousVersion !== undefined && firmware.version !== pending.previousVersion) ||
                (pending.previousSha !== undefined && firmware.sha !== '' && firmware.sha !== pending.previousSha);
            const newest = boots[boots.length - 1];
            const result = classifyRestart({
                resetReason: firmware.resetReason,
                crashed: firmware.crashed,
                log: newest,
                versionChanged,
            });
            const crashBoots =
                parsed && !noMark
                    ? boots.filter(
                          boot => boot.crash !== undefined || classifyRestart({ resetReason: boot.reason }).fault,
                      )
                    : [];
            let crashes: number;
            if (parsed && !noMark) {
                crashes = Math.max(crashBoots.length - state.unloggedCrashes, result.fault ? 1 : 0);
                state.unloggedCrashes = 0;
            } else {
                crashes = result.fault ? 1 : 0;
                if (!parsed) {
                    state.unloggedCrashes += crashes;
                }
            }
            const announced =
                state.announcedAt !== undefined &&
                state.announcedAt <= pending.bootTime + RESTART_TOLERANCE_MS &&
                pending.bootTime - state.announcedAt <= ANNOUNCE_MS;
            state.announcedAt = undefined;
            const text = this.restartText(newest, firmware.resetReason, announced);
            await this.set(apKey, 'health.lastRestart', pending.bootTime);
            await this.set(apKey, 'health.restartReason', result.reason);
            await this.set(apKey, 'health.restartText', text);
            const alreadyReported =
                state.storedCrash !== undefined &&
                Math.abs(state.storedCrash - pending.bootTime) <= RESTART_TOLERANCE_MS;
            if (crashes > 0 && !alreadyReported) {
                const crashLine = [...crashBoots].reverse().find(boot => boot.crash)?.crash;
                const crashText = crashLine ?? `Reboot. Reason: ${firmware.resetReason ?? newest?.reason ?? '?'}`;
                state.storedCrash = undefined;
                state.crashCount += crashes;
                await this.set(apKey, 'health.crashed', true);
                await this.set(apKey, 'health.lastCrash', pending.bootTime);
                await this.set(apKey, 'health.lastCrashText', crashText);
                await this.set(apKey, 'health.crashCount', state.crashCount);
                const series = crashes > 1 ? ` (${crashes} crashes since the last check)` : '';
                const message = `AP ${apKey}: crashed and restarted at ${timeText(pending.bootTime)}${series}: ${crashText}`;
                this.host.log.warn(message);
                this.host.notify('apCrash', message);
            } else if (crashes === 0) {
                await this.set(apKey, 'health.crashed', false);
                this.host.log.info(
                    `AP ${apKey}: restarted at ${timeText(pending.bootTime)} (${result.reason}): ${text}`,
                );
            }
        } finally {
            state.evaluating = false;
        }
    }

    private restartText(boot: LogBoot | undefined, resetReason: string | undefined, announced: boolean): string {
        const parts = boot ? [boot.before, `Reboot. Reason: ${boot.reason}`, boot.crash] : [];
        const text = parts.filter((part): part is string => !!part).join(' / ') || `Reason: ${resetReason ?? '?'}`;
        return announced ? `${text} (announced by the AP)` : text;
    }

    private takeLogRead(state: ApState, now: number): boolean {
        state.logReads = state.logReads.filter(time => now - time < HOUR_MS);
        if (state.logReads.length >= MAX_LOG_READS_PER_HOUR) {
            return false;
        }
        state.logReads.push(now);
        return true;
    }

    /**
     * Reads the AP log: `/log.txt`, and `/logold.txt` only when the start looked for is not in it and a read is left;
     * every request counts against the limit of 2 an hour.
     *
     * @param apKey - AP key
     * @param state - state of the AP
     * @param now - time in ms
     * @returns the log, `budget` when no read is left, `error` when it is not readable
     */
    private async readLog(
        apKey: string,
        state: ApState,
        now: number,
    ): Promise<{ old: string; text: string } | 'budget' | 'error'> {
        if (!this.takeLogRead(state, now)) {
            this.host.log.debug(`AP ${apKey}: AP log read twice this hour, restart evaluated without it`);
            return 'budget';
        }
        try {
            const text = await this.host.readLog(apKey, '/log.txt');
            const own = parseApLog('', text, state.logMark);
            const firstLine = text.split(/\r?\n/).find(line => line.trim() !== '') ?? '';
            const startsAtTop = own.boots.length > 0 && firstLine.trimEnd() === own.boots[0].line;
            const needOld = state.logMark !== '' ? !own.markFound : own.boots.length === 0 || startsAtTop;
            if (!needOld || !this.takeLogRead(state, now)) {
                return { old: '', text };
            }
            const old = await this.host.readLog(apKey, '/logold.txt').catch(() => '');
            return { old, text };
        } catch (error) {
            this.host.log.debug(`AP ${apKey}: AP log not readable: ${(error as Error).message}`);
            return 'error';
        }
    }

    private async checkRadio(apKey: string, state: ApState, now: number): Promise<void> {
        if (!state.online || state.radioOffSince === undefined || state.radioDown) {
            return;
        }
        if (now - state.radioOffSince >= RADIO_DOWN_MS) {
            state.radioDown = true;
            await this.set(apKey, 'health.radioDown', true);
            const message = `AP ${apKey}: radio not online for ${minutesText(now - state.radioOffSince)}`;
            this.host.log.warn(message);
            this.host.notify('apRadioDown', message);
        }
    }

    private async evaluateCheckins(apKey: string, now: number): Promise<void> {
        const state = this.aps.get(apKey);
        if (!state?.online || !state.synced) {
            return;
        }
        const buffer = checkinBufferSec(this.host.maxSleepMin(apKey), this.host.watchSetting());
        if (buffer === undefined) {
            if (state.noCheckin) {
                state.noCheckin = false;
                await this.set(apKey, 'health.noCheckin', false);
                this.host.log.info(`AP ${apKey}: check-in watch switched off`);
            }
            return;
        }
        let apNow: number;
        if (state.apClock) {
            apNow = state.apClock.currtime + (now - state.apClock.at) / 1000;
        } else if (!state.sawUptime) {
            apNow = now / 1000;
        } else {
            return;
        }
        if (apNow < 1_000_000_000) {
            return;
        }
        const result = this.tracker.evaluate(apKey, apNow, buffer);
        await this.set(apKey, 'health.watchedTags', result.watched);
        await this.set(
            apKey,
            'health.lastCheckin',
            result.lastCheckin !== undefined ? result.lastCheckin * 1000 : null,
        );
        const justStarted = state.bootTime !== undefined && now - state.bootTime < buffer * 1000;
        if (result.silent && !state.noCheckin && !justStarted) {
            state.noCheckin = true;
            state.silentSince = now;
            await this.set(apKey, 'health.noCheckin', true);
            const last = result.lastCheckin !== undefined ? timeText(result.lastCheckin * 1000) : '?';
            const message = `AP ${apKey}: none of ${result.watched} tags checked in, last at ${last}, limit ${minutesText(buffer * 1000)} after the expected check-in`;
            this.host.log.warn(message);
            this.host.notify('apNoCheckin', message);
        } else if (!result.silent && state.noCheckin) {
            state.noCheckin = false;
            await this.set(apKey, 'health.noCheckin', false);
            const since = state.silentSince !== undefined ? ` after ${minutesText(now - state.silentSince)}` : '';
            this.host.log.info(
                result.watched === 0
                    ? `AP ${apKey}: no tags left at the AP, check-in warning cleared`
                    : `AP ${apKey}: tags check in again${since}`,
            );
            state.silentSince = undefined;
        }
    }

    private async set(apKey: string, id: string, value: ioBroker.StateValue): Promise<void> {
        await this.host.setState(`aps.${apKey}.${id}`, value);
    }
}

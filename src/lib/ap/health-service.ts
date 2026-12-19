import {
    CheckinTracker,
    bootTimeOf,
    checkinBufferSec,
    classifyRestart,
    isRestart,
    parseApLog,
    RESTART_TOLERANCE_MS,
    VALID_AP_TIME_SEC,
    type LogBoot,
} from './ap-health';
import type { ApFirmware } from './firmware';
import { silentTags, type ApView } from './tag-silence';
import { apSilenceText, expectedOf, minutesText, tagLabel, tagSilenceText, timeText } from './health-texts';
import type { SysStatus, TagRecord } from './types';
import type { OpenLine } from '../monitor/monitor-service';

/** Incidents of the health service that can end. */
export type HealthEnd = 'tagSilent' | 'apNoCheckin' | 'apRadioDown';

/** Categories of the ioBroker notifications of the adapter (`io-package.json`, scope `openepaperlink`). */
export type HealthCategory = 'apNoCheckin' | 'apCrash' | 'apRadioDown' | 'tagNoCheckin';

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
    /**
     * Writes a value acknowledged only when the state has no value of the adapter yet (missing, or the default value
     * of the js-controller with quality 0x20).
     */
    confirmDefault: (id: string, value: ioBroker.StateValue) => Promise<void>;
    /** Creates the objects of a tag before a state of it is written; `false` when the tag has none (nothing is written). */
    prepareTag: (mac: string) => Promise<boolean>;
    /** Sends an ioBroker notification; `facts` describe the incident for the monitoring messages. */
    notify: (category: HealthCategory, message: string, facts?: OpenLine) => void;
    /**
     * An incident ended; without `durationMs` it closes silently (watch switched off, no tags left).
     */
    resolved?: (of: HealthEnd, subject: { apKey: string; mac?: string; alias?: string }, durationMs?: number) => void;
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
    /** Alias of a tag, empty without one. */
    tagName: (mac: string) => string;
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
    /** Newest local check-in when the silence warning started (AP time in s); only a newer one ends it. */
    incidentMark?: number;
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
    /** Newest valid AP time handled; an older status message is passed over. */
    lastApTime?: number;
    /** Start of the AP from its own clock (`currtime - uptime`, s). */
    apBootSec?: number;
    /** After a restart: the next valid AP time sets `apBootSec` without comparing. */
    apBootOpen: boolean;
    announcedAt?: number;
}

interface TagIncident {
    /** Newest check-in at any AP when the incident started (AP time in s). */
    mark: number;
    since?: number;
    /** Home AP when the incident started. */
    apKey?: string;
}

function num(value: ioBroker.StateValue | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Health of the APs: restarts and crashes (boot time, `/sysinfo`, AP log), silence of the tags per AP and a radio that
 * stays offline. Writes the `health.*` states, a warning and one notification per fault, an info line otherwise. Reads
 * only: `/sysinfo` through the firmware registry, the AP log at most twice an hour; never writes to an AP.
 */
export class HealthService {
    public readonly tracker = new CheckinTracker();
    private readonly aps = new Map<string, ApState>();
    private readonly tagIncidents = new Map<string, TagIncident>();
    private readonly silenceConfirmed = new Set<string>();

    public constructor(private readonly host: HealthHost) {}

    /**
     * Loads the stored health states of an AP; call once before its client starts.
     *
     * @param apKey - AP key
     */
    public async attach(apKey: string): Promise<void> {
        const get = (id: string): Promise<ioBroker.StateValue | undefined> => this.host.getState(`aps.${apKey}.${id}`);
        const noCheckin = (await get('health.noCheckin')) === true;
        const lastCheckin = num(await get('health.lastCheckin'));
        const state: ApState = {
            loaded: true,
            online: false,
            sawUptime: false,
            bootTime: num(await get('health.bootTime')),
            logMark: String((await get('health.logMark')) ?? ''),
            storedCrash: num(await get('health.lastCrash')),
            crashCount: num(await get('health.crashCount')) ?? 0,
            noCheckin,
            incidentMark: noCheckin && lastCheckin !== undefined ? lastCheckin / 1000 : undefined,
            radioDown: (await get('health.radioDown')) === true,
            version: String((await get('info.firmware')) ?? '') || undefined,
            sha: String((await get('info.sha')) ?? '') || undefined,
            evaluating: false,
            logReads: [],
            unloggedCrashes: 0,
            synced: false,
            apBootOpen: false,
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
     * Status message of an AP (every 5 s over the WebSocket), handled in the order of receipt per AP. After the time
     * sync, a jump of the start counts only when it shows in the clock of the AP (`currtime - uptime`) and in the
     * clock of the adapter, so neither a delay of the connection nor a step of the AP clock is a restart; a message
     * with an older AP time than one already handled is passed over.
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
        const apTime = typeof sys.currtime === 'number' && sys.currtime >= VALID_AP_TIME_SEC ? sys.currtime : undefined;
        if (apTime !== undefined && state.lastApTime !== undefined && apTime < state.lastApTime) {
            this.host.log.debug(`AP ${apKey}: status message older than the last one passed over`);
            return;
        }
        if (apTime !== undefined) {
            state.lastApTime = apTime;
        }
        if (typeof sys.currtime === 'number') {
            state.apClock = { currtime: sys.currtime, at: receivedAt };
        }
        if (typeof sys.uptime === 'number') {
            state.sawUptime = true;
            const uptimeBack = state.lastUptime !== undefined && sys.uptime + UPTIME_JITTER_SEC < state.lastUptime;
            state.lastUptime = sys.uptime;
            const bootTime = bootTimeOf(receivedAt, sys.uptime);
            const apBoot = apTime !== undefined ? apTime - sys.uptime : undefined;
            let restart = false;
            if (state.bootTime !== undefined) {
                if (uptimeBack) {
                    restart = true;
                } else if (apBoot !== undefined && state.apBootSec !== undefined) {
                    restart =
                        (apBoot - state.apBootSec) * 1000 > RESTART_TOLERANCE_MS && isRestart(state.bootTime, bootTime);
                } else if (apBoot === undefined || !state.apBootOpen) {
                    restart = isRestart(state.bootTime, bootTime);
                }
            }
            if (restart) {
                state.apBootSec = undefined;
                state.apBootOpen = true;
            }
            if (apBoot !== undefined && state.apBootSec === undefined) {
                state.apBootSec = apBoot;
                state.apBootOpen = false;
            }
            this.noteBoot(apKey, state, bootTime, receivedAt, restart);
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
            const offSince = state.radioOffSince;
            state.radioOffSince = undefined;
            if (state.radioDown) {
                state.radioDown = false;
                await this.set(apKey, 'health.radioDown', false);
                this.host.log.info(`AP ${apKey}: radio online again`);
                this.host.resolved?.('apRadioDown', { apKey }, offSince !== undefined ? now - offSince : 0);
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
        await this.evaluateTags(now);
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
        await this.confirmSilenceDefaults(records);
    }

    private async confirmSilenceDefaults(records: TagRecord[]): Promise<void> {
        for (const record of records) {
            const mac = record.mac.toUpperCase();
            if (this.silenceConfirmed.has(mac) || this.tagIncidents.has(mac)) {
                continue;
            }
            this.silenceConfirmed.add(mac);
            if (await this.host.prepareTag(mac)) {
                await this.host.confirmDefault(`tags.${mac}.status.noCheckin`, false);
            }
        }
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
        await this.evaluateTags(now);
    }

    /**
     * Forgets a tag deleted at the APs, with its silence incident.
     *
     * @param mac - tag MAC
     */
    public forgetTag(mac: string): void {
        this.tracker.forget(mac);
        const key = mac.toUpperCase();
        if (this.tagIncidents.delete(key)) {
            this.host.log.info(`Tag ${key}: deleted, check-in warning cleared`);
        }
    }

    /**
     * Restores the silence incident of a tag from an earlier run (`status.noCheckin` true), so it is not reported again.
     *
     * @param mac - tag MAC
     * @param lastSeenMs - `status.lastSeen` of the tag, `undefined` without one
     */
    public restoreTagSilence(mac: string, lastSeenMs: number | undefined): void {
        this.tagIncidents.set(mac.toUpperCase(), { mark: lastSeenMs !== undefined ? lastSeenMs / 1000 : 0 });
    }

    private noteBoot(apKey: string, state: ApState, bootTime: number, now: number, restart: boolean): void {
        if (state.bootTime === undefined) {
            state.bootTime = bootTime;
            state.pending = this.pendingFor(state, bootTime, now, state.logMark === '');
        } else if (restart) {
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
                this.host.notify('apCrash', message, {
                    kind: 'apCrash',
                    apKey,
                    bootTime: pending.bootTime,
                    crashText,
                    crashes,
                });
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
            this.host.notify('apRadioDown', message, { kind: 'apRadioDown', apKey, sinceMs: state.radioOffSince });
        }
    }

    private apNowOf(state: ApState, now: number): number | undefined {
        let apNow: number;
        if (state.apClock) {
            apNow = state.apClock.currtime + (now - state.apClock.at) / 1000;
        } else if (!state.sawUptime) {
            apNow = now / 1000;
        } else {
            return undefined;
        }
        return apNow < VALID_AP_TIME_SEC ? undefined : apNow;
    }

    private apBootSecOf(state: ApState): number | undefined {
        return state.apBootSec ?? (state.bootTime !== undefined ? state.bootTime / 1000 : undefined);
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
                state.incidentMark = undefined;
                await this.set(apKey, 'health.noCheckin', false);
                this.host.log.info(`AP ${apKey}: check-in watch switched off`);
                this.host.resolved?.('apNoCheckin', { apKey });
            }
            return;
        }
        const apNow = this.apNowOf(state, now);
        if (apNow === undefined) {
            return;
        }
        const result = this.tracker.evaluate(apKey, apNow, buffer, this.apBootSecOf(state));
        await this.set(apKey, 'health.watchedTags', result.watched);
        await this.set(
            apKey,
            'health.lastCheckin',
            result.lastCheckin !== undefined ? result.lastCheckin * 1000 : null,
        );
        const justStarted = state.bootTime !== undefined && now - state.bootTime < buffer * 1000;
        if (!state.noCheckin) {
            if (result.silent && !justStarted) {
                state.noCheckin = true;
                state.incidentMark = result.lastCheckin;
                state.silentSince = now;
                await this.set(apKey, 'health.noCheckin', true);
                const message = apSilenceText(
                    apKey,
                    result.watched,
                    result.lastCheckin !== undefined ? result.lastCheckin * 1000 : undefined,
                    now,
                );
                this.host.log.warn(message);
                this.host.notify('apNoCheckin', message, {
                    kind: 'apNoCheckin',
                    apKey,
                    watched: result.watched,
                    lastCheckinMs: result.lastCheckin !== undefined ? result.lastCheckin * 1000 : undefined,
                });
            }
            return;
        }
        const mark = state.incidentMark;
        const checkedIn =
            mark === undefined ? !result.silent : result.lastCheckin !== undefined && result.lastCheckin > mark;
        if (result.watched > 0 && !checkedIn) {
            return;
        }
        state.noCheckin = false;
        state.incidentMark = undefined;
        await this.set(apKey, 'health.noCheckin', false);
        const since = state.silentSince !== undefined ? ` after ${minutesText(now - state.silentSince)}` : '';
        this.host.log.info(
            result.watched === 0
                ? `AP "${apKey}": no tags left at the AP, check-in warning cleared`
                : `AP "${apKey}": tags check in again${since}`,
        );
        this.host.resolved?.(
            'apNoCheckin',
            { apKey },
            result.watched === 0 ? undefined : now - (state.silentSince ?? now),
        );
        state.silentSince = undefined;
    }

    /**
     * Silence of single tags (3.14.7): at most one warning per tag and incident; a newer check-in at any AP ends it.
     *
     * @param now - time in ms
     */
    private async evaluateTags(now: number): Promise<void> {
        if (checkinBufferSec(undefined, this.host.watchSetting()) === undefined) {
            for (const mac of [...this.tagIncidents.keys()]) {
                this.tagIncidents.delete(mac);
                await this.setTagSilence(mac, false);
                this.host.log.info(`Tag ${mac}: check-in watch switched off`);
                this.host.resolved?.('tagSilent', { apKey: '', mac });
            }
            return;
        }
        for (const [mac, incident] of [...this.tagIncidents]) {
            const last = this.tracker.lastSeenOf(mac);
            if (last === undefined || last <= incident.mark) {
                continue;
            }
            this.tagIncidents.delete(mac);
            await this.setTagSilence(mac, false);
            const since = incident.since !== undefined ? ` after ${minutesText(now - incident.since)}` : '';
            this.host.log.info(`Tag ${tagLabel(mac, this.host.tagName(mac))}: checks in again${since}`);
            this.host.resolved?.(
                'tagSilent',
                { apKey: incident.apKey ?? '', mac, alias: this.host.tagName(mac) },
                now - (incident.since ?? now),
            );
        }
        const views = new Map<string, ApView>();
        for (const [apKey, state] of this.aps) {
            views.set(apKey, {
                online: state.online,
                synced: state.synced,
                nowSec: state.online ? this.apNowOf(state, now) : undefined,
                bootSec: this.apBootSecOf(state),
                silent: state.noCheckin,
            });
        }
        for (const found of silentTags(this.tracker.checkins(), views)) {
            if (this.tagIncidents.has(found.mac)) {
                continue;
            }
            this.tagIncidents.set(found.mac, { mark: found.lastCheckin, since: now, apKey: found.apKey });
            await this.setTagSilence(found.mac, true);
            const alias = this.host.tagName(found.mac);
            const message = tagSilenceText(found, alias, now);
            this.host.log.warn(message);
            this.host.notify('tagNoCheckin', message, {
                kind: 'tagSilent',
                apKey: found.apKey,
                mac: found.mac,
                alias,
                lastCheckinMs: found.lastCheckin * 1000,
                expectedMs: expectedOf(found),
            });
        }
    }

    /**
     * The AP runs normally: connected, synced, no silence warning, radio online.
     *
     * @param apKey - AP key
     */
    public runsNormally(apKey: string): boolean {
        const state = this.aps.get(apKey);
        return !!state && state.online && state.synced && !state.noCheckin && !state.radioDown;
    }

    private async setTagSilence(mac: string, silent: boolean): Promise<void> {
        if (await this.host.prepareTag(mac)) {
            await this.host.setState(`tags.${mac}.status.noCheckin`, silent);
        }
    }

    private async set(apKey: string, id: string, value: ioBroker.StateValue): Promise<void> {
        await this.host.setState(`aps.${apKey}.${id}`, value);
    }
}

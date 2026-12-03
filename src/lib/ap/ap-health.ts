import { CONTENT_MODE_DELETED, HW_TYPE_AP_DISPLAY, NEVER_TIMESTAMP, type TagRecord } from './types';

/** A tag is watched at an AP while its last local check-in there is at most this old (s). */
export const WATCH_WINDOW_SEC = 24 * 3600;
/** Smallest buffer after the expected check-in (s). */
export const MIN_BUFFER_SEC = 600;
/** A jump of the boot time above this is a restart (ms). */
export const RESTART_TOLERANCE_MS = 60_000;

/**
 * Buffer after the expected check-in of a tag before it counts as overdue: as the firmware counts a tag as timed out
 * (`maxsleep` min + 5 min), at least 10 min. A setting above 0 replaces it, -1 switches the watch off.
 *
 * @param maxSleepMin - `maxsleep` of the AP in minutes, `undefined` when unknown
 * @param settingMin - instance setting `checkinWatchMin`: -1 off, 0 automatic, above 0 the buffer in minutes
 * @returns the buffer in seconds, `undefined` when the watch is off
 */
export function checkinBufferSec(maxSleepMin: number | undefined, settingMin: number): number | undefined {
    if (settingMin < 0) {
        return undefined;
    }
    if (settingMin > 0) {
        return Math.round(settingMin * 60);
    }
    const maxSleep = maxSleepMin !== undefined && Number.isFinite(maxSleepMin) && maxSleepMin > 0 ? maxSleepMin : 0;
    return Math.max(MIN_BUFFER_SEC, maxSleep * 60 + 300);
}

/** Result of the check-in watch of one AP. */
export interface CheckinResult {
    /** All watched tags are overdue. */
    silent: boolean;
    /** Tags with a local check-in at this AP within the last 24 h. */
    watched: number;
    /** Newest local check-in of a watched tag (AP time in s), `undefined` without one. */
    lastCheckin?: number;
}

interface LocalCheckin {
    lastseen: number;
    nextcheckin: number;
}

/**
 * Local check-ins of the tags per AP. A tag counts for the AP where its record is local (`isexternal` false); when it
 * moves to another AP, its last local check-in stays, so an AP whose radio stopped is noticed even though its tags
 * check in elsewhere.
 */
export class CheckinTracker {
    private readonly perAp = new Map<string, Map<string, LocalCheckin>>();

    /**
     * Notes a tag record as reported by an AP.
     *
     * @param apKey - AP that reported the record
     * @param record - tag record of that AP
     */
    public note(apKey: string, record: TagRecord): void {
        const tags = this.perAp.get(apKey) ?? new Map<string, LocalCheckin>();
        this.perAp.set(apKey, tags);
        const mac = record.mac.toUpperCase();
        const excluded =
            record.hwType === HW_TYPE_AP_DISPLAY ||
            record.contentMode === CONTENT_MODE_DELETED ||
            record.nextcheckin === NEVER_TIMESTAMP;
        if (excluded) {
            tags.delete(mac);
            return;
        }
        if (record.isexternal) {
            return;
        }
        if (!(record.lastseen > 0)) {
            return;
        }
        tags.set(mac, { lastseen: record.lastseen, nextcheckin: record.nextcheckin });
    }

    /**
     * Forgets a tag at every AP (deleted at the AP).
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        for (const tags of this.perAp.values()) {
            tags.delete(mac.toUpperCase());
        }
    }

    /**
     * Evaluates the check-ins of one AP.
     *
     * @param apKey - AP key
     * @param apNowSec - current time of the AP in seconds
     * @param bufferSec - buffer after the expected check-in (`checkinBufferSec`)
     */
    public evaluate(apKey: string, apNowSec: number, bufferSec: number): CheckinResult {
        let watched = 0;
        let overdue = 0;
        let lastCheckin: number | undefined;
        for (const entry of this.perAp.get(apKey)?.values() ?? []) {
            if (apNowSec - entry.lastseen > WATCH_WINDOW_SEC) {
                continue;
            }
            watched++;
            lastCheckin = lastCheckin === undefined ? entry.lastseen : Math.max(lastCheckin, entry.lastseen);
            const known = entry.nextcheckin > 3600 && entry.nextcheckin < NEVER_TIMESTAMP;
            const due = known ? Math.max(entry.nextcheckin, entry.lastseen) : entry.lastseen;
            if (apNowSec > due + bufferSec) {
                overdue++;
            }
        }
        return { silent: watched > 0 && overdue === watched, watched, lastCheckin };
    }
}

/**
 * Boot time of an AP: time of receipt minus its uptime (the clock of the adapter; the AP clock is 1970 before NTP).
 *
 * @param receivedAtMs - time the status message arrived, in ms
 * @param uptimeSec - uptime of the AP in seconds
 */
export function bootTimeOf(receivedAtMs: number, uptimeSec: number): number {
    return receivedAtMs - uptimeSec * 1000;
}

/**
 * True when the boot time moved forward by more than the tolerance (the AP started again).
 *
 * @param storedMs - boot time known so far, `undefined` without one
 * @param currentMs - boot time of the latest status message
 * @param toleranceMs - allowed jitter
 */
export function isRestart(
    storedMs: number | undefined,
    currentMs: number,
    toleranceMs = RESTART_TOLERANCE_MS,
): boolean {
    return storedMs !== undefined && currentMs - storedMs > toleranceMs;
}

/** One start of the AP as written to its log (`Reboot. Reason: …`). */
export interface LogBoot {
    /** Whole log line of the start, used as mark. */
    line: string;
    /** `resetreason` as logged. */
    reason: string;
    /** Text of the line before the start (e.g. `Nightly reboot`), without time. */
    before?: string;
    /** `Crash in task …` line after the start, without time. */
    crash?: string;
}

/** Result of `parseApLog`. */
export interface ApLogResult {
    /** Starts after the mark, oldest first. */
    boots: LogBoot[];
    /** Line of the newest start, else the given mark. */
    mark: string;
    /** The mark was found (false: first read or rotated past it). */
    markFound: boolean;
}

const TIME_PREFIX = /^\s*(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}:\d{2} /;
const START = /^Reboot\. Reason: (.+)$/;

function textOf(line: string): string {
    return line.replace(TIME_PREFIX, '').trim();
}

/**
 * Reads the starts of an AP from its log files (`logold.txt` before `log.txt`). The mark is the whole line of the
 * last start already handled; lines are matched by text, the time stamps (AP local time) are not converted.
 *
 * @param oldText - content of `/logold.txt` (may be empty)
 * @param text - content of `/log.txt`
 * @param mark - line of the last handled start, empty on the first read
 */
export function parseApLog(oldText: string, text: string, mark: string): ApLogResult {
    const lines = `${oldText}\n${text}`
        .split(/\r?\n/)
        .map(line => line.replace(/\s+$/, ''))
        .filter(line => line.trim() !== '');
    const markIndex = mark ? lines.lastIndexOf(mark) : -1;
    const boots: LogBoot[] = [];
    for (let i = markIndex + 1; i < lines.length; i++) {
        const start = START.exec(textOf(lines[i]));
        if (!start) {
            continue;
        }
        const boot: LogBoot = { line: lines[i], reason: start[1].trim() };
        if (i > 0 && !START.test(textOf(lines[i - 1]))) {
            boot.before = textOf(lines[i - 1]);
        }
        const next = i + 1 < lines.length ? textOf(lines[i + 1]) : '';
        if (next.startsWith('Crash in task')) {
            boot.crash = next;
        }
        boots.push(boot);
    }
    return { boots, mark: boots.length > 0 ? boots[boots.length - 1].line : mark, markFound: markIndex >= 0 };
}

/** Reason of a restart as stored in `health.restartReason`. */
export type RestartReason =
    'nightly' | 'user' | 'update' | 'ble' | 'power' | 'external' | 'crash' | 'watchdog' | 'brownout' | 'unknown';

/** Input of `classifyRestart`. */
export interface RestartFacts {
    /** `resetreason` of `/sysinfo`. */
    resetReason?: string;
    /** `crashed` of `/sysinfo`. */
    crashed?: boolean;
    /** Start found in the AP log. */
    log?: LogBoot;
    /** `buildversion` or `sha` changed with the restart. */
    versionChanged?: boolean;
}

const WATCHDOGS = new Set(['Watchdog', 'Task Watchdog', 'Other Watchdog']);

/**
 * Reason of a restart and whether it is a fault (a crash, a watchdog or a brownout warns; a nightly restart, one on
 * request, after an update or after power-on does not).
 *
 * @param facts - what is known about the restart
 */
export function classifyRestart(facts: RestartFacts): { reason: RestartReason; fault: boolean } {
    const reason = facts.resetReason ?? facts.log?.reason ?? '';
    if (WATCHDOGS.has(reason)) {
        return { reason: 'watchdog', fault: true };
    }
    if (reason === 'Brownout') {
        return { reason: 'brownout', fault: true };
    }
    if (facts.crashed === true || reason === 'Panic') {
        return { reason: 'crash', fault: true };
    }
    if (reason === 'Power-on') {
        return { reason: 'power', fault: false };
    }
    if (reason === 'External') {
        return { reason: 'external', fault: false };
    }
    if (reason === 'Software') {
        const before = facts.log?.before ?? '';
        if (facts.versionChanged) {
            return { reason: 'update', fault: false };
        }
        if (before.startsWith('Nightly reboot')) {
            return { reason: 'nightly', fault: false };
        }
        if (before.startsWith('Reboot request by user')) {
            return { reason: 'user', fault: false };
        }
        if (before.startsWith('BLE task hangs')) {
            return { reason: 'ble', fault: false };
        }
    }
    return { reason: 'unknown', fault: false };
}

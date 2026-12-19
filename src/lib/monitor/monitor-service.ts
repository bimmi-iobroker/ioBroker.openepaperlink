import { createHash } from 'node:crypto';
import type { NotifyRequest, NotifyResult } from '../notify/notifier';
import { NOTIFY_MAX_TEXT } from '../notify/notifier';
import type { Clock } from '../trigger/clock';
import { shortTimeText, tagLabel } from '../ap/health-texts';
import type { MonitorLanguage } from './monitor-text-table';
import {
    hideAddresses,
    lineText,
    monitorText,
    type AddressFilter,
    type BatteryAdvice,
    type MonitorLine,
} from './monitor-texts';

/** Kinds of incidents of the monitoring. */
export type IncidentKind = 'battery' | 'tagSilent' | 'apNoCheckin' | 'apRadioDown' | 'apUnreachable' | 'apCrash';

/** Lines that open an incident. */
export type OpenLine = Extract<MonitorLine, { kind: IncidentKind }>;

/** Notification categories of the monitoring (`io-package.json`). */
export type MonitorCategory =
    'apNoCheckin' | 'apCrash' | 'apRadioDown' | 'tagNoCheckin' | 'tagLowBattery' | 'apUnreachable';

/** State of a message of an incident: not sent, being sent, sent, or not to be sent (limits, dropped). */
type Flag = 'no' | 'sending' | 'yes' | 'muted';

/** Settings of the monitoring from the instance (`native.monitor*`). */
export interface MonitorSettings {
    channel: 'bell' | 'messenger';
    instance: string;
    recipient: string;
    keepBell: boolean;
    battery: boolean;
    tagSilent: boolean;
    ap: boolean;
    recovered: boolean;
    apOfflineMin: number;
    maxPerHour: number;
    /** Night window in minutes of the day; undefined when off. */
    night?: { start: number; end: number };
    /** A night time is set but not readable (`HH:MM`). */
    nightInvalid: boolean;
}

/** Longest time a message waits for a messaging adapter that is not running. */
export const HOLD_NOT_RUNNING_MS = 15 * 60_000;
/** Events of this time go out as one message. */
export const BUNDLE_MS = 60_000;
/** Most messages a day. */
export const MAX_PER_DAY = 24;
/** Most incidents of one key in 24 h through the messenger. */
export const MAX_INCIDENTS_PER_KEY = 3;
/** Time after the start until the monitoring evaluates, when not all APs had their first sync. */
export const READY_AFTER_MS = 3 * 60_000;
/** A connection of an AP shorter than this does not reset the time limit and does not end an incident. */
export const AP_STABLE_MS = 2 * 60_000;
/** Battery: value at least threshold + 0.1 V for this long ends the incident. */
export const BATTERY_END_MS = 48 * 3_600_000;
/** Battery: no new incident within this time after the end. */
export const BATTERY_LOCK_MS = 24 * 3_600_000;
/** AP incidents of the same key: no new incident within this time after the end. */
export const AP_LOCK_MS = 10 * 60_000;
/** Highest threshold for M2 tags with a voltage detector (they report at most 2.6 V). */
export const STEPS_MAX_THRESHOLD = 2.55;
/** A stored state older than this: incidents in it that ended meanwhile close silently. */
export const STALE_MS = 3_600_000;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SAVE_DELAY_MS = 10_000;
const ALIVE_RETRY_MS = 60_000;
const FILE_VERSION = 1;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function bool(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

function bounded(value: unknown, min: number, max: number, fallback: number): number {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
}

/**
 * Minutes of the day of `HH:MM`, undefined when not readable.
 *
 * @param value - time text
 */
export function minutesOfDay(value: unknown): number | undefined {
    const match = typeof value === 'string' ? TIME.exec(value.trim()) : null;
    return match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
}

/**
 * Settings of the monitoring from the instance configuration; missing keys (an instance of 0.9.0) give the defaults,
 * so the adapter sends nothing outside without a setting.
 *
 * @param config - `native` of the instance
 */
export function monitorSettings(config: Record<string, unknown>): MonitorSettings {
    const nightOn = bool(config.monitorBatteryNight, true);
    const start = minutesOfDay(config.monitorNightStart ?? '22:00');
    const end = minutesOfDay(config.monitorNightEnd ?? '07:00');
    const nightInvalid = nightOn && (start === undefined || end === undefined);
    return {
        channel: config.monitorChannel === 'messenger' ? 'messenger' : 'bell',
        instance: typeof config.monitorInstance === 'string' ? config.monitorInstance.trim() : '',
        recipient: typeof config.monitorRecipient === 'string' ? config.monitorRecipient.trim() : '',
        keepBell: bool(config.monitorKeepBell, true),
        battery: bool(config.monitorBattery, true),
        tagSilent: bool(config.monitorTagSilent, true),
        ap: bool(config.monitorAp, true),
        recovered: bool(config.monitorRecovered, true),
        apOfflineMin: bounded(config.monitorApOfflineMin, 3, 120, 10),
        maxPerHour: bounded(config.monitorMaxPerHour, 1, 30, 6),
        night: nightOn && start !== undefined && end !== undefined && start !== end ? { start, end } : undefined,
        nightInvalid,
    };
}

/**
 * The local time `nowMs` lies in the night window.
 *
 * @param night - window in minutes of the day
 * @param nowMs - time in ms
 */
export function inNight(night: { start: number; end: number } | undefined, nowMs: number): boolean {
    if (!night) {
        return false;
    }
    const d = new Date(nowMs);
    const minute = d.getHours() * 60 + d.getMinutes();
    return night.start < night.end
        ? minute >= night.start && minute < night.end
        : minute >= night.start || minute < night.end;
}

/**
 * Next time at or after `nowMs` at which the night window ends (local time).
 *
 * @param night - window in minutes of the day
 * @param night.start - start of the window in minutes of the day
 * @param night.end - end of the window in minutes of the day
 * @param nowMs - time in ms
 */
export function nightEnd(night: { start: number; end: number }, nowMs: number): number {
    const d = new Date(nowMs);
    d.setHours(Math.floor(night.end / 60), night.end % 60, 0, 0);
    while (d.getTime() <= nowMs) {
        d.setDate(d.getDate() + 1);
        d.setHours(Math.floor(night.end / 60), night.end % 60, 0, 0);
    }
    return d.getTime();
}

function dayKey(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Key of the incident of a line.
 *
 * @param line - opening line
 */
export function incidentKey(line: OpenLine): string {
    switch (line.kind) {
        case 'battery':
        case 'tagSilent':
            return `${line.kind}:${line.mac}`;
        case 'apCrash':
            return `apCrash:${line.apKey}:${line.bootTime}`;
        default:
            return `${line.kind}:${line.apKey}`;
    }
}

function historyKey(line: OpenLine): string {
    return line.kind === 'apCrash' ? `apCrash:${line.apKey}` : incidentKey(line);
}

const RESAVE_MS = 30 * 60_000;

interface Incident {
    key: string;
    line: OpenLine;
    since: number;
    bell: Flag;
    msg: Flag;
    /** Set when the incident ended; it stays until its "back" line was sent or dropped. */
    ended?: number;
    backLine?: MonitorLine;
    back?: Flag;
    /** Confirmed in this run (state or event); not stored. */
    seen?: boolean;
}

function startOf(incident: Incident): number {
    const line = incident.line;
    return 'sinceMs' in line ? line.sinceMs : incident.since;
}

interface BatteryState {
    mv?: number;
    aboveSince?: number;
    lockUntil?: number;
    reading?: BatteryReading;
}

interface StoredState {
    version: number;
    savedAt: number;
    fingerprint: string;
    incidents: Omit<Incident, 'seen'>[];
    battery: Record<string, { aboveSince?: number; lockUntil?: number }>;
    keyHistory: Record<string, number[]>;
    sentTimes: number[];
    sentDay: string;
    sentToday: number;
}

interface Pending {
    key: string;
    part: 'open' | 'back' | 'note';
    line: MonitorLine;
    battery: boolean;
}

interface ApWatch {
    online: boolean;
    offlineSince?: number;
    onlineSince?: number;
}

/** A battery reading of a tag for the monitoring. */
export interface BatteryReading {
    mac: string;
    alias: string;
    /** Home AP (3.14.7). */
    apKey: string;
    mv: number;
    /** The tag reports steps of a voltage detector (M2 with SSD1619): threshold at most 2.55 V. */
    steps: boolean;
    /** Forecast or level text for the message. */
    advice: BatteryAdvice;
}

/** What the monitoring needs from the adapter. */
export interface MonitorHost {
    clock: Clock;
    log: { info: (text: string) => void; warn: (text: string) => void; debug: (text: string) => void };
    /** ioBroker notification (scope `openepaperlink`). */
    bell: (category: MonitorCategory, message: string) => void;
    send: (request: NotifyRequest) => Promise<NotifyResult>;
    /** The messaging instance is running (`system.adapter.<instance>.alive`). */
    alive: (instance: string) => Promise<boolean>;
    /** Stored state, undefined when missing or not readable. */
    load: () => Promise<string | undefined>;
    save: (text: string) => Promise<void>;
    language: () => MonitorLanguage;
    /** Instance name, e.g. `openepaperlink.0`. */
    instanceName: string;
    addressFilter: () => AddressFilter;
    /** Name of an AP in own messages; an AP whose key comes from its address gets a neutral name. */
    apLabel?: (apKey: string) => string;
    setInfo: (id: 'monitorOpen' | 'monitorSentToday' | 'monitorLastMessage', value: string | number) => Promise<void>;
    /** The subject still exists: a configured AP, or a tag an AP reported in this run. */
    known: (subject: { apKey: string; mac?: string }) => boolean;
    /** The AP runs normally (online, synced, no silence warning). */
    apNormal: (apKey: string) => boolean;
    /** Battery threshold of the instance in V (`lowBatVoltage`). */
    lowBatVoltage: () => number;
}

/**
 * Monitoring messages (spec monitoring 3 and 4): one message per incident, "back" when it ends, bundling, limits per
 * hour, key and day, night window for battery messages, a stored state against double messages after a restart, and
 * the incidents "battery low" and "AP not reachable". The four old categories pass to the ioBroker notifications
 * unchanged.
 */
export class MonitorService {
    private settings: MonitorSettings = monitorSettings({});
    private readonly incidents = new Map<string, Incident>();
    private readonly battery = new Map<string, BatteryState>();
    private readonly keyHistory = new Map<string, number[]>();
    private readonly lastEnd = new Map<string, number>();
    private readonly aps = new Map<string, ApWatch>();
    private apKeys: string[] = [];
    private pollMs = 0;
    private queue: Pending[] = [];
    private flushTimer: unknown;
    private readyTimer: unknown;
    private saveTimer: unknown;
    private saving: Promise<void> = Promise.resolve();
    private savedAt = 0;
    private lastSaveWarn = -Infinity;
    private sentTimes: number[] = [];
    private sentDay = '';
    private sentToday = 0;
    private notRunningSince?: number;
    private lastFailureWarn = 0;
    private summaryPending = false;
    private ready = false;
    private stopped = false;
    private firstRun = true;
    private stale = false;
    private fingerprintChanged = true;

    /**
     * @param host - adapter
     */
    public constructor(private readonly host: MonitorHost) {}

    private get messenger(): boolean {
        return this.settings.channel === 'messenger' && this.settings.instance !== '';
    }

    private get bellOn(): boolean {
        return this.settings.channel === 'bell' || this.settings.keepBell;
    }

    /** The monitoring evaluates (after the first sync of all APs or 3 min). */
    public get isReady(): boolean {
        return this.ready;
    }

    /**
     * Loads the stored state and starts; call once before any event.
     *
     * @param settings - settings of the instance
     * @param apKeys - configured APs
     * @param pollMs - polling interval in poll mode, 0 for WebSocket
     */
    public async start(settings: MonitorSettings, apKeys: string[], pollMs = 0): Promise<void> {
        this.settings = settings;
        this.apKeys = [...apKeys];
        this.pollMs = pollMs;
        const now = this.host.clock.now();
        for (const key of apKeys) {
            this.aps.set(key, { online: false, offlineSince: now });
        }
        if (settings.channel === 'messenger' && settings.instance === '') {
            this.host.log.warn('Monitoring: own messages are on, but no messaging instance is set; nothing is sent');
        }
        if (settings.nightInvalid) {
            this.host.log.warn('Monitoring: the night window is not readable (HH:MM); battery messages are not held');
        }
        const stored = this.parse(await this.host.load().catch(() => undefined));
        if (stored) {
            this.firstRun = false;
            this.stale = now - stored.savedAt > STALE_MS;
            this.fingerprintChanged = stored.fingerprint !== this.fingerprint();
            for (const incident of stored.incidents) {
                if (incident.msg === 'sending') {
                    incident.msg = 'yes';
                }
                if (incident.ended !== undefined && incident.back !== 'no') {
                    continue;
                }
                this.incidents.set(incident.key, { ...incident, seen: false });
                if (incident.line.kind === 'apUnreachable' && !incident.ended) {
                    const watch = this.aps.get(incident.line.apKey);
                    if (watch) {
                        watch.offlineSince = incident.since;
                    }
                }
            }
            for (const [mac, state] of Object.entries(stored.battery)) {
                this.battery.set(mac, { aboveSince: state.aboveSince, lockUntil: state.lockUntil });
            }
            for (const [key, times] of Object.entries(stored.keyHistory)) {
                this.keyHistory.set(
                    key,
                    times.filter(time => now - time < DAY_MS),
                );
            }
            this.sentTimes = stored.sentTimes.filter(time => now - time < HOUR_MS);
            this.sentDay = stored.sentDay;
            this.sentToday = stored.sentDay === dayKey(now) ? stored.sentToday : 0;
        }
        this.readyTimer = this.host.clock.setTimeout(() => this.markReady(), READY_AFTER_MS);
        await this.updateInfo();
    }

    /** Stops timers and waits for the last write. */
    public async stop(): Promise<void> {
        this.stopped = true;
        for (const timer of [this.flushTimer, this.readyTimer, this.saveTimer]) {
            if (timer !== undefined) {
                this.host.clock.clearTimeout(timer);
            }
        }
        this.flushTimer = this.readyTimer = this.saveTimer = undefined;
        await this.saveNow();
    }

    /**
     * An incident of the old categories (`apNoCheckin`, `apCrash`, `apRadioDown`, `tagNoCheckin`): the notification
     * passes unchanged and at once; only the switches apply. The facts open the incident of the messenger.
     *
     * @param category - category
     * @param message - text of the notification (as before)
     * @param line - facts, when known
     */
    public notifyOld(category: MonitorCategory, message: string, line?: OpenLine): void {
        const kind: IncidentKind = category === 'tagNoCheckin' ? 'tagSilent' : (category as IncidentKind);
        if (!this.switchOn(kind)) {
            return;
        }
        if (this.bellOn) {
            this.host.bell(category, message);
        }
        if (line) {
            this.open(line, 'yes');
        }
    }

    /**
     * An incident that is still open from the states of an earlier run (silence of a tag or AP, radio); it was already
     * in the notifications.
     *
     * @param line - facts
     */
    public restore(line: OpenLine): void {
        if (this.switchOn(line.kind)) {
            this.open(line, 'yes');
        }
    }

    /**
     * Ends an incident; with own messages a "back" line follows when the incident was reported.
     *
     * @param key - incident key
     * @param back - facts of the "back" line; without, the incident closes silently
     */
    public resolve(key: string, back?: MonitorLine): void {
        const incident = this.incidents.get(key);
        if (!incident || incident.ended !== undefined) {
            return;
        }
        const now = this.host.clock.now();
        this.lastEnd.set(key, now);
        this.queue = this.queue.filter(item => !(item.key === key && item.part === 'open'));
        const reported = incident.msg === 'yes';
        if (!back || !reported || !this.messenger || !this.settings.recovered) {
            this.incidents.delete(key);
        } else {
            incident.ended = now;
            incident.backLine = back;
            incident.back = 'no';
            if (this.ready) {
                this.schedule({
                    key,
                    part: 'back',
                    line: back,
                    battery: back.kind !== 'back' || back.of === 'battery',
                });
            }
        }
        this.changed();
    }

    /**
     * Closes all incidents of a tag silently (the tag was deleted).
     *
     * @param mac - tag MAC
     */
    public forgetTag(mac: string): void {
        for (const [key, incident] of [...this.incidents]) {
            if (incident.line.mac === mac) {
                this.incidents.delete(key);
                this.queue = this.queue.filter(item => item.key !== key);
            }
        }
        this.battery.delete(mac);
        for (const key of [`battery:${mac}`, `tagSilent:${mac}`]) {
            this.keyHistory.delete(key);
            this.lastEnd.delete(key);
        }
        this.changed();
    }

    /**
     * Number of open incidents.
     */
    public openCount(): number {
        return [...this.incidents.values()].filter(
            incident => incident.ended === undefined && incident.line.kind !== 'apCrash',
        ).length;
    }

    /**
     * Text "Open incidents: n" for the instance settings.
     */
    public summaryText(): string {
        return monitorText(this.host.language(), 'summary', { count: this.openCount() });
    }

    /**
     * Called when all APs had their first sync; otherwise 3 min after the start.
     */
    public markReady(): void {
        if (this.ready || this.stopped) {
            return;
        }
        if (this.readyTimer !== undefined) {
            this.host.clock.clearTimeout(this.readyTimer);
            this.readyTimer = undefined;
        }
        const now = this.host.clock.now();
        for (const [key, incident] of [...this.incidents]) {
            if (incident.seen) {
                continue;
            }
            const subject = { apKey: incident.line.apKey, mac: incident.line.mac };
            if (!this.host.known(subject) || this.stale || incident.line.kind === 'apCrash') {
                this.incidents.delete(key);
                continue;
            }
            if (incident.ended !== undefined) {
                continue;
            }
            if (incident.line.kind === 'apUnreachable' || incident.line.kind === 'battery') {
                continue;
            }
            this.resolve(key, this.backOf(incident, now));
        }
        this.ready = true;
        if (!this.messenger) {
            for (const incident of this.incidents.values()) {
                incident.msg = 'no';
                if (incident.ended !== undefined || incident.line.kind === 'apCrash') {
                    this.incidents.delete(incident.key);
                }
            }
        } else if (this.firstRun || this.fingerprintChanged) {
            const open = [...this.incidents.values()].filter(incident => incident.ended === undefined);
            for (const incident of this.incidents.values()) {
                if (incident.ended !== undefined) {
                    this.incidents.delete(incident.key);
                }
            }
            if (open.length > 0) {
                this.summaryPending = true;
                for (const incident of open) {
                    incident.msg = 'no';
                    this.queue.push({ key: incident.key, part: 'open', line: incident.line, battery: false });
                }
                this.armFlush(0);
            }
        } else {
            for (const incident of this.incidents.values()) {
                if (incident.ended === undefined && incident.msg === 'no') {
                    this.enqueueOpen(incident);
                } else if (incident.ended !== undefined && incident.back === 'no' && incident.backLine) {
                    this.schedule({
                        key: incident.key,
                        part: 'back',
                        line: incident.backLine,
                        battery: incident.line.kind === 'battery',
                    });
                }
            }
        }
        this.changed(true);
    }

    /**
     * A battery reading of a tag (each message with a voltage).
     *
     * @param reading - reading
     */
    public noteBattery(reading: BatteryReading): void {
        const state = this.battery.get(reading.mac) ?? {};
        state.mv = reading.mv;
        state.reading = reading;
        this.battery.set(reading.mac, state);
        this.evaluateBattery(reading.mac, state);
    }

    /**
     * A battery change detected by the tag log (restart of the tag with a higher voltage): ends the incident.
     *
     * @param mac - tag MAC
     * @param mv - new voltage in mV
     */
    public batteryChanged(mac: string, mv: number): void {
        const key = `battery:${mac}`;
        const incident = this.incidents.get(key);
        const state = this.battery.get(mac);
        if (state) {
            state.aboveSince = undefined;
            state.lockUntil = undefined;
        }
        if (incident && incident.ended === undefined) {
            this.resolve(key, {
                kind: 'batteryChanged',
                apKey: incident.line.apKey,
                mac,
                alias: incident.line.alias,
                voltage: mv / 1000,
            });
        }
    }

    /**
     * Connection of an AP (`info.online`).
     *
     * @param apKey - AP key
     * @param online - connected
     */
    public noteApOnline(apKey: string, online: boolean): void {
        const watch = this.aps.get(apKey);
        if (!watch || watch.online === online) {
            return;
        }
        const now = this.host.clock.now();
        if (online) {
            watch.online = true;
            watch.onlineSince = now;
        } else {
            const short = watch.onlineSince !== undefined && now - watch.onlineSince < AP_STABLE_MS;
            watch.online = false;
            if (!short || watch.offlineSince === undefined) {
                watch.offlineSince = now;
            }
        }
        this.evaluateAp(apKey, watch, now);
    }

    /** Evaluates the time-based rules (AP time limit, battery end and lock); call once a minute. */
    public tick(): void {
        const now = this.host.clock.now();
        for (const [apKey, watch] of this.aps) {
            this.evaluateAp(apKey, watch, now);
        }
        for (const [mac, state] of this.battery) {
            this.evaluateBattery(mac, state);
        }
        if (dayKey(now) !== this.sentDay && this.sentToday !== 0) {
            this.sentToday = 0;
            this.sentDay = dayKey(now);
            void this.updateInfo();
        }
        if (!this.stopped && now - this.savedAt >= RESAVE_MS) {
            void this.saveNow();
        }
    }

    /**
     * Sends a test message with the given or the stored settings.
     *
     * @param instance - messaging instance
     * @param recipient - recipient
     */
    public async sendTest(instance: string, recipient: string): Promise<NotifyResult> {
        const text = monitorText(this.host.language(), 'test', { instance: this.host.instanceName });
        return this.host.send({ instance, recipient, text, title: 'OpenEPaperLink' });
    }

    private switchOn(kind: IncidentKind): boolean {
        switch (kind) {
            case 'battery':
                return this.settings.battery;
            case 'tagSilent':
                return this.settings.tagSilent;
            default:
                return this.settings.ap;
        }
    }

    private open(line: OpenLine, bell: Flag): void {
        if (!this.switchOn(line.kind)) {
            return;
        }
        if (line.kind === 'apCrash' && !this.messenger) {
            return;
        }
        const key = incidentKey(line);
        const existing = this.incidents.get(key);
        if (existing && existing.ended === undefined) {
            existing.seen = true;
            return;
        }
        if (existing) {
            this.incidents.delete(key);
            this.queue = this.queue.filter(item => item.key !== key);
        }
        const now = this.host.clock.now();
        const incident: Incident = { key, line, since: now, bell, msg: 'no', seen: true };
        this.incidents.set(key, incident);
        if (bell === 'no') {
            if (this.bellOn) {
                this.host.bell(line.kind === 'battery' ? 'tagLowBattery' : 'apUnreachable', this.bellText(line));
            }
            incident.bell = 'yes';
        }
        const historyOf = historyKey(line);
        const history = (this.keyHistory.get(historyOf) ?? []).filter(time => now - time < DAY_MS);
        history.push(now);
        this.keyHistory.set(historyOf, history);
        const locked =
            (line.kind === 'apNoCheckin' || line.kind === 'apRadioDown') &&
            now - (this.lastEnd.get(key) ?? -Infinity) < AP_LOCK_MS;
        if (locked) {
            incident.msg = 'muted';
        } else if (this.ready) {
            this.enqueueOpen(incident);
        }
        this.changed(bell === 'no');
    }

    private enqueueOpen(incident: Incident): void {
        if (!this.messenger) {
            return;
        }
        const history = this.keyHistory.get(historyKey(incident.line)) ?? [];
        if (history.length > MAX_INCIDENTS_PER_KEY) {
            incident.msg = 'muted';
            if (history.length === MAX_INCIDENTS_PER_KEY + 1) {
                this.schedule({
                    key: incident.key,
                    part: 'note',
                    line: {
                        kind: 'frequent',
                        apKey: incident.line.apKey,
                        mac: incident.line.mac,
                        alias: incident.line.alias,
                    },
                    battery: false,
                });
            }
            return;
        }
        this.schedule({
            key: incident.key,
            part: 'open',
            line: incident.line,
            battery: incident.line.kind === 'battery',
        });
    }

    private bellText(line: OpenLine): string {
        const now = this.host.clock.now();
        if (line.kind === 'battery') {
            const label = tagLabel(line.mac, line.alias ?? '');
            return `Tag ${label}: battery low, ${line.voltage.toFixed(2)} V (threshold ${line.threshold.toFixed(2)} V)`;
        }
        if (line.kind === 'apUnreachable') {
            return `AP "${line.apKey}": not reachable since ${shortTimeText(line.sinceMs, now)}`;
        }
        return lineText('en', line, now);
    }

    private backOf(incident: Incident, now: number): MonitorLine | undefined {
        const line = incident.line;
        if (line.kind === 'apCrash') {
            return undefined;
        }
        if (line.kind === 'battery') {
            const mv = this.battery.get(line.mac)?.mv;
            return mv !== undefined
                ? {
                      kind: 'back',
                      of: 'battery',
                      apKey: line.apKey,
                      mac: line.mac,
                      alias: line.alias,
                      durationMs: 0,
                      voltage: mv / 1000,
                  }
                : undefined;
        }
        return {
            kind: 'back',
            of: line.kind,
            apKey: line.apKey,
            mac: line.mac,
            alias: line.alias,
            durationMs: now - startOf(incident),
        };
    }

    private threshold(reading: BatteryReading): number {
        const configured = this.host.lowBatVoltage();
        return reading.steps ? Math.min(configured, STEPS_MAX_THRESHOLD) : configured;
    }

    private evaluateBattery(mac: string, state: BatteryState): void {
        const reading = state.reading;
        if (!reading || !this.host.known({ apKey: reading.apKey, mac })) {
            return;
        }
        const now = this.host.clock.now();
        const threshold = this.threshold(reading);
        const volt = reading.mv / 1000;
        const key = `battery:${mac}`;
        const incident = this.incidents.get(key);
        if (incident && incident.ended === undefined) {
            incident.seen = true;
            if (volt >= threshold + 0.1 - 1e-9) {
                state.aboveSince ??= now;
                if (now - state.aboveSince >= BATTERY_END_MS) {
                    state.aboveSince = undefined;
                    state.lockUntil = now + BATTERY_LOCK_MS;
                    this.resolve(key, {
                        kind: 'back',
                        of: 'battery',
                        apKey: reading.apKey,
                        mac,
                        alias: reading.alias,
                        durationMs: now - incident.since,
                        voltage: volt,
                    });
                }
            } else if (state.aboveSince !== undefined) {
                state.aboveSince = undefined;
                this.changed();
            }
            return;
        }
        if (volt >= threshold || now < (state.lockUntil ?? 0) || !this.host.apNormal(reading.apKey)) {
            return;
        }
        this.open(
            {
                kind: 'battery',
                apKey: reading.apKey,
                mac,
                alias: reading.alias,
                voltage: volt,
                threshold,
                empty: volt <= 2.2 + 1e-9,
                advice: reading.advice,
            },
            'no',
        );
    }

    private evaluateAp(apKey: string, watch: ApWatch, now: number): void {
        const key = `apUnreachable:${apKey}`;
        const incident = this.incidents.get(key);
        const limit = Math.max(this.settings.apOfflineMin * 60_000, this.pollMs > 0 ? 2 * this.pollMs + 60_000 : 0);
        const stable = Math.max(AP_STABLE_MS, this.pollMs);
        if (incident && incident.ended === undefined) {
            incident.seen = true;
            if (watch.online && watch.onlineSince !== undefined && now - watch.onlineSince >= stable) {
                this.resolve(key, { kind: 'back', of: 'apUnreachable', apKey, durationMs: now - startOf(incident) });
            }
            return;
        }
        if (watch.online || watch.offlineSince === undefined || now - watch.offlineSince < limit) {
            return;
        }
        if (now - (this.lastEnd.get(key) ?? -Infinity) < AP_LOCK_MS) {
            return;
        }
        this.open({ kind: 'apUnreachable', apKey, sinceMs: watch.offlineSince }, 'no');
    }

    private schedule(item: Pending): void {
        if (!this.messenger || this.stopped) {
            return;
        }
        this.queue.push(item);
        if (this.flushTimer === undefined) {
            this.armFlush(BUNDLE_MS);
        }
    }

    private armFlush(ms: number): void {
        if (this.stopped) {
            return;
        }
        if (this.flushTimer !== undefined) {
            this.host.clock.clearTimeout(this.flushTimer);
        }
        this.flushTimer = this.host.clock.setTimeout(() => this.flush(), ms);
    }

    private async flush(): Promise<void> {
        this.flushTimer = undefined;
        if (this.stopped || this.queue.length === 0 || !this.messenger) {
            return;
        }
        const now = this.host.clock.now();
        if (dayKey(now) !== this.sentDay) {
            this.sentDay = dayKey(now);
            this.sentToday = 0;
        }
        const held = this.summaryPending
            ? []
            : this.queue.filter(item => item.battery && inNight(this.settings.night, now));
        const due = this.queue.filter(item => !held.includes(item));
        if (due.length === 0) {
            this.armFlush(nightEnd(this.settings.night!, now) - now);
            return;
        }
        if (this.sentToday >= MAX_PER_DAY) {
            this.mark(due, 'muted');
            this.queue = this.queue.filter(item => !due.includes(item));
            this.changed();
            return;
        }
        this.sentTimes = this.sentTimes.filter(time => now - time < HOUR_MS);
        if (this.sentTimes.length >= this.settings.maxPerHour) {
            this.armFlush(this.sentTimes[0] + HOUR_MS - now);
            return;
        }
        const running = await this.host.alive(this.settings.instance).catch(() => false);
        if (this.stopped) {
            return;
        }
        if (!running) {
            this.notRunningSince ??= now;
            if (now - this.notRunningSince >= HOLD_NOT_RUNNING_MS) {
                this.host.log.warn(
                    `Monitoring: ${this.settings.instance} is not running; ${due.length} message line(s) dropped`,
                );
                this.notRunningSince = undefined;
                this.mark(due, 'muted');
                this.queue = this.queue.filter(item => !due.includes(item));
                this.summaryPending = false;
                this.changed();
            } else {
                this.armFlush(ALIVE_RETRY_MS);
            }
            return;
        }
        this.notRunningSince = undefined;
        const sendable = due.filter(item => this.queue.includes(item));
        this.queue = this.queue.filter(item => !sendable.includes(item));
        if (sendable.length === 0) {
            return;
        }
        const text = this.compose(sendable, now);
        this.mark(sendable, 'sending');
        await this.saveNow();
        const result = await this.host.send({
            instance: this.settings.instance,
            recipient: this.settings.recipient,
            text,
            title: 'OpenEPaperLink',
        });
        this.mark(sendable, 'yes');
        this.summaryPending = false;
        this.sentTimes.push(now);
        this.sentToday++;
        this.host.log.info(`Monitoring message to ${this.settings.instance}: ${text.replace(/\n/g, ' / ')}`);
        if (!result.ok && now - this.lastFailureWarn >= HOUR_MS) {
            this.lastFailureWarn = now;
            this.host.log.warn(`Monitoring message not sent by ${this.settings.instance}: ${result.error ?? '?'}`);
        }
        await this.host
            .setInfo('monitorLastMessage', `${shortTimeText(now, now)} ${text}`)
            .catch((error: unknown) => this.host.log.debug(`monitorLastMessage: ${(error as Error).message}`));
        this.changed();
        if (this.queue.length > 0 && !this.stopped) {
            const nextNight = this.queue.every(item => item.battery && inNight(this.settings.night, now));
            this.armFlush(nextNight ? nightEnd(this.settings.night!, now) - now : BUNDLE_MS);
        }
    }

    private compose(items: Pending[], now: number): string {
        const language = this.host.language();
        const label = (apKey: string): string => this.host.apLabel?.(apKey) ?? apKey;
        const lines = items.map(item => lineText(language, { ...item.line, apKey: label(item.line.apKey) }, now));
        const header = this.summaryPending
            ? monitorText(language, 'enabled', { count: lines.length })
            : lines.length > 1
              ? monitorText(language, 'header', { count: lines.length })
              : undefined;
        const tail = this.sentToday + 1 >= MAX_PER_DAY ? [monitorText(language, 'dailyLimit')] : [];
        const filter = this.host.addressFilter();
        const clean = (text: string): string => hideAddresses(text, filter);
        const join = (parts: string[]): string => clean([...(header ? [header] : []), ...parts, ...tail].join('\n'));
        let text = join(lines);
        if (text.length <= NOTIFY_MAX_TEXT) {
            return text;
        }
        for (let keep = lines.length - 1; keep >= 0; keep--) {
            const more = monitorText(language, 'more', {
                count: lines.length - keep,
                instance: this.host.instanceName,
            });
            text = join([...lines.slice(0, keep), more]);
            if (text.length <= NOTIFY_MAX_TEXT) {
                return text;
            }
        }
        return text.slice(0, NOTIFY_MAX_TEXT);
    }

    private mark(items: Pending[], flag: Flag): void {
        for (const item of items) {
            const incident = this.incidents.get(item.key);
            if (!incident) {
                continue;
            }
            if (item.part === 'open') {
                incident.msg = flag;
                if (incident.line.kind === 'apCrash' && (flag === 'yes' || flag === 'muted')) {
                    this.incidents.delete(item.key);
                }
            } else if (item.part === 'back') {
                incident.back = flag;
                if (flag === 'yes' || flag === 'muted') {
                    this.incidents.delete(item.key);
                }
            }
        }
    }

    private fingerprint(): string {
        if (!this.messenger) {
            return 'bell';
        }
        const recipient = createHash('sha256').update(this.settings.recipient).digest('hex');
        return `messenger|${this.settings.instance}|${recipient}`;
    }

    private parse(text: string | undefined): StoredState | undefined {
        if (!text) {
            return undefined;
        }
        try {
            const data = JSON.parse(text) as Partial<StoredState>;
            if (data.version !== FILE_VERSION || !Array.isArray(data.incidents)) {
                return undefined;
            }
            return {
                version: FILE_VERSION,
                savedAt: Number(data.savedAt) || 0,
                fingerprint: String(data.fingerprint ?? ''),
                incidents: data.incidents.filter(
                    (incident): incident is Incident =>
                        typeof incident?.key === 'string' &&
                        typeof incident.line?.kind === 'string' &&
                        typeof incident.line.apKey === 'string' &&
                        Number.isFinite(incident.since),
                ),
                battery: Object.fromEntries(
                    Object.entries((isRecord(data.battery) ? data.battery : {}) as Record<string, unknown>)
                        .filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]))
                        .map(([mac, state]) => [
                            mac,
                            {
                                aboveSince: finiteOrUndefined(state.aboveSince),
                                lockUntil: finiteOrUndefined(state.lockUntil),
                            },
                        ]),
                ),
                keyHistory: Object.fromEntries(
                    Object.entries((isRecord(data.keyHistory) ? data.keyHistory : {}) as Record<string, unknown>)
                        .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
                        .map(([key, times]) => [key, times.filter((time): time is number => Number.isFinite(time))]),
                ),
                sentTimes: Array.isArray(data.sentTimes) ? data.sentTimes.filter(Number.isFinite) : [],
                sentDay: String(data.sentDay ?? ''),
                sentToday: Number(data.sentToday) || 0,
            };
        } catch {
            return undefined;
        }
    }

    private serialize(): string {
        const now = this.host.clock.now();
        const keyHistory = Object.fromEntries(
            [...this.keyHistory]
                .map(([key, times]) => [key, times.filter(time => now - time < DAY_MS)] as const)
                .filter(([, times]) => times.length > 0),
        );
        const battery: StoredState['battery'] = {};
        for (const [mac, state] of this.battery) {
            if (state.aboveSince !== undefined || state.lockUntil !== undefined) {
                battery[mac] = { aboveSince: state.aboveSince, lockUntil: state.lockUntil };
            }
        }
        const data: StoredState = {
            version: FILE_VERSION,
            savedAt: this.host.clock.now(),
            fingerprint: this.fingerprint(),
            incidents: [...this.incidents.values()].map(({ seen: _seen, ...rest }) => rest),
            battery,
            keyHistory,
            sentTimes: this.sentTimes,
            sentDay: this.sentDay,
            sentToday: this.sentToday,
        };
        return JSON.stringify(data);
    }

    private changed(now = false): void {
        void this.updateInfo();
        if (now) {
            void this.saveNow();
            return;
        }
        if (this.saveTimer === undefined && !this.stopped) {
            this.saveTimer = this.host.clock.setTimeout(() => {
                this.saveTimer = undefined;
                return this.saveNow();
            }, SAVE_DELAY_MS);
        }
    }

    private saveNow(): Promise<void> {
        if (this.saveTimer !== undefined) {
            this.host.clock.clearTimeout(this.saveTimer);
            this.saveTimer = undefined;
        }
        const text = this.serialize();
        this.savedAt = this.host.clock.now();
        this.saving = this.saving
            .then(() => this.host.save(text))
            .catch((error: unknown) => {
                const now = this.host.clock.now();
                if (now - this.lastSaveWarn >= HOUR_MS) {
                    this.lastSaveWarn = now;
                    this.host.log.warn(`Monitoring state not saved: ${(error as Error).message}`);
                }
            });
        return this.saving;
    }

    private async updateInfo(): Promise<void> {
        try {
            await this.host.setInfo('monitorOpen', this.openCount());
            await this.host.setInfo('monitorSentToday', this.sentToday);
        } catch (error) {
            this.host.log.debug(`Monitoring states not written: ${(error as Error).message}`);
        }
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteOrUndefined(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

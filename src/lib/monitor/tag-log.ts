import type { Clock } from '../trigger/clock';
import { normalizeTagMac } from '../tags/mac';

/** Wake-up reason of a tag after a power-on (`tag_types.h` WAKEUP_REASON_FIRSTBOOT). */
export const WAKEUP_FIRSTBOOT = 0xfc;
/** Days kept per tag. */
export const MAX_DAYS = 400;
/** Largest file per tag (bytes). */
export const MAX_FILE_BYTES = 64 * 1024;
/** Rise at a restart of the tag that counts as a battery change (mV). */
export const CHANGE_RISE_MV = 100;

/** One finished day of a tag. */
export interface DayRecord {
    /** Local date `YYYY-MM-DD`. */
    d: string;
    /** Reported value at the end of the day (mV), carried over from earlier when no valid value came. */
    mv?: number;
    /** The value changed during the day. */
    ch?: boolean;
    mn?: number;
    mx?: number;
    /** Lowest and highest temperature (°C). */
    tn?: number;
    tx?: number;
    /** Check-ins (local records with a new `lastseen`). */
    n: number;
    /** Median and lowest RSSI (dBm). */
    rm?: number;
    rn?: number;
    /** Median LQI. */
    lm?: number;
    /** The tag restarted (power-on). */
    b?: boolean;
}

/** Running day of a tag (kept in memory and in `today.json`). */
interface RunningDay {
    d: string;
    mv?: number;
    ch?: boolean;
    mn?: number;
    mx?: number;
    tn?: number;
    tx?: number;
    n: number;
    rssi: Record<string, number>;
    lqi: Record<string, number>;
    b?: boolean;
    lastSeen?: number;
    lastMv?: number;
}

/** Stored file of a tag. */
interface TagFile {
    version: number;
    /** Day of the last detected battery change. */
    changed?: string;
    /** Time of the last detected battery change (ms). */
    changedAt?: number;
    /** Time of the last rise of at least 0.1 V without a restart (ms), only shown as "possible change". */
    possibleAt?: number;
    days: DayRecord[];
}

/** A check-in of a tag (local record at its AP). */
export interface TagReading {
    lastseen: number;
    batteryMv: number;
    temperature: number;
    rssi: number;
    lqi: number;
    wakeupReason: number;
}

/** File access of the tag log (paths relative to the data folder of the instance). */
export interface TagLogHost {
    clock: Clock;
    read: (path: string) => Promise<string | undefined>;
    write: (path: string, text: string) => Promise<void>;
    remove: (path: string) => Promise<void>;
    log: { debug: (text: string) => void };
}

const FILE_VERSION = 1;
const TODAY_FILE = 'monitor/today.json';

function dayKey(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function histogramMedian(histogram: Record<string, number>): number | undefined {
    const entries = Object.entries(histogram)
        .map(([value, count]) => [Number(value), count] as const)
        .sort((a, b) => a[0] - b[0]);
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    if (total === 0) {
        return undefined;
    }
    let seen = 0;
    for (const [value, count] of entries) {
        seen += count;
        if (seen * 2 >= total) {
            return value;
        }
    }
    return undefined;
}

function validMac(mac: string): boolean {
    return normalizeTagMac(mac) === mac;
}

function countsOf(value: unknown): Record<string, number> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return {};
    }
    return Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
    );
}

function validMv(mv: number): boolean {
    return Number.isFinite(mv) && mv > 0 && mv !== 1337;
}

/**
 * Path of the file of a tag.
 *
 * @param mac - tag MAC
 */
export function tagFile(mac: string): string {
    return `monitor/tags/${mac}.json`;
}

/**
 * Recording per tag for the battery forecast and the radio check (spec monitoring 5.2): one record per local day,
 * the running days of all tags in one file written hourly, a finished day once after midnight. At most 400 days and
 * 64 KiB per tag; deleted with the tag.
 */
export class TagLog {
    private readonly running = new Map<string, RunningDay>();
    private readonly files = new Map<string, TagFile>();
    private readonly lastSeen = new Map<string, number>();
    private dirty = false;

    /**
     * @param host - file access and clock
     */
    public constructor(private readonly host: TagLogHost) {}

    /** Loads the running days after a restart. */
    public async load(): Promise<void> {
        try {
            const text = await this.host.read(TODAY_FILE);
            const data = text
                ? (JSON.parse(text) as { version?: number; days?: Record<string, RunningDay> })
                : undefined;
            if (data?.version === FILE_VERSION && data.days) {
                for (const [mac, day] of Object.entries(data.days)) {
                    if (validMac(mac) && typeof day?.d === 'string' && typeof day.n === 'number') {
                        this.running.set(mac, { ...day, rssi: countsOf(day.rssi), lqi: countsOf(day.lqi) });
                    }
                }
            }
        } catch (error) {
            this.host.log.debug(`Tag log: running days not readable: ${(error as Error).message}`);
        }
        await this.rollover();
    }

    /**
     * Records a check-in of a tag; only local records with a new `lastseen` count.
     *
     * @param mac - tag MAC
     * @param reading - values of the record
     * @returns the voltage when this check-in shows a battery change (restart with a rise), otherwise undefined
     */
    public async note(mac: string, reading: TagReading): Promise<number | undefined> {
        const now = this.host.clock.now();
        const today = dayKey(now);
        if (!validMac(mac)) {
            return undefined;
        }
        let day = this.running.get(mac);
        let seenBefore = day?.lastSeen;
        if (day && day.d !== today) {
            await this.finish(mac, day);
            day = undefined;
        }
        seenBefore ??= this.lastSeen.get(mac);
        if (seenBefore !== undefined && reading.lastseen <= seenBefore) {
            return undefined;
        }
        this.lastSeen.set(mac, reading.lastseen);
        const file = await this.file(mac);
        const lastMv = day?.lastMv ?? day?.mv ?? file.days[file.days.length - 1]?.mv;
        day ??= { d: today, mv: lastMv, n: 0, rssi: {}, lqi: {}, lastMv };
        this.running.set(mac, day);
        day.lastSeen = reading.lastseen;
        day.n++;
        let changed: number | undefined;
        if (validMv(reading.batteryMv)) {
            const mv = reading.batteryMv;
            if (reading.wakeupReason === WAKEUP_FIRSTBOOT) {
                day.b = true;
                if (lastMv !== undefined && mv - lastMv >= CHANGE_RISE_MV) {
                    changed = mv;
                    file.changed = today;
                    file.changedAt = now;
                    file.possibleAt = undefined;
                    await this.writeFile(mac, file);
                }
            } else if (lastMv !== undefined && mv - lastMv >= CHANGE_RISE_MV) {
                const writtenToday = file.possibleAt !== undefined && dayKey(file.possibleAt) === today;
                file.possibleAt = now;
                if (!writtenToday) {
                    await this.writeFile(mac, file);
                }
            }
            if (day.mv !== mv) {
                day.ch = day.ch || day.mv !== undefined;
                day.mv = mv;
            }
            day.lastMv = mv;
            day.mn = Math.min(day.mn ?? mv, mv);
            day.mx = Math.max(day.mx ?? mv, mv);
        }
        if (Number.isFinite(reading.temperature)) {
            day.tn = Math.min(day.tn ?? reading.temperature, reading.temperature);
            day.tx = Math.max(day.tx ?? reading.temperature, reading.temperature);
        }
        if (Number.isFinite(reading.rssi) && reading.rssi !== 0 && reading.rssi !== 100) {
            const key = String(Math.round(reading.rssi));
            day.rssi[key] = (day.rssi[key] ?? 0) + 1;
        }
        if (Number.isFinite(reading.lqi) && reading.lqi > 0) {
            const key = String(Math.round(reading.lqi));
            day.lqi[key] = (day.lqi[key] ?? 0) + 1;
        }
        this.dirty = true;
        return changed;
    }

    /**
     * Days of a tag since its last battery change, the running day last.
     *
     * @param mac - tag MAC
     */
    public async days(mac: string): Promise<DayRecord[]> {
        const file = await this.file(mac);
        const running = this.running.get(mac);
        const days = running ? [...file.days.filter(day => day.d !== running.d), this.record(running)] : [...file.days];
        return file.changed ? days.filter(day => day.d >= file.changed!) : days;
    }

    /**
     * All days of a tag, also those before the last battery change (radio check).
     *
     * @param mac - tag MAC
     */
    public async allDays(mac: string): Promise<DayRecord[]> {
        const file = await this.file(mac);
        const running = this.running.get(mac);
        return running ? [...file.days.filter(day => day.d !== running.d), this.record(running)] : [...file.days];
    }

    /**
     * Time of the last detected battery change.
     *
     * @param mac - tag MAC
     */
    public async changedAt(mac: string): Promise<number | undefined> {
        return (await this.file(mac)).changedAt;
    }

    /**
     * Time of the last rise of at least 0.1 V without a restart after the last detected change.
     *
     * @param mac - tag MAC
     */
    public async possibleChangeAt(mac: string): Promise<number | undefined> {
        return (await this.file(mac)).possibleAt;
    }

    /** Writes the running days when they changed (hourly and on unload). */
    public async saveToday(): Promise<void> {
        if (!this.dirty) {
            return;
        }
        this.dirty = false;
        await this.host.write(
            TODAY_FILE,
            JSON.stringify({ version: FILE_VERSION, days: Object.fromEntries(this.running) }),
        );
    }

    /** Appends finished days to the files of the tags (after midnight and at the start). */
    public async rollover(): Promise<void> {
        const today = dayKey(this.host.clock.now());
        for (const [mac, day] of [...this.running]) {
            if (day.d !== today) {
                await this.finish(mac, day);
            }
        }
        await this.saveToday();
    }

    /**
     * Deletes the recording of a tag (with the tag).
     *
     * @param mac - tag MAC
     */
    public async forget(mac: string): Promise<void> {
        this.running.delete(mac);
        this.files.delete(mac);
        this.lastSeen.delete(mac);
        this.dirty = true;
        if (validMac(mac)) {
            await this.host.remove(tagFile(mac)).catch(() => undefined);
        }
        await this.saveToday();
    }

    private record(day: RunningDay): DayRecord {
        const rssi = Object.keys(day.rssi).map(Number);
        const record: DayRecord = { d: day.d, n: day.n };
        const set = <K extends keyof DayRecord>(key: K, value: DayRecord[K] | undefined): void => {
            if (value !== undefined) {
                record[key] = value;
            }
        };
        set('mv', day.mv);
        set('ch', day.ch || undefined);
        set('mn', day.mn);
        set('mx', day.mx);
        set('tn', day.tn);
        set('tx', day.tx);
        set('rm', histogramMedian(day.rssi));
        set('rn', rssi.length > 0 ? Math.min(...rssi) : undefined);
        set('lm', histogramMedian(day.lqi));
        set('b', day.b || undefined);
        return record;
    }

    private async finish(mac: string, day: RunningDay): Promise<void> {
        const file = await this.file(mac);
        file.days = [...file.days.filter(record => record.d !== day.d), this.record(day)].sort((a, b) =>
            a.d.localeCompare(b.d),
        );
        this.running.delete(mac);
        this.dirty = true;
        await this.writeFile(mac, file);
    }

    private async writeFile(mac: string, file: TagFile): Promise<void> {
        file.days = file.days.slice(-MAX_DAYS);
        let text = JSON.stringify(file);
        while (Buffer.byteLength(text) > MAX_FILE_BYTES && file.days.length > 0) {
            file.days = file.days.slice(Math.max(1, Math.ceil(file.days.length / 20)));
            text = JSON.stringify(file);
        }
        await this.host.write(tagFile(mac), text);
    }

    private async file(mac: string): Promise<TagFile> {
        const cached = this.files.get(mac);
        if (cached) {
            return cached;
        }
        let file: TagFile = { version: FILE_VERSION, days: [] };
        try {
            const text = await this.host.read(tagFile(mac));
            const data = text ? (JSON.parse(text) as Partial<TagFile>) : undefined;
            if (data?.version === FILE_VERSION && Array.isArray(data.days)) {
                file = {
                    version: FILE_VERSION,
                    changed: typeof data.changed === 'string' ? data.changed : undefined,
                    changedAt: typeof data.changedAt === 'number' ? data.changedAt : undefined,
                    possibleAt: typeof data.possibleAt === 'number' ? data.possibleAt : undefined,
                    days: data.days.filter(day => typeof day?.d === 'string'),
                };
            }
        } catch (error) {
            this.host.log.debug(`Tag log of ${mac} not readable: ${(error as Error).message}`);
        }
        this.files.set(mac, file);
        return file;
    }
}

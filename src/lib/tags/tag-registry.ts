import {
    CONTENT_MODE_AP_INFO,
    HW_TYPE_AP_DISPLAY,
    NEVER_TIMESTAMP,
    isDrawingContentMode,
    type TagRecord,
} from '../ap/types';

export interface MergedTag {
    mac: string;
    isApDisplay: boolean;
    displayOf: string | undefined;
    alias: string;
    linkAp: string | undefined;
    drawingAp: string | undefined;
    /** All APs with a drawing content mode; more than one when a "takes control" message between the APs was lost. */
    drawingAps: string[];
    measurement: TagRecord;
    settings: TagRecord;
    entries: Map<string, TagRecord>;
}

/**
 * Merges the tag records of all access points: one entry per MAC, measurements from the AP the tag talks to,
 * settings from the AP that draws it. The own displays of the APs are recognised by their hardware type on any AP.
 */
export class TagRegistry {
    private readonly entries = new Map<string, Map<string, TagRecord>>();
    private readonly received = new Map<string, number>();
    private readonly lastKnown = new Map<string, number>();

    /**
     * @param apOrder - AP keys in configuration order, used as tie breaker
     */
    public constructor(private apOrder: string[] = []) {}

    /**
     * Sets the AP keys in configuration order.
     *
     * @param apOrder - AP keys
     */
    public setApOrder(apOrder: string[]): void {
        this.apOrder = apOrder;
    }

    /**
     * Stores the record of one AP and returns the merged tag.
     *
     * @param apKey - AP that reported the record
     * @param record - tag record from `/get_db` or WebSocket
     * @param now - time in ms
     */
    public update(apKey: string, record: TagRecord, now = Date.now()): MergedTag {
        const mac = record.mac.toUpperCase();
        let perAp = this.entries.get(mac);
        if (!perAp) {
            perAp = new Map();
            this.entries.set(mac, perAp);
        }
        perAp.set(apKey, { ...record, mac });
        this.received.set(`${mac}|${apKey}`, now);
        this.lastKnown.set(mac, now);
        return this.get(mac)!;
    }

    /**
     * Replaces all records of one AP after a full read; MACs the AP no longer reports are dropped for this AP.
     *
     * @param apKey - AP key
     * @param records - complete list of the AP
     * @param now - time in ms
     */
    public replaceAll(apKey: string, records: TagRecord[], now = Date.now()): string[] {
        const reported = new Set(records.map(record => record.mac.toUpperCase()));
        const affected = new Set<string>(reported);
        for (const [mac, perAp] of this.entries) {
            if (perAp.has(apKey) && !reported.has(mac)) {
                perAp.delete(apKey);
                affected.add(mac);
            }
        }
        for (const record of records) {
            this.update(apKey, record, now);
        }
        return [...affected];
    }

    /**
     * Returns the merged view of one MAC, or undefined if no AP ever reported it.
     *
     * @param mac - tag MAC
     */
    public get(mac: string): MergedTag | undefined {
        const key = mac.toUpperCase();
        const perAp = this.entries.get(key);
        if (!perAp || perAp.size === 0) {
            return undefined;
        }
        const aps = this.sortedAps(perAp);
        const isApDisplay = aps.some(ap => perAp.get(ap)!.hwType === HW_TYPE_AP_DISPLAY);
        const local = aps.filter(ap => perAp.get(ap)!.isexternal === false);
        const linkAp = local.sort((a, b) => perAp.get(b)!.lastseen - perAp.get(a)!.lastseen)[0];
        const drawing = aps
            .filter(ap => isDrawingContentMode(perAp.get(ap)!.contentMode))
            .sort((a, b) => (this.received.get(`${key}|${b}`) ?? 0) - (this.received.get(`${key}|${a}`) ?? 0));
        const drawingAp = linkAp && drawing.length > 1 && drawing.includes(linkAp) ? linkAp : drawing[0];
        const measurementAp = linkAp ?? this.freshestAp(perAp, aps);
        const settingsAp = drawingAp ?? linkAp ?? measurementAp;
        const settings = perAp.get(settingsAp)!;
        const alias =
            settings.alias ||
            aps.map(ap => perAp.get(ap)!.alias).find(value => typeof value === 'string' && value.length > 0) ||
            '';
        let displayOf: string | undefined;
        if (isApDisplay) {
            displayOf = aps.find(ap => perAp.get(ap)!.contentMode === CONTENT_MODE_AP_INFO) ?? linkAp ?? measurementAp;
        }
        return {
            mac: key,
            isApDisplay,
            displayOf,
            alias,
            linkAp,
            drawingAp,
            drawingAps: drawing,
            measurement: perAp.get(measurementAp)!,
            settings,
            entries: perAp,
        };
    }

    /** All merged entries, tags and AP displays. */
    public all(): MergedTag[] {
        return [...this.entries.keys()].map(mac => this.get(mac)).filter((tag): tag is MergedTag => !!tag);
    }

    /** All tags without the own displays of the APs. */
    public tags(): MergedTag[] {
        return this.all().filter(tag => !tag.isApDisplay);
    }

    /** The own displays of the APs. */
    public displays(): MergedTag[] {
        return this.all().filter(tag => tag.isApDisplay);
    }

    /**
     * Time (ms) when any AP last reported the MAC.
     *
     * @param mac - tag MAC
     */
    public lastKnownAt(mac: string): number | undefined {
        return this.lastKnown.get(mac.toUpperCase());
    }

    private sortedAps(perAp: Map<string, TagRecord>): string[] {
        const order = (ap: string): number => {
            const index = this.apOrder.indexOf(ap);
            return index === -1 ? Number.MAX_SAFE_INTEGER : index;
        };
        return [...perAp.keys()].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    }

    private freshestAp(perAp: Map<string, TagRecord>, aps: string[]): string {
        return [...aps].sort((a, b) => perAp.get(b)!.lastseen - perAp.get(a)!.lastseen)[0];
    }
}

export interface Availability {
    available: boolean;
    lastSeen: number | undefined;
    nextCheckin: number | undefined;
}

/**
 * Decides whether a tag is reachable: its check-in is not overdue by more than the grace period.
 *
 * @param tag - merged tag
 * @param nowSec - current time in seconds
 * @param graceSec - allowed delay in seconds
 */
export function availability(tag: MergedTag, nowSec: number, graceSec: number): Availability {
    let lastSeen = 0;
    for (const record of tag.entries.values()) {
        if (validTime(record.lastseen) && record.lastseen > lastSeen) {
            lastSeen = record.lastseen;
        }
    }
    const next = tag.measurement.nextcheckin;
    const nextCheckin = validTime(next) ? next : undefined;
    const due = nextCheckin ?? (lastSeen > 0 ? lastSeen : undefined);
    return {
        available: due !== undefined && nowSec <= due + graceSec,
        lastSeen: lastSeen > 0 ? lastSeen : undefined,
        nextCheckin,
    };
}

/**
 * Battery level in percent from the voltage, linear between 2.2 V and 3.0 V (assumption until per battery type
 * curves exist). Returns undefined for unknown values (0 and 1337 mV).
 *
 * @param batteryMv - battery voltage in mV
 */
export function batteryPercent(batteryMv: number | undefined): number | undefined {
    if (!batteryMv || batteryMv === 1337) {
        return undefined;
    }
    const percent = Math.round(((batteryMv - 2200) / 800) * 100);
    return Math.max(0, Math.min(100, percent));
}

/**
 * Converts a firmware timestamp (seconds) to milliseconds, undefined for "never".
 *
 * @param value - Unix seconds from the AP
 */
export function toMs(value: number | undefined): number | undefined {
    return validTime(value) ? value! * 1000 : undefined;
}

function validTime(value: number | undefined): boolean {
    return typeof value === 'number' && value > 0 && value !== NEVER_TIMESTAMP;
}

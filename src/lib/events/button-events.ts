import type { TagRecord } from '../ap/types';
import type { MergedTag } from '../tags/tag-registry';

/** A pressed button or a phone held to the tag. */
export interface TagPress {
    mac: string;
    kind: 'button' | 'nfc';
    /** Button number from 1, only with `kind` "button". */
    button?: number;
    /** Time of the press in ms, never in the future. */
    at: number;
    /** Value of `events.buttonCount` after this press. */
    count: number;
    /** Found older than 5 min in a full list of the AP: count it, but do not switch anything any more. */
    late: boolean;
}

/** Called for each press, one after the other per tag. */
export type PressListener = (press: TagPress) => Promise<void> | void;

/** What the events need from the adapter. */
export interface EventHost {
    log: Pick<ioBroker.Logger, 'warn' | 'debug'>;
    /** Value of an own state. */
    getState(id: string): Promise<ioBroker.StateValue | undefined>;
    /** Writes an own state with `ack`. */
    setState(id: string, value: ioBroker.StateValue): Promise<void>;
    /** Creates the given states (`events.<name>`) of a tag when they do not exist yet. */
    ensureStates(mac: string, ids: string[]): Promise<void>;
    /** False while there is no connection to the AP: what it reported last may be outdated. */
    connected(apKey: string): boolean;
}

/** Wake-up reasons of the tag firmware that stand for an event: NFC, button 1 to 10. */
const REASON_NFC = 3;
const REASON_LAST_BUTTON = 13;
/** Buttons 3 to 10 are only reported once; short check-ins keep the reason at the AP for about 5 min. */
const REASON_LAST_REPEATED = 5;
const REPEAT_MIN_MS = 1_000;
const REPEAT_MAX_MS = 15_000;
/** A reason that stands at the other AP for longer was written back by the exchange between the APs. */
const COPIED_BACK_MS = 2_000;
const RESTART_TOLERANCE_MS = 5_000;
const RESTART_STANDING_MS = 6 * 60_000;
const LATE_MS = 5 * 60_000;

interface ApView {
    reason: number;
    /** When the reason appeared at this AP (receive time). */
    since: number;
    lastseen: number;
}

interface Counted {
    receivedAt: number;
    ap: string;
    lastseen: number;
}

interface TagView {
    aps: Map<string, ApView>;
    counted?: Counted;
}

interface Report {
    mac: string;
    apKey: string;
    reason: number;
    lastseen: number;
    receivedAt: number;
    sync: boolean;
}

/**
 * Number of the button behind a wake-up reason, `undefined` for NFC and all other reasons.
 *
 * @param reason - `wakeupReason` of the tag record
 */
export function buttonOf(reason: number): number | undefined {
    return reason > REASON_NFC && reason <= REASON_LAST_BUTTON ? reason - REASON_NFC : undefined;
}

function isEvent(reason: number): boolean {
    return reason >= REASON_NFC && reason <= REASON_LAST_BUTTON;
}

/**
 * Finds button presses in the tag reports of the APs and writes them to `tags.<MAC>.events`.
 *
 * The firmware only reports the last wake-up reason: both APs report the same check-in, an AP reports it twice, the
 * exchange between the APs writes old reasons back, and short check-ins refresh `lastseen` without a new press. Each
 * press is counted once, at the AP the tag is connected to: when the reason changes, or for NFC, button 1 and button 2
 * also when it is reported again 1 to 15 s later.
 */
export class ButtonEvents {
    private readonly tags = new Map<string, TagView>();
    private readonly listeners = new Set<PressListener>();
    private readonly writing = new Map<string, Promise<void>>();
    private readonly telling = new Map<string, Promise<void>>();

    /**
     * @param host - adapter
     * @param now - clock
     */
    public constructor(
        private readonly host: EventHost,
        private readonly now: () => number = Date.now,
    ) {}

    /**
     * Registers a listener. Listeners run in the order of registration, a failing one does not stop the others.
     *
     * @param listener - called for each press
     * @returns removes the listener
     */
    public onPress(listener: PressListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Takes a tag report of an AP, after the registry stored it.
     *
     * @param apKey - reporting AP
     * @param record - reported record
     * @param merged - merged tag
     * @param sync - the record comes from a full list (after a start or a connection gap), not from a live message
     */
    public note(apKey: string, record: TagRecord, merged: MergedTag, sync = false): Promise<void> {
        const mac = merged.mac;
        const tag = this.view(mac);
        const report: Report = {
            mac,
            apKey,
            reason: Number(record.wakeupReason ?? 0),
            lastseen: Number(record.lastseen ?? 0) * 1000,
            receivedAt: this.now(),
            sync,
        };
        const before = tag.aps.get(apKey);
        const changed = before?.reason !== report.reason;
        tag.aps.set(apKey, {
            reason: report.reason,
            since: changed || !before ? report.receivedAt : before.since,
            lastseen: report.lastseen,
        });
        const counts = merged.linkAp ? merged.linkAp === apKey : merged.entries.get(apKey) === merged.measurement;
        if (merged.isApDisplay || !counts || !isEvent(report.reason)) {
            return Promise.resolve();
        }
        if (!before) {
            return this.queue(this.writing, mac, () => this.afterStart(tag, report));
        }
        if (changed ? this.copiedBack(tag, report) : !this.repeated(tag, report, before)) {
            return Promise.resolve();
        }
        return this.count(tag, report);
    }

    /**
     * Forgets a removed tag.
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        this.tags.delete(mac.toUpperCase());
    }

    private view(mac: string): TagView {
        let tag = this.tags.get(mac);
        if (!tag) {
            tag = { aps: new Map() };
            this.tags.set(mac, tag);
        }
        return tag;
    }

    private copiedBack(tag: TagView, report: Report): boolean {
        return [...tag.aps].some(
            ([key, other]) =>
                key !== report.apKey &&
                this.host.connected(key) &&
                other.reason === report.reason &&
                report.receivedAt - other.since > COPIED_BACK_MS,
        );
    }

    private repeated(tag: TagView, report: Report, before: ApView): boolean {
        const last = tag.counted;
        if (report.reason > REASON_LAST_REPEATED || !last || report.lastseen === before.lastseen) {
            return false;
        }
        if (report.sync && last.ap !== report.apKey) {
            return false;
        }
        const passed = report.sync ? report.lastseen - last.lastseen : report.receivedAt - last.receivedAt;
        return passed >= REPEAT_MIN_MS && passed <= REPEAT_MAX_MS;
    }

    private async afterStart(tag: TagView, report: Report): Promise<void> {
        const stored = Number((await this.host.getState(`tags.${report.mac}.events.${stateOf(report.reason)}`)) ?? 0);
        const tolerance = report.reason > REASON_LAST_REPEATED ? RESTART_STANDING_MS : RESTART_TOLERANCE_MS;
        const known = stored > 0 && stored <= this.now() + RESTART_TOLERANCE_MS;
        if (known && report.lastseen <= stored + tolerance) {
            return;
        }
        this.remember(tag, report);
        await this.write(report);
    }

    private count(tag: TagView, report: Report): Promise<void> {
        this.remember(tag, report);
        return this.queue(this.writing, report.mac, () => this.write(report));
    }

    private remember(tag: TagView, report: Report): void {
        tag.counted = { receivedAt: report.receivedAt, ap: report.apKey, lastseen: report.lastseen };
    }

    private async write(report: Report): Promise<void> {
        const { mac, reason } = report;
        const button = buttonOf(reason);
        const at = report.sync ? Math.min(report.lastseen, report.receivedAt) : report.receivedAt;
        const base = `tags.${mac}.events`;
        await this.host.ensureStates(mac, [
            `events.${stateOf(reason)}`,
            ...(button ? ['events.lastButton', 'events.buttonCount'] : []),
        ]);
        const before = Number((await this.host.getState(`${base}.buttonCount`)) ?? 0) || 0;
        await this.host.setState(`${base}.${stateOf(reason)}`, at);
        if (button) {
            await this.host.setState(`${base}.lastButton`, button);
            await this.host.setState(`${base}.buttonCount`, before + 1);
        }
        this.host.log.debug(`Tag ${mac}: ${button ? `button ${button}` : 'NFC'} at ${new Date(at).toISOString()}`);
        const press: TagPress = {
            mac,
            kind: button ? 'button' : 'nfc',
            at,
            count: button ? before + 1 : before,
            late: report.sync && report.receivedAt - at > LATE_MS,
        };
        if (button) {
            press.button = button;
        }
        void this.queue(this.telling, mac, () => this.tell(press));
    }

    private async tell(press: TagPress): Promise<void> {
        for (const listener of [...this.listeners]) {
            try {
                await listener(press);
            } catch (error) {
                this.host.log.warn(`Tag ${press.mac}: action after a press failed: ${(error as Error).message}`);
            }
        }
    }

    private queue(chains: Map<string, Promise<void>>, mac: string, task: () => Promise<void>): Promise<void> {
        const run = (chains.get(mac) ?? Promise.resolve()).then(task);
        const settled = run.catch(error => {
            this.host.log.warn(`Tag ${mac}: event not written: ${(error as Error).message}`);
        });
        chains.set(mac, settled);
        void settled.then(() => {
            if (chains.get(mac) === settled) {
                chains.delete(mac);
            }
        });
        return settled;
    }
}

function stateOf(reason: number): string {
    const button = buttonOf(reason);
    return button ? `button${button}` : 'nfc';
}

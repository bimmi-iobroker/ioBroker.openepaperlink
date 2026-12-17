import { addConditionStateIds, evaluateCondition } from '../../../packages/render/src/conditions';
import type { StateSnapshot } from '../../../packages/render/src/model';
import type { Clock } from '../trigger/clock';
import type { TagPress } from '../events/button-events';
import { LED_STOP } from './led-pattern';
import { ledRun, type LedRuleConfig } from './led-rule-config';

/** Firmware version of the M3 tags from which a pattern plays on across check-ins and ends with a button press. */
export const M3_LASTING_VERSION = 44;
/** M3 types the firmware with that behaviour exists for (nRF52811); the other types have a chip of another kind. */
const M3_TYPES = new Set([
    0x28, 0x29, 0x2a, 0x2e, 0x2f, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x3c, 0x40, 0x41, 0x42, 0x43, 0x45,
    0x46, 0x47, 0x93,
]);

const TICK_MS = 60_000;
const LONG_RUN_MS = 10 * 60_000;
const SHORT_RUN_MS = 2 * 60_000;
/** A pattern is renewed at least this long before its end: the tag takes the new one with its next check-in. */
const MIN_LEAD_MS = 2 * 60_000;

/**
 * True when a tag plays a pattern to its end across check-ins and stops it by itself after a button press. Every other
 * tag gets short patterns and a stop command.
 *
 * @param hwType - hardware type
 * @param version - firmware version of the tag
 */
export function playsOn(hwType: number, version: number | undefined): boolean {
    return M3_TYPES.has(hwType) && (version ?? 0) >= M3_LASTING_VERSION;
}

/** What the LED rules need from the adapter (own state ids are relative to the namespace). */
export interface LedRuleHost {
    log: Pick<ioBroker.Logger, 'debug' | 'info' | 'warn'>;
    getForeignState(id: string): Promise<StateSnapshot | undefined>;
    subscribe(id: string): Promise<void>;
    unsubscribe(id: string): Promise<void>;
    getState(id: string): Promise<{ val: unknown; ts: number; lc: number } | undefined>;
    /** Writes an own state with `ack`. */
    setState(id: string, value: ioBroker.StateValue): Promise<void>;
    /** Gives a pattern to the tag. */
    flash(mac: string, hex: string): Promise<{ ok: boolean; error?: string }>;
    /** A pattern waits or was not taken by the tag yet. */
    flashOpen(mac: string): boolean;
    /** The tag is in its quiet time. */
    quiet(mac: string): Promise<boolean>;
    /** The rule may act for this tag (send guard, development mode). */
    allowed(mac: string): boolean;
    /** Hardware and time between two check-ins in ms, as far as known. */
    tag(mac: string): { hwType: number; version?: number; checkinMs?: number } | undefined;
}

interface Run {
    hex: string;
    lastsMs: number;
    /** End of the pattern the tag plays, unset until it took one. */
    until?: number;
    /** A pattern was given to the tag and not taken yet. */
    asked: boolean;
}

interface RuleEntry {
    rule: LedRuleConfig;
    ids: string[];
    /** The user pressed a button: no flashing until the condition was false once. */
    seen: boolean;
    active: boolean;
    /** Since when the condition holds, unset while it does not. */
    since?: number;
    run?: Run;
    day: string;
    flashedMs: number;
    countedAt: number;
    limitNoted?: string;
    missingNoted: boolean;
    work: Promise<void>;
}

/**
 * Lets the LED of a tag flash while a condition holds. Each pattern lasts about ten minutes (two on tags that do not play
 * on) and is renewed, so the flashing ends by itself when the adapter stops. A button press means "seen". The rule never
 * draws an image and does not count to the sends.
 */
export class LedRules {
    private readonly entries = new Map<string, RuleEntry>();
    private readonly values = new Map<string, StateSnapshot | undefined>();
    private timer: unknown;
    private stopped = false;

    /**
     * @param host - adapter
     * @param clock - time source and timers
     */
    public constructor(
        private readonly host: LedRuleHost,
        private readonly clock: Clock,
    ) {}

    /**
     * Rule of a tag.
     *
     * @param mac - tag MAC
     */
    public ruleOf(mac: string): LedRuleConfig | undefined {
        return this.entries.get(mac)?.rule;
    }

    /**
     * Sets, changes or removes the rule of a tag.
     *
     * @param mac - tag MAC
     * @param rule - rule, `undefined` removes it
     * @param restored - read after a start of the adapter: what the user saw and the minutes of today stay
     */
    public async configure(mac: string, rule: LedRuleConfig | undefined, restored = false): Promise<void> {
        const old = this.entries.get(mac);
        if (old) {
            await this.serial(old, () => this.release(mac, old, !rule));
        }
        if (!rule || this.stopped) {
            return;
        }
        const ids = new Set<string>();
        addConditionStateIds(rule.when, ids);
        const now = this.clock.now();
        const entry: RuleEntry = {
            rule,
            ids: [...ids],
            seen: false,
            active: false,
            day: dayKey(now),
            flashedMs: 0,
            countedAt: now,
            missingNoted: false,
            work: Promise.resolve(),
        };
        this.entries.set(mac, entry);
        await this.serial(entry, async () => {
            for (const id of entry.ids) {
                await this.host.subscribe(id);
                this.values.set(id, await this.host.getForeignState(id));
            }
            await this.restore(mac, entry, restored);
            await this.update(mac, entry);
        });
        this.timer ??= this.clock.setTimeout(() => this.tick(), TICK_MS);
    }

    /** Ends every rule; patterns that still play end by themselves. */
    public stop(): void {
        this.stopped = true;
        this.clock.clearTimeout(this.timer);
        this.timer = undefined;
        this.entries.clear();
    }

    /**
     * Forgets a removed tag.
     *
     * @param mac - tag MAC
     */
    public async forget(mac: string): Promise<void> {
        const entry = this.entries.get(mac);
        if (entry) {
            await this.serial(entry, () => this.release(mac, entry, false));
        }
    }

    /**
     * State change of any state.
     *
     * @param id - state id
     * @param state - new state, empty when it was deleted
     */
    public async onStateChange(id: string, state: StateSnapshot | null | undefined): Promise<void> {
        if (!this.values.has(id)) {
            return;
        }
        this.values.set(id, state ?? undefined);
        await Promise.all(
            [...this.entries]
                .filter(([, entry]) => entry.ids.includes(id))
                .map(([mac, entry]) =>
                    this.serial(entry, async () => {
                        await this.update(mac, entry);
                        if (entry.seen) {
                            await this.host.setState(`tags.${mac}.status.ledActive`, false);
                        }
                    }),
                ),
        );
    }

    /**
     * A button press means "seen": the LED stops until the condition was false once. A press from before the condition
     * held, found late, does not count.
     *
     * @param press - press
     */
    public async onPress(press: TagPress): Promise<void> {
        const entry = this.entries.get(press.mac);
        if (!entry || press.kind !== 'button') {
            return;
        }
        await this.serial(entry, async () => {
            if (!entry.active || press.at < (entry.since ?? 0)) {
                return;
            }
            entry.seen = true;
            this.count(entry);
            const tag = this.host.tag(press.mac);
            if (tag && playsOn(tag.hwType, tag.version) && !this.host.flashOpen(press.mac)) {
                entry.run = undefined;
            }
            await this.update(press.mac, entry);
        });
    }

    /**
     * The tag took a pattern; its time starts now.
     *
     * @param mac - tag MAC
     * @param hex - pattern
     */
    public onTaken(mac: string, hex: string): void {
        const entry = this.entries.get(mac);
        if (entry?.run?.hex === hex) {
            this.count(entry);
            entry.run.until = this.clock.now() + entry.run.lastsMs;
            entry.run.asked = false;
        }
    }

    private async tick(): Promise<void> {
        this.timer = undefined;
        await Promise.all([...this.entries].map(([mac, entry]) => this.serial(entry, () => this.update(mac, entry))));
        if (!this.stopped && this.entries.size > 0) {
            this.timer = this.clock.setTimeout(() => this.tick(), TICK_MS);
        }
    }

    private serial(entry: RuleEntry, work: () => Promise<void>): Promise<void> {
        entry.work = entry.work.then(work).catch((error: Error) => this.host.log.warn(`LED rule: ${error.message}`));
        return entry.work;
    }

    private async release(mac: string, entry: RuleEntry, removed: boolean): Promise<void> {
        if (this.entries.get(mac) !== entry) {
            return;
        }
        this.entries.delete(mac);
        for (const id of entry.ids) {
            if (![...this.entries.values()].some(other => other.ids.includes(id))) {
                this.values.delete(id);
            }
            await this.host.unsubscribe(id);
        }
        if (removed) {
            await this.end(mac, entry);
            await this.host.setState(`tags.${mac}.status.ledActive`, false);
        }
    }

    private async restore(mac: string, entry: RuleEntry, restored: boolean): Promise<void> {
        const minutes = await this.host.getState(`tags.${mac}.status.ledMinutesToday`);
        if (typeof minutes?.val === 'number' && dayKey(minutes.ts) === entry.day) {
            entry.flashedMs = minutes.val * 60_000;
        }
        const active = await this.host.getState(`tags.${mac}.status.ledActive`);
        if (!active) {
            return;
        }
        entry.active = active.val === true;
        if (restored) {
            entry.since = entry.active
                ? active.lc
                : Math.max(...entry.ids.map(id => this.values.get(id)?.lc ?? this.clock.now()));
        }
        if (entry.active) {
            entry.run = { hex: '', lastsMs: 0, until: this.clock.now() + MIN_LEAD_MS, asked: false };
        } else if (restored) {
            entry.seen =
                this.holds(entry, active.ts) &&
                entry.ids.every(id => (this.values.get(id)?.lc ?? Infinity) <= active.ts);
        }
    }

    private holds(entry: RuleEntry, now: number): boolean {
        const states = Object.fromEntries(entry.ids.map(id => [id, this.values.get(id)]));
        return (
            entry.ids.every(id => states[id]?.val !== undefined && states[id]?.val !== null) &&
            evaluateCondition(entry.rule.when, { states, now })
        );
    }

    private async update(mac: string, entry: RuleEntry): Promise<void> {
        if (this.stopped || this.entries.get(mac) !== entry) {
            return;
        }
        const now = this.clock.now();
        this.count(entry);
        if (entry.day !== dayKey(now)) {
            entry.day = dayKey(now);
            entry.flashedMs = 0;
        }
        this.noteMissing(mac, entry);
        const holds = this.holds(entry, now);
        entry.seen = entry.seen && holds;
        entry.since = holds ? (entry.since ?? now) : undefined;
        const active = holds && !entry.seen;
        if (active !== entry.active || (await this.host.getState(`tags.${mac}.status.ledActive`)) === undefined) {
            entry.active = active;
            await this.host.setState(`tags.${mac}.status.ledActive`, active);
        }
        const limit = entry.rule.maxMinutesPerDay * 60_000;
        if (active && entry.flashedMs >= limit && entry.limitNoted !== entry.day) {
            entry.limitNoted = entry.day;
            this.host.log.info(
                `Tag ${mac}: LED rule stopped for today after ${entry.rule.maxMinutesPerDay} minutes of flashing`,
            );
        }
        if (
            active &&
            entry.flashedMs < limit &&
            this.host.allowed(mac) &&
            !(entry.rule.quiet && (await this.host.quiet(mac)))
        ) {
            await this.keepFlashing(mac, entry);
        } else {
            await this.end(mac, entry);
        }
        await this.writeMinutes(mac, entry);
    }

    private async keepFlashing(mac: string, entry: RuleEntry): Promise<void> {
        const now = this.clock.now();
        const tag = this.host.tag(mac);
        if (!tag) {
            return;
        }
        if (entry.run?.asked) {
            if (this.host.flashOpen(mac)) {
                return;
            }
            entry.run.asked = false;
        }
        const lasting = playsOn(tag.hwType, tag.version);
        const lead = lasting ? Math.min(LONG_RUN_MS / 2, Math.max(MIN_LEAD_MS, 2 * (tag.checkinMs ?? 0))) : 0;
        if (entry.run?.until !== undefined && now < entry.run.until - lead) {
            return;
        }
        const run = ledRun(entry.rule, lasting ? LONG_RUN_MS : SHORT_RUN_MS, lasting ? 0 : 1);
        entry.run = { ...run, until: entry.run?.until, asked: true };
        const answer = await this.host.flash(mac, run.hex);
        if (!answer.ok) {
            entry.run.asked = false;
            this.host.log.debug(`Tag ${mac}: LED rule: pattern not sent: ${answer.error}`);
        }
    }

    private async end(mac: string, entry: RuleEntry): Promise<void> {
        if (!this.host.tag(mac)) {
            return;
        }
        const run = entry.run;
        entry.run = undefined;
        if (!run || (!run.asked && run.until !== undefined && run.until < this.clock.now())) {
            return;
        }
        const answer = await this.host.flash(mac, LED_STOP);
        if (!answer.ok) {
            this.host.log.debug(`Tag ${mac}: LED rule: stop not sent: ${answer.error}`);
        }
    }

    private count(entry: RuleEntry): void {
        const now = this.clock.now();
        const until = entry.run?.until;
        if (until !== undefined) {
            entry.flashedMs += Math.max(0, Math.min(now, until) - entry.countedAt);
        }
        entry.countedAt = now;
    }

    private async writeMinutes(mac: string, entry: RuleEntry): Promise<void> {
        const minutes = Math.round(entry.flashedMs / 60_000);
        const id = `tags.${mac}.status.ledMinutesToday`;
        if ((await this.host.getState(id))?.val !== minutes) {
            await this.host.setState(id, minutes);
        }
    }

    private noteMissing(mac: string, entry: RuleEntry): void {
        const missing = entry.ids.filter(id => {
            const value = this.values.get(id)?.val;
            return value === undefined || value === null;
        });
        if (missing.length > 0 && !entry.missingNoted) {
            this.host.log.warn(`Tag ${mac}: LED rule waits, no value in ${missing.join(', ')}`);
        }
        entry.missingNoted = missing.length > 0;
    }
}

function dayKey(time: number): string {
    const date = new Date(time);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

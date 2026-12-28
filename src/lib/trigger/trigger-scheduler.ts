import type { Layout, StateSnapshot } from '../../../packages/render/src/index';
import { MAX_TIMER_MS, systemClock, type Clock } from './clock';
import { nextCronTime, parseCron, type CronSpec } from './cron';
import { nextTimeChange, timeStates } from './time-change';
import { subscriptionIds } from './time-neutral';
import {
    DEFAULT_DEBOUNCE_SEC,
    DEFAULT_TRIGGER,
    inQuiet,
    parseTrigger,
    quietEnd,
    type TriggerConfig,
} from './trigger-config';
import { errors } from '../report/reporter';
import { parseJsonQuiet } from '../storage/quiet-json';

const MIN_MS = 60_000;
const FALLBACK_MAXSLEEP_MIN = 10;

/** Answer of a render as far as the scheduler needs it. */
export interface TriggerRenderAnswer {
    ok: boolean;
    error?: string;
    skipped?: string;
    queued?: boolean;
    /** with `skipped: 'apSleep'`: end of the AP sleep time in ms */
    until?: number;
}

/** Adapter functions the scheduler uses (own state ids are relative to the namespace). */
export interface SchedulerHost {
    readonly namespace: string;
    readonly log: ioBroker.Logger;
    readonly config: ioBroker.AdapterConfig;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    getStatesAsync(pattern: string): Promise<Record<string, ioBroker.State>>;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    getForeignStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    subscribeForeignStatesAsync(id: string): Promise<unknown>;
    unsubscribeForeignStatesAsync(id: string): Promise<unknown>;
    /** Reads the layout of `content.layout` (object, JSON text or layout file id). */
    loadLayout(input: unknown): Promise<Layout>;
    /** Renders and sends the assigned layout (`ContentService.sendAssigned`). */
    sendAssigned(mac: string, extra: Record<string, unknown>): Promise<TriggerRenderAnswer>;
    /** `maxsleep` (minutes) of the drawing AP of the tag, undefined when unknown. */
    maxSleepMin(mac: string): number | undefined;
    /** Next check-in of the tag in ms, undefined when unknown. */
    nextCheckin(mac: string): number | undefined;
    /**
     * Page 2 to n of the tag to arm instead of `content.layout`, `content.params` and `content.trigger` (pages of a tag);
     * undefined for page 1. Its trigger already carries quiet time and daily limit of page 1.
     */
    pageAssignment?(mac: string, firstTrigger: ioBroker.StateValue | undefined): PageArming | undefined;
    /** A page change of the tag is due now and draws another page: the trigger of the old page does not send. */
    pageChangeDue?(mac: string): Promise<boolean>;
}

/** Assignment of a page 2 to n the scheduler arms. */
export interface PageArming {
    page: number;
    layout: string;
    params: Record<string, unknown>;
    trigger: unknown;
}

/** Options of the scheduler. */
export interface SchedulerOptions {
    /** time source and timers (tests: `ManualClock`) */
    clock?: Clock;
    /** false switches every trigger off (development mode "echt" without `OEPL_DEV_TRIGGERS=1`) */
    enabled?: boolean;
    /** parameter resolution before the states are collected; default: layout unchanged */
    resolveLayout?: (layout: Layout, params: Record<string, unknown>) => Layout;
    /** bucket length (ms) of the charts of a layout, 0 = no chart; default 0 */
    chartBucketMs?: (layout: Layout, params: Record<string, unknown>) => number;
    /** state collector; default `collectStateIds` of the compiler */
    collectStateIds?: (layout: Layout) => string[];
}

interface Slot {
    handle?: unknown;
    at?: number;
}

interface ArmedTag {
    mac: string;
    signature: string;
    layoutId: string;
    trigger: TriggerConfig;
    cron?: CronSpec;
    ids: string[];
    chartBucketMs: number;
    debounce: Slot;
    debounceStart?: number;
    /** time of the last state change that started or extended the debounce */
    changedAt?: number;
    interval: Slot;
    chart: Slot;
    /** next time a "time since" text or a condition in days changes */
    time: Slot;
    /** layout, only when something in it depends on the passing time */
    timeLayout?: Layout;
    catchUp: Slot;
    restoreState?: ioBroker.StateValue;
    waiting: boolean;
}

/**
 * Trigger scheduler of 3.9: modes "change" (subscribed states, debounce, chart redraw in the bucket rhythm, redraw
 * when a "time since" text or a condition in days changes) and
 * "interval" (minutes or cron; charts are drawn with each scheduled send, never on their own), minimum interval since `content.lastSent` or the last failed attempt, quiet time per tag and
 * sleep time of the AP, catch-up exactly once. It sits in
 * front of the ContentService, which keeps the brakes "same result", send lock and daily limit; renders of the
 * scheduler carry `origin: 'trigger'`. A change of assignment, parameters or trigger never renders by itself.
 */
export class TriggerScheduler {
    private readonly clock: Clock;
    private readonly enabled: boolean;
    private readonly resolveLayout: (layout: Layout, params: Record<string, unknown>) => Layout;
    private readonly chartBucketMs: (layout: Layout, params: Record<string, unknown>) => number;
    private readonly collect?: (layout: Layout) => string[];
    private readonly tags = new Map<string, ArmedTag>();
    private readonly watchers = new Map<string, Set<string>>();
    private readonly lastValues = new Map<string, ioBroker.StateValue | undefined>();
    private readonly chains = new Map<string, Promise<void>>();
    private readonly validTriggers = new Map<string, string>();
    private readonly shortWarned = new Set<string>();
    private readonly lastAttempts = new Map<string, number>();
    private stopped = false;

    /**
     * @param host - adapter
     * @param options - clock, switch and hooks
     */
    public constructor(
        private readonly host: SchedulerHost,
        options: SchedulerOptions = {},
    ) {
        this.clock = options.clock ?? systemClock;
        this.enabled = options.enabled !== false;
        this.resolveLayout = options.resolveLayout ?? (layout => layout);
        this.chartBucketMs = options.chartBucketMs ?? (() => 0);
        this.collect = options.collectStateIds;
    }

    /**
     * Arms every tag whose content source is "layout". A tag left on `content.state` "waiting" by the last run catches
     * up at the earliest allowed time.
     */
    public async start(): Promise<void> {
        this.stopped = false;
        if (!this.enabled) {
            return;
        }
        const sources = await this.host.getStatesAsync('tags.*.content.source');
        for (const [id, state] of Object.entries(sources)) {
            if (this.stopped) {
                return;
            }
            if (state?.val === 'layout') {
                const mac = id.split('.').slice(-3, -2)[0].toUpperCase();
                await this.refresh(mac);
                await this.catchUpAfterStart(mac);
            }
        }
    }

    /**
     * Holds a trigger result back until `at` and catches up then (a held back result the content service may not send
     * now, e.g. in the quiet time of the tag).
     *
     * @param macInput - tag MAC
     * @param at - earliest time in ms
     * @param why - reason for the log
     */
    public async defer(macInput: string, at: number, why: string): Promise<void> {
        const mac = macInput.toUpperCase();
        await this.serial(mac, async () => {
            const tag = this.tags.get(mac);
            if (tag && !this.stopped) {
                const allowed = await this.nextAllowed(tag);
                await this.wait(tag, Math.max(at, allowed.at), why);
            }
        });
    }

    /**
     * The layout was drawn after a button press: drops a debounce and a catch-up whose changes that image already shows.
     * A change after `readAt` keeps them.
     *
     * @param macInput - tag MAC
     * @param readAt - time in ms right before the states were read for the image
     * @param unchanged - nothing was sent because the tag shows this content already
     */
    public async pressDrawn(macInput: string, readAt: number, unchanged: boolean): Promise<void> {
        const mac = macInput.toUpperCase();
        await this.serial(mac, async () => {
            const tag = this.tags.get(mac);
            if (!tag || this.stopped || (tag.changedAt !== undefined && tag.changedAt > readAt)) {
                return;
            }
            this.cancel(tag.debounce);
            tag.debounceStart = undefined;
            this.cancel(tag.catchUp);
            await this.armTime(tag);
            if (!tag.waiting) {
                return;
            }
            if (unchanged) {
                await this.restore(tag);
            } else {
                tag.waiting = false;
                tag.restoreState = undefined;
            }
        });
    }

    /** Stops every timer and forgets all tags (subscriptions end with the adapter). */
    public stop(): void {
        this.stopped = true;
        for (const tag of this.tags.values()) {
            this.clearTimers(tag);
        }
        this.tags.clear();
        this.watchers.clear();
    }

    /**
     * Last valid trigger of a tag as normalized JSON (restored when an invalid one is written).
     *
     * @param mac - tag MAC
     */
    public validTrigger(mac: string): string {
        return this.validTriggers.get(mac) ?? JSON.stringify(DEFAULT_TRIGGER);
    }

    /**
     * Reads assignment, parameters, trigger and content source of a tag again and (re)arms it. Does nothing when
     * nothing changed (unless `force`); never renders by itself.
     *
     * @param macInput - tag MAC
     * @param force - re-read the layout also when the states did not change (after `saveLayout`)
     */
    public async refresh(macInput: string, force = false): Promise<void> {
        const mac = macInput.toUpperCase();
        await this.serial(mac, () => this.refreshNow(mac, force));
    }

    /**
     * A layout file was saved or deleted: tags using it read it again.
     *
     * @param layoutId - layout file id
     */
    public async layoutChanged(layoutId: string): Promise<void> {
        for (const tag of [...this.tags.values()]) {
            if (tag.layoutId === layoutId) {
                await this.refresh(tag.mac, true);
            }
        }
    }

    /**
     * Forgets a removed tag.
     *
     * @param mac - tag MAC
     */
    public async forget(mac: string): Promise<void> {
        await this.disarm(mac.toUpperCase());
        this.validTriggers.delete(mac.toUpperCase());
        this.lastAttempts.delete(mac.toUpperCase());
    }

    /**
     * State change of any state; changes of subscribed states with a new value start the debounce.
     *
     * @param id - full state id
     * @param state - new state
     * @returns true when the state belongs to a trigger
     */
    public onStateChange(id: string, state: ioBroker.State | null | undefined): boolean {
        const macs = this.watchers.get(id);
        if (!macs) {
            return false;
        }
        const val = state?.val;
        const known = this.lastValues.has(id);
        const before = this.lastValues.get(id);
        this.lastValues.set(id, val);
        if (known && sameValue(before, val)) {
            return true;
        }
        for (const mac of macs) {
            const tag = this.tags.get(mac);
            if (tag?.trigger.mode === 'change') {
                this.startDebounce(tag);
            }
        }
        return true;
    }

    /**
     * Minimum interval of a tag in minutes: instance value `minInterval` (0 = `maxsleep` of the drawing AP, with
     * `maxsleep` 0 the base rhythm of 1 min, unknown 10), the value of the tag only when longer, at least 1 min.
     *
     * @param mac - tag MAC
     */
    public minIntervalMin(mac: string): number {
        const own = this.tags.get(mac)?.trigger.minIntervalMin ?? 0;
        return Math.max(this.baseMinIntervalMin(mac, true), own);
    }

    /**
     * Minimum interval of a tag in minutes without its own value: instance value `minInterval`, or with 0 the
     * `maxsleep` of the drawing AP (0 = base rhythm of 1 min, unknown 10), at least 1 min.
     *
     * @param mac - tag MAC
     * @param warn - warn once when the instance value is shorter than `maxsleep` (only for armed tags)
     */
    public baseMinIntervalMin(mac: string, warn = false): number {
        const instance = Number(this.host.config.minInterval) || 0;
        const maxsleep = this.host.maxSleepMin(mac);
        let base: number;
        if (instance > 0) {
            base = instance;
            if (warn && maxsleep !== undefined && instance < maxsleep && !this.shortWarned.has(mac)) {
                this.shortWarned.add(mac);
                this.host.log.warn(
                    `Tag ${mac}: minimum interval ${instance} min is shorter than maxsleep ${maxsleep} min of the drawing AP; the tag fetches at most once per check-in, shorter intervals do not help`,
                );
            }
        } else {
            base = maxsleep === undefined ? FALLBACK_MAXSLEEP_MIN : maxsleep === 0 ? 1 : maxsleep;
        }
        return Math.max(1, base);
    }

    private async catchUpAfterStart(mac: string): Promise<void> {
        await this.serial(mac, async () => {
            const tag = this.tags.get(mac);
            if (!tag || this.stopped || tag.waiting) {
                return;
            }
            const state = await this.host.getStateAsync(`tags.${mac}.content.state`);
            if (state?.val !== 'waiting' || this.stopped || this.tags.get(mac) !== tag) {
                return;
            }
            tag.waiting = true;
            tag.restoreState = null;
            const allowed = await this.nextAllowed(tag);
            await this.wait(tag, allowed.at, allowed.why ?? 'catching up after a restart');
        });
    }

    private async refreshNow(mac: string, force: boolean): Promise<void> {
        if (this.stopped) {
            return;
        }
        const read = async (key: string): Promise<ioBroker.StateValue | undefined> =>
            (await this.host.getStateAsync(`tags.${mac}.content.${key}`))?.val;
        const source = await read('source');
        let layoutValue = await read('layout');
        let paramsValue = await read('params');
        let triggerValue = await read('trigger');
        if (this.stopped) {
            return;
        }
        const first = parseTrigger(triggerValue);
        if (first.ok && first.trigger) {
            this.validTriggers.set(mac, JSON.stringify(first.trigger));
        }
        if (!this.enabled) {
            return;
        }
        const page = first.ok ? this.host.pageAssignment?.(mac, triggerValue) : undefined;
        let parsed = first;
        const parts: unknown[] = [source, layoutValue, paramsValue, triggerValue];
        if (page) {
            layoutValue = page.layout;
            paramsValue = JSON.stringify(page.params);
            triggerValue = JSON.stringify(page.trigger);
            parsed = parseTrigger(triggerValue);
            parts.push(page.page, layoutValue, paramsValue, triggerValue);
        }
        const signature = JSON.stringify(parts);
        const current = this.tags.get(mac);
        if (current && current.signature === signature && !force) {
            return;
        }
        if (!parsed.ok || !parsed.trigger) {
            this.host.log.warn(`Tag ${mac}: content.trigger ignored (${parsed.error}), only commands send`);
            await this.disarm(mac);
            return;
        }
        const trigger = parsed.trigger;
        if (source !== 'layout' || trigger.mode === 'command' || !layoutValue) {
            await this.disarm(mac);
            return;
        }
        let layout: Layout;
        let params: Record<string, unknown> = {};
        try {
            if (typeof paramsValue === 'string' && paramsValue.trim() !== '') {
                params = parseJsonQuiet(paramsValue) as Record<string, unknown>;
            }
            layout = this.resolveLayout(await this.host.loadLayout(layoutValue), params);
        } catch (error) {
            if (this.stopped) {
                return;
            }
            this.host.log.warn(`Tag ${mac}: trigger not active, layout not usable: ${(error as Error).message}`);
            await this.disarm(mac);
            return;
        }
        if (this.stopped) {
            return;
        }
        await this.disarm(mac);
        if (this.stopped) {
            return;
        }
        const tag: ArmedTag = {
            mac,
            signature,
            layoutId: String(layoutValue),
            trigger,
            cron: trigger.cron ? parseCron(trigger.cron) : undefined,
            ids: trigger.mode !== 'change' ? [] : (trigger.watch ?? subscriptionIds(layout, this.collect)),
            chartBucketMs: Math.max(0, Number(this.chartBucketMs(layout, params)) || 0),
            debounce: {},
            interval: {},
            chart: {},
            time: {},
            timeLayout: trigger.mode === 'change' && timeStates(layout).length > 0 ? layout : undefined,
            catchUp: {},
            waiting: false,
        };
        this.tags.set(mac, tag);
        for (const id of tag.ids) {
            await this.watch(mac, id);
            if (this.stopped) {
                return;
            }
        }
        this.armInterval(tag);
        this.armChart(tag);
        await this.armTime(tag);
        this.host.log.debug(
            `Tag ${mac}: trigger ${JSON.stringify(trigger)} armed${tag.ids.length > 0 ? ` for ${tag.ids.length} states` : ''}`,
        );
    }

    private async disarm(mac: string): Promise<void> {
        const tag = this.tags.get(mac);
        if (!tag) {
            return;
        }
        this.clearTimers(tag);
        this.tags.delete(mac);
        for (const id of tag.ids) {
            const macs = this.watchers.get(id);
            macs?.delete(mac);
            if (macs && macs.size === 0) {
                this.watchers.delete(id);
                this.lastValues.delete(id);
                try {
                    await this.host.unsubscribeForeignStatesAsync(id);
                } catch (error) {
                    this.host.log.debug(`Unsubscribe ${id} failed: ${(error as Error).message}`);
                }
            }
        }
        if (tag.waiting) {
            await this.restore(tag);
        }
    }

    /** State IDs that triggers currently watch. */
    public watchedIds(): string[] {
        return [...this.watchers.keys()];
    }

    private async watch(mac: string, id: string): Promise<void> {
        let macs = this.watchers.get(id);
        if (!macs) {
            macs = new Set();
            this.watchers.set(id, macs);
            try {
                const state = await this.host.getForeignStateAsync(id);
                if (!this.lastValues.has(id)) {
                    this.lastValues.set(id, state?.val);
                }
                await this.host.subscribeForeignStatesAsync(id);
            } catch (error) {
                this.host.log.warn(`Tag ${mac}: state ${id} not subscribed: ${(error as Error).message}`);
            }
        }
        macs.add(mac);
    }

    private clearTimers(tag: ArmedTag): void {
        for (const slot of [tag.debounce, tag.interval, tag.chart, tag.time, tag.catchUp]) {
            this.cancel(slot);
        }
        tag.debounceStart = undefined;
    }

    private cancel(slot: Slot): void {
        if (slot.handle !== undefined) {
            this.clock.clearTimeout(slot.handle);
        }
        slot.handle = undefined;
        slot.at = undefined;
    }

    private schedule(slot: Slot, at: number, callback: () => Promise<void>): void {
        this.cancel(slot);
        slot.at = at;
        const run = (): Promise<void> | undefined => {
            if (slot.at !== at) {
                return undefined;
            }
            if (this.clock.now() < at) {
                slot.handle = this.clock.setTimeout(run, Math.min(at - this.clock.now(), MAX_TIMER_MS));
                return undefined;
            }
            slot.handle = undefined;
            slot.at = undefined;
            return callback();
        };
        slot.handle = this.clock.setTimeout(run, Math.min(Math.max(0, at - this.clock.now()), MAX_TIMER_MS));
    }

    private startDebounce(tag: ArmedTag): void {
        const now = this.clock.now();
        tag.changedAt = now;
        const length = (tag.trigger.debounceSec ?? DEFAULT_DEBOUNCE_SEC) * 1000;
        if (tag.debounceStart === undefined || tag.debounce.at === undefined) {
            tag.debounceStart = now;
        }
        const due = Math.min(now + length, tag.debounceStart + 2 * length);
        this.schedule(tag.debounce, due, async () => {
            tag.debounceStart = undefined;
            await this.attempt(tag.mac, 'change');
        });
    }

    private armInterval(tag: ArmedTag): void {
        if (this.stopped || tag.trigger.mode !== 'interval') {
            return;
        }
        const now = this.clock.now();
        const next = tag.cron ? nextCronTime(tag.cron, now) : now + (tag.trigger.intervalMin ?? 0) * MIN_MS;
        if (next === undefined) {
            this.host.log.warn(`Tag ${tag.mac}: cron "${tag.trigger.cron}" never matches`);
            return;
        }
        this.schedule(tag.interval, next, async () => {
            if (this.stopped) {
                return;
            }
            this.armInterval(tag);
            await this.attempt(tag.mac, 'interval', next);
        });
    }

    private armChart(tag: ArmedTag): void {
        if (this.stopped || tag.trigger.mode !== 'change' || tag.chartBucketMs <= 0) {
            return;
        }
        const period = Math.max(tag.chartBucketMs, this.minIntervalMin(tag.mac) * MIN_MS);
        this.schedule(tag.chart, this.clock.now() + period, async () => {
            if (this.stopped) {
                return;
            }
            this.armChart(tag);
            await this.attempt(tag.mac, 'chart');
        });
    }

    /**
     * Plans the next change that only comes from the passing time; again after each image, because its base may be new.
     *
     * @param tag - armed tag
     */
    private async armTime(tag: ArmedTag): Promise<void> {
        const layout = tag.timeLayout;
        if (!layout) {
            return;
        }
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of timeStates(layout)) {
            const state = await this.host.getForeignStateAsync(id);
            states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
        }
        if (this.stopped || this.tags.get(tag.mac) !== tag) {
            return;
        }
        const next = nextTimeChange(layout.elements, states, this.clock.now());
        if (next === undefined) {
            this.cancel(tag.time);
            return;
        }
        this.schedule(tag.time, next, async () => {
            await this.armTime(tag);
            await this.attempt(tag.mac, 'time');
        });
    }

    private attempt(mac: string, reason: string, tickAt?: number): Promise<void> {
        return this.serial(mac, async () => {
            const tag = this.tags.get(mac);
            if (!tag || this.tags.get(mac) !== tag || this.stopped) {
                return;
            }
            if (tickAt !== undefined && (await this.lastSentAt(tag)) >= tickAt) {
                this.host.log.debug(`Tag ${mac}: trigger "${reason}": already sent at this tick (catch-up)`);
                return;
            }
            const allowed = await this.nextAllowed(tag);
            if (allowed.at > this.clock.now()) {
                await this.wait(tag, allowed.at, allowed.why ?? 'minimum interval');
                return;
            }
            if (await this.host.pageChangeDue?.(mac)) {
                this.cancel(tag.catchUp);
                this.host.log.debug(`Tag ${mac}: trigger "${reason}": a page change is due, it draws instead`);
                return;
            }
            await this.render(tag, reason);
        });
    }

    private async lastSentAt(tag: ArmedTag): Promise<number> {
        const state = await this.host.getStateAsync(`tags.${tag.mac}.content.lastSent`);
        return typeof state?.val === 'number' ? state.val : Number(state?.val) || 0;
    }

    private async nextAllowed(tag: ArmedTag): Promise<{ at: number; why?: string }> {
        const now = this.clock.now();
        const last = Math.max(await this.lastSentAt(tag), this.lastAttempts.get(tag.mac) ?? 0);
        let at = Math.max(now, last + this.minIntervalMin(tag.mac) * MIN_MS);
        let why = at > now ? `minimum interval of ${this.minIntervalMin(tag.mac)} min` : undefined;
        if (inQuiet(tag.trigger.quiet, at)) {
            at = quietEnd(tag.trigger.quiet, at);
            why = `quiet time ${tag.trigger.quiet?.from}-${tag.trigger.quiet?.to}`;
        }
        return { at, why };
    }

    private async wait(tag: ArmedTag, at: number, why: string): Promise<void> {
        if (this.stopped || this.tags.get(tag.mac) !== tag) {
            return;
        }
        if (tag.catchUp.at !== undefined && tag.catchUp.at >= at) {
            return;
        }
        const first = tag.catchUp.at === undefined;
        this.schedule(tag.catchUp, at, () => this.attempt(tag.mac, 'catch-up'));
        const expectedAt = this.expectedAt(tag.mac, at);
        if (first) {
            this.host.log.info(
                `Tag ${tag.mac}: waiting (${why}), catching up at ${new Date(at).toLocaleTimeString()}, expected on the tag about ${new Date(expectedAt).toLocaleTimeString()}`,
            );
        }
        if (!tag.waiting) {
            tag.waiting = true;
            tag.restoreState = (await this.host.getStateAsync(`tags.${tag.mac}.content.state`))?.val ?? null;
            await this.host.setState(`tags.${tag.mac}.content.state`, 'waiting', true);
        }
        await this.host.setState(`tags.${tag.mac}.content.expectedAt`, expectedAt, true);
    }

    private expectedAt(mac: string, allowedAt: number): number {
        const maxsleep = this.host.maxSleepMin(mac);
        const period = Math.max(1, maxsleep ?? FALLBACK_MAXSLEEP_MIN) * MIN_MS;
        const next = this.host.nextCheckin(mac);
        if (next === undefined || !(next > 0)) {
            return allowedAt;
        }
        if (next >= allowedAt) {
            return next;
        }
        return next + Math.ceil((allowedAt - next) / period) * period;
    }

    private async render(tag: ArmedTag, reason: string): Promise<void> {
        this.cancel(tag.catchUp);
        await this.armTime(tag);
        let answer: TriggerRenderAnswer;
        try {
            answer = await this.host.sendAssigned(tag.mac, {
                origin: 'trigger',
                timeOnly: tag.trigger.timeOnly === true,
            });
        } catch (error) {
            errors.report('trigger', error);
            answer = { ok: false, error: (error as Error).message };
        }
        this.host.log.debug(
            `Tag ${tag.mac}: trigger "${reason}": ${answer.ok ? (answer.skipped ?? (answer.queued ? 'queued' : 'sent')) : `failed (${answer.error})`}`,
        );
        if (!answer.ok || (!answer.skipped && !answer.queued)) {
            this.lastAttempts.set(tag.mac, this.clock.now());
        }
        if (
            answer.ok &&
            answer.skipped === 'apSleep' &&
            answer.until !== undefined &&
            answer.until > this.clock.now()
        ) {
            await this.wait(tag, answer.until, 'sleep time of the AP');
            return;
        }
        if (tag.waiting) {
            if (answer.ok && answer.skipped) {
                await this.restore(tag);
            }
            tag.waiting = false;
            tag.restoreState = undefined;
        }
    }

    private async restore(tag: ArmedTag): Promise<void> {
        tag.waiting = false;
        await this.host.setState(`tags.${tag.mac}.content.state`, tag.restoreState ?? null, true);
        await this.host.setState(`tags.${tag.mac}.content.expectedAt`, null, true);
        tag.restoreState = undefined;
    }

    private serial(mac: string, work: () => Promise<void>): Promise<void> {
        const previous = this.chains.get(mac) ?? Promise.resolve();
        const next = previous.then(work).catch(error => {
            this.host.log.warn(`Tag ${mac}: trigger failed: ${(error as Error).message}`);
            errors.report('trigger', error);
        });
        this.chains.set(mac, next);
        return next;
    }
}

function sameValue(a: ioBroker.StateValue | undefined, b: ioBroker.StateValue | undefined): boolean {
    if (a === b) {
        return true;
    }
    return typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b);
}

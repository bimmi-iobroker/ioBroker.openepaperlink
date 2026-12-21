import type { StateSnapshot } from '../../../packages/render/src/model';
import { addConditionStateIds, evaluateCondition } from '../../../packages/render/src/conditions';
import type { RenderAnswer } from '../content/content-service';
import type { TagPress } from '../events/button-events';
import { MAX_TIMER_MS, type Clock } from '../trigger/clock';
import { inQuiet, parseTrigger, quietEnd, type TriggerConfig } from '../trigger/trigger-config';
import { nextPlanChange, planPageAt, wallTimeOf } from './page-plan';
import {
    nameOfPage,
    pageButtons,
    pageCount,
    parsePages,
    triggerOfPage,
    type PageButton,
    type PagesConfig,
} from './pages-config';

const MIN_MS = 60_000;
/** Changes of the states of a condition are collected this long before the plan is calculated again. */
export const CONDITION_DEBOUNCE_MS = 10_000;
/** Wait after the start before a page the last run did not finish goes out, so that the APs have reported their tags. */
export const PAGE_START_DELAY_MS = 60_000;
/** Wait after a failed change before the plan tries again. */
export const PAGE_RETRY_MS = 30 * MIN_MS;
/** A page on its way that was not shown after this time is given up (a waiting result is dropped after 30 min). */
export const DESIRED_STALE_MS = 35 * MIN_MS;
/** Changes of a condition state are collected at most this long after the first one. */
export const CONDITION_MAX_WAIT_MS = 2 * CONDITION_DEBOUNCE_MS;
/** A plan change due within this time lets a trigger of the old page skip its send (the change draws anyway). */
const PLAN_DUE_MS = 1000;

/** Who asked for a page: a button, a command, the plan, or the return to the plan page after a press. */
export type PageOrigin = 'press' | 'command' | 'trigger' | 'home';

/** Budget of a tag as the content service counts it. */
export interface PageBudgetState {
    sendsToday: number;
    limit: number;
    pressToday: number;
    pressLimit: number;
}

/** Assignment of the page to render; `undefined` for page 1 (the assignment in `content.*`). */
export interface PageAssignment {
    page: number;
    layout: string;
    params: Record<string, unknown>;
}

/** What the pages need from the adapter (own state ids are relative to the namespace). */
export interface PageHost {
    log: Pick<ioBroker.Logger, 'info' | 'warn' | 'debug'>;
    /** Value of an own state. */
    getState(id: string): Promise<ioBroker.StateValue | undefined>;
    /** Writes an own state with `ack`. */
    setState(id: string, value: ioBroker.StateValue): Promise<void>;
    getForeignState(id: string): Promise<ioBroker.State | null | undefined>;
    subscribeForeign(id: string): Promise<void>;
    unsubscribeForeign(id: string): Promise<void>;
    /** MACs of all tags with a `content.pages` value or a remembered page state. */
    tagsWithPages(): Promise<string[]>;
    /** Text of the remembered page state of a tag (`<MAC>.page`), undefined when there is none. */
    readMemory(mac: string): Promise<string | undefined>;
    writeMemory(mac: string, text: string): Promise<void>;
    deleteMemory(mac: string): Promise<void>;
    /** True when a layout file with this id exists. */
    layoutExists(id: string): Promise<boolean>;
    /** Renders and sends the assigned layout (`ContentService.sendAssigned`), which asks `assignment` for the page. */
    sendAssigned(mac: string, extra: Record<string, unknown>): Promise<RenderAnswer>;
    /** Sends of today and limits of a tag. */
    budget(mac: string): Promise<PageBudgetState>;
    /** Comparison key of the content the tag shows (`<MAC>.key`). */
    lastKey(mac: string): Promise<string | undefined>;
    /** The trigger scheduler reads the assignment of the tag again. */
    rearm(mac: string): Promise<void>;
    /** Minimum interval of the tag in minutes. */
    minIntervalMin(mac: string): number;
    /** Pages may be sent for this tag (send guard, development mode). */
    allowed(mac: string): boolean;
    /** Tells the button actions which buttons belong to the pages. */
    pageButtonsChanged(mac: string, buttons: number[]): void;
    /** A notice is sent or shown: plan changes and the return home wait until it ends. */
    noticeHeld?(mac: string): boolean;
}

interface Memory {
    visible: number;
    visibleKey?: string;
    desired?: { page: number; origin: PageOrigin; since: number; homeOf?: 'press' | 'command' };
    home?: { at: number; origin: 'press' | 'command' };
    /** Plan page when a page of a press or command was shown without return home: it stays until the plan page changes. */
    heldPlan?: number;
    homeDay?: string;
    homeToday: number;
    valid?: string;
}

interface PageTag {
    mac: string;
    config?: PagesConfig;
    memory: Memory;
    startTimer: { handle?: unknown; at?: number };
    planTimer: { handle?: unknown; at?: number };
    homeTimer: { handle?: unknown; at?: number };
    conditionTimer: { handle?: unknown; at?: number };
    /** First change of a condition state the debounce waits for. */
    conditionFirst?: number;
    conditionIds: string[];
    /** Page shown before the start, still to be checked against the comparison key. */
    unsure: boolean;
    /** Waiting for the check after the start: the plan does nothing until then. */
    starting: boolean;
    /** The plan is being calculated. */
    ticking: boolean;
    /** Another reason to calculate the plan came while it was being calculated. */
    again: boolean;
}

/** Answer of a page command: the render answer and the page asked for. */
export type PageAnswer = RenderAnswer & { page?: number };

function dayKey(time: number): string {
    const date = new Date(time);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * Pages of a tag (spec `oepl-seiten`): page 1 is the assignment in `content.*`, pages 2 to n come from
 * `content.pages`. Every change is a send. The plan changes with the origin "trigger" (quiet time, minimum interval and
 * daily limit apply), a button with "press", a command with "command"; after a press or command the tag returns to
 * the plan page after `homeAfterMin`. That return has its own counter above the daily limit, capped at the limit of
 * images after a press. Only the trigger of the visible page is armed (the scheduler asks `triggerOf`).
 */
export class PageService {
    private readonly tags = new Map<string, PageTag>();
    private readonly watchers = new Map<string, Set<string>>();
    private readonly conditionValues = new Map<string, string>();
    private dayTimer?: unknown;
    private stopped = false;

    /**
     * @param host - adapter
     * @param clock - time source and timers
     */
    public constructor(
        private readonly host: PageHost,
        private readonly clock: Clock,
    ) {}

    /** Loads every tag with pages, plans its changes and catches up what the last run left open. */
    public async start(): Promise<void> {
        this.stopped = false;
        for (const mac of await this.host.tagsWithPages()) {
            if (this.stopped) {
                return;
            }
            await this.load(mac, true);
        }
        this.planDayChange();
    }

    /** Stops every timer; the state of the pages stays remembered. */
    public stop(): void {
        this.stopped = true;
        for (const tag of this.tags.values()) {
            this.clearTimers(tag);
        }
        if (this.dayTimer !== undefined) {
            this.clock.clearTimeout(this.dayTimer);
            this.dayTimer = undefined;
        }
    }

    /**
     * Forgets a removed tag and its remembered state.
     *
     * @param macInput - tag MAC
     */
    public async forget(macInput: string): Promise<void> {
        const mac = macInput.toUpperCase();
        const tag = this.tags.get(mac);
        if (tag) {
            this.clearTimers(tag);
            await this.unwatch(tag);
            this.tags.delete(mac);
        }
        this.host.pageButtonsChanged(mac, []);
        await this.host.deleteMemory(mac).catch(() => undefined);
    }

    /**
     * Reads `content.pages` and the remembered state of a tag again and plans its changes.
     *
     * @param macInput - tag MAC
     * @param atStart - first load after the start: check the remembered page and catch up after a short wait
     */
    public async load(macInput: string, atStart = false): Promise<void> {
        const mac = macInput.toUpperCase();
        const memory = await this.readMemory(mac);
        const stored = await this.host.getState(`tags.${mac}.content.pages`);
        let parsed = parsePages(stored, false);
        if (!parsed.ok && memory.valid !== undefined) {
            this.host.log.warn(`Tag ${mac}: content.pages not usable (${parsed.error}), using the last valid pages`);
            parsed = parsePages(memory.valid, false);
        } else if (!parsed.ok) {
            this.host.log.warn(`Tag ${mac}: content.pages not usable (${parsed.error}), only page 1 is shown`);
        }
        if (parsed.ignored.length > 0) {
            this.host.log.info(`Tag ${mac}: content.pages of a later version, left out: ${parsed.ignored.join(', ')}`);
        }
        const old = this.tags.get(mac);
        if (old) {
            this.clearTimers(old);
            await this.unwatch(old);
        }
        const config = parsed.ok ? parsed.config : undefined;
        const tag: PageTag = {
            mac,
            config,
            memory,
            startTimer: {},
            planTimer: {},
            homeTimer: {},
            conditionTimer: {},
            conditionIds: [],
            unsure: atStart,
            starting: atStart,
            ticking: false,
            again: false,
        };
        const count = pageCount(config);
        if (tag.memory.visible > count) {
            tag.memory.visible = 0;
            tag.memory.visibleKey = undefined;
        }
        if (tag.memory.desired && tag.memory.desired.page > count) {
            tag.memory.desired = undefined;
        }
        if (!config || tag.memory.visible === 0) {
            tag.memory.home = undefined;
            tag.memory.heldPlan = undefined;
        }
        if (!config) {
            tag.memory.desired = undefined;
        }
        this.tags.set(mac, tag);
        this.host.pageButtonsChanged(mac, pageButtons(config));
        await this.writePageStates(tag);
        await this.watchConditions(tag);
        if (atStart) {
            if (this.renderPage(tag) > 1) {
                await this.host.rearm(mac);
            }
            this.schedule(tag.startTimer, this.clock.now() + PAGE_START_DELAY_MS, () => this.resumeAfterStart(tag));
            return;
        }
        await this.saveMemory(tag);
        await this.host.rearm(mac);
        if (tag.memory.home && tag.memory.visible > 1) {
            this.armHomeAt(tag, tag.memory.home.at, tag.memory.home.origin);
        }
        this.schedule(tag.planTimer, this.clock.now(), () => this.planTick(tag));
    }

    /**
     * Checks and takes over a written `content.pages`. Returns the normalized text, or the error; a refused value leaves
     * the pages as they are.
     *
     * @param macInput - tag MAC
     * @param value - written value
     */
    public async write(macInput: string, value: unknown): Promise<{ ok: boolean; text: string; error?: string }> {
        const mac = macInput.toUpperCase();
        const parsed = parsePages(value, true);
        const tag = this.tags.get(mac);
        if (!parsed.ok) {
            return { ok: false, text: tag?.memory.valid ?? '', error: parsed.error };
        }
        const missing = await this.missingLayouts(parsed.config);
        if (missing.length > 0) {
            this.host.log.warn(
                `Tag ${mac}: pages use layouts that do not exist (${missing.join(', ')}), they are skipped`,
            );
        }
        const text = parsed.config ? JSON.stringify(parsed.config) : '';
        await this.host.setState(`tags.${mac}.content.pages`, text);
        if (tag && (tag.memory.valid ?? '') === text) {
            return { ok: true, text };
        }
        const memory = tag?.memory ?? (await this.readMemory(mac));
        memory.valid = text || undefined;
        await this.writeMemoryText(mac, memory);
        await this.load(mac);
        return { ok: true, text };
    }

    /**
     * Last valid `content.pages` of a tag (written back when an invalid value is written).
     *
     * @param mac - tag MAC
     */
    public validText(mac: string): string {
        return this.tags.get(mac.toUpperCase())?.memory.valid ?? '';
    }

    /**
     * Parsed pages of a tag.
     *
     * @param mac - tag MAC
     */
    public configOf(mac: string): PagesConfig | undefined {
        return this.tags.get(mac.toUpperCase())?.config;
    }

    /**
     * Page to render now: the page on its way, else the visible one. `undefined` means page 1 (`content.*`).
     *
     * @param macInput - tag MAC
     * @param visibleOnly - the visible page also while another one is on its way (sending an image again)
     */
    public assignment(macInput: string, visibleOnly = false): PageAssignment | undefined {
        const tag = this.tags.get(macInput.toUpperCase());
        const page = tag ? (visibleOnly ? Math.max(1, tag.memory.visible) : this.renderPage(tag)) : 1;
        const entry = page > 1 ? tag?.config?.pages[page - 2] : undefined;
        return entry ? { page, layout: entry.layout, params: entry.params ?? {} } : undefined;
    }

    /**
     * Page number to render now (1 without pages).
     *
     * @param macInput - tag MAC
     */
    public pageOf(macInput: string): number {
        const tag = this.tags.get(macInput.toUpperCase());
        return tag ? this.renderPage(tag) : 1;
    }

    /**
     * The pages know this tag (it has or had pages, or got a page command): its content carries a page number.
     *
     * @param macInput - tag MAC
     */
    public known(macInput: string): boolean {
        return this.tags.has(macInput.toUpperCase());
    }

    /**
     * Page the tag shows (0 when it is not known, for example a page that was removed).
     *
     * @param macInput - tag MAC
     */
    public visibleOf(macInput: string): number {
        return this.tags.get(macInput.toUpperCase())?.memory.visible ?? 1;
    }

    /**
     * A plan change of the tag is due now and will draw another page: a trigger of the visible page need not send.
     *
     * @param macInput - tag MAC
     */
    public async changeDue(macInput: string): Promise<boolean> {
        const tag = this.tags.get(macInput.toUpperCase());
        if (!tag || tag.starting || tag.memory.desired || tag.homeTimer.at !== undefined || this.stopped) {
            return false;
        }
        if (!tag.config && tag.memory.visible === 1) {
            return false;
        }
        const now = this.clock.now();
        const due = tag.ticking || (tag.planTimer.at !== undefined && tag.planTimer.at <= now + PLAN_DUE_MS);
        if (!due || (await this.nextAllowed(tag.mac)) > now + PLAN_DUE_MS) {
            return false;
        }
        const plan = await this.planPage(tag);
        return plan !== tag.memory.visible && plan !== tag.memory.heldPlan;
    }

    /**
     * The image after a press for `page` was not sent and will not be caught up: the page stays as it is.
     *
     * @param macInput - tag MAC
     * @param page - page of the image
     */
    public async dropped(macInput: string, page: number): Promise<void> {
        const tag = this.tags.get(macInput.toUpperCase());
        const desired = tag?.memory.desired;
        if (!tag || !desired || desired.page !== page || desired.origin !== 'press') {
            return;
        }
        this.host.log.debug(`Tag ${tag.mac}: page ${page} after a press not sent, the page stays`);
        tag.memory.desired = undefined;
        await this.saveMemory(tag);
        await this.host.rearm(tag.mac);
    }

    /**
     * Trigger to arm for a tag: that of the page to render, with quiet time and daily limit of page 1.
     *
     * @param macInput - tag MAC
     * @param first - value of `content.trigger`
     */
    public triggerOf(macInput: string, first: ioBroker.StateValue | undefined): { page: number; trigger: unknown } {
        const tag = this.tags.get(macInput.toUpperCase());
        const page = tag ? this.renderPage(tag) : 1;
        if (page <= 1 || !tag?.config) {
            return { page: 1, trigger: first };
        }
        const parsed = parseTrigger(first);
        const base: TriggerConfig = parsed.ok && parsed.trigger ? parsed.trigger : { mode: 'command' };
        return { page, trigger: triggerOfPage(tag.config, page, base) };
    }

    /**
     * A content of `page` went to the AP, or the tag shows it already: it is the visible page now.
     *
     * @param macInput - tag MAC
     * @param page - page of the content
     * @param key - comparison key of the content
     */
    public async shown(macInput: string, page: number, key: string | undefined): Promise<void> {
        const mac = macInput.toUpperCase();
        const tag = this.tags.get(mac);
        if (!tag) {
            return;
        }
        const desired = tag.memory.desired;
        const origin = desired && desired.page === page ? desired.origin : undefined;
        const changed = tag.memory.visible !== page;
        tag.memory.visible = page;
        tag.memory.visibleKey = key;
        tag.unsure = false;
        if (desired && desired.page === page) {
            tag.memory.desired = undefined;
        }
        if (tag.config && (origin === 'press' || origin === 'command') && changed) {
            this.armHome(tag, origin);
            tag.memory.heldPlan = tag.memory.home ? undefined : await this.planPage(tag);
        } else if (origin === 'home' || origin === 'trigger') {
            this.cancelHome(tag);
            tag.memory.heldPlan = undefined;
        }
        await this.saveMemory(tag);
        if (changed) {
            await this.writePageStates(tag);
        }
    }

    /**
     * Return after a notice (spec `oepl-blockly-schriften` 3.5): the page asked for before the notice, the plan page of
     * a return home that became due, the visible page while a return home still waits, otherwise the plan page. It
     * always sends, above the daily limit like a command.
     *
     * @param macInput - tag MAC
     */
    public async afterNotice(macInput: string): Promise<RenderAnswer> {
        const mac = macInput.toUpperCase();
        const tag = this.tags.get(mac);
        const extra = { origin: 'command', force: true, noticeReturn: true };
        if (!tag || this.stopped || (!tag.config && tag.memory.visible <= 1 && !tag.memory.desired)) {
            return this.host.sendAssigned(mac, extra);
        }
        let added: number | undefined;
        if (!tag.memory.desired && tag.config) {
            const home = tag.memory.home;
            const now = this.clock.now();
            if (home && home.at <= now) {
                this.cancelHome(tag);
                const plan = await this.planPage(tag);
                if (plan !== tag.memory.visible) {
                    tag.memory.desired = { page: plan, origin: 'home', since: now, homeOf: home.origin };
                    added = plan;
                }
            } else if (!home) {
                const plan = await this.planPage(tag);
                if (plan !== tag.memory.visible && plan !== tag.memory.heldPlan) {
                    tag.memory.desired = { page: plan, origin: 'trigger', since: now };
                    added = plan;
                }
            }
            await this.saveMemory(tag);
            if (added !== undefined) {
                await this.host.rearm(mac);
            }
        }
        const answer = await this.host.sendAssigned(mac, extra);
        const sent = answer.ok && (answer.queued || !answer.skipped || answer.skipped === 'unchanged');
        if (!sent && added !== undefined && tag.memory.desired?.page === added) {
            tag.memory.desired = undefined;
            await this.saveMemory(tag);
            await this.host.rearm(mac);
        }
        if (sent && !tag.memory.home) {
            await this.planTick(tag);
        }
        return answer;
    }

    /**
     * Button press: a button with a page role moves the page that the image after the press then draws. At the limit
     * of images after a press the page stays (it would never be shown).
     *
     * @param press - press
     */
    public async onPress(press: TagPress): Promise<void> {
        const tag = this.tags.get(press.mac);
        if (press.kind !== 'button' || press.button === undefined || press.late || !tag?.config) {
            return;
        }
        const role = tag.config.buttons[String(press.button)];
        if (role === undefined || !this.host.allowed(press.mac)) {
            return;
        }
        const budget = await this.host.budget(press.mac);
        if (budget.sendsToday >= budget.limit && budget.pressToday >= budget.pressLimit) {
            this.host.log.debug(
                `Tag ${press.mac}: button ${press.button} does not turn the page, limit of images reached`,
            );
            return;
        }
        const target = await this.target(tag, role, true);
        if (target === undefined) {
            return;
        }
        tag.memory.desired = { page: target, origin: 'press', since: this.clock.now() };
        await this.saveMemory(tag);
        await this.host.rearm(press.mac);
    }

    /**
     * Page command (`cmd.pageNext`, `cmd.pagePrev`, `cmd.pageHome`, `content.page`, `sendTo page`), origin "command".
     * "Go to" a number shows the page also when its condition does not hold; next and previous skip it.
     *
     * @param macInput - tag MAC
     * @param target - page number, "next", "prev" or "home"
     */
    public async command(macInput: string, target: unknown): Promise<PageAnswer> {
        const mac = macInput.toUpperCase();
        const tag = this.tags.get(mac) ?? (await this.ensure(mac));
        const count = pageCount(tag.config);
        let role: PageButton;
        if (target === 'next' || target === 'prev' || target === 'home') {
            role = target;
        } else {
            const page = Number(target);
            if (!Number.isInteger(page) || page < 1 || page > count) {
                return { ok: false, error: `page must be a number from 1 to ${count}, "next", "prev" or "home"` };
            }
            role = page;
        }
        const page = await this.target(tag, role, false);
        if (page === undefined) {
            return { ok: false, error: 'no page to go to' };
        }
        const answer = await this.change(tag, page, 'command');
        return { ...answer, page };
    }

    /**
     * Plan of a tag for the dialog and `getPagePlan`: plan page now and the next change.
     *
     * @param macInput - tag MAC
     */
    public async planOf(macInput: string): Promise<{ planPage: number; nextChange?: number; visible: number }> {
        const tag = this.tags.get(macInput.toUpperCase());
        if (!tag) {
            return { planPage: 1, visible: 1 };
        }
        return {
            planPage: await this.planPage(tag),
            nextChange: nextPlanChange(tag.config, this.clock.now()),
            visible: tag.memory.visible,
        };
    }

    /**
     * State change of any state: changes of the states in conditions calculate the plan again after a short wait.
     *
     * @param id - full state id
     * @param state - new state; a change without a new value is left out
     * @returns true when a condition reads the state
     */
    public onStateChange(id: string, state?: ioBroker.State | null): boolean {
        const macs = this.watchers.get(id);
        if (!macs) {
            return false;
        }
        if (state !== undefined) {
            const value = JSON.stringify(state?.val ?? null);
            if (this.conditionValues.get(id) === value) {
                return true;
            }
            this.conditionValues.set(id, value);
        }
        const now = this.clock.now();
        for (const mac of macs) {
            const tag = this.tags.get(mac);
            if (tag && !this.stopped) {
                tag.conditionFirst ??= now;
                const at = Math.min(now + CONDITION_DEBOUNCE_MS, tag.conditionFirst + CONDITION_MAX_WAIT_MS);
                this.schedule(tag.conditionTimer, at, () => {
                    tag.conditionFirst = undefined;
                    return this.planTick(tag);
                });
            }
        }
        return true;
    }

    private current(tag: PageTag): number {
        return tag.memory.desired?.page ?? tag.memory.visible;
    }

    private renderPage(tag: PageTag): number {
        return Math.max(1, this.current(tag));
    }

    private async ensure(mac: string): Promise<PageTag> {
        await this.load(mac);
        return this.tags.get(mac) as PageTag;
    }

    private async resumeAfterStart(tag: PageTag): Promise<void> {
        if (this.stopped || this.tags.get(tag.mac) !== tag) {
            return;
        }
        tag.starting = false;
        const desired = tag.memory.desired;
        if (desired) {
            const yesterday = desired.origin === 'press' && dayKey(desired.since) !== dayKey(this.clock.now());
            if (desired.origin === 'trigger' || yesterday) {
                tag.memory.desired = undefined;
                await this.saveMemory(tag);
                await this.host.rearm(tag.mac);
            } else if (this.host.noticeHeld?.(tag.mac)) {
                return;
            } else {
                this.host.log.info(`Tag ${tag.mac}: page ${desired.page} of the last run is sent again`);
                await this.change(tag, desired.page, desired.origin, desired.homeOf);
                return;
            }
        }
        if (tag.unsure && !this.host.noticeHeld?.(tag.mac)) {
            tag.unsure = false;
            const key = await this.host.lastKey(tag.mac);
            if (tag.memory.visible !== 0 && (tag.memory.visibleKey === undefined || key !== tag.memory.visibleKey)) {
                this.host.log.info(`Tag ${tag.mac}: shown page unknown after the start, the plan page follows`);
                const before = this.renderPage(tag);
                tag.memory.visible = 0;
                tag.memory.visibleKey = undefined;
                tag.memory.home = undefined;
                tag.memory.heldPlan = undefined;
                await this.saveMemory(tag);
                await this.writePageStates(tag);
                if (before > 1) {
                    await this.host.rearm(tag.mac);
                }
            }
        }
        if (tag.memory.home && tag.config) {
            this.armHomeAt(tag, tag.memory.home.at, tag.memory.home.origin);
            return;
        }
        await this.planTick(tag);
    }

    private async target(tag: PageTag, role: PageButton, conditionCounts: boolean): Promise<number | undefined> {
        const count = pageCount(tag.config);
        const from = this.renderPage(tag);
        if (role === 'home') {
            return this.planPage(tag);
        }
        if (typeof role === 'number') {
            return conditionCounts && !(await this.reachable(tag, role)) ? undefined : role;
        }
        const step = role === 'next' ? 1 : -1;
        for (let offset = 1; offset < count; offset++) {
            const page = ((((from - 1 + step * offset) % count) + count) % count) + 1;
            if (await this.reachable(tag, page)) {
                return page;
            }
        }
        return undefined;
    }

    private async reachable(tag: PageTag, page: number): Promise<boolean> {
        if (page <= 1) {
            return true;
        }
        const entry = tag.config?.pages[page - 2];
        if (!entry || !(await this.host.layoutExists(entry.layout))) {
            return false;
        }
        if (!entry.when) {
            return true;
        }
        const ids = new Set<string>();
        addConditionStateIds(entry.when, ids);
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of ids) {
            const state = await this.host.getForeignState(id);
            states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
        }
        return evaluateCondition(entry.when, { states, params: entry.params ?? {}, now: this.clock.now() });
    }

    private async planPage(tag: PageTag): Promise<number> {
        const count = pageCount(tag.config);
        const reachable = new Map<number, boolean>();
        for (let page = 2; page <= count; page++) {
            reachable.set(page, await this.reachable(tag, page));
        }
        return planPageAt(tag.config, wallTimeOf(this.clock.now()), page => reachable.get(page) ?? false);
    }

    private async quietOf(mac: string): Promise<TriggerConfig['quiet']> {
        const parsed = parseTrigger(await this.host.getState(`tags.${mac}.content.trigger`));
        return parsed.ok ? parsed.trigger?.quiet : undefined;
    }

    private async nextAllowed(mac: string): Promise<number> {
        const now = this.clock.now();
        const last = Number(await this.host.getState(`tags.${mac}.content.lastSent`)) || 0;
        let at = Math.max(now, last + this.host.minIntervalMin(mac) * MIN_MS);
        const quiet = await this.quietOf(mac);
        if (inQuiet(quiet, at)) {
            at = quietEnd(quiet, at);
        }
        return at;
    }

    private async planTick(tag: PageTag): Promise<void> {
        if (this.stopped || this.tags.get(tag.mac) !== tag || tag.starting) {
            return;
        }
        if (!tag.config && tag.memory.visible === 1) {
            this.cancel(tag.planTimer);
            return;
        }
        if (tag.ticking) {
            tag.again = true;
            return;
        }
        tag.ticking = true;
        try {
            do {
                tag.again = false;
                await this.planChange(tag);
            } while (tag.again && !this.stopped && this.tags.get(tag.mac) === tag);
        } finally {
            tag.ticking = false;
        }
    }

    private async planChange(tag: PageTag): Promise<void> {
        const next = nextPlanChange(tag.config, this.clock.now());
        if (next !== undefined) {
            this.schedule(tag.planTimer, next, () => this.planTick(tag));
        } else {
            this.cancel(tag.planTimer);
        }
        const desired = tag.memory.desired;
        if (desired && this.clock.now() - desired.since > DESIRED_STALE_MS) {
            this.host.log.info(`Tag ${tag.mac}: page ${desired.page} was not shown in time, the plan takes over again`);
            tag.memory.desired = undefined;
            await this.saveMemory(tag);
            await this.host.rearm(tag.mac);
        }
        if (tag.homeTimer.at !== undefined || tag.memory.desired || this.host.noticeHeld?.(tag.mac)) {
            return;
        }
        const plan = await this.planPage(tag);
        if (plan === tag.memory.visible || plan === tag.memory.heldPlan) {
            return;
        }
        if (tag.memory.heldPlan !== undefined) {
            tag.memory.heldPlan = undefined;
            await this.saveMemory(tag);
        }
        const allowed = await this.nextAllowed(tag.mac);
        if (allowed > this.clock.now()) {
            const due = next === undefined ? allowed : Math.min(next, allowed);
            this.schedule(tag.planTimer, due, () => this.planTick(tag));
            this.host.log.debug(
                `Tag ${tag.mac}: page ${plan} waits until ${new Date(allowed).toLocaleTimeString()} (quiet time or minimum interval)`,
            );
            return;
        }
        await this.change(tag, plan, 'trigger');
    }

    private async change(
        tag: PageTag,
        page: number,
        origin: PageOrigin,
        homeOf: 'press' | 'command' = 'press',
    ): Promise<RenderAnswer> {
        if (this.stopped) {
            return { ok: false, error: 'adapter stops' };
        }
        if (!this.host.allowed(tag.mac)) {
            return { ok: false, skipped: 'guard', error: 'pages may not be sent to this tag' };
        }
        tag.memory.desired = { page, origin, since: this.clock.now(), ...(origin === 'home' ? { homeOf } : {}) };
        await this.saveMemory(tag);
        await this.host.rearm(tag.mac);
        const home = origin === 'home' && homeOf === 'press';
        let renderOrigin: 'press' | 'command' | 'trigger' = origin === 'home' ? homeOf : origin;
        let homeCounted = false;
        if (home) {
            const budget = await this.host.budget(tag.mac);
            if (budget.sendsToday >= budget.limit) {
                this.startHomeDay(tag);
                if (tag.memory.homeToday >= budget.pressLimit) {
                    renderOrigin = 'trigger';
                } else {
                    homeCounted = true;
                }
            }
        }
        const answer = await this.host.sendAssigned(tag.mac, {
            origin: renderOrigin,
            ...(renderOrigin === 'press' && home ? { home: true } : {}),
        });
        if (answer.ok && !answer.skipped && homeCounted) {
            tag.memory.homeToday++;
        }
        if (answer.ok && (answer.queued || !answer.skipped || answer.skipped === 'unchanged')) {
            await this.saveMemory(tag);
            return answer;
        }
        if (tag.memory.desired?.page === page) {
            tag.memory.desired = undefined;
        }
        await this.saveMemory(tag);
        await this.host.rearm(tag.mac);
        if (answer.ok && answer.skipped === 'apSleep' && answer.until !== undefined && origin !== 'command') {
            if (origin === 'home') {
                this.armHomeAt(tag, answer.until, homeOf);
            } else {
                this.schedule(tag.planTimer, answer.until, () => this.planTick(tag));
            }
        } else if (!answer.ok && origin === 'trigger') {
            const retry = this.clock.now() + PAGE_RETRY_MS;
            const next = nextPlanChange(tag.config, this.clock.now());
            this.schedule(tag.planTimer, next === undefined ? retry : Math.min(next, retry), () => this.planTick(tag));
        }
        if (!answer.ok) {
            this.host.log.warn(`Tag ${tag.mac}: page ${page} not sent: ${answer.error}`);
        } else {
            this.host.log.debug(`Tag ${tag.mac}: page ${page} not sent (${answer.skipped})`);
        }
        return answer;
    }

    private startHomeDay(tag: PageTag): void {
        const today = dayKey(this.clock.now());
        if (tag.memory.homeDay !== today) {
            tag.memory.homeDay = today;
            tag.memory.homeToday = 0;
        }
    }

    private armHome(tag: PageTag, origin: 'press' | 'command'): void {
        const minutes = tag.config?.homeAfterMin ?? 0;
        if (minutes <= 0) {
            this.cancelHome(tag);
            return;
        }
        this.armHomeAt(tag, this.clock.now() + minutes * MIN_MS, origin);
    }

    private armHomeAt(tag: PageTag, at: number, origin: 'press' | 'command'): void {
        tag.memory.home = { at, origin };
        this.schedule(tag.homeTimer, at, () => this.homeTick(tag));
    }

    private cancelHome(tag: PageTag): void {
        tag.memory.home = undefined;
        this.cancel(tag.homeTimer);
    }

    private async homeTick(tag: PageTag): Promise<void> {
        if (this.stopped || this.tags.get(tag.mac) !== tag) {
            return;
        }
        if (!tag.memory.home) {
            return;
        }
        if (this.host.noticeHeld?.(tag.mac)) {
            this.schedule(tag.homeTimer, this.clock.now() + MIN_MS, () => this.homeTick(tag));
            return;
        }
        const origin = tag.memory.home.origin;
        this.cancelHome(tag);
        await this.saveMemory(tag);
        if (tag.memory.desired) {
            await this.planTick(tag);
            return;
        }
        const plan = await this.planPage(tag);
        if (plan !== tag.memory.visible) {
            await this.change(tag, plan, 'home', origin);
        }
        await this.planTick(tag);
    }

    private planDayChange(): void {
        if (this.stopped) {
            return;
        }
        const now = new Date(this.clock.now());
        const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5).getTime();
        this.dayTimer = this.clock.setTimeout(
            () => {
                void this.dayChange();
            },
            Math.min(midnight - this.clock.now(), MAX_TIMER_MS),
        );
    }

    private async dayChange(): Promise<void> {
        this.dayTimer = undefined;
        if (this.stopped) {
            return;
        }
        for (const tag of this.tags.values()) {
            if (
                tag.memory.desired?.origin === 'press' &&
                dayKey(tag.memory.desired.since) !== dayKey(this.clock.now())
            ) {
                this.host.log.debug(`Tag ${tag.mac}: page ${tag.memory.desired.page} of a press of yesterday dropped`);
                tag.memory.desired = undefined;
                await this.saveMemory(tag);
                await this.host.rearm(tag.mac);
            }
            await this.planTick(tag);
        }
        this.planDayChange();
    }

    private async watchConditions(tag: PageTag): Promise<void> {
        const ids = new Set<string>();
        for (const page of tag.config?.pages ?? []) {
            addConditionStateIds(page.when, ids);
        }
        tag.conditionIds = [...ids];
        for (const id of tag.conditionIds) {
            let macs = this.watchers.get(id);
            if (!macs) {
                macs = new Set();
                this.watchers.set(id, macs);
                await this.host.subscribeForeign(id).catch(error => {
                    this.host.log.warn(`Tag ${tag.mac}: state ${id} not subscribed: ${(error as Error).message}`);
                });
            }
            macs.add(tag.mac);
        }
    }

    private async unwatch(tag: PageTag): Promise<void> {
        for (const id of tag.conditionIds) {
            const macs = this.watchers.get(id);
            macs?.delete(tag.mac);
            if (macs && macs.size === 0) {
                this.watchers.delete(id);
                this.conditionValues.delete(id);
                await this.host.unsubscribeForeign(id).catch(() => undefined);
            }
        }
        tag.conditionIds = [];
    }

    private async missingLayouts(config: PagesConfig | undefined): Promise<string[]> {
        const missing: string[] = [];
        for (const page of config?.pages ?? []) {
            if (!(await this.host.layoutExists(page.layout))) {
                missing.push(page.layout);
            }
        }
        return missing;
    }

    private async writePageStates(tag: PageTag): Promise<void> {
        const first = await this.host.getState(`tags.${tag.mac}.content.layout`);
        const page = tag.memory.visible;
        await this.host.setState(`tags.${tag.mac}.content.page`, page);
        await this.host.setState(`tags.${tag.mac}.content.pageCount`, pageCount(tag.config));
        await this.host.setState(
            `tags.${tag.mac}.content.pageName`,
            page >= 1 ? nameOfPage(tag.config, page, first) : '',
        );
    }

    private async readMemory(mac: string): Promise<Memory> {
        const text = await this.host.readMemory(mac).catch(() => undefined);
        const memory: Memory = { visible: 1, homeToday: 0 };
        if (!text) {
            return memory;
        }
        try {
            const stored = JSON.parse(text) as Partial<Memory>;
            if (typeof stored.visible === 'number' && Number.isInteger(stored.visible) && stored.visible >= 0) {
                memory.visible = stored.visible;
            }
            if (typeof stored.visibleKey === 'string') {
                memory.visibleKey = stored.visibleKey;
            }
            const desired = stored.desired;
            if (
                desired &&
                typeof desired.page === 'number' &&
                ['press', 'command', 'trigger', 'home'].includes(desired.origin) &&
                typeof desired.since === 'number'
            ) {
                memory.desired = { page: desired.page, origin: desired.origin, since: desired.since };
                if (desired.homeOf === 'command' || desired.homeOf === 'press') {
                    memory.desired.homeOf = desired.homeOf;
                }
            }
            const home = stored.home;
            if (home && typeof home.at === 'number' && (home.origin === 'press' || home.origin === 'command')) {
                memory.home = { at: home.at, origin: home.origin };
            }
            if (typeof stored.heldPlan === 'number') {
                memory.heldPlan = stored.heldPlan;
            }
            if (typeof stored.homeDay === 'string' && typeof stored.homeToday === 'number') {
                memory.homeDay = stored.homeDay;
                memory.homeToday = stored.homeToday;
            }
            if (typeof stored.valid === 'string') {
                memory.valid = stored.valid;
            }
        } catch {
            this.host.log.debug(`Tag ${mac}: remembered page state not readable`);
        }
        return memory;
    }

    private async saveMemory(tag: PageTag): Promise<void> {
        await this.writeMemoryText(tag.mac, tag.memory);
    }

    private async writeMemoryText(mac: string, memory: Memory): Promise<void> {
        try {
            await this.host.writeMemory(mac, JSON.stringify(memory));
        } catch (error) {
            this.host.log.debug(`Tag ${mac}: page state not stored: ${(error as Error).message}`);
        }
    }

    private clearTimers(tag: PageTag): void {
        this.cancel(tag.startTimer);
        this.cancel(tag.planTimer);
        this.cancel(tag.homeTimer);
        this.cancel(tag.conditionTimer);
    }

    private cancel(slot: { handle?: unknown; at?: number }): void {
        if (slot.handle !== undefined) {
            this.clock.clearTimeout(slot.handle);
        }
        slot.handle = undefined;
        slot.at = undefined;
    }

    private schedule(slot: { handle?: unknown; at?: number }, at: number, callback: () => Promise<void>): void {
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
            return callback().catch(error => {
                this.host.log.warn(`Tag pages failed: ${(error as Error).message}`);
            });
        };
        slot.handle = this.clock.setTimeout(run, Math.min(Math.max(0, at - this.clock.now()), MAX_TIMER_MS));
    }
}

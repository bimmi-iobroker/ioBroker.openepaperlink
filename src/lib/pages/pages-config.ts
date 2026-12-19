import type { Condition } from '../../../packages/render/src/model';
import { parseTrigger, TRIGGER_KEYS, type TriggerConfig } from '../trigger/trigger-config';
import { isLayoutId } from '../ui/layout-api';

/** Pages of a tag at most, page 1 (the assignment in `content.*`) included. */
export const MAX_PAGES = 8;
/** Entries of a plan with times at most. */
export const MAX_PLAN_TIMES = 48;
/** Default of `homeAfterMin`: back to the plan page 10 minutes after the last press. */
export const DEFAULT_HOME_AFTER_MIN = 10;
/** Highest value of `homeAfterMin`. */
export const MAX_HOME_AFTER_MIN = 1440;
/** Highest button number a page role may name. */
export const MAX_PAGE_BUTTON = 10;
const MAX_CONDITION_DEPTH = 8;
const MAX_NAME = 60;

/** Page 2 to n of a tag. */
export interface PageEntry {
    name?: string;
    layout: string;
    params?: Record<string, unknown>;
    /** Trigger of the page without `quiet` and `maxPerDay` (those of page 1 apply to the whole tag). */
    trigger?: TriggerConfig;
    /** The page is reachable only while the condition holds. */
    when?: Condition;
}

/** One entry of a plan with times: from `at` on (local time) the page is shown, on the given weekdays (1 = Monday). */
export interface PlanTime {
    page: number;
    at: string;
    days?: number[];
}

/** Plan of the pages: times of the day, or a cycle with a duration per page counted from midnight. */
export type PagePlan = { mode: 'times'; times: PlanTime[] } | { mode: 'cycle'; minutes: number[] };

/** What a button with the role "pages" does: next, previous, plan page, or a fixed page. */
export type PageButton = 'next' | 'prev' | 'home' | number;

/** Content of `content.pages`. */
export interface PagesConfig {
    pages: PageEntry[];
    startName?: string;
    plan?: PagePlan;
    buttons: Record<string, PageButton>;
    homeAfterMin: number;
}

/** Result of `parsePages`; without pages (empty value) `config` is undefined. */
export interface ParsedPages {
    ok: boolean;
    config?: PagesConfig;
    error?: string;
    /** Unknown keys left out when reading a stored value leniently. */
    ignored: string[];
}

const TOP_KEYS = new Set(['pages', 'startName', 'plan', 'buttons', 'homeAfterMin']);
const PAGE_KEYS = new Set(['name', 'layout', 'params', 'trigger', 'when']);
const TIME_KEYS = new Set(['page', 'at', 'days']);
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const OPS = new Set(['<', '<=', '>', '>=', '==', '!=']);
const USES = new Set(['val', 'ts', 'lc', 'days']);

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const CONDITION_KEYS = new Set(['source', 'op', 'value']);

function knownTriggerKeys(trigger: unknown, where: string, reader: Reader): unknown {
    if (!isObject(trigger)) {
        return trigger;
    }
    reader.keys(trigger, TRIGGER_KEYS, where);
    return Object.fromEntries(Object.entries(trigger).filter(([key]) => TRIGGER_KEYS.has(key)));
}

class Reader {
    public readonly ignored: string[] = [];

    public constructor(public readonly strict: boolean) {}

    public keys(value: Record<string, unknown>, known: ReadonlySet<string>, where: string): void {
        for (const key of Object.keys(value)) {
            if (known.has(key)) {
                continue;
            }
            const name = where ? `${where}.${key}` : key;
            if (this.strict) {
                throw new Error(
                    key === 'notice' && !where ? 'notice is reserved for a later version' : `unknown key ${name}`,
                );
            }
            this.ignored.push(name);
        }
    }
}

/**
 * Checks a condition of a page (the model of the layout editor) and returns the state ids it reads.
 *
 * @param value - condition
 * @param where - name for errors
 * @param depth - nesting depth so far
 * @param reader - unknown keys: refused (default) or left out when reading a value of a later version
 */
export function checkCondition(
    value: unknown,
    where = 'when',
    depth = 0,
    reader: Pick<Reader, 'keys'> = new Reader(true),
): Condition {
    if (depth > MAX_CONDITION_DEPTH) {
        throw new Error(`${where} is nested too deep`);
    }
    if (!isObject(value)) {
        throw new Error(`${where} must be an object`);
    }
    for (const group of ['all', 'any'] as const) {
        if (group in value) {
            const parts = value[group];
            if (Object.keys(value).length !== 1 || !Array.isArray(parts)) {
                throw new Error(`${where}.${group} must be the only key and a list`);
            }
            const checked = parts.map((part, index) =>
                checkCondition(part, `${where}.${group}[${index}]`, depth + 1, reader),
            );
            return group === 'all' ? { all: checked } : { any: checked };
        }
    }
    reader.keys(value, CONDITION_KEYS, where);
    const { source, op, value: compared } = value;
    if (typeof op !== 'string' || !OPS.has(op)) {
        throw new Error(`${where}.op must be one of < <= > >= == !=`);
    }
    if (typeof compared !== 'number' && typeof compared !== 'string' && typeof compared !== 'boolean') {
        throw new Error(`${where}.value must be a number, text or true/false`);
    }
    if (!isObject(source)) {
        throw new Error(`${where}.source must be an object`);
    }
    if (typeof source.state === 'string') {
        if (!/^[^\s*?]+\.[^\s*?]+$/.test(source.state)) {
            throw new Error(`${where}.source.state is not a state id`);
        }
        if (source.use !== undefined && (typeof source.use !== 'string' || !USES.has(source.use))) {
            throw new Error(`${where}.source.use must be val, ts, lc or days`);
        }
        return {
            source: source.use ? { state: source.state, use: source.use as 'val' } : { state: source.state },
            op: op as '==',
            value: compared,
        };
    }
    if (typeof source.param === 'string' && source.param !== '') {
        return { source: { param: source.param }, op: op as '==', value: compared };
    }
    if ('value' in source) {
        const fixed = source.value;
        if (fixed !== null && typeof fixed !== 'number' && typeof fixed !== 'string' && typeof fixed !== 'boolean') {
            throw new Error(`${where}.source.value must be a plain value`);
        }
        return { source: { value: fixed }, op: op as '==', value: compared };
    }
    throw new Error(`${where}.source needs state, param or value`);
}

function checkName(value: unknown, where: string): string | undefined {
    if (value === undefined || value === '') {
        return undefined;
    }
    if (typeof value !== 'string' || value.length > MAX_NAME) {
        throw new Error(`${where} must be a text of up to ${MAX_NAME} characters`);
    }
    return value;
}

function checkPageNumber(value: unknown, count: number, where: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > count) {
        throw new Error(`${where} must be a page number from 1 to ${count}`);
    }
    return value;
}

function parsePage(value: unknown, index: number, reader: Reader): PageEntry {
    const where = `pages[${index}]`;
    if (!isObject(value)) {
        throw new Error(`${where} must be an object`);
    }
    reader.keys(value, PAGE_KEYS, where);
    if (!isLayoutId(value.layout)) {
        throw new Error(`${where}.layout must be a layout id`);
    }
    const page: PageEntry = { layout: value.layout };
    const name = checkName(value.name, `${where}.name`);
    if (name !== undefined) {
        page.name = name;
    }
    if (value.params !== undefined) {
        if (!isObject(value.params)) {
            throw new Error(`${where}.params must be an object`);
        }
        if (Object.keys(value.params).length > 0) {
            page.params = value.params;
        }
    }
    if (value.trigger !== undefined) {
        if (isObject(value.trigger) && ('quiet' in value.trigger || 'maxPerDay' in value.trigger)) {
            throw new Error(`${where}.trigger: quiet and maxPerDay are set in the trigger of page 1 for the whole tag`);
        }
        const parsed = parseTrigger(
            reader.strict ? value.trigger : knownTriggerKeys(value.trigger, `${where}.trigger`, reader),
        );
        if (!parsed.ok || !parsed.trigger) {
            throw new Error(`${where}.trigger: ${parsed.error}`);
        }
        if (parsed.trigger.mode !== 'command') {
            page.trigger = parsed.trigger;
        }
    }
    if (value.when !== undefined) {
        page.when = checkCondition(value.when, `${where}.when`, 0, reader);
    }
    return page;
}

function parsePlan(value: unknown, count: number, reader: Reader): PagePlan {
    if (!isObject(value)) {
        throw new Error('plan must be an object');
    }
    if (value.mode === 'times') {
        reader.keys(value, new Set(['mode', 'times']), 'plan');
        if (!Array.isArray(value.times) || value.times.length === 0 || value.times.length > MAX_PLAN_TIMES) {
            throw new Error(`plan.times must be a list of 1 to ${MAX_PLAN_TIMES} entries`);
        }
        const times = value.times.map((entry: unknown, index: number): PlanTime => {
            const where = `plan.times[${index}]`;
            if (!isObject(entry)) {
                throw new Error(`${where} must be an object`);
            }
            reader.keys(entry, TIME_KEYS, where);
            const page = checkPageNumber(entry.page, count, `${where}.page`);
            if (typeof entry.at !== 'string' || !TIME.test(entry.at)) {
                throw new Error(`${where}.at must be "HH:MM"`);
            }
            const time: PlanTime = { page, at: entry.at };
            if (entry.days !== undefined) {
                if (
                    !Array.isArray(entry.days) ||
                    entry.days.length === 0 ||
                    entry.days.some(day => typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 7)
                ) {
                    throw new Error(`${where}.days must be a list of weekdays from 1 (Monday) to 7 (Sunday)`);
                }
                const days = [...new Set(entry.days as number[])].sort((a, b) => a - b);
                if (days.length < 7) {
                    time.days = days;
                }
            }
            return time;
        });
        return { mode: 'times', times };
    }
    if (value.mode === 'cycle') {
        reader.keys(value, new Set(['mode', 'minutes']), 'plan');
        const minutes = value.minutes;
        if (
            !Array.isArray(minutes) ||
            minutes.length !== count ||
            minutes.some(entry => typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 1440)
        ) {
            throw new Error(`plan.minutes must be a list of ${count} whole numbers from 0 to 1440 (one per page)`);
        }
        if (!(minutes as number[]).some(entry => entry > 0)) {
            throw new Error('plan.minutes needs at least one page with more than 0 minutes');
        }
        return { mode: 'cycle', minutes: [...(minutes as number[])] };
    }
    throw new Error('plan.mode must be "times" or "cycle"');
}

function parseButtons(value: unknown, count: number, reader: Reader): Record<string, PageButton> {
    if (!isObject(value)) {
        throw new Error('buttons must be an object');
    }
    const buttons: Record<string, PageButton> = {};
    for (const [key, role] of Object.entries(value)) {
        const number = Number(key);
        if (!/^\d+$/.test(key) || number < 1 || number > MAX_PAGE_BUTTON) {
            if (reader.strict) {
                throw new Error(`buttons: "${key}" is no button number from 1 to ${MAX_PAGE_BUTTON}`);
            }
            reader.ignored.push(`buttons.${key}`);
            continue;
        }
        if (role === 'next' || role === 'prev' || role === 'home') {
            buttons[String(number)] = role;
        } else {
            buttons[String(number)] = checkPageNumber(role, count, `buttons.${key}`);
        }
    }
    return buttons;
}

/**
 * Checks `content.pages` (object or JSON text). An empty value means "no pages". Written values (`strict`) refuse
 * unknown keys, also the reserved `notice`; a stored value (not strict) is read with unknown keys left out, so a value
 * of a later version keeps working.
 *
 * @param raw - value of `content.pages` or of a message
 * @param strict - refuse unknown keys
 */
export function parsePages(raw: unknown, strict = true): ParsedPages {
    const reader = new Reader(strict);
    try {
        return { ok: true, config: readPages(raw, reader), ignored: reader.ignored };
    } catch (error) {
        return { ok: false, error: (error as Error).message, ignored: reader.ignored };
    }
}

function readPages(raw: unknown, reader: Reader): PagesConfig | undefined {
    let value = raw;
    if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
        return undefined;
    }
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            throw new Error('pages is not valid JSON');
        }
    }
    if (!isObject(value)) {
        throw new Error('pages must be an object');
    }
    reader.keys(value, TOP_KEYS, '');
    if (!Array.isArray(value.pages) || value.pages.length > MAX_PAGES - 1) {
        throw new Error(`pages.pages must be a list of up to ${MAX_PAGES - 1} pages (page 1 is the assignment)`);
    }
    if (value.pages.length === 0) {
        return undefined;
    }
    const pages = value.pages.map((page: unknown, index: number) => parsePage(page, index, reader));
    const count = pages.length + 1;
    const config: PagesConfig = { pages, buttons: {}, homeAfterMin: DEFAULT_HOME_AFTER_MIN };
    const startName = checkName(value.startName, 'startName');
    if (startName !== undefined) {
        config.startName = startName;
    }
    if (value.plan !== undefined && value.plan !== null) {
        config.plan = parsePlan(value.plan, count, reader);
    }
    if (value.buttons !== undefined) {
        config.buttons = parseButtons(value.buttons, count, reader);
    }
    if (value.homeAfterMin !== undefined) {
        const home = value.homeAfterMin;
        if (typeof home !== 'number' || !Number.isInteger(home) || home < 0 || home > MAX_HOME_AFTER_MIN) {
            throw new Error(`homeAfterMin must be a whole number from 0 to ${MAX_HOME_AFTER_MIN}`);
        }
        config.homeAfterMin = home;
    }
    return config;
}

/**
 * Number of pages: 1 without `content.pages`.
 *
 * @param config - pages of the tag
 */
export function pageCount(config: PagesConfig | undefined): number {
    return (config?.pages.length ?? 0) + 1;
}

/**
 * Trigger of a page: page 1 uses `content.trigger`; page 2 to n their own trigger with `quiet` and `maxPerDay` of page 1,
 * because those hold for the whole tag.
 *
 * @param config - pages of the tag
 * @param page - page number
 * @param first - trigger of page 1
 */
export function triggerOfPage(config: PagesConfig | undefined, page: number, first: TriggerConfig): TriggerConfig {
    if (page <= 1 || !config) {
        return first;
    }
    const own = config.pages[page - 2]?.trigger ?? { mode: 'command' };
    const merged: TriggerConfig = { ...own };
    if (first.quiet) {
        merged.quiet = first.quiet;
    }
    if (first.maxPerDay !== undefined) {
        merged.maxPerDay = first.maxPerDay;
    }
    return merged;
}

/**
 * Display name of a page: `startName` or the `name` of the page, else its layout id.
 *
 * @param config - pages of the tag
 * @param page - page number
 * @param firstLayout - value of `content.layout`
 */
export function nameOfPage(config: PagesConfig | undefined, page: number, firstLayout: unknown): string {
    if (page <= 1) {
        return config?.startName ?? (typeof firstLayout === 'string' && isLayoutId(firstLayout) ? firstLayout : '');
    }
    const entry = config?.pages[page - 2];
    return entry?.name ?? entry?.layout ?? '';
}

/**
 * Buttons with the role "pages" as numbers.
 *
 * @param config - pages of the tag
 */
export function pageButtons(config: PagesConfig | undefined): number[] {
    return Object.keys(config?.buttons ?? {}).map(Number);
}

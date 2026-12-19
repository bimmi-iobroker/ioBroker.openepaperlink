import { parseCron } from './cron';

/** Quiet time of a tag, "HH:MM" local time; `from` after `to` runs across midnight. */
export interface QuietTime {
    from: string;
    to: string;
}

/** Content of `content.trigger` (3.9). */
export interface TriggerConfig {
    mode: 'change' | 'interval' | 'command';
    debounceSec?: number;
    minIntervalMin?: number;
    intervalMin?: number;
    cron?: string;
    quiet?: QuietTime;
    timeOnly?: boolean;
    /** Mode "change": only these states trigger (default all states of the layout). */
    watch?: string[];
    /** Automatic sends of this tag per day (below the instance value); without it the instance value applies. */
    maxPerDay?: number;
}

/** Default of `content.trigger`: send only by command. */
export const DEFAULT_TRIGGER: TriggerConfig = { mode: 'command' };

/** Default debounce of the mode "change" in seconds. */
export const DEFAULT_DEBOUNCE_SEC = 10;

/** Keys of a trigger. */
export const TRIGGER_KEYS: ReadonlySet<string> = new Set([
    'mode',
    'debounceSec',
    'minIntervalMin',
    'intervalMin',
    'cron',
    'quiet',
    'timeOnly',
    'watch',
    'maxPerDay',
]);
const MAX_PER_DAY = 10_000;

/** Default of the instance setting `maxSendsPerDay`. */
export const DEFAULT_MAX_SENDS_PER_DAY = 48;
const MAX_WATCH = 50;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_MINUTES = 7 * 24 * 60;

function checkNumber(value: unknown, name: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        throw new Error(`${name} must be a number from ${min} to ${max}`);
    }
    return value;
}

/**
 * Checks a trigger (object or JSON text) and returns it normalized (only set keys, `timeOnly` only when true).
 *
 * @param raw - value of `content.trigger` or of a message
 */
export function parseTrigger(raw: unknown): { ok: boolean; trigger?: TriggerConfig; error?: string } {
    try {
        return { ok: true, trigger: normalize(raw) };
    } catch (error) {
        return { ok: false, error: (error as Error).message };
    }
}

function normalize(raw: unknown): TriggerConfig {
    let value = raw;
    if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
        return { ...DEFAULT_TRIGGER };
    }
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            throw new Error('trigger is not valid JSON');
        }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('trigger must be an object');
    }
    const input = value as Record<string, unknown>;
    const unknown = Object.keys(input).filter(key => !TRIGGER_KEYS.has(key));
    if (unknown.length > 0) {
        throw new Error(`unknown trigger keys: ${unknown.join(', ')}`);
    }
    if (input.mode !== 'change' && input.mode !== 'interval' && input.mode !== 'command') {
        throw new Error('mode must be "change", "interval" or "command"');
    }
    const trigger: TriggerConfig = { mode: input.mode };
    if (input.debounceSec !== undefined) {
        trigger.debounceSec = checkNumber(input.debounceSec, 'debounceSec', 1, 3600);
    }
    if (input.intervalMin !== undefined) {
        trigger.intervalMin = checkNumber(input.intervalMin, 'intervalMin', 1, MAX_MINUTES);
    }
    if (input.minIntervalMin !== undefined) {
        trigger.minIntervalMin = checkNumber(input.minIntervalMin, 'minIntervalMin', 1, MAX_MINUTES);
    }
    if (input.maxPerDay !== undefined) {
        const value = checkNumber(input.maxPerDay, 'maxPerDay', 1, MAX_PER_DAY);
        if (!Number.isInteger(value)) {
            throw new Error(`maxPerDay must be a whole number from 1 to ${MAX_PER_DAY}`);
        }
        trigger.maxPerDay = value;
    }
    if (input.cron !== undefined) {
        if (typeof input.cron !== 'string') {
            throw new Error('cron must be a text');
        }
        parseCron(input.cron);
        trigger.cron = input.cron.trim().split(/\s+/).join(' ');
    }
    if (trigger.mode === 'interval' && (trigger.intervalMin === undefined) === (trigger.cron === undefined)) {
        throw new Error('mode "interval" needs either intervalMin or cron');
    }
    if (input.quiet !== undefined) {
        const quiet: Partial<Record<keyof QuietTime, unknown>> | null =
            input.quiet && typeof input.quiet === 'object' ? input.quiet : null;
        if (
            !quiet ||
            typeof quiet.from !== 'string' ||
            typeof quiet.to !== 'string' ||
            !TIME.test(quiet.from) ||
            !TIME.test(quiet.to)
        ) {
            throw new Error('quiet must be {from: "HH:MM", to: "HH:MM"}');
        }
        trigger.quiet = { from: quiet.from, to: quiet.to };
    }
    if (input.timeOnly !== undefined) {
        if (typeof input.timeOnly !== 'boolean') {
            throw new Error('timeOnly must be true or false');
        }
        if (input.timeOnly) {
            trigger.timeOnly = true;
        }
    }
    if (input.watch !== undefined) {
        if (
            !Array.isArray(input.watch) ||
            input.watch.length > MAX_WATCH ||
            input.watch.some(id => typeof id !== 'string' || !/^[^*?\s]+$/.test(id.trim()))
        ) {
            throw new Error(`watch must be a list of up to ${MAX_WATCH} state ids without wildcards`);
        }
        if (trigger.mode !== 'change' && input.watch.length > 0) {
            throw new Error('watch is only for mode "change"');
        }
        const ids = [...new Set((input.watch as string[]).map(id => id.trim()))];
        if (ids.length > 0) {
            trigger.watch = ids;
        }
    }
    return trigger;
}

/**
 * Daily limit of a tag: its own `maxPerDay` when below the instance value, else the instance value (at least 1).
 *
 * @param instanceValue - instance setting `maxSendsPerDay` (0 or missing = default 48)
 * @param trigger - trigger of the tag
 */
export function dailyLimitOf(
    instanceValue: unknown,
    trigger: Pick<TriggerConfig, 'maxPerDay'> | undefined,
): { limit: number; own: boolean } {
    const instance = Math.max(1, Number(instanceValue) || DEFAULT_MAX_SENDS_PER_DAY);
    const own = trigger?.maxPerDay;
    return own !== undefined && own < instance ? { limit: own, own: true } : { limit: instance, own: false };
}

/** Default of the instance setting `maxPressSendsPerDay`. */
export const DEFAULT_MAX_PRESS_SENDS = 20;

/**
 * Sends after button presses a tag may get above its daily limit: the own value when below the instance value.
 *
 * @param instanceValue - instance setting `maxPressSendsPerDay` (missing = default 20, 0 = none)
 * @param own - own value of the tag (`maxPressSendsPerDay` in `settings.buttons`)
 */
export function pressLimitOf(instanceValue: unknown, own: number | undefined): number {
    const given = typeof instanceValue === 'number' || typeof instanceValue === 'string' ? Number(instanceValue) : NaN;
    const instance = instanceValue !== '' && given >= 0 ? given : DEFAULT_MAX_PRESS_SENDS;
    return own === undefined ? instance : Math.min(own, instance);
}

function minuteOfDay(text: string): number {
    const [hours, minutes] = text.split(':').map(Number);
    return hours * 60 + minutes;
}

/**
 * True when the time lies inside the quiet time (start included, end excluded).
 *
 * @param quiet - quiet time
 * @param time - time in ms
 */
export function inQuiet(quiet: QuietTime | undefined, time: number): boolean {
    if (!quiet) {
        return false;
    }
    const from = minuteOfDay(quiet.from);
    const to = minuteOfDay(quiet.to);
    if (from === to) {
        return false;
    }
    const date = new Date(time);
    const now = date.getHours() * 60 + date.getMinutes();
    return from < to ? now >= from && now < to : now >= from || now < to;
}

/**
 * End of the quiet time that contains `time` (the time itself when it is outside).
 *
 * @param quiet - quiet time
 * @param time - time in ms
 */
export function quietEnd(quiet: QuietTime | undefined, time: number): number {
    if (!quiet || !inQuiet(quiet, time)) {
        return time;
    }
    const to = minuteOfDay(quiet.to);
    const end = new Date(time);
    end.setHours(Math.floor(to / 60), to % 60, 0, 0);
    if (end.getTime() <= time) {
        end.setDate(end.getDate() + 1);
    }
    return end.getTime();
}

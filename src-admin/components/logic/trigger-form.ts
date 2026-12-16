/** Trigger of a tag as stored in `content.trigger` (3.9). */
export interface TriggerValue {
    mode: 'change' | 'interval' | 'command';
    debounceSec?: number;
    minIntervalMin?: number;
    intervalMin?: number;
    cron?: string;
    quiet?: { from: string; to: string };
    timeOnly?: boolean;
    watch?: string[];
    maxPerDay?: number;
}

/** Form fields of the trigger section; numbers as typed text, empty = default. */
export interface TriggerForm {
    mode: TriggerValue['mode'];
    debounceSec: string;
    minIntervalMin: string;
    schedule: 'minutes' | 'cron';
    intervalMin: string;
    cron: string;
    quiet: boolean;
    quietFrom: string;
    quietTo: string;
    timeOnly: boolean;
    /** Mode "change": triggering states, one per line or comma separated; empty = all states of the layout */
    watch: string;
    /** Automatic sends of this tag per day; empty = instance value */
    maxPerDay: string;
}

/** Form field that can carry an error. */
export type TriggerField =
    'debounceSec' | 'minIntervalMin' | 'intervalMin' | 'cron' | 'quietFrom' | 'quietTo' | 'watch' | 'maxPerDay';

/** Error of a field: English message key and its arguments. */
export interface TriggerError {
    key: string;
    args?: (string | number)[];
}

/** Instance limits shown and checked by the form. */
export interface TriggerLimits {
    /** Instance minimum interval in minutes; 0 or missing = `maxsleep` of the AP. */
    minIntervalMin?: number;
    /** Automatic sends per tag and day. */
    maxSendsPerDay?: number;
    /** Minimum interval of the tag without its own value as the adapter applies it (instance or AP), in minutes. */
    baseMinIntervalMin?: number;
}

/** Default debounce of the mode "change" in seconds. */
export const DEFAULT_DEBOUNCE_SEC = 10;

/** Default sends per day when the instance gives none. */
export const DEFAULT_MAX_SENDS_PER_DAY = 48;

/** `maxsleep` of the AP assumed when the instance minimum interval is 0. */
export const AP_MAXSLEEP_MIN = 10;

const MAX_MINUTES = 7 * 24 * 60;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

const MSG_RANGE = 'Enter a number from %s to %s';
const MSG_ABOVE_INSTANCE = 'Only values above the instance value (%s min) take effect';
const MSG_INTERVAL = 'Enter the interval in minutes';
const MSG_CRON = 'Enter a cron expression';
const MSG_TIME = 'Time as HH:MM';
const MSG_CRON_FIELDS = 'Cron needs 5 fields: minute hour day month weekday';
const MSG_CRON_FIELD = 'Cron field %s not understood';
const MSG_WATCH = 'State ids without * or ?, at most 50';
const MSG_WHOLE = 'Enter a whole number from %s to %s';
const MSG_RATE_EVERY = 'Sends automatically at most every %s min.';
const MSG_RATE_CRON = 'Sends automatically at most at the cron times, at least %s min apart.';
const MSG_RATE_CHANGE = 'Sends automatically on changes, at least %s min apart.';
const MSG_RATE_CHART = 'The chart also sends about every %s min, even without changes.';
const MSG_RATE_CHART_SCHEDULE = 'The chart is drawn with each send and does not send on its own.';

/** Message keys of the trigger form (for the translation check). */
export const TRIGGER_FORM_MESSAGES = [
    MSG_RANGE,
    MSG_ABOVE_INSTANCE,
    MSG_INTERVAL,
    MSG_CRON,
    MSG_TIME,
    MSG_CRON_FIELDS,
    MSG_CRON_FIELD,
    MSG_WATCH,
    MSG_WHOLE,
    MSG_RATE_EVERY,
    MSG_RATE_CRON,
    MSG_RATE_CHANGE,
    MSG_RATE_CHART,
    MSG_RATE_CHART_SCHEDULE,
];

/** Names of the cron fields in the order of the expression (English message keys). */
export const CRON_FIELD_LABELS = ['minute', 'hour', 'day of month', 'month', 'weekday'];

const CRON_FIELDS: { min: number; max: number }[] = [
    { min: 0, max: 59 },
    { min: 0, max: 23 },
    { min: 1, max: 31 },
    { min: 1, max: 12 },
    { min: 0, max: 7 },
];

function cronValues(text: string, field: { min: number; max: number }, weekday: boolean): number[] | undefined {
    const values = new Set<number>();
    const number = (part: string): number | undefined => {
        if (!/^\d+$/.test(part)) {
            return undefined;
        }
        const value = Number(part);
        return value >= field.min && value <= field.max ? value : undefined;
    };
    for (const part of text.split(',')) {
        const [range, stepText, extra] = part.split('/');
        if (extra !== undefined || range === '') {
            return undefined;
        }
        let step = 1;
        if (stepText !== undefined) {
            if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
                return undefined;
            }
            step = Number(stepText);
        }
        let from: number | undefined;
        let to: number | undefined;
        if (range === '*') {
            from = field.min;
            to = weekday ? 6 : field.max;
        } else if (range.includes('-')) {
            const [a, b, rest] = range.split('-');
            from = number(a);
            to = number(b);
            if (rest !== undefined || from === undefined || to === undefined || from > to) {
                return undefined;
            }
        } else {
            from = number(range);
            to = stepText !== undefined ? field.max : from;
        }
        if (from === undefined || to === undefined) {
            return undefined;
        }
        for (let value = from; value <= to; value += step) {
            values.add(weekday && value === 7 ? 0 : value);
        }
    }
    return [...values];
}

/**
 * Checks a cron expression with five fields (number, `*`, `*\/n`, list, range, range with step) like the adapter.
 *
 * @param text cron expression
 * @returns the error, or the allowed minutes and hours (for the estimate)
 */
export function checkCron(
    text: string,
): { ok: true; minutes: number[]; hours: number[] } | { ok: false; error: TriggerError } {
    const parts = text.trim().split(/\s+/).filter(Boolean);
    if (parts.length !== 5) {
        return { ok: false, error: { key: MSG_CRON_FIELDS } };
    }
    const parsed: number[][] = [];
    for (let i = 0; i < 5; i++) {
        const values = cronValues(parts[i], CRON_FIELDS[i], i === 4);
        if (!values) {
            return { ok: false, error: { key: MSG_CRON_FIELD, args: [CRON_FIELD_LABELS[i]] } };
        }
        parsed.push(values);
    }
    return { ok: true, minutes: parsed[0], hours: parsed[1] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Form fields from the stored trigger (object or JSON text); unreadable or missing values give the default "only by
 * command".
 *
 * @param raw value of `content.trigger`
 * @returns form fields
 */
export function triggerToForm(raw: unknown): TriggerForm {
    let value = raw;
    if (typeof value === 'string') {
        try {
            value = value.trim() === '' ? undefined : JSON.parse(value);
        } catch {
            value = undefined;
        }
    }
    const input = isRecord(value) ? value : {};
    const mode = input.mode === 'change' || input.mode === 'interval' ? input.mode : 'command';
    const num = (entry: unknown): string => (typeof entry === 'number' && Number.isFinite(entry) ? String(entry) : '');
    const quiet = isRecord(input.quiet) ? input.quiet : undefined;
    const cron = typeof input.cron === 'string' ? input.cron : '';
    return {
        mode,
        debounceSec: num(input.debounceSec),
        minIntervalMin: num(input.minIntervalMin),
        schedule: cron !== '' && input.intervalMin === undefined ? 'cron' : 'minutes',
        intervalMin: num(input.intervalMin),
        cron,
        quiet: !!quiet,
        quietFrom: typeof quiet?.from === 'string' ? quiet.from : '23:00',
        quietTo: typeof quiet?.to === 'string' ? quiet.to : '06:00',
        timeOnly: input.timeOnly === true,
        watch: Array.isArray(input.watch) ? input.watch.filter(id => typeof id === 'string').join('\n') : '',
        maxPerDay: num(input.maxPerDay),
    };
}

function readNumber(
    text: string,
    min: number,
    max: number,
    field: TriggerField,
    errors: Partial<Record<TriggerField, TriggerError>>,
): number | undefined {
    if (text.trim() === '') {
        return undefined;
    }
    const value = Number(text.trim());
    if (!Number.isFinite(value) || value < min || value > max) {
        errors[field] = { key: MSG_RANGE, args: [min, max] };
        return undefined;
    }
    return value;
}

/** Result of {@link formToTrigger}. */
export type TriggerResult =
    { ok: true; trigger: TriggerValue } | { ok: false; errors: Partial<Record<TriggerField, TriggerError>> };

/**
 * Builds and checks the trigger from the form with the rules of the adapter (`parseTrigger`): debounce 1 to 3600 s
 * (mode "change"), minimum interval and interval 1 to 10080 min, cron with 5 fields, quiet time as HH:MM. Only the
 * fields of the chosen mode are written; empty fields are left out (default). A minimum interval must lie above the
 * instance value when the instance sets one.
 *
 * @param form form fields
 * @param limits instance limits
 * @returns the trigger or the errors per field
 */
export function formToTrigger(form: TriggerForm, limits: TriggerLimits = {}): TriggerResult {
    const errors: Partial<Record<TriggerField, TriggerError>> = {};
    const trigger: TriggerValue = { mode: form.mode };
    if (form.mode === 'command') {
        return { ok: true, trigger };
    }
    if (form.mode === 'change') {
        const debounce = readNumber(form.debounceSec, 1, 3600, 'debounceSec', errors);
        if (debounce !== undefined) {
            trigger.debounceSec = debounce;
        }
        const watch = [
            ...new Set(
                (form.watch ?? '')
                    .split(/[\n,]/)
                    .map(id => id.trim())
                    .filter(Boolean),
            ),
        ];
        if (watch.length > 50 || watch.some(id => /[*?\s]/.test(id))) {
            errors.watch = { key: MSG_WATCH };
        } else if (watch.length > 0) {
            trigger.watch = watch;
        }
    }
    const minimum = readNumber(form.minIntervalMin, 1, MAX_MINUTES, 'minIntervalMin', errors);
    if (minimum !== undefined) {
        const instance = limits.minIntervalMin ?? 0;
        if (instance > 0 && minimum <= instance) {
            errors.minIntervalMin = { key: MSG_ABOVE_INSTANCE, args: [instance] };
        } else {
            trigger.minIntervalMin = minimum;
        }
    }
    if (form.mode === 'interval') {
        if (form.schedule === 'minutes') {
            const interval = readNumber(form.intervalMin, 1, MAX_MINUTES, 'intervalMin', errors);
            if (interval !== undefined) {
                trigger.intervalMin = interval;
            } else if (!errors.intervalMin) {
                errors.intervalMin = { key: MSG_INTERVAL };
            }
        } else if (form.cron.trim() === '') {
            errors.cron = { key: MSG_CRON };
        } else {
            const cron = checkCron(form.cron);
            if (cron.ok) {
                trigger.cron = form.cron.trim().split(/\s+/).join(' ');
            } else {
                errors.cron = cron.error;
            }
        }
    }
    if (form.quiet) {
        if (!TIME.test(form.quietFrom)) {
            errors.quietFrom = { key: MSG_TIME };
        }
        if (!TIME.test(form.quietTo)) {
            errors.quietTo = { key: MSG_TIME };
        }
        trigger.quiet = { from: form.quietFrom, to: form.quietTo };
    }
    if (form.timeOnly) {
        trigger.timeOnly = true;
    }
    const instanceMax = limits.maxSendsPerDay || DEFAULT_MAX_SENDS_PER_DAY;
    const perDayText = (form.maxPerDay ?? '').trim();
    if (perDayText !== '') {
        const perDay = Number(perDayText);
        if (!Number.isInteger(perDay) || perDay < 1 || perDay > instanceMax) {
            errors.maxPerDay = { key: MSG_WHOLE, args: [1, instanceMax] };
        } else if (perDay < instanceMax) {
            trigger.maxPerDay = perDay;
        }
    }
    return Object.keys(errors).length ? { ok: false, errors } : { ok: true, trigger };
}

/**
 * Rough number of automatic sends per day a trigger asks for: "interval" from the interval or the cron minutes and
 * hours, "change" at most one per minimum interval; capped by the minimum interval (own value, else instance value,
 * else `maxsleep` 10 min). Undefined for "command".
 *
 * @param trigger checked trigger
 * @param limits instance limits
 * @returns sends per day at most, or undefined
 */
export function estimateSendsPerDay(trigger: TriggerValue, limits: TriggerLimits = {}): number | undefined {
    if (trigger.mode === 'command') {
        return undefined;
    }
    const minimum = effectiveMinIntervalMin(trigger, limits);
    const cap = Math.floor(1440 / minimum);
    let wanted = cap;
    if (trigger.mode === 'interval') {
        if (trigger.intervalMin) {
            wanted = Math.ceil(1440 / trigger.intervalMin);
        } else if (trigger.cron) {
            const cron = checkCron(trigger.cron);
            wanted = cron.ok ? cron.minutes.length * cron.hours.length : cap;
        }
    }
    return Math.min(wanted, cap);
}

/**
 * True when the estimate lies above the daily limit of the instance, so that later sends of the day only go by
 * command.
 *
 * @param trigger checked trigger
 * @param limits instance limits
 * @returns over the daily limit
 */
export function exceedsDailyLimit(trigger: TriggerValue, limits: TriggerLimits = {}): boolean {
    const estimate = estimateSendsPerDay(trigger, limits);
    return estimate !== undefined && estimate > dailyLimitOfTrigger(trigger, limits);
}

/**
 * Daily limit that applies to the tag: its own value when below the instance value, else the instance value.
 *
 * @param trigger checked trigger
 * @param limits instance limits
 * @returns sends per day
 */
export function dailyLimitOfTrigger(trigger: Pick<TriggerValue, 'maxPerDay'>, limits: TriggerLimits = {}): number {
    const instance = limits.maxSendsPerDay || DEFAULT_MAX_SENDS_PER_DAY;
    return trigger.maxPerDay !== undefined && trigger.maxPerDay < instance ? trigger.maxPerDay : instance;
}

/**
 * Minimum interval the adapter applies to automatic sends: the base value (instance value, else the sleep time of the
 * AP, else 10 min) or the own value of the tag when it is longer, at least 1 min.
 *
 * @param trigger checked trigger
 * @param limits instance limits
 * @returns minutes
 */
export function effectiveMinIntervalMin(
    trigger: Pick<TriggerValue, 'minIntervalMin'>,
    limits: TriggerLimits = {},
): number {
    const base = limits.baseMinIntervalMin ?? (limits.minIntervalMin || AP_MAXSLEEP_MIN);
    return Math.max(1, base, trigger.minIntervalMin ?? 0);
}

/**
 * How often a tag sends automatically at most, as message keys with arguments: the schedule raised to the minimum
 * interval, and for a chart in mode "change" its own redraw (bucket length, at least the minimum interval). In mode
 * "interval" a chart only draws with the scheduled sends. Empty for "command".
 *
 * @param trigger checked trigger
 * @param limits instance limits
 * @param chartBucketMs shortest bucket of the charts of the layout in ms, 0 without a chart
 * @returns messages
 */
export function triggerRate(trigger: TriggerValue, limits: TriggerLimits = {}, chartBucketMs = 0): TriggerError[] {
    if (trigger.mode === 'command') {
        return [];
    }
    const minimum = effectiveMinIntervalMin(trigger, limits);
    const result: TriggerError[] = [];
    if (trigger.mode === 'interval') {
        result.push(
            trigger.cron
                ? { key: MSG_RATE_CRON, args: [minimum] }
                : { key: MSG_RATE_EVERY, args: [Math.max(trigger.intervalMin ?? 0, minimum)] },
        );
        if (chartBucketMs > 0) {
            result.push({ key: MSG_RATE_CHART_SCHEDULE });
        }
        return result;
    }
    result.push({ key: MSG_RATE_CHANGE, args: [minimum] });
    if (chartBucketMs > 0) {
        result.push({ key: MSG_RATE_CHART, args: [Math.max(Math.round(chartBucketMs / 60_000), minimum)] });
    }
    return result;
}

/** Sends of a tag today, split into automatic sends and sends by hand when the automatic ones are counted. */
export type SendsTodaySplit = { counted: true; auto: number; byHand: number } | { counted: false; total: number };

/**
 * Splits the sends of today for the hint at the daily limit. Without a value of `content.sendsTodayAuto` (new state,
 * not written yet today) the split is unknown, so only the total is shown.
 *
 * @param sendsToday - `content.sendsToday`
 * @param sendsTodayAuto - `content.sendsTodayAuto`, `null` without a value of today
 */
export function splitSendsToday(
    sendsToday: number | undefined,
    sendsTodayAuto: number | null | undefined,
): SendsTodaySplit {
    const total = Math.max(0, sendsToday ?? 0);
    if (typeof sendsTodayAuto !== 'number' || !Number.isFinite(sendsTodayAuto)) {
        return { counted: false, total };
    }
    const auto = Math.min(total, Math.max(0, sendsTodayAuto));
    return { counted: true, auto, byHand: total - auto };
}

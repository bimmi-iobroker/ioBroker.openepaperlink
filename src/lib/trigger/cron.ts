/** Parsed cron expression: allowed values per field, sorted. */
export interface CronSpec {
    minute: number[];
    hour: number[];
    day: number[];
    month: number[];
    weekday: number[];
    dayRestricted: boolean;
    weekdayRestricted: boolean;
}

const FIELDS: { name: string; min: number; max: number }[] = [
    { name: 'minute', min: 0, max: 59 },
    { name: 'hour', min: 0, max: 23 },
    { name: 'day of month', min: 1, max: 31 },
    { name: 'month', min: 1, max: 12 },
    { name: 'weekday', min: 0, max: 7 },
];

const SEARCH_LIMIT_MS = 5 * 366 * 24 * 3600_000;

function parseNumber(text: string, field: (typeof FIELDS)[number]): number {
    if (!/^\d+$/.test(text)) {
        throw new Error(`cron ${field.name}: "${text}" is not a number`);
    }
    const value = Number(text);
    if (value < field.min || value > field.max) {
        throw new Error(`cron ${field.name}: ${value} outside ${field.min}-${field.max}`);
    }
    return value;
}

function parseField(text: string, field: (typeof FIELDS)[number]): number[] {
    const values = new Set<number>();
    for (const part of text.split(',')) {
        const [range, stepText, extra] = part.split('/');
        if (extra !== undefined || range === '') {
            throw new Error(`cron ${field.name}: "${part}" not understood`);
        }
        let step = 1;
        if (stepText !== undefined) {
            if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
                throw new Error(`cron ${field.name}: step "${stepText}" not understood`);
            }
            step = Number(stepText);
        }
        let from: number;
        let to: number;
        if (range === '*') {
            from = field.min;
            to = field.name === 'weekday' ? 6 : field.max;
        } else if (range.includes('-')) {
            const [a, b, rest] = range.split('-');
            if (rest !== undefined) {
                throw new Error(`cron ${field.name}: range "${range}" not understood`);
            }
            from = parseNumber(a, field);
            to = parseNumber(b, field);
            if (from > to) {
                throw new Error(`cron ${field.name}: range "${range}" runs backwards`);
            }
        } else {
            from = parseNumber(range, field);
            to = stepText !== undefined ? field.max : from;
        }
        for (let value = from; value <= to; value += step) {
            values.add(field.name === 'weekday' && value === 7 ? 0 : value);
        }
    }
    return [...values].sort((a, b) => a - b);
}

/**
 * Parses a cron expression with five fields (minute, hour, day of month, month, weekday). Each field takes a number,
 * `*`, `*\/n`, a list (`1,5`) or a range (`1-5`, also with step `1-30/5`). Weekday 0 and 7 are Sunday. As in vixie
 * cron, day of month and weekday are combined with OR only when both fields do not start with `*`.
 *
 * @param text - cron expression
 */
export function parseCron(text: string): CronSpec {
    const parts = String(text).trim().split(/\s+/);
    if (parts.length !== 5) {
        throw new Error(`cron needs 5 fields, got ${parts.length}`);
    }
    const [minute, hour, day, month, weekday] = parts.map((part, index) => parseField(part, FIELDS[index]));
    return {
        minute,
        hour,
        day,
        month,
        weekday,
        dayRestricted: !parts[2].startsWith('*'),
        weekdayRestricted: !parts[4].startsWith('*'),
    };
}

function dayMatches(spec: CronSpec, date: Date): boolean {
    const byDay = spec.day.includes(date.getDate());
    const byWeekday = spec.weekday.includes(date.getDay());
    if (spec.dayRestricted && spec.weekdayRestricted) {
        return byDay || byWeekday;
    }
    return byDay && byWeekday;
}

/**
 * First full minute strictly after `after` (local time) that matches the expression; undefined when there is none
 * within five years (for example 31 February).
 *
 * @param spec - parsed expression
 * @param after - time in ms
 */
export function nextCronTime(spec: CronSpec, after: number): number | undefined {
    const date = new Date(after);
    date.setSeconds(0, 0);
    date.setMinutes(date.getMinutes() + 1);
    const limit = after + SEARCH_LIMIT_MS;
    while (date.getTime() <= limit) {
        if (!spec.month.includes(date.getMonth() + 1)) {
            date.setMonth(date.getMonth() + 1, 1);
            date.setHours(0, 0, 0, 0);
            continue;
        }
        if (!dayMatches(spec, date)) {
            date.setDate(date.getDate() + 1);
            date.setHours(0, 0, 0, 0);
            continue;
        }
        if (!spec.hour.includes(date.getHours())) {
            date.setHours(date.getHours() + 1, 0, 0, 0);
            continue;
        }
        if (!spec.minute.includes(date.getMinutes())) {
            date.setMinutes(date.getMinutes() + 1, 0, 0);
            continue;
        }
        return date.getTime();
    }
    return undefined;
}

import type { SinceUnit, ioBrokerLikeValue } from './model';

/** Time and language a render uses for "time since" texts and for the days in conditions. */
export interface TimeContext {
    /** Present time in ms, default the clock of the system. */
    now?: number;
    /** Language of the words, e.g. `de`; default English. */
    language?: string;
}

const HOUR_MS = 60 * 60_000;

/**
 * Time stamp in ms of a value: a number in ms or a date text, `undefined` when it is none.
 *
 * @param value - state value
 */
export function timeStampOf(value: ioBrokerLikeValue | undefined): number | undefined {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
        return undefined;
    }
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : undefined;
}

/**
 * Calendar days from a time to now in local time (0 = today, also for a time in the future).
 *
 * @param at - time in ms
 * @param now - present time in ms
 */
export function daysSince(at: number, now: number): number {
    const day = (time: number): number => {
        const date = new Date(time);
        return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    };
    return Math.max(0, Math.round((day(now) - day(at)) / (24 * HOUR_MS)));
}

/**
 * Text "time since": `day` gives "today", "yesterday", "3 days ago"; `hour` gives "5 hours ago" and below one hour the
 * time of day; `auto` is `hour` below 24 hours, else `day`. A time in the future counts as today.
 *
 * @param at - time in ms
 * @param since - unit
 * @param time - present time and language
 */
export function sinceText(at: number, since: SinceUnit, time: TimeContext = {}): string {
    const now = time.now ?? Date.now();
    const words = new Intl.RelativeTimeFormat(time.language ?? 'en', { numeric: 'auto' });
    const plain = (text: string): string => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u00a0\u202f]/g, ' ');
    const age = now - at;
    if (age >= 0 && usesHours(age, since)) {
        if (age < HOUR_MS) {
            const date = new Date(at);
            const two = (value: number): string => String(value).padStart(2, '0');
            return `${two(date.getHours())}:${two(date.getMinutes())}`;
        }
        return plain(words.format(-Math.floor(age / HOUR_MS), 'hour'));
    }
    const days = daysSince(at, now);
    return plain(words.format(days === 0 ? 0 : -days, 'day'));
}

/**
 * Keeps a number and the word behind it on one line when the text wraps ("il y a" / "3 jours"): joins them with a no-break
 * space, which `wrapWords` draws as a normal one.
 *
 * @param text - text of `sinceText`
 */
export function keepNumberAndUnit(text: string): string {
    return text.replace(/(\d) (?=\S)/g, '$1\u00a0');
}

/**
 * Time at which the text of `sinceText` changes next: the next full hour since the time, or the next midnight.
 *
 * @param at - time in ms
 * @param since - unit
 * @param now - present time in ms
 */
export function nextSinceChange(at: number, since: SinceUnit, now: number): number {
    const age = now - at;
    if (age < 0 && since !== 'day') {
        return at;
    }
    if (usesHours(age, since)) {
        return at + (Math.floor(age / HOUR_MS) + 1) * HOUR_MS;
    }
    return nextMidnight(Math.max(at, now));
}

/**
 * Start of the next day in local time.
 *
 * @param now - time in ms
 */
export function nextMidnight(now: number): number {
    const date = new Date(now);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

function usesHours(age: number, since: SinceUnit): boolean {
    return since === 'hour' || (since === 'auto' && age < 24 * HOUR_MS);
}

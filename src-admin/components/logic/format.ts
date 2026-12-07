import type { Translatable } from '../../../src/lib/ui/ui-types';

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
    ['second', 1_000],
];

/**
 * Resolves a translatable ioBroker name.
 *
 * @param text plain string or object with one text per language
 * @param lang UI language
 * @returns the text in `lang`, else English, else the first entry
 */
export function resolveText(text: Translatable | null | undefined, lang: string): string {
    if (text === null || text === undefined) {
        return '';
    }
    if (typeof text === 'string') {
        return text;
    }
    return text[lang] ?? text.en ?? Object.values(text)[0] ?? '';
}

/**
 * Formats a time relative to `now`, for example "vor 5 Min.".
 *
 * @param ts time in ms since epoch
 * @param now current time in ms since epoch
 * @param lang UI language
 * @returns the relative time or an empty string
 */
export function formatRelative(ts: number | null | undefined, now: number, lang: string): string {
    if (ts === null || ts === undefined) {
        return '';
    }
    const diff = ts - now;
    const abs = Math.abs(diff);
    const format = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' });
    for (const [unit, ms] of RELATIVE_UNITS) {
        if (abs >= ms) {
            return format.format(Math.trunc(diff / ms), unit);
        }
    }
    return format.format(0, 'second');
}

/**
 * Relative time of a moment in the past ("Last seen"); a moment a little in the future (clock difference to the AP)
 * reads as now.
 *
 * @param ts time in ms since epoch
 * @param now current time in ms since epoch
 * @param lang UI language
 * @returns the relative time or an empty string
 */
export function formatPast(ts: number | null | undefined, now: number, lang: string): string {
    if (ts !== null && ts !== undefined && ts > now && ts - now < 60_000) {
        return formatRelative(now, now, lang);
    }
    return formatRelative(ts, now, lang);
}

/**
 * Formats date and time.
 *
 * @param ts time in ms since epoch
 * @param lang UI language
 * @param timeZone optional IANA time zone
 * @returns the formatted time or an empty string
 */
export function formatAbsolute(ts: number | null | undefined, lang: string, timeZone?: string): string {
    if (ts === null || ts === undefined) {
        return '';
    }
    return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(ts);
}

/**
 * Formats a size in bytes.
 *
 * @param bytes size or null
 * @param lang UI language
 * @returns size with B, kB or MB
 */
export function formatBytes(bytes: number | null | undefined, lang: string): string {
    if (bytes === null || bytes === undefined) {
        return '';
    }
    const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    if (bytes < 1024) {
        return `${number.format(bytes)} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${number.format(bytes / 1024)} kB`;
    }
    return `${number.format(bytes / (1024 * 1024))} MB`;
}

/**
 * Amount in USD with three decimals for the cost of AI pictures (`0.034`, in German `0,034`).
 *
 * @param value - amount in USD
 * @param lang - UI language
 * @returns the amount without the unit
 */
export function formatUsd(value: number, lang: string): string {
    return new Intl.NumberFormat(lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(value);
}

import { shortTimeText } from '../ap/health-texts';
import { MONITOR_LANGUAGES, MONITOR_TEXTS, type MonitorLanguage, type MonitorTextKey } from './monitor-text-table';

/** Battery forecast of a tag (`battery-forecast.ts`) as it appears in texts. */
export type BatteryAdvice =
    | { type: 'number'; months: number; minMonths: number; maxMonths: number; noLoad: boolean }
    | { type: 'level'; level: 'full' | 'last' | 'weak' | 'empty' | 'good' | 'low' | 'border' }
    | { type: 'none'; reason: 'history' | 'flat' | 'temperature' | 'unknown' | 'top' };

/** Subject of a monitoring line: an AP or a tag. */
export interface MonitorSubject {
    apKey: string;
    mac?: string;
    alias?: string;
}

/** One line of a monitoring message, built from facts. */
export type MonitorLine =
    | (MonitorSubject & {
          kind: 'battery';
          mac: string;
          voltage: number;
          threshold: number;
          empty: boolean;
          advice: BatteryAdvice;
      })
    | (MonitorSubject & { kind: 'tagSilent'; mac: string; lastCheckinMs: number; expectedMs?: number })
    | (MonitorSubject & { kind: 'apNoCheckin'; lastCheckinMs?: number; watched: number })
    | (MonitorSubject & { kind: 'apCrash'; bootTime: number; crashText: string; crashes: number })
    | (MonitorSubject & { kind: 'apRadioDown'; sinceMs: number })
    | (MonitorSubject & { kind: 'apUnreachable'; sinceMs: number })
    | (MonitorSubject & {
          kind: 'back';
          of: 'tagSilent' | 'apNoCheckin' | 'apRadioDown' | 'apUnreachable' | 'battery';
          durationMs: number;
          voltage?: number;
      })
    | (MonitorSubject & { kind: 'batteryChanged'; mac: string; voltage: number })
    | (MonitorSubject & { kind: 'frequent' });

const COMMA_LANGUAGES = new Set<MonitorLanguage>(['de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk']);
const DAY_MS = 86_400_000;
const DAYS_PER_MONTH = 30.44;

/**
 * Language of the messages from the system language (`system.config` `common.language`); English otherwise.
 *
 * @param language - system language
 */
export function monitorLanguage(language: unknown): MonitorLanguage {
    return typeof language === 'string' && (MONITOR_LANGUAGES as readonly string[]).includes(language)
        ? (language as MonitorLanguage)
        : 'en';
}

/**
 * A text template with its placeholders filled.
 *
 * @param language - language
 * @param key - template
 * @param values - placeholder values
 */
export function monitorText(
    language: MonitorLanguage,
    key: MonitorTextKey,
    values: Record<string, string | number> = {},
): string {
    const template = MONITOR_TEXTS[language][key] ?? MONITOR_TEXTS.en[key];
    return template.replace(/\{(\w+)\}/g, (all, name: string) =>
        Object.hasOwn(values, name) ? String(values[name]) : all,
    );
}

/**
 * Number with a fixed number of decimals in the format of the language.
 *
 * @param language - language
 * @param value - number
 * @param digits - decimals
 */
export function numberText(language: MonitorLanguage, value: number, digits: number): string {
    const text = value.toFixed(digits);
    return COMMA_LANGUAGES.has(language) ? text.replace('.', ',') : text;
}

/**
 * Duration in minutes, hours or days.
 *
 * @param language - language
 * @param ms - duration in ms
 */
export function durationText(language: MonitorLanguage, ms: number): string {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    if (minutes < 90) {
        return monitorText(language, 'unitMin', { count: minutes });
    }
    const hours = Math.round(ms / 3_600_000);
    if (hours < 48) {
        return monitorText(language, 'unitHours', { count: hours });
    }
    return monitorText(language, 'unitDays', { count: Math.round(ms / DAY_MS) });
}

function periodCount(months: number, weeks: boolean): number {
    return Math.max(1, Math.round(weeks ? (months * DAYS_PER_MONTH) / 7 : months));
}

function periodText(language: MonitorLanguage, months: number, weeks: boolean): string {
    if (months > 24) {
        return monitorText(language, 'moreThan2Years');
    }
    return monitorText(language, weeks ? 'weeks' : 'months', { count: periodCount(months, weeks) });
}

function boundText(language: MonitorLanguage, months: number, weeks: boolean): string {
    return months > 24 ? monitorText(language, 'moreThan2Years') : String(periodCount(months, weeks));
}

/**
 * Text of a battery forecast: time with range, level text or "no statement" with the reason.
 *
 * @param language - language
 * @param advice - forecast
 */
export function adviceText(language: MonitorLanguage, advice: BatteryAdvice): string {
    if (advice.type === 'level') {
        const keys: Record<typeof advice.level, MonitorTextKey> = {
            full: 'levelFull',
            last: 'levelLast',
            weak: 'levelWeak',
            empty: 'levelEmpty',
            good: 'levelGood',
            low: 'levelLow',
            border: 'levelBorder',
        };
        return monitorText(language, keys[advice.level]);
    }
    if (advice.type === 'none') {
        const reasons: Record<typeof advice.reason, MonitorTextKey> = {
            history: 'reasonHistory',
            flat: 'reasonFlat',
            temperature: 'reasonTemperature',
            unknown: 'reasonUnknown',
            top: 'reasonTop',
        };
        return monitorText(language, 'none', { reason: monitorText(language, reasons[advice.reason]) });
    }
    const weeks = advice.months < 2;
    const value = periodText(language, advice.months, weeks);
    const range = monitorText(language, 'range', {
        low: boundText(language, advice.minMonths, weeks),
        high: boundText(language, advice.maxMonths, weeks),
    });
    return monitorText(language, advice.noLoad ? 'noLoad' : 'lasts', { value, range });
}

/**
 * Name of a tag in the messages: the alias, the MAC only without alias; never both.
 *
 * @param language - language
 * @param subject - tag
 */
export function tagName(language: MonitorLanguage, subject: MonitorSubject): string {
    const name = subject.alias ? `"${subject.alias}"` : (subject.mac ?? '?');
    return monitorText(language, 'tag', { name });
}

/**
 * Text of one line.
 *
 * @param language - language
 * @param line - facts
 * @param nowMs - current time (for `15:39` or the date)
 */
export function lineText(language: MonitorLanguage, line: MonitorLine, nowMs: number): string {
    const time = (ms: number): string => shortTimeText(ms, nowMs);
    const ap = line.apKey;
    const tag = tagName(language, line);
    switch (line.kind) {
        case 'battery':
            return monitorText(language, line.empty ? 'batteryEmpty' : 'battery', {
                tag,
                ap,
                volt: numberText(language, line.voltage, 2),
                limit: numberText(language, line.threshold, 2),
                advice: adviceText(language, line.advice),
            });
        case 'tagSilent':
            return line.expectedMs !== undefined
                ? monitorText(language, 'tagSilentExpected', {
                      tag,
                      ap,
                      time: time(line.lastCheckinMs),
                      expected: time(line.expectedMs),
                  })
                : monitorText(language, 'tagSilent', { tag, ap, time: time(line.lastCheckinMs) });
        case 'apNoCheckin':
            return monitorText(language, 'apNoCheckin', {
                ap,
                time: line.lastCheckinMs !== undefined ? time(line.lastCheckinMs) : '?',
                count: line.watched,
            });
        case 'apCrash':
            return monitorText(language, line.crashes > 1 ? 'apCrashSeries' : 'apCrash', {
                ap,
                time: time(line.bootTime),
                count: line.crashes,
                text: line.crashText,
            });
        case 'apRadioDown':
            return monitorText(language, 'apRadioDown', { ap, time: time(line.sinceMs) });
        case 'apUnreachable':
            return monitorText(language, 'apUnreachable', { ap, time: time(line.sinceMs) });
        case 'back': {
            const duration = durationText(language, line.durationMs);
            const keys: Record<typeof line.of, MonitorTextKey> = {
                tagSilent: 'backTag',
                apNoCheckin: 'backApNoCheckin',
                apRadioDown: 'backApRadio',
                apUnreachable: 'backApUnreachable',
                battery: 'backBattery',
            };
            return monitorText(language, keys[line.of], {
                tag,
                ap,
                duration,
                volt: numberText(language, line.voltage ?? 0, 2),
            });
        }
        case 'batteryChanged':
            return monitorText(language, 'batteryChanged', { tag, volt: numberText(language, line.voltage, 2) });
        case 'frequent':
            return monitorText(language, 'frequent', { subject: line.mac ? tag : `AP ${ap}` });
    }
}

/** What the address filter hides. */
export interface AddressFilter {
    /** Host names and addresses of the adapter host and of the APs. */
    names: string[];
}

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;
const IPV6_CANDIDATE = /(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}/gi;

/**
 * Replaces IPv4 and IPv6 addresses and the given host names by `<address>`; times like `23:05:12` stay.
 *
 * @param text - finished message
 * @param filter - names to hide
 */
export function hideAddresses(text: string, filter: AddressFilter): string {
    let result = text.replace(IPV4, '<address>');
    result = result.replace(IPV6_CANDIDATE, found =>
        found.includes('::') || /[a-f]/i.test(found) || (found.match(/:/g)?.length ?? 0) >= 4 ? '<address>' : found,
    );
    const names = [...new Set(filter.names.map(name => name.trim()).filter(name => name.length >= 3))].sort(
        (a, b) => b.length - a.length,
    );
    for (const name of names) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        result = result.replace(new RegExp(`(?<![\\w.-])${escaped}(?![\\w-])`, 'gi'), '<address>');
    }
    return result;
}

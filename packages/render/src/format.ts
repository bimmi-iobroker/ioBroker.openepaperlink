import type { CompareOp, StateSnapshot, StateUse, Threshold, ValueFormat, ioBrokerLikeValue } from './model';
import { daysSince, sinceText, timeStampOf, type TimeContext } from './since';

/**
 * Replaces `{{param.key}}` placeholders by parameter values.
 *
 * @param text - text with placeholders
 * @param params - parameter values
 */
export function applyParams(text: string, params: Record<string, unknown>): string {
    return text.replace(/\{\{\s*param\.([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
        const value = params[key];
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            return String(value);
        }
        return value === undefined || value === null ? '' : JSON.stringify(value);
    });
}

const STATE_PLACEHOLDER = /\{\{\s*state:([^{}\s]+)\s*\}\}/g;

/**
 * Replaces `{{state:id}}` placeholders by the plain state value (empty when the state has no value).
 *
 * @param text - text with placeholders
 * @param states - state values
 */
export function applyStates(text: string, states: Record<string, StateSnapshot | undefined> = {}): string {
    return text.replace(STATE_PLACEHOLDER, (_match, id: string) => formatValue(states[id]?.val ?? null));
}

/**
 * State ids used as `{{state:id}}` in a text.
 *
 * @param text - text with placeholders
 */
export function textStateIds(text: string): string[] {
    return [...text.matchAll(STATE_PLACEHOLDER)].map(match => match[1]);
}

/**
 * Formats a date with the tokens YYYY, YY, MM, DD, hh, mm, ss (local time).
 *
 * @param date - date
 * @param pattern - pattern, e.g. `DD.MM.YYYY hh:mm`
 */
export function formatDate(date: Date, pattern: string): string {
    const pad = (value: number): string => String(value).padStart(2, '0');
    return pattern.replace(/YYYY|YY|MM|DD|hh|mm|ss/g, token => {
        switch (token) {
            case 'YYYY':
                return String(date.getFullYear());
            case 'YY':
                return pad(date.getFullYear() % 100);
            case 'MM':
                return pad(date.getMonth() + 1);
            case 'DD':
                return pad(date.getDate());
            case 'hh':
                return pad(date.getHours());
            case 'mm':
                return pad(date.getMinutes());
            default:
                return pad(date.getSeconds());
        }
    });
}

/**
 * Formats a value: number with decimals, separator, factor and unit, a date or the time since it (with unit), or plain
 * text.
 *
 * @param value - raw value
 * @param format - format options
 * @param time - present time and language for `since`
 */
export function formatValue(value: ioBrokerLikeValue, format: ValueFormat = {}, time: TimeContext = {}): string {
    if (format.since) {
        const at = timeStampOf(value);
        return at === undefined ? '' : `${sinceText(at, format.since, time)}${format.unit ?? ''}`;
    }
    if (format.date) {
        const date =
            typeof value === 'number' ? new Date(value) : typeof value === 'string' ? new Date(value) : undefined;
        if (!date || Number.isNaN(date.getTime())) {
            return '';
        }
        const text = formatDate(date, format.date);
        return format.unit ? `${text}${format.unit}` : text;
    }
    let text: string;
    if (typeof value === 'number' || (typeof value === 'string' && format.decimals !== undefined && value !== '')) {
        const number = Number(value) * (format.factor ?? 1);
        if (Number.isNaN(number)) {
            return '';
        }
        text = format.decimals !== undefined ? number.toFixed(format.decimals) : String(number);
        if (format.decimalSeparator) {
            text = text.replace('.', format.decimalSeparator);
        }
    } else if (typeof value === 'boolean') {
        text = value ? 'true' : 'false';
    } else {
        text = value === null ? '' : String(value);
    }
    return format.unit ? `${text}${format.unit}` : text;
}

/**
 * Picks the value of a state snapshot: value, time stamp, last change or the days since the time stamp in the value.
 *
 * @param snapshot - state
 * @param use - which part
 * @param now - present time in ms for `days`
 */
export function snapshotValue(
    snapshot: StateSnapshot | undefined,
    use: StateUse = 'val',
    now: number = Date.now(),
): ioBrokerLikeValue {
    if (!snapshot) {
        return null;
    }
    if (use === 'ts') {
        return snapshot.ts ?? null;
    }
    if (use === 'lc') {
        return snapshot.lc ?? null;
    }
    if (use === 'days') {
        const at = timeStampOf(snapshot.val);
        return at === undefined ? null : daysSince(at, now);
    }
    return snapshot.val;
}

/**
 * Compares a value with a fixed value. A numeric right side compares numerically (`Number(value)`), any other
 * right side strictly.
 *
 * @param value - left side
 * @param op - comparison operator
 * @param expected - right side
 */
export function compareValues(value: ioBrokerLikeValue, op: CompareOp, expected: number | string | boolean): boolean {
    const a = typeof expected === 'number' ? Number(value) : value;
    const b = expected;
    switch (op) {
        case '<':
            return (a as number) < (b as number);
        case '<=':
            return (a as number) <= (b as number);
        case '>':
            return (a as number) > (b as number);
        case '>=':
            return (a as number) >= (b as number);
        case '==':
            return a === b;
        case '!=':
            return a !== b;
        default:
            return false;
    }
}

/**
 * Returns the colour of the first matching threshold.
 *
 * @param value - raw value
 * @param thresholds - rules in order
 */
export function thresholdColor(value: ioBrokerLikeValue, thresholds: Threshold[] = []): string | undefined {
    return thresholds.find(rule => compareValues(value, rule.op, rule.value))?.color;
}

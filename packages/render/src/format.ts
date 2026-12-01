import type { StateSnapshot, Threshold, ValueFormat, ioBrokerLikeValue } from './model';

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
 * Formats a value: number with decimals, separator, factor and unit, or a date, or plain text.
 *
 * @param value - raw value
 * @param format - format options
 */
export function formatValue(value: ioBrokerLikeValue, format: ValueFormat = {}): string {
    if (format.date) {
        const date =
            typeof value === 'number' ? new Date(value) : typeof value === 'string' ? new Date(value) : undefined;
        if (!date || Number.isNaN(date.getTime())) {
            return '';
        }
        return formatDate(date, format.date);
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
 * Picks the value of a state snapshot: value, time stamp or last change.
 *
 * @param snapshot - state
 * @param use - which part
 */
export function snapshotValue(
    snapshot: StateSnapshot | undefined,
    use: 'val' | 'ts' | 'lc' = 'val',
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
    return snapshot.val;
}

/**
 * Returns the colour of the first matching threshold.
 *
 * @param value - raw value
 * @param thresholds - rules in order
 */
export function thresholdColor(value: ioBrokerLikeValue, thresholds: Threshold[] = []): string | undefined {
    for (const rule of thresholds) {
        const a = typeof rule.value === 'number' ? Number(value) : value;
        const b = rule.value;
        let match = false;
        switch (rule.op) {
            case '<':
                match = (a as number) < (b as number);
                break;
            case '<=':
                match = (a as number) <= (b as number);
                break;
            case '>':
                match = (a as number) > (b as number);
                break;
            case '>=':
                match = (a as number) >= (b as number);
                break;
            case '==':
                match = a === b;
                break;
            case '!=':
                match = a !== b;
                break;
        }
        if (match) {
            return rule.color;
        }
    }
    return undefined;
}

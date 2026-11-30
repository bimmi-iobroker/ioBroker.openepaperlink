import type { ApFieldSchema } from './ui-types';

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_v, i) => from + i);

/**
 * Fields of the "Configuration" tab of the AP web interface in its order (`/save_apcfg`, 01 1.4), without
 * `repo` and `env` (update tab only). Option values as offered by the AP web interface.
 */
export const AP_UI_FIELDS: ApFieldSchema[] = [
    { key: 'alias', kind: 'text', radio: false, maxLength: 31 },
    { key: 'channel', kind: 'select', options: [0, 11, 15, 20, 25, 26, 27], radio: true },
    { key: 'subghzchannel', kind: 'select', options: [0, ...range(100, 105), ...range(200, 205)], radio: true },
    { key: 'ble', kind: 'select', options: [0, 1], radio: true },
    { key: 'led', kind: 'select', options: [0, 15, 31, 127, 191, 255], radio: false },
    { key: 'tft', kind: 'select', options: [0, 20, 64, 128, 192, 255], radio: false },
    { key: 'language', kind: 'select', options: range(0, 11), radio: false },
    { key: 'maxsleep', kind: 'select', options: [0, 5, 10, 30, 60], radio: false },
    { key: 'stopsleep', kind: 'select', options: [0, 1], radio: false },
    { key: 'sleeptime1', kind: 'hour', radio: false },
    { key: 'sleeptime2', kind: 'hour', radio: false },
    { key: 'nightlyreboot', kind: 'select', options: [0, 1], radio: false },
    { key: 'preview', kind: 'select', options: [1, 0], radio: false },
    { key: 'lock', kind: 'select', options: [0, 1, 2], radio: false },
    { key: 'wifipower', kind: 'select', options: [78, 76, 74, 68, 60, 52, 44, 34, 28, 20, 8], radio: true },
    { key: 'timezone', kind: 'timezone', radio: false, maxLength: 63 },
    { key: 'discovery', kind: 'select', options: [0, 1], radio: true },
    { key: 'showtimestamp', kind: 'select', options: [0, 1], radio: false },
];

/**
 * Fields for one AP, reduced by its build keys like the AP web interface does.
 *
 * @param build - build keys of `/get_ap_config` (`C6`, `H2`, `hasBLE`, `hasSubGhz`)
 */
export function schemaFor(build: Record<string, string | number | undefined>): ApFieldSchema[] {
    const flag = (key: string): boolean | undefined =>
        build[key] === undefined ? undefined : Number(build[key]) === 1;
    return AP_UI_FIELDS.filter(field => {
        if (field.key === 'ble') {
            return flag('hasBLE') !== false;
        }
        if (field.key === 'subghzchannel') {
            return flag('hasSubGhz') !== false;
        }
        return true;
    }).map(field =>
        field.key === 'channel' && (flag('C6') || flag('H2'))
            ? { ...field, options: field.options?.filter(value => value !== 27) }
            : field,
    );
}

export interface ApWritePlan {
    send: Record<string, string | number>;
    invalid: Record<string, string>;
    needConfirm: string[];
}

function normalize(field: ApFieldSchema, raw: unknown): { value: string | number } | { error: string } {
    if (field.kind === 'text' || field.kind === 'timezone') {
        const text = typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : '';
        if (field.maxLength !== undefined && text.length > field.maxLength) {
            return { error: `longer than ${field.maxLength} characters` };
        }
        if (field.kind === 'timezone' && text.trim() === '') {
            return { error: 'time zone required' };
        }
        return { value: text };
    }
    const number = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isInteger(number)) {
        return { error: 'not a whole number' };
    }
    if (field.kind === 'hour') {
        return number >= 0 && number <= 23 ? { value: number } : { error: 'hour must be 0 to 23' };
    }
    return field.options?.includes(number) ? { value: number } : { error: 'value not offered by the AP' };
}

/**
 * Checks all values of the AP dialog and plans one `/save_apcfg`: only changed keys are sent, `sleeptime1` and
 * `sleeptime2` always together; changed radio and discovery fields need a confirmation (rule of 3.2 and 3.7).
 *
 * @param values - values of the dialog
 * @param current - settings read from the AP
 * @param schema - fields of this AP
 * @param confirmed - radio keys the user confirmed
 */
export function planApWrite(
    values: Record<string, unknown>,
    current: Record<string, string | number | undefined>,
    schema: ApFieldSchema[],
    confirmed: string[],
): ApWritePlan {
    const plan: ApWritePlan = { send: {}, invalid: {}, needConfirm: [] };
    for (const [key, raw] of Object.entries(values)) {
        const field = schema.find(f => f.key === key);
        if (!field) {
            plan.invalid[key] = 'not writable from the dialog';
            continue;
        }
        const checked = normalize(field, raw);
        if ('error' in checked) {
            plan.invalid[key] = checked.error;
            continue;
        }
        if (current[key] !== undefined && String(current[key]) === String(checked.value)) {
            continue;
        }
        plan.send[key] = checked.value;
        if (field.radio && !confirmed.includes(key)) {
            plan.needConfirm.push(key);
        }
    }
    if ('sleeptime1' in plan.send !== 'sleeptime2' in plan.send) {
        const other = 'sleeptime1' in plan.send ? 'sleeptime2' : 'sleeptime1';
        const field = schema.find(f => f.key === other);
        const checked = field ? normalize(field, values[other] ?? current[other]) : { error: 'unknown' };
        if ('error' in checked) {
            plan.invalid[other] = checked.error;
        } else {
            plan.send[other] = checked.value;
        }
    }
    return plan;
}

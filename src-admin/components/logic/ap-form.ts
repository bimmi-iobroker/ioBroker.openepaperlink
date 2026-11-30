import type { ApFieldSchema } from '../../../src/lib/ui/ui-types';

export const MSG_TOO_LONG = 'Too long';
export const MSG_INVALID_OPTION = 'Invalid choice';
export const MSG_INVALID_HOUR = 'Invalid hour';
export const MSG_REQUIRED = 'Value required';

export const AP_FORM_MESSAGES = [MSG_TOO_LONG, MSG_INVALID_OPTION, MSG_INVALID_HOUR, MSG_REQUIRED];

export type ApValues = Record<string, string | number>;

function text(value: string | number | undefined): string {
    return value === undefined ? '' : String(value);
}

/**
 * Checks the AP form against the schema.
 *
 * @param schema field schema from `getApConfig`
 * @param values form values
 * @returns English message key per invalid field
 */
export function validateApValues(schema: ApFieldSchema[], values: ApValues): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const field of schema) {
        const value = text(values[field.key]);
        switch (field.kind) {
            case 'text':
                if (field.maxLength !== undefined && value.length > field.maxLength) {
                    errors[field.key] = MSG_TOO_LONG;
                }
                break;
            case 'select':
                if (field.options && !field.options.some(option => String(option) === value)) {
                    errors[field.key] = MSG_INVALID_OPTION;
                }
                break;
            case 'hour': {
                const hour = Number(value);
                if (!/^\d+$/.test(value) || hour < 0 || hour > 23) {
                    errors[field.key] = MSG_INVALID_HOUR;
                }
                break;
            }
            case 'timezone':
                if (!value.trim()) {
                    errors[field.key] = MSG_REQUIRED;
                }
                break;
        }
    }
    return errors;
}

/**
 * Fields whose value differs from the value read at the AP.
 *
 * @param schema field schema
 * @param original values as read
 * @param edited form values
 * @returns changed keys in schema order
 */
export function changedApKeys(schema: ApFieldSchema[], original: ApValues, edited: ApValues): string[] {
    return schema.filter(field => text(original[field.key]) !== text(edited[field.key])).map(field => field.key);
}

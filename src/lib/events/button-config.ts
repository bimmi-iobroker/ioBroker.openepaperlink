import { NOTIFY_MAX_TEXT, notifyAdapter } from '../notify/notifier';
import { MAX_BUTTONS } from '../objects/object-defs';

/** Writes a state after a press. */
export interface ButtonSet {
    id: string;
    mode: 'value' | 'toggle';
    /** Only with `mode` "value". */
    value?: string | number | boolean;
}

/** Sends a message after a press. */
export interface ButtonMessage {
    /** Instance of a messaging adapter, e.g. `telegram.0`. */
    instance: string;
    text: string;
    recipient?: string;
}

/** What one button does. */
export interface ButtonAction {
    acknowledge?: boolean;
    set?: ButtonSet;
    message?: ButtonMessage;
}

/** Content of `settings.buttons`: actions per button number, and the own limit of images after a press. */
export interface ButtonsConfig {
    actions: Record<string, ButtonAction>;
    maxPressSendsPerDay?: number;
}

export type ParsedButtons = { ok: true; config: ButtonsConfig } | { ok: false; error: string };

/** Highest value of the limit for images after a press above the daily limit. */
export const MAX_PRESS_SENDS = 500;

const ACTION_KEYS = new Set(['acknowledge', 'set', 'message']);
const SET_KEYS = new Set(['id', 'mode', 'value']);
const MESSAGE_KEYS = new Set(['instance', 'text', 'recipient']);
const STATE_ID = /^[^\s*?[\]'"]+\.[^\s*?[\]'"]+$/;

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unknownKey(value: Record<string, unknown>, known: Set<string>): string | undefined {
    return Object.keys(value).find(key => !known.has(key));
}

function parseSet(value: unknown): ButtonSet | string {
    if (!isObject(value)) {
        return 'set must be an object';
    }
    const extra = unknownKey(value, SET_KEYS);
    if (extra) {
        return `unknown key set.${extra}`;
    }
    const { id, mode } = value;
    if (typeof id !== 'string' || !STATE_ID.test(id)) {
        return 'set.id must be a state id';
    }
    if (mode === 'toggle') {
        return { id, mode };
    }
    if (mode !== 'value') {
        return 'set.mode must be "value" or "toggle"';
    }
    const given = value.value;
    if (typeof given !== 'string' && typeof given !== 'boolean' && !Number.isFinite(given)) {
        return 'set.value is missing';
    }
    return { id, mode, value: given as string | number | boolean };
}

function parseMessage(value: unknown): ButtonMessage | string {
    if (!isObject(value)) {
        return 'message must be an object';
    }
    const extra = unknownKey(value, MESSAGE_KEYS);
    if (extra) {
        return `unknown key message.${extra}`;
    }
    const { instance, text, recipient } = value;
    if (typeof instance !== 'string' || !notifyAdapter(instance)) {
        return 'message.instance must be an instance of a supported messaging adapter';
    }
    if (typeof text !== 'string' || text.trim() === '') {
        return 'message.text is missing';
    }
    if (text.length > NOTIFY_MAX_TEXT) {
        return `message.text is longer than ${NOTIFY_MAX_TEXT} characters`;
    }
    if (recipient !== undefined && typeof recipient !== 'string') {
        return 'message.recipient must be a text';
    }
    return { instance, text, ...(recipient?.trim() ? { recipient: recipient.trim() } : {}) };
}

function parseAction(value: unknown): ButtonAction | string {
    if (!isObject(value)) {
        return 'must be an object';
    }
    const extra = unknownKey(value, ACTION_KEYS);
    if (extra) {
        return `unknown key ${extra}`;
    }
    const action: ButtonAction = {};
    if (value.acknowledge !== undefined) {
        if (typeof value.acknowledge !== 'boolean') {
            return 'acknowledge must be true or false';
        }
        if (value.acknowledge) {
            action.acknowledge = true;
        }
    }
    if (value.set !== undefined) {
        const set = parseSet(value.set);
        if (typeof set === 'string') {
            return set;
        }
        action.set = set;
    }
    if (value.message !== undefined) {
        const message = parseMessage(value.message);
        if (typeof message === 'string') {
            return message;
        }
        action.message = message;
    }
    return action;
}

/**
 * Reads `settings.buttons` (JSON text or object). An empty value means no actions.
 *
 * @param value - state value or message content
 */
export function parseButtons(value: unknown): ParsedButtons {
    let input = value;
    if (input === null || input === undefined || (typeof input === 'string' && input.trim() === '')) {
        return { ok: true, config: { actions: {} } };
    }
    if (typeof input === 'string') {
        try {
            input = JSON.parse(input);
        } catch {
            return { ok: false, error: 'not valid JSON' };
        }
    }
    if (!isObject(input)) {
        return { ok: false, error: 'must be an object' };
    }
    const config: ButtonsConfig = { actions: {} };
    for (const [key, entry] of Object.entries(input)) {
        if (key === 'maxPressSendsPerDay') {
            if (!Number.isInteger(entry) || Number(entry) < 0 || Number(entry) > MAX_PRESS_SENDS) {
                return { ok: false, error: `maxPressSendsPerDay must be an integer from 0 to ${MAX_PRESS_SENDS}` };
            }
            config.maxPressSendsPerDay = Number(entry);
            continue;
        }
        if (!/^[1-9]\d?$/.test(key) || Number(key) > MAX_BUTTONS) {
            return { ok: false, error: `unknown key ${key}, buttons are "1" to "${MAX_BUTTONS}"` };
        }
        const action = parseAction(entry);
        if (typeof action === 'string') {
            return { ok: false, error: `button ${key}: ${action}` };
        }
        if (Object.keys(action).length > 0) {
            config.actions[key] = action;
        }
    }
    return { ok: true, config };
}

/**
 * Normalized JSON of a button configuration, as stored in `settings.buttons`.
 *
 * @param config - configuration
 */
export function buttonsJson(config: ButtonsConfig): string {
    return JSON.stringify({
        ...config.actions,
        ...(config.maxPressSendsPerDay === undefined ? {} : { maxPressSendsPerDay: config.maxPressSendsPerDay }),
    });
}

/**
 * Value to write for a `set` action, or the reason why the state cannot be written.
 *
 * @param set - action
 * @param object - object of the state
 * @param current - present value of the state
 */
export function valueToWrite(
    set: ButtonSet,
    object: ioBroker.Object | null | undefined,
    current: ioBroker.StateValue | undefined,
): { value: string | number | boolean } | { error: string } {
    if (!object) {
        return { error: `${set.id} does not exist` };
    }
    if (object.type !== 'state') {
        return { error: `${set.id} is no state` };
    }
    const common = object.common;
    if (common.write === false) {
        return { error: `${set.id} is read-only` };
    }
    if (set.mode === 'toggle') {
        if (common.type === 'boolean') {
            return { value: current !== true };
        }
        if (common.type === 'number') {
            return { value: Number(current ?? 0) === 0 ? Number(common.max ?? 1) || 1 : 0 };
        }
        return { error: `${set.id} cannot be toggled, its type is ${common.type}` };
    }
    const value = set.value as string | number | boolean;
    if (common.type === 'boolean') {
        const known: Record<string, boolean> = { true: true, false: false, 1: true, 0: false };
        const found = known[String(value).trim().toLowerCase()];
        return found === undefined ? { error: `${set.id} needs true or false` } : { value: found };
    }
    if (common.type === 'number') {
        const number = typeof value === 'number' ? value : typeof value === 'string' ? asNumber(value) : NaN;
        if (!Number.isFinite(number)) {
            return { error: `${set.id} needs a number` };
        }
        if ((common.min !== undefined && number < common.min) || (common.max !== undefined && number > common.max)) {
            return { error: `${number} is outside the range of ${set.id}` };
        }
        return { value: number };
    }
    return { value: common.type === 'string' ? String(value) : value };
}

function asNumber(text: string): number {
    return text.trim() === '' ? NaN : Number(text.trim().replace(',', '.'));
}

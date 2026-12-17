import { isStateId } from '../../../packages/render/src/params';
import type { Condition } from '../../../packages/render/src/model';
import {
    encodeLedPattern,
    LED_DEFAULTS,
    LED_LIMITS,
    ledRoundMs,
    parseLedPattern,
    type LedPattern,
} from './led-pattern';

/** Content of `settings.led`: flashes while the condition holds. */
export interface LedRuleConfig {
    when: Condition;
    /** One to three colours `#rrggbb`. */
    colors: string[];
    count: number;
    speed: number;
    pause: number;
    /** Longest flashing time per day in minutes. */
    maxMinutesPerDay: number;
    /** No flashing in the quiet time of the tag. */
    quiet: boolean;
}

/** Default and limits of `maxMinutesPerDay`. */
export const LED_MINUTES = { default: 240, min: 10, max: 1440 } as const;

/** Shortest round of the rule: 255 rounds then last the ten minutes of a run. */
const MIN_ROUND_MS = 2400;
const MAX_DEPTH = 4;
const MAX_PARTS = 20;
const KEYS = new Set(['when', 'color', 'count', 'speed', 'pause', 'maxMinutesPerDay', 'quiet']);
const OPERATORS = new Set(['==', '!=', '<', '<=', '>', '>=']);
const USES = new Set(['val', 'ts', 'lc', 'days']);

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function conditionError(value: unknown, depth = 0): string | undefined {
    if (!isObject(value)) {
        return 'condition must be an object';
    }
    for (const join of ['all', 'any']) {
        const parts = value[join];
        if (parts === undefined) {
            continue;
        }
        if (Object.keys(value).length !== 1 || !Array.isArray(parts) || parts.length < 1 || parts.length > MAX_PARTS) {
            return `"${join}" must be a list of 1 to ${MAX_PARTS} conditions`;
        }
        return depth >= MAX_DEPTH
            ? 'conditions are nested too deeply'
            : parts.map(part => conditionError(part, depth + 1)).find(error => error !== undefined);
    }
    const { source, op, value: limit } = value;
    if (!isObject(source) || !isStateId(source.state)) {
        return 'condition needs the id of a state';
    }
    if (source.use !== undefined && !USES.has(source.use as string)) {
        return 'condition reads an unknown part of the state';
    }
    if (typeof op !== 'string' || !OPERATORS.has(op)) {
        return 'condition has an unknown comparison';
    }
    if (!['string', 'number', 'boolean'].includes(typeof limit)) {
        return 'condition has no value to compare with';
    }
    return undefined;
}

/**
 * Reads `settings.led`. A pause that makes the round shorter than 2.4 s is lengthened, so that one pattern lasts ten
 * minutes.
 *
 * @param raw - JSON text or object; empty or `{}` means no rule
 */
export function parseLedRule(raw: unknown): { ok: true; rule?: LedRuleConfig } | { ok: false; error: string } {
    let input: unknown = raw;
    if (typeof raw === 'string' && raw.trim() !== '') {
        try {
            input = JSON.parse(raw);
        } catch {
            return { ok: false, error: 'LED rule is not valid JSON' };
        }
    }
    if (input === undefined || input === null || input === '' || (isObject(input) && Object.keys(input).length === 0)) {
        return { ok: true };
    }
    if (!isObject(input)) {
        return { ok: false, error: 'LED rule must be an object' };
    }
    const extra = Object.keys(input).find(key => !KEYS.has(key));
    if (extra) {
        return { ok: false, error: `unknown key ${extra}` };
    }
    const error = conditionError(input.when);
    if (error) {
        return { ok: false, error };
    }
    const { color, count, speed, pause } = input;
    const parsed = parseLedPattern({ color, count, speed, pause });
    if (!parsed.ok) {
        return parsed;
    }
    const minutes = input.maxMinutesPerDay ?? LED_MINUTES.default;
    if (
        typeof minutes !== 'number' ||
        !Number.isFinite(minutes) ||
        minutes < LED_MINUTES.min ||
        minutes > LED_MINUTES.max
    ) {
        return { ok: false, error: `maxMinutesPerDay must be a number from ${LED_MINUTES.min} to ${LED_MINUTES.max}` };
    }
    if (input.quiet !== undefined && typeof input.quiet !== 'boolean') {
        return { ok: false, error: 'quiet must be true or false' };
    }
    const pattern = parsed.pattern;
    const missing = MIN_ROUND_MS - ledRoundMs(pattern);
    return {
        ok: true,
        rule: {
            when: input.when as Condition,
            colors: pattern.colors,
            count: pattern.count,
            speed: pattern.speed,
            pause: missing > 0 ? Math.min(LED_LIMITS.pause[1], pattern.pause + missing) : pattern.pause,
            maxMinutesPerDay: Math.round(minutes),
            quiet: input.quiet !== false,
        },
    };
}

/**
 * Text stored in `settings.led`.
 *
 * @param rule - rule, `undefined` for none
 */
export function ledRuleJson(rule: LedRuleConfig | undefined): string {
    if (!rule) {
        return '{}';
    }
    const { when, colors, ...rest } = rule;
    return JSON.stringify({ when, color: colors.length === 1 ? colors[0] : colors, ...rest });
}

/**
 * Pattern of a rule for about the given time.
 *
 * @param rule - rule
 * @param runMs - wanted length in ms
 * @param extraFlashes - flashes per colour the tag plays beyond the count (EFR32: 1)
 * @returns pattern as hex text and its real length
 */
export function ledRun(rule: LedRuleConfig, runMs: number, extraFlashes = 0): { hex: string; lastsMs: number } {
    const pattern: LedPattern = { ...LED_DEFAULTS, ...pick(rule), repeats: 1 };
    const roundMs = ledRoundMs({ ...pattern, count: pattern.count + extraFlashes });
    const repeats = Math.max(1, Math.min(LED_LIMITS.repeats[1], Math.ceil(runMs / roundMs)));
    return { hex: encodeLedPattern({ ...pattern, repeats }), lastsMs: repeats * roundMs };
}

function pick(rule: LedRuleConfig): Pick<LedPattern, 'colors' | 'count' | 'speed' | 'pause'> {
    return { colors: rule.colors, count: rule.count, speed: rule.speed, pause: rule.pause };
}

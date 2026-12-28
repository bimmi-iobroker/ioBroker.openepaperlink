import type { Layout, ParamDef } from './model';
import { secretParamKeys } from './qr';

/** Placeholder of a layout parameter inside a string. */
export const PARAM_PLACEHOLDER = /\{\{\s*param\.([a-zA-Z0-9_]+)\s*\}\}/g;

/** Colour names a `color` parameter accepts besides `#rrggbb` (the firmware palette names). */
export const PARAM_COLOR_NAMES: readonly string[] = [
    'white',
    'black',
    'red',
    'yellow',
    'lightgray',
    'darkgray',
    'gray',
    'pink',
    'brown',
    'green',
    'blue',
    'orange',
    'accent',
];

const ID_PART = "[\\p{L}\\p{N}_\\-/:!#$%&()+=@^|~']+";
const STATE_ID = new RegExp(`^${ID_PART}(\\.${ID_PART})+$`, 'u');
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const SKIPPED_LAYOUT_KEYS = new Set(['schema', 'id', 'params', 'testValues', 'version']);

/** Options of {@link instantiate}. */
export interface InstantiateOptions {
    /** Code point of a symbol name in a symbol font; undefined when the font has no such symbol. */
    symbolCode?: (font: string, name: string) => number | undefined;
    /** Colour names allowed for `color` parameters (default {@link PARAM_COLOR_NAMES}). */
    colorNames?: readonly string[];
}

/** One problem with a parameter value. */
export interface ParamProblem {
    key: string;
    /** `missing` (required, no value), `type` (value does not fit the type) or `symbol` (unknown symbol name). */
    reason: 'missing' | 'type' | 'symbol';
}

/** Thrown by {@link instantiate} when parameter values are missing or invalid. */
export class ParamError extends Error {
    /**
     * @param problems - all problems found
     */
    public constructor(public readonly problems: ParamProblem[]) {
        super(problems.map(p => `parameter ${p.key}: ${describe(p.reason)}`).join('; '));
        this.name = 'ParamError';
    }
}

function describe(reason: ParamProblem['reason']): string {
    switch (reason) {
        case 'missing':
            return 'value is missing';
        case 'type':
            return 'value does not fit the type';
        default:
            return 'unknown symbol';
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * True for a string that looks like a complete ioBroker state id (at least two parts, no wildcards, no placeholder).
 *
 * @param value - candidate
 */
export function isStateId(value: unknown): value is string {
    return typeof value === 'string' && STATE_ID.test(value);
}

function checkValue(def: ParamDef, value: unknown, colorNames: Set<string>): string | number | undefined {
    switch (def.type) {
        case 'number': {
            const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
            return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
        }
        case 'state':
            return isStateId(value) ? value : undefined;
        case 'color':
            return typeof value === 'string' && (HEX_COLOR.test(value) || colorNames.has(value.toLowerCase()))
                ? value
                : undefined;
        case 'symbol':
            return typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value) ? value : undefined;
        case 'string':
            return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
        default:
            return typeof value === 'string' || typeof value === 'number'
                ? value
                : typeof value === 'boolean'
                  ? String(value)
                  : undefined;
    }
}

function replaceText(text: string, values: Record<string, string | number>): string {
    return text.replace(PARAM_PLACEHOLDER, (match, key: string) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
    );
}

function hasPlaceholder(text: unknown): boolean {
    return typeof text === 'string' && new RegExp(PARAM_PLACEHOLDER.source).test(text);
}

interface Replacement {
    values: Record<string, string | number>;
    declared: Record<string, string | number>;
    /** Values for `qr.password` only; everywhere else these parameters are empty. */
    secrets: Record<string, string | number>;
    problems: ParamProblem[];
}

function replaceState(text: string, replacement: Replacement): string {
    const result = replaceText(text, replacement.declared);
    const used = [...text.matchAll(PARAM_PLACEHOLDER)]
        .map(match => match[1])
        .filter(key => Object.prototype.hasOwnProperty.call(replacement.declared, key));
    if (used.length > 0 && !isStateId(result)) {
        for (const key of used) {
            if (!replacement.problems.some(p => p.key === key)) {
                replacement.problems.push({ key, reason: 'type' });
            }
        }
    }
    return result;
}

function replaceDeep(value: unknown, replacement: Replacement, field?: string): unknown {
    if (typeof value === 'string') {
        return field === 'state' ? replaceState(value, replacement) : replaceText(value, replacement.values);
    }
    if (Array.isArray(value)) {
        return value.map(item => replaceDeep(item, replacement));
    }
    if (isRecord(value)) {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] =
                field === 'qr' && key === 'password' && typeof item === 'string'
                    ? replaceText(item, { ...replacement.values, ...replacement.secrets })
                    : replaceDeep(item, replacement, key);
        }
        return result;
    }
    return value;
}

function collectKeys(value: unknown, keys: string[]): void {
    if (typeof value === 'string') {
        for (const match of value.matchAll(PARAM_PLACEHOLDER)) {
            if (!keys.includes(match[1])) {
                keys.push(match[1]);
            }
        }
    } else if (Array.isArray(value)) {
        value.forEach(item => collectKeys(item, keys));
    } else if (isRecord(value)) {
        Object.values(value).forEach(item => collectKeys(item, keys));
    }
}

/**
 * Keys of all parameters a layout refers to with `{{param.<key>}}` (name, background and all element strings), in
 * order of appearance.
 *
 * @param layout - layout
 */
export function placeholderKeys(layout: Layout): string[] {
    const keys: string[] = [];
    for (const [key, value] of Object.entries(layout)) {
        if (!SKIPPED_LAYOUT_KEYS.has(key)) {
            collectKeys(value, keys);
        }
    }
    return keys;
}

interface SymbolSpot {
    font: unknown;
    symbol: unknown;
    code: unknown;
}

function fixSymbolCodes(
    original: unknown,
    resolved: unknown,
    lookup: InstantiateOptions['symbolCode'],
    problems: ParamProblem[],
    usedBy: (name: string) => string[],
): void {
    if (Array.isArray(original) && Array.isArray(resolved)) {
        original.forEach((item, index) => fixSymbolCodes(item, resolved[index], lookup, problems, usedBy));
        return;
    }
    if (!isRecord(original) || !isRecord(resolved)) {
        return;
    }
    if (original.type === 'symbol') {
        const font = resolved.font;
        const spots: [Record<string, unknown>, Record<string, unknown>][] = [[original, resolved]];
        const after = resolved.variants;
        if (Array.isArray(original.variants) && Array.isArray(after)) {
            original.variants.forEach((variant: unknown, index) => {
                const target: unknown = after[index];
                if (isRecord(variant) && isRecord(target)) {
                    spots.push([variant, target]);
                }
            });
        }
        for (const [before, after] of spots) {
            if (!hasPlaceholder(before.symbol)) {
                continue;
            }
            const target = after as unknown as SymbolSpot;
            const keys = usedBy(before.symbol as string);
            const code =
                lookup && typeof font === 'string' && typeof target.symbol === 'string'
                    ? lookup(font, target.symbol)
                    : undefined;
            if (code === undefined) {
                for (const key of keys) {
                    if (!problems.some(p => p.key === key)) {
                        problems.push({ key, reason: 'symbol' });
                    }
                }
            } else {
                target.code = code;
            }
        }
    }
    if (Array.isArray(original.elements) && Array.isArray(resolved.elements)) {
        fixSymbolCodes(original.elements, resolved.elements, lookup, problems, usedBy);
    }
}

/**
 * Fills in the parameters of a layout (template): replaces `{{param.<key>}}` in every string of the layout (texts,
 * state ids in `source`/`state` of all elements and conditions, colours, symbol names, units, ...), also inside
 * groups. A symbol name taken from a parameter gets its code point from `options.symbolCode`. Number fields take no
 * parameters and stay unchanged. Every value is checked against its `ParamDef` (`string`, `number`, `state` = complete
 * state id, `color` = `#rrggbb` or palette name, `symbol` = name in the catalogue); a parameter without `default` is
 * required. A `state` field (state id of a source, condition or series) takes only declared parameters and must be a
 * complete state id afterwards (otherwise a `type` problem of the parameters used there). The resolved values are
 * stored as defaults of the returned layout, so that `{param}` operands of conditions keep working without passing
 * the values again. Placeholders of undeclared parameters stay as they are in `state` fields, elsewhere only when no
 * value is given. A secret parameter (`secretParamKeys`) goes into `qr.password` only: everywhere else it is empty, it
 * is not stored as a default, and a missing value is no problem of the layout.
 *
 * @param layout - layout with parameters, not changed
 * @param params - parameter values by key (missing keys take the default)
 * @param options - symbol lookup and colour names
 * @returns new layout
 * @throws {ParamError} listing every missing or invalid parameter
 */
export function instantiate(layout: Layout, params: Record<string, unknown>, options: InstantiateOptions = {}): Layout {
    const colorNames = new Set((options.colorNames ?? PARAM_COLOR_NAMES).map(name => name.toLowerCase()));
    const problems: ParamProblem[] = [];
    const values: Record<string, string | number> = {};
    const defs = layout.params ?? [];
    const secrets: Record<string, string | number> = {};
    const secretKeys = secretParamKeys(layout);
    for (const key of secretKeys) {
        const def = defs.find(candidate => candidate.key === key);
        const raw = (Object.prototype.hasOwnProperty.call(params, key) ? params[key] : undefined) ?? def?.default;
        secrets[key] = typeof raw === 'string' || typeof raw === 'number' ? raw : '';
        values[key] = '';
    }
    for (const def of defs) {
        if (secretKeys.includes(def.key)) {
            continue;
        }
        const given = Object.prototype.hasOwnProperty.call(params, def.key) ? params[def.key] : undefined;
        const raw = given ?? def.default;
        if (raw === undefined || raw === null || raw === '') {
            if (def.type !== 'string' || raw !== '') {
                problems.push({ key: def.key, reason: 'missing' });
                continue;
            }
        }
        const value = checkValue(def, raw, colorNames);
        if (value === undefined) {
            problems.push({ key: def.key, reason: 'type' });
        } else {
            values[def.key] = value;
        }
    }
    const declared = { ...values };
    for (const [key, value] of Object.entries(params)) {
        if (
            !defs.some(def => def.key === key) &&
            !secretKeys.includes(key) &&
            (typeof value === 'string' || typeof value === 'number')
        ) {
            values[key] = value;
        }
    }

    const replacement: Replacement = { values, declared, secrets, problems };
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(layout)) {
        result[key] = SKIPPED_LAYOUT_KEYS.has(key) ? structuredClone(value) : replaceDeep(value, replacement);
    }
    const usedBy = (text: string): string[] => [...text.matchAll(PARAM_PLACEHOLDER)].map(match => match[1]);
    if (problems.length === 0) {
        fixSymbolCodes(layout.elements, result.elements, options.symbolCode, problems, usedBy);
    }
    if (problems.length > 0) {
        throw new ParamError(problems);
    }
    if (Array.isArray(result.params) || secretKeys.length > 0) {
        const all = (result.params as ParamDef[] | undefined) ?? [];
        result.params = [
            ...all.map(def => {
                if (secretKeys.includes(def.key)) {
                    const { default: _dropped, ...rest } = def;
                    return { ...rest, secret: true };
                }
                return values[def.key] === undefined ? def : { ...def, default: values[def.key] };
            }),
            ...secretKeys
                .filter(key => !all.some(def => def.key === key))
                .map(key => ({ key, type: 'string' as const, secret: true })),
        ];
    }
    return result as unknown as Layout;
}

function filled(value: unknown): boolean {
    return value !== undefined && value !== null && value !== '';
}

/**
 * Parameter values from the editor test values of a layout (`param.<key>` entries); empty values are left out, so the
 * default applies. For a `state` parameter only a complete state id counts: a measured value stored there (copies of
 * templates made before 0.3.2) is an example value of the state, see {@link testValuesForPreview}.
 *
 * @param testValues - test values of the layout
 * @param defs - parameters of the layout
 * @returns values by parameter key
 */
export function paramsFromTestValues(
    testValues: Record<string, unknown> | undefined,
    defs: readonly ParamDef[] | undefined,
): Record<string, unknown> {
    const types = new Map((defs ?? []).map(def => [def.key, def.type]));
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(testValues ?? {})) {
        if (!key.startsWith('param.') || !filled(value)) {
            continue;
        }
        const paramKey = key.slice(6);
        if (types.get(paramKey) === 'state' && !isStateId(value)) {
            continue;
        }
        result[paramKey] = value;
    }
    return result;
}

/**
 * Test values used for the preview of a layout. The example value of a `state` parameter is the test value of its
 * placeholder `{{param.<key>}}`, or else a value under `param.<key>` that is no state id; it is added under the
 * placeholder and, when `params` are given (mode "test values" of the editor), also under the state the parameter
 * resolves to (given value or default), unless that state has its own test value.
 *
 * @param testValues - test values of the layout
 * @param defs - parameters of the layout
 * @param params - parameter values of the preview
 * @returns test values by state id or key
 */
export function testValuesForPreview<T>(
    testValues: Record<string, T> | undefined,
    defs: readonly ParamDef[] | undefined,
    params?: Record<string, unknown>,
): Record<string, T> {
    const own = testValues ?? {};
    const result: Record<string, T> = { ...own };
    for (const def of (defs ?? []).filter(param => param.type === 'state')) {
        const placeholder = `{{param.${def.key}}}`;
        const legacy = own[`param.${def.key}`];
        const example = filled(own[placeholder])
            ? own[placeholder]
            : filled(legacy) && !isStateId(legacy)
              ? legacy
              : undefined;
        if (example === undefined) {
            continue;
        }
        if (!filled(own[placeholder])) {
            result[placeholder] = example;
        }
        if (params) {
            const given = params[def.key];
            const id = isStateId(given) ? given : isStateId(def.default) ? def.default : undefined;
            if (id !== undefined && !Object.prototype.hasOwnProperty.call(own, id)) {
                result[id] = example;
            }
        }
    }
    addFolderTestValues(own, defs ?? [], params, result);
    return result;
}

/**
 * Test values under a key that is only partly a placeholder (`{{param.folder}}.item1`, templates fed by a script):
 * the key with the string parameters filled in (given value or default) is added, when it is a complete state id and
 * has no test value of its own.
 *
 * @param own - test values of the layout
 * @param defs - parameters of the layout
 * @param params - parameter values of the preview
 * @param result - test values to add to
 */
function addFolderTestValues<T>(
    own: Record<string, T>,
    defs: readonly ParamDef[],
    params: Record<string, unknown> | undefined,
    result: Record<string, T>,
): void {
    const values: Record<string, string> = {};
    for (const def of defs) {
        if (def.type !== 'string') {
            continue;
        }
        const given = params?.[def.key];
        const value = typeof given === 'string' && given !== '' ? given : def.default;
        if (typeof value === 'string' && value !== '') {
            values[def.key] = value;
        }
    }
    for (const [key, example] of Object.entries(own)) {
        if (!key.includes('{{') || new RegExp(`^${PARAM_PLACEHOLDER.source}$`).test(key)) {
            continue;
        }
        const id = replaceText(key, values);
        if (isStateId(id) && !Object.prototype.hasOwnProperty.call(own, id)) {
            result[id] = example;
        }
    }
}

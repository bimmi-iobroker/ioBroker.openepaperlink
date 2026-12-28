import { ACCENT, accentColor } from '../../../../packages/render/src/colors';
import type { Layout, LayoutElement, ParamDef, ioBrokerLikeValue } from '../../../../packages/render/src/model';
import {
    instantiate,
    isStateId,
    ParamError,
    PARAM_COLOR_NAMES,
    paramsFromTestValues,
    placeholderKeys,
    testValuesForPreview,
    type ParamProblem,
} from '../../../../packages/render/src/params';

/** Parameter types of a layout. */
export const PARAM_TYPES = ['string', 'number', 'state', 'color', 'symbol'] as const;

/** Type of a layout parameter (`string` when not set). */
export type ParamType = (typeof PARAM_TYPES)[number];

const SINGLE_PLACEHOLDER = /^\{\{\s*param\.([A-Za-z0-9_]+)\s*\}\}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const SYMBOL_NAME = /^[a-z0-9_-]+$/i;

/**
 * Placeholder text of a parameter.
 *
 * @param key parameter key
 * @returns `{{param.<key>}}`
 */
export function placeholder(key: string): string {
    return `{{param.${key}}}`;
}

/**
 * Key of the parameter a field is bound to: the value is exactly one placeholder.
 *
 * @param value field value
 * @returns parameter key or undefined
 */
export function boundParamKey(value: unknown): string | undefined {
    return typeof value === 'string' ? SINGLE_PLACEHOLDER.exec(value.trim())?.[1] : undefined;
}

/**
 * Removes every character a parameter key may not contain.
 *
 * @param text input
 * @returns key with `A-Z`, `a-z`, `0-9` and `_` only
 */
export function sanitizeParamKey(text: string): string {
    return text.replace(/[^A-Za-z0-9_]/g, '');
}

/**
 * Free parameter key derived from a name: the last part of a state id, else the text itself, else `param`; a number
 * is appended when the key is taken.
 *
 * @param base name, text or state id
 * @param existing parameters of the layout
 * @returns unused key
 */
export function suggestParamKey(base: string, existing: readonly ParamDef[] | undefined): string {
    const last = base.includes('.') && !boundParamKey(base) ? (base.split('.').pop() ?? '') : base;
    const cleaned = sanitizeParamKey(boundParamKey(last) ?? last.replace(/[\s.-]+/g, '_'));
    const stem = cleaned === '' || /^\d/.test(cleaned) ? `param${cleaned}` : cleaned;
    const taken = new Set((existing ?? []).map(param => param.key));
    if (!taken.has(stem)) {
        return stem;
    }
    for (let n = 2; ; n++) {
        if (!taken.has(`${stem}${n}`)) {
            return `${stem}${n}`;
        }
    }
}

/**
 * True when a value fits a parameter type like the check of `instantiate` (empty text fits `string` only).
 *
 * @param type parameter type
 * @param value value
 * @param colorNames allowed colour names
 * @returns fits
 */
export function fitsParamType(
    type: ParamType | undefined,
    value: unknown,
    colorNames: readonly string[] = PARAM_COLOR_NAMES,
): boolean {
    switch (type) {
        case 'number': {
            const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
            return typeof number === 'number' && Number.isFinite(number);
        }
        case 'state':
            return isStateId(value);
        case 'color':
            return (
                typeof value === 'string' &&
                (HEX_COLOR.test(value) || colorNames.some(name => name.toLowerCase() === value.toLowerCase()))
            );
        case 'symbol':
            return typeof value === 'string' && SYMBOL_NAME.test(value);
        default:
            return typeof value === 'string' || typeof value === 'number';
    }
}

/**
 * New parameter for a field that gets bound to it; the current field value becomes the default when it fits the type
 * (a state parameter without default is required).
 *
 * @param type parameter type
 * @param current current value of the field
 * @param existing parameters of the layout
 * @param base name for the key (default: the current value)
 * @returns parameter definition
 */
export function paramForField(
    type: ParamType,
    current: string,
    existing: readonly ParamDef[] | undefined,
    base?: string,
): ParamDef {
    const def: ParamDef = { key: suggestParamKey(base ?? current, existing), type };
    if (current !== '' && !boundParamKey(current) && fitsParamType(type, current)) {
        def.default = type === 'number' ? Number(current) : current;
    }
    return def;
}

/**
 * Parses the default entered for a parameter: numbers for `number`, text otherwise; empty removes the default.
 *
 * @param type parameter type
 * @param text input
 * @returns default or undefined
 */
export function parseParamDefault(type: ParamType | undefined, text: string): string | number | undefined {
    if (text.trim() === '') {
        return undefined;
    }
    if (type === 'number') {
        const number = Number(text.trim());
        return Number.isFinite(number) ? number : undefined;
    }
    return type === 'state' || type === 'color' || type === 'symbol' ? text.trim() : text;
}

/** Problems of the parameter list of a layout. */
export interface ParamListIssues {
    /** Keys used as `{{param.<key>}}` without a definition. */
    undeclared: string[];
    /** Defined keys no field uses. */
    unused: string[];
    /** Keys defined more than once. */
    duplicate: string[];
    /** Keys whose default does not fit the type. */
    badDefault: string[];
    /** Empty keys (positions in the list). */
    emptyKeys: number[];
}

/**
 * Checks the parameter list of a layout against the placeholders in its elements.
 *
 * @param layout layout
 * @param colorNames allowed colour names
 * @returns issues per kind (all empty when fine)
 */
export function paramListIssues(layout: Layout, colorNames: readonly string[] = PARAM_COLOR_NAMES): ParamListIssues {
    const defs = layout.params ?? [];
    const used = placeholderKeys(layout);
    const keys = defs.map(def => def.key);
    return {
        undeclared: used.filter(key => !keys.includes(key)),
        unused: keys.filter((key, index) => key !== '' && !used.includes(key) && keys.indexOf(key) === index),
        duplicate: keys.filter((key, index) => key !== '' && keys.indexOf(key) !== index),
        badDefault: defs
            .filter(def => def.default !== undefined && !fitsParamType(def.type, def.default, colorNames))
            .map(def => def.key),
        emptyKeys: keys.flatMap((key, index) => (key === '' ? [index] : [])),
    };
}

function usesKey(text: string, keys: Set<string>): boolean {
    return [...text.matchAll(/\{\{\s*param\.([A-Za-z0-9_]+)\s*\}\}/g)].some(match => keys.has(match[1]));
}

function freezeSymbols(elements: LayoutElement[], keys: Set<string>): LayoutElement[] {
    return elements.map(element => {
        if (element.type === 'group') {
            return { ...element, elements: freezeSymbols(element.elements, keys) };
        }
        if (element.type !== 'symbol') {
            return element;
        }
        const next = { ...element };
        if (usesKey(next.symbol, keys)) {
            next.symbol = 'unresolved';
        }
        if (next.variants) {
            next.variants = next.variants.map(variant =>
                usesKey(variant.symbol, keys) ? { ...variant, symbol: 'unresolved' } : variant,
            );
        }
        return next;
    });
}

/** Result of {@link instantiateForPreview}. */
export interface PreviewInstance {
    layout: Layout;
    /** Parameters left unresolved in the preview. */
    problems: ParamProblem[];
}

/**
 * Parameter values of the preview from the test values (`param.<key>`); empty values are left out, so the default
 * applies.
 *
 * @param testValues test values of the layout
 * @param defs parameters of the layout
 * @returns values by parameter key
 */
export function previewParams(
    testValues: Record<string, ioBrokerLikeValue | undefined> | undefined,
    defs?: readonly ParamDef[],
): Record<string, unknown> {
    return paramsFromTestValues(testValues, defs);
}

/**
 * Test values shown by the preview in the mode "test values".
 *
 * @param testValues test values of the layout
 * @param defs parameters of the layout
 * @param params parameter values of the preview (from {@link previewParams})
 * @returns values by state id or key
 */
export function previewTestValues(
    testValues: Record<string, ioBrokerLikeValue> | undefined,
    defs: readonly ParamDef[] | undefined,
    params: Record<string, unknown>,
): Record<string, ioBrokerLikeValue> {
    return testValuesForPreview(testValues, defs, params);
}

/**
 * Values sent with the size estimate of the adapter. With live values the adapter reads the states itself and needs only
 * the parameters the preview in the browser uses as well.
 *
 * @param mode value mode of the editor
 * @param testValues test values of the layout
 * @param shown values of the preview
 * @returns values by key
 */
export function sizeEstimateValues<T>(
    mode: 'test' | 'live',
    testValues: Record<string, T> | undefined,
    shown: Record<string, T>,
): Record<string, T> {
    return mode === 'test'
        ? shown
        : Object.fromEntries(Object.entries(testValues ?? {}).filter(([key]) => key.startsWith('param.')));
}

/** Help texts of the test value table (translation keys): state of the preview, value of the placeholder. */
export const TEST_VALUE_HELP_TEXTS = [
    'State for the preview (complete state id)',
    'Value of the placeholder in the preview',
] as const;

/**
 * Help text (translation key) of a field of the test value table: `param.<key>` of a `state` parameter takes the state
 * of the preview, the placeholder `{{param.<key>}}` takes the value shown.
 *
 * @param key key of the test value
 * @param defs parameters of the layout
 * @returns translation key, `undefined` without help text
 */
export function testValueHelp(key: string, defs: readonly ParamDef[] | undefined): string | undefined {
    const states = new Set((defs ?? []).filter(def => def.type === 'state').map(def => def.key));
    if (key.startsWith('param.') && states.has(key.slice(6))) {
        return TEST_VALUE_HELP_TEXTS[0];
    }
    const bound = boundParamKey(key);
    if (bound !== undefined && states.has(bound)) {
        return TEST_VALUE_HELP_TEXTS[1];
    }
    return undefined;
}

/**
 * Parameters the preview reports as without valid value. In the mode "test values" a `state` parameter without value
 * is no problem when its placeholder has a test value (the preview shows it); in the mode "live values" it is.
 *
 * @param problems problems of {@link instantiateForPreview}
 * @param mode value mode of the editor
 * @param values test values of the preview (from {@link previewTestValues})
 * @param defs parameters of the layout
 * @returns problems to show
 */
export function previewProblems(
    problems: ParamProblem[],
    mode: 'test' | 'live',
    values: Record<string, ioBrokerLikeValue>,
    defs: readonly ParamDef[] | undefined,
): ParamProblem[] {
    if (mode === 'live') {
        return problems;
    }
    const states = new Set((defs ?? []).filter(def => def.type === 'state').map(def => def.key));
    return problems.filter(problem => {
        const value = values[placeholder(problem.key)];
        return !(states.has(problem.key) && value !== undefined && value !== null && value !== '');
    });
}

/**
 * Fills in the parameters for the editor preview like the adapter does before compiling. A missing or invalid value
 * does not stop the preview: that parameter keeps its placeholder (a symbol keeps its stored code) and is reported.
 *
 * @param layout layout with parameters
 * @param params parameter values (from {@link previewParams})
 * @param symbols symbol catalogue by font and name
 * @returns resolved layout and the parameters that could not be resolved
 */
export function instantiateForPreview(
    layout: Layout,
    params: Record<string, unknown>,
    symbols?: Record<string, Record<string, number>>,
): PreviewInstance {
    const symbolCode = (font: string, name: string): number | undefined => symbols?.[font]?.[name];
    const problems: ParamProblem[] = [];
    let current = layout;
    let values = params;
    for (let attempt = 0; attempt <= (layout.params?.length ?? 0); attempt++) {
        try {
            return { layout: instantiate(current, values, { symbolCode }), problems };
        } catch (error) {
            if (!(error instanceof ParamError)) {
                throw error;
            }
            const dropped = new Set(error.problems.map(problem => problem.key));
            problems.push(...error.problems.filter(problem => !problems.some(known => known.key === problem.key)));
            current = {
                ...current,
                params: (current.params ?? []).filter(def => !dropped.has(def.key)),
                elements: freezeSymbols(current.elements, dropped),
            };
            values = Object.fromEntries(Object.entries(values).filter(([key]) => !dropped.has(key)));
        }
    }
    return { layout: current, problems };
}

const COLOR_LABELS: Record<string, string> = {
    white: 'White',
    black: 'Black',
    red: 'Red',
    yellow: 'Yellow',
    accent: 'Accent',
};

/** Hint at the colour `accent` in colour fields (translation key). */
export const ACCENT_HINT = 'Accent: red on tags with red, yellow on tags with yellow, black otherwise';

/** Colour names and the accent hint of the colour field (for the translation check). */
export const COLOR_FIELD_TEXTS: readonly string[] = [...Object.values(COLOR_LABELS), ACCENT_HINT];

/**
 * Colours a colour field offers: the palette of the tag plus `accent`, which always maps into the palette.
 *
 * @param palette colour names of the tag palette
 * @returns palette names and `accent`
 */
export function colorChoices(palette: readonly string[]): string[] {
    return palette.some(name => name.toLowerCase() === ACCENT) ? [...palette] : [...palette, ACCENT];
}

/**
 * CSS colour of a swatch: the palette colour `accent` stands for on this palette, every other name as it is.
 *
 * @param name colour name of the layout
 * @param palette colour names of the tag palette
 * @returns colour for the swatch
 */
export function swatchColor(name: string, palette: readonly string[]): string {
    if (name.toLowerCase() !== ACCENT) {
        return name;
    }
    return accentColor(Object.fromEntries(palette.map(entry => [entry, [0, 0, 0] as [number, number, number]])));
}

/**
 * Name of a palette colour in the UI language; the value in the layout stays English.
 *
 * @param t translate function of the UI
 * @param name colour name of the layout (`black`)
 * @returns the label
 */
export function colorLabel(t: (key: string) => string, name: string): string {
    const label = COLOR_LABELS[name.toLowerCase()];
    return label ? t(label) : name;
}

import type { Layout, LayoutElement, ParamDef } from '../../../packages/render/src/model';
import { qrElements, secretParamKeys } from '../../../packages/render/src/qr';
import { isStateId, PARAM_COLOR_NAMES } from '../../../packages/render/src/params';

/** One field of the parameter form of a tag. */
export interface ParamField {
    key: string;
    type: 'string' | 'number' | 'state' | 'color' | 'symbol';
    /** Default of the layout as text; empty when the parameter is required. */
    defaultText: string;
    required: boolean;
    /** Symbol fonts the parameter is used with (for the symbol choice). */
    fonts: string[];
    /** The value goes into a QR code and may also come from a state (`{{state:<id>}}`). */
    code?: true;
    /** Password: never shown openly, may stay empty. */
    secret?: true;
    /** State below the tag the dialog offers (`ParamDef.suggest`). */
    suggest?: string;
}

/** Values of the form as typed text by parameter key. */
export type ParamValues = Record<string, string>;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const SYMBOL_NAME = /^[a-z0-9_-]+$/i;
const CODE_STATE = /^\s*\{\{\s*state:\s*([^{}\s]*)\s*\}\}\s*$/;
const PLACEHOLDER = /\{\{\s*param\.([A-Za-z0-9_]+)\s*\}\}/g;

const MSG_REQUIRED = 'Required: the layout has no default';
const MSG_NUMBER = 'Enter a number';
const MSG_STATE = 'Enter a complete state ID';
const MSG_COLOR = 'Colour name of the palette or #rrggbb';
const MSG_SYMBOL = 'Unknown symbol';
const MSG_INVALID_JSON = 'Invalid JSON';
const MSG_JSON_OBJECT = 'Parameters must be a JSON object';

/** Message keys of the parameter form (for the translation check). */
export const PARAM_FORM_MESSAGES = [
    MSG_REQUIRED,
    MSG_NUMBER,
    MSG_STATE,
    MSG_COLOR,
    MSG_SYMBOL,
    MSG_INVALID_JSON,
    MSG_JSON_OBJECT,
];

function symbolFonts(elements: LayoutElement[], key: string, out: Set<string>): void {
    for (const element of elements) {
        if (element.type === 'group') {
            symbolFonts(element.elements, key, out);
        } else if (element.type === 'symbol') {
            const names = [element.symbol, ...(element.variants ?? []).map(variant => variant.symbol)];
            if (names.some(name => [...name.matchAll(PLACEHOLDER)].some(match => match[1] === key))) {
                out.add(element.font);
            }
        }
    }
}

function codeParams(elements: readonly LayoutElement[]): Set<string> {
    const texts = qrElements(elements).flatMap(({ qr }) => [qr.text, qr.ssid, qr.security, qr.password]);
    return new Set(texts.flatMap(text => [...String(text ?? '').matchAll(PLACEHOLDER)].map(match => match[1])));
}

/**
 * State id of the value of a code parameter, empty when none is chosen yet.
 *
 * @param text typed value
 * @returns state id, `undefined` for a plain text
 */
export function stateOfCodeValue(text: string): string | undefined {
    return CODE_STATE.exec(text)?.[1];
}

/**
 * Value of a code parameter that comes from a state.
 *
 * @param id state id, empty when none is chosen yet
 * @returns placeholder
 */
export function codeValueOfState(id: string): string {
    return `{{state:${id}}}`;
}

/**
 * Form fields from the parameter definitions of a layout (duplicates and empty keys left out).
 *
 * @param layout layout with `params`
 * @returns fields in the order of the definitions
 */
export function paramFields(layout: Pick<Layout, 'params' | 'elements'> | undefined): ParamField[] {
    const result: ParamField[] = [];
    const elements = layout?.elements ?? [];
    const inCode = codeParams(elements);
    const secret = secretParamKeys({ params: layout?.params, elements });
    for (const def of layout?.params ?? []) {
        if (def.key === '' || result.some(field => field.key === def.key)) {
            continue;
        }
        const fonts = new Set<string>();
        symbolFonts(elements, def.key, fonts);
        result.push({
            key: def.key,
            type: def.type ?? 'string',
            defaultText: def.default === undefined ? '' : String(def.default),
            required: def.default === undefined && !secret.includes(def.key),
            fonts: [...fonts],
            ...(inCode.has(def.key) && (def.type ?? 'string') === 'string' ? { code: true } : {}),
            ...(secret.includes(def.key) ? { secret: true } : {}),
            ...(def.type === 'state' && def.suggest ? { suggest: def.suggest } : {}),
        });
    }
    return result;
}

/** Result of reading the stored parameters into the form. */
export type ParamParse =
    { ok: true; values: ParamValues; extra: Record<string, unknown> } | { ok: false; error: string };

/**
 * Reads the stored parameters (JSON text) into form values; keys the layout does not declare are kept as `extra`.
 *
 * @param fields form fields
 * @param text JSON text, empty = no values
 * @returns values as text and the extra keys, or the message key of the error
 */
export function paramValuesFromJson(fields: readonly ParamField[], text: string): ParamParse {
    let parsed: unknown = {};
    if (text.trim() !== '') {
        try {
            parsed = JSON.parse(text);
        } catch {
            return { ok: false, error: MSG_INVALID_JSON };
        }
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: MSG_JSON_OBJECT };
    }
    const values: ParamValues = {};
    const extra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (fields.some(field => field.key === key)) {
            values[key] =
                typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                    ? String(value)
                    : value === null || value === undefined
                      ? ''
                      : JSON.stringify(value);
        } else {
            extra[key] = value;
        }
    }
    return { ok: true, values, extra };
}

/**
 * Checks the form values like `instantiate` does when the tag is rendered: required parameters need a value, numbers
 * must be finite, states complete ids, colours palette names or `#rrggbb`, symbols names of the catalogue (when one
 * is given). An empty field takes the default.
 *
 * @param fields form fields
 * @param values typed values
 * @param options palette colour names and symbol names by font
 * @param options.colorNames allowed colour names
 * @param options.symbols symbol names by font
 * @returns message key by parameter key (empty when fine)
 */
export function checkParamValues(
    fields: readonly ParamField[],
    values: ParamValues,
    options: { colorNames?: readonly string[]; symbols?: Record<string, Record<string, number>> } = {},
): Record<string, string> {
    const colorNames = (options.colorNames ?? PARAM_COLOR_NAMES).map(name => name.toLowerCase());
    const errors: Record<string, string> = {};
    for (const field of fields) {
        const text = (values[field.key] ?? '').trim();
        if (text === '') {
            if (field.required) {
                errors[field.key] = MSG_REQUIRED;
            }
            continue;
        }
        const codeState = field.code ? stateOfCodeValue(text) : undefined;
        if (codeState !== undefined && !isStateId(codeState)) {
            errors[field.key] = MSG_STATE;
        }
        switch (field.type) {
            case 'number':
                if (!Number.isFinite(Number(text))) {
                    errors[field.key] = MSG_NUMBER;
                }
                break;
            case 'state':
                if (!isStateId(text)) {
                    errors[field.key] = MSG_STATE;
                }
                break;
            case 'color':
                if (!HEX_COLOR.test(text) && !colorNames.includes(text.toLowerCase())) {
                    errors[field.key] = MSG_COLOR;
                }
                break;
            case 'symbol': {
                const catalogues = field.fonts.map(font => options.symbols?.[font]).filter(Boolean);
                const known = catalogues.length === 0 || catalogues.every(names => names && text in names);
                if (!SYMBOL_NAME.test(text) || (options.symbols && !known)) {
                    errors[field.key] = MSG_SYMBOL;
                }
                break;
            }
            default:
                break;
        }
    }
    return errors;
}

/**
 * Stored parameters (JSON text) from the form: only filled fields (numbers as numbers), plus the extra keys; empty
 * text when nothing is set.
 *
 * @param fields form fields
 * @param values typed values
 * @param extra keys the layout does not declare
 * @returns JSON text or empty
 */
export function paramsToJson(
    fields: readonly ParamField[],
    values: ParamValues,
    extra: Record<string, unknown> = {},
): string {
    const result: Record<string, unknown> = { ...extra };
    for (const field of fields) {
        const raw = values[field.key] ?? '';
        const text = field.type === 'string' ? raw : raw.trim();
        if (text === '') {
            continue;
        }
        result[field.key] = field.type === 'number' && Number.isFinite(Number(text)) ? Number(text) : text;
    }
    return Object.keys(result).length ? JSON.stringify(result) : '';
}

/**
 * Symbol names offered for a symbol parameter: the names of all fonts it is used with (all fonts when unknown).
 *
 * @param field form field
 * @param symbols symbol names by font
 * @returns sorted names
 */
export function symbolChoices(
    field: ParamField,
    symbols: Record<string, Record<string, number>> | undefined,
): string[] {
    if (!symbols) {
        return [];
    }
    const fonts = field.fonts.length ? field.fonts : Object.keys(symbols);
    const lists = fonts.map(font => Object.keys(symbols[font] ?? {}));
    const names = field.fonts.length
        ? lists.reduce((common, list) => common.filter(name => list.includes(name)))
        : lists.flat();
    return [...new Set(names)].sort();
}

/**
 * Parameter definitions as read from an unknown layout object (for layouts loaded with `getLayout`).
 *
 * @param value parameter list of a layout
 * @returns definitions with a string key
 */
export function readParamDefs(value: unknown): ParamDef[] {
    return Array.isArray(value)
        ? value.filter(
              (def): def is ParamDef =>
                  typeof def === 'object' && def !== null && typeof (def as ParamDef).key === 'string',
          )
        : [];
}

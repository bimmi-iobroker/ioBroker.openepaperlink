import type {
    Layout,
    LayoutElement,
    ParamDef,
    StateBinding,
    StateUse,
    ioBrokerLikeValue,
} from '../../../packages/render/src/model';
import { pixelFontSizes } from '../../../packages/render/src/pixel-font';
import { FIRST_SYMBOL_CODE, MDI_SYMBOL_FONTS } from '../../../packages/render/src/symbol-fonts';
import type { UiAnswer } from '../../../src/lib/ui/ui-types';
import { request } from '../api';
import type { UiContext } from '../types';
import { walkElements } from './logic/tree';
import { newAiElement } from './logic/ai-image';
import { newQrElement } from './logic/qr';

/** Answer of a layout or editor command; these commands use more reason codes than `UiAnswer`. */
export interface EditorAnswer {
    ok: boolean;
    error?: string;
    code?: string;
}

/** Default text font when Barlow SemiBold is on all APs. */
export const PREFERRED_FONT = 'Barlow-SemiBold.ttf';

/** Default text font otherwise. */
export const FALLBACK_FONT = 'Signika-SB.ttf';

/** Element types offered as single elements in the building box. */
export const ADDABLE_TYPES = [
    'text',
    'value',
    'box',
    'line',
    'circle',
    'polygon',
    'symbol',
    'trend',
    'bar',
    'chart',
    'image',
    'aiImage',
    'qr',
] as const;

/** Element type offered in the building box. */
export type AddableType = (typeof ADDABLE_TYPES)[number];

/**
 * Choices of the part of a data point an element or condition reads.
 *
 * @param ctx UI context
 * @returns value and label
 */
export function stateUseOptions(ctx: UiContext): { value: StateUse; label: string }[] {
    return [
        { value: 'val', label: ctx.t('Value') },
        { value: 'ts', label: ctx.t('Updated') },
        { value: 'lc', label: ctx.t('Changed') },
        { value: 'days', label: ctx.t('Days since') },
    ];
}

/**
 * Binding with the chosen part of the data point; the value itself needs no entry.
 *
 * @param state state id
 * @param use chosen part
 * @returns the binding
 */
export function bindingWithUse(state: string, use: string): StateBinding {
    return use === 'val' ? { state } : { state, use: use as StateUse };
}

/**
 * Sends a command to the adapter and never rejects; the answer may carry any reason code.
 *
 * @param ctx UI context
 * @param command sendTo command
 * @param message message object
 * @returns the answer
 */
export async function call<T extends object>(
    ctx: UiContext,
    command: string,
    message: object = {},
): Promise<T & EditorAnswer> {
    const answer = await request<UiAnswer>(ctx, command, message);
    return answer as unknown as T & EditorAnswer;
}

/**
 * Key of the draft store for an instance.
 *
 * @param ctx UI context
 * @returns instance id like `openepaperlink.0`
 */
export function instanceKey(ctx: UiContext): string {
    return `openepaperlink.${ctx.instance}`;
}

/**
 * Default font of new text and value elements (3.6).
 *
 * @param onAllAps fonts on all APs
 * @returns font file name
 */
export function defaultFont(onAllAps: readonly string[]): string {
    return onAllAps.includes(PREFERRED_FONT) ? PREFERRED_FONT : FALLBACK_FONT;
}

/**
 * Turns user input into a value: empty gives undefined, `true`/`false` booleans, `null` null, numbers numbers.
 *
 * @param text input
 * @returns parsed value
 */
export function parseValue(text: string): ioBrokerLikeValue | undefined {
    const trimmed = text.trim();
    if (trimmed === '') {
        return undefined;
    }
    if (trimmed === 'true' || trimmed === 'false') {
        return trimmed === 'true';
    }
    if (trimmed === 'null') {
        return null;
    }
    const number = Number(trimmed);
    return Number.isFinite(number) && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(trimmed) ? number : text;
}

/**
 * Comparison value from user input (no null, empty gives an empty string).
 *
 * @param text input
 * @returns number, boolean or string
 */
export function parseCompareValue(text: string): number | string | boolean {
    const value = parseValue(text);
    return value === undefined || value === null ? text : value;
}

/**
 * Shows a value in an input field.
 *
 * @param value value
 * @returns text
 */
export function valueText(value: ioBrokerLikeValue | undefined): string {
    if (value === undefined) {
        return '';
    }
    return value === null ? 'null' : String(value);
}

/**
 * Font names used by text, value and symbol elements and chart labels (also inside groups); a pixel font is listed
 * once more as `<name>@<sizes>`, so that a new size loads the setup again.
 *
 * @param layout layout
 * @returns sorted font names
 */
export function usedFonts(layout: Layout): string[] {
    const names = new Set<string>();
    walkElements(layout.elements, element => {
        if (element.type === 'text' || element.type === 'value' || element.type === 'symbol') {
            names.add(element.font);
        } else if (element.type === 'chart' && element.labels) {
            names.add(element.labels.font);
        }
    });
    for (const [font, sizes] of Object.entries(pixelFontSizes(layout.elements))) {
        names.add(`${font}@${sizes.join(',')}`);
    }
    return [...names].sort();
}

/**
 * Image keys (`<adapter>/<path>`) used by image elements.
 *
 * @param layout layout
 * @returns sorted keys
 */
export function usedImages(layout: Layout): string[] {
    const keys = new Set<string>();
    walkElements(layout.elements, element => {
        if (element.type === 'image' && !element.qr) {
            keys.add(`${element.adapter}/${element.path}`);
        }
    });
    return [...keys].sort();
}

/**
 * Keys of the test value table: state ids of the layout and `param.<key>` of its parameters.
 *
 * @param stateIds state ids of the layout
 * @param params layout parameters
 * @returns keys
 */
export function testValueKeys(stateIds: readonly string[], params: readonly ParamDef[] | undefined): string[] {
    return [...stateIds.filter(id => id !== ''), ...(params ?? []).map(param => `param.${param.key}`)];
}

/** Inputs of a new single element. */
export interface NewElementOptions {
    x: number;
    y: number;
    font: string;
    adapter: string;
    /** Size of the label (AI picture over the whole label). */
    size?: { w: number; h: number };
    /** Instance folder (file storage of the AI picture). */
    instance?: string;
}

/**
 * Creates a single element with sensible defaults (black on white, palette colours only).
 *
 * @param type element type
 * @param options position, font, image adapter
 * @returns new element without id
 */
export function createElement(type: AddableType, options: NewElementOptions): LayoutElement {
    const { x, y, font } = options;
    switch (type) {
        case 'text':
            return { type, x, y, text: 'Text', font, size: 20, color: 'black' };
        case 'value':
            return { type, x, y, font, size: 24, color: 'black', source: { value: null }, fallback: '--' };
        case 'box':
            return { type, x, y, w: 60, h: 30, border: 'black', borderWidth: 1 };
        case 'line':
            return { type, x1: x, y1: y, x2: x + 60, y2: y, color: 'black', width: 1 };
        case 'circle':
            return { type, x: x + 15, y: y + 15, r: 15, border: 'black', borderWidth: 1 };
        case 'polygon':
            return {
                type,
                points: [
                    [x + 20, y],
                    [x + 40, y + 30],
                    [x, y + 30],
                ],
                fill: 'black',
            };
        case 'symbol':
            return {
                type,
                x,
                y,
                font: MDI_SYMBOL_FONTS[0],
                symbol: 'home',
                code: FIRST_SYMBOL_CODE,
                size: 32,
                color: 'black',
            };
        case 'trend':
            return {
                type,
                x,
                y,
                w: 24,
                h: 24,
                source: { state: '' },
                mode: 'previous',
                style: 'arrow',
                color: 'black',
            };
        case 'bar':
            return {
                type,
                x,
                y,
                w: 80,
                h: 12,
                source: { value: null },
                min: 0,
                max: 100,
                direction: 'right',
                fill: 'black',
                background: 'white',
                border: 'black',
                borderWidth: 1,
            };
        case 'chart':
            return {
                type,
                x,
                y,
                w: 120,
                h: 50,
                series: [{ source: { state: '' }, color: 'black', width: 1, style: 'line' }],
                hours: 24,
                aggregate: 'average',
                grid: { lines: 3, color: 'black' },
            };
        case 'image':
            return { type, x, y, w: 48, h: 48, adapter: options.adapter, path: '', threshold: 128 };
        case 'aiImage':
            return newAiElement(options.size ?? { w: 296, h: 128 }, options.instance ?? options.adapter);
        case 'qr':
            return newQrElement({ x, y }, options.instance ?? options.adapter);
    }
}

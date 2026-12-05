import type { Rgb } from './colors';
import { formatValue, textStateIds } from './format';
import type { AiImageOptions, AiImageRule, Layout, LayoutElement, StateSnapshot } from './model';

/** Appended to every AI prompt, so that the picture has flat areas the tag can show. */
export const AI_PALETTE_SUFFIX = ' Flat solid areas only: no grey tones, no gradients, no shading, no other colours.';
/** Longest value put into a prompt (source value and `{{state:}}`), in characters. */
export const AI_MAX_VALUE = 200;
/** Longest finished prompt, in characters. */
export const AI_MAX_PROMPT = 4000;
/** Most rules of one AI picture. */
export const AI_MAX_RULES = 20;
/** Longest word list of one rule, in characters. */
export const AI_MAX_WORDS = 200;

/** Colour names an AI prompt can ask for, in prompt order. */
export type AiColorName = 'black' | 'white' | 'red' | 'yellow';

const COLOR_RGB: Record<AiColorName, string> = {
    black: '0 0 0',
    white: '255 255 255',
    red: '255 0 0',
    yellow: '255 255 0',
};
const COUNT_WORDS = ['', '', 'two', 'three', 'four'];
const STATE_PLACEHOLDER = /\{\{\s*state:([^{}\s]+)\s*\}\}/g;
const VALUE_PLACEHOLDER = /\{\{\s*value\s*\}\}/g;
const COLORS_PLACEHOLDER = /\{\{\s*colors\s*\}\}/g;
const COLORS_RGB_PLACEHOLDER = /\{\{\s*colorsRgb\s*\}\}/g;

/**
 * True for a red palette entry (same rule as the image drawing).
 *
 * @param c - colour
 */
export function isPaletteRed(c: Rgb): boolean {
    return c[0] >= 200 && c[1] <= 80 && c[2] <= 80;
}

/**
 * True for a yellow palette entry.
 *
 * @param c - colour
 */
export function isPaletteYellow(c: Rgb): boolean {
    return c[0] >= 200 && c[1] >= 200 && c[2] <= 80;
}

/**
 * Colours of a tag palette an AI picture may use: always black and white, red and yellow when the palette has them.
 * Grey and further colours are not asked for.
 *
 * @param palette - `colortable` of the tag type (empty: black and white)
 */
export function aiPaletteNames(palette: Record<string, Rgb> | undefined): AiColorName[] {
    const colors = Object.values(palette ?? {});
    const names: AiColorName[] = ['black', 'white'];
    if (colors.some(isPaletteRed)) {
        names.push('red');
    }
    if (colors.some(isPaletteYellow)) {
        names.push('yellow');
    }
    return names;
}

/**
 * Short name of a prompt palette, used to keep one picture per palette (e.g. `black-white-red`).
 *
 * @param names - colours from {@link aiPaletteNames}
 */
export function aiPaletteKey(names: AiColorName[]): string {
    return names.join('-');
}

function list(items: string[]): string {
    return items.length === 2 ? `${items[0]} and ${items[1]}` : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

/**
 * Text of `{{colors}}`, e.g. "black, white, and red".
 *
 * @param names - colours from {@link aiPaletteNames}
 */
export function aiColorsText(names: AiColorName[]): string {
    return list(names);
}

/**
 * Text of `{{colorsRgb}}`, e.g. "three colors: black (0 0 0), white (255 255 255), and red (255 0 0)".
 *
 * @param names - colours from {@link aiPaletteNames}
 */
export function aiColorsRgbText(names: AiColorName[]): string {
    return `${COUNT_WORDS[names.length]} colors: ${list(names.map(name => `${name} (${COLOR_RGB[name]})`))}`;
}

function shorten(text: string, max: number): string {
    return text.length > max ? text.slice(0, max) : text;
}

function valueText(snapshot: StateSnapshot | undefined): string {
    return shorten(formatValue(snapshot?.val ?? null), AI_MAX_VALUE);
}

/**
 * The rule for a source value: the first rule whose word list has a word contained in the value (lower case), a rule
 * without words matches always.
 *
 * @param rules - rules in order
 * @param value - source value
 */
export function chooseAiRule(rules: AiImageRule[], value: string): AiImageRule | undefined {
    const text = shorten(value, AI_MAX_VALUE).toLowerCase();
    return rules.find(rule => {
        const words = (rule.words ?? '')
            .split('|')
            .map(word => word.trim().toLowerCase())
            .filter(word => word !== '');
        return words.length === 0 || words.some(word => text.includes(word));
    });
}

/**
 * Finished prompt of an AI picture: rule chosen by the source value, placeholders filled (`{{value}}`,
 * `{{state:<id>}}`, `{{colors}}`, `{{colorsRgb}}`; `{{param.<key>}}` is filled before by the layout parameters),
 * " Use only <colors>." appended when the rule names no colours, then the fixed palette suffix. Undefined when the
 * source has no value or the chosen rule needs `{{value}}` without one (no request without a value), or no rule
 * matches.
 *
 * @param ai - settings of the picture
 * @param states - state values
 * @param names - colours of the target palette
 */
export function buildAiPrompt(
    ai: AiImageOptions,
    states: Record<string, StateSnapshot | undefined>,
    names: AiColorName[],
): string | undefined {
    const value = ai.source ? valueText(states[ai.source.state]) : '';
    if (ai.source && value.trim() === '') {
        return undefined;
    }
    const rule = chooseAiRule(ai.rules, value);
    if (!rule) {
        return undefined;
    }
    const template = rule.prompt;
    if (value.trim() === '' && template.search(VALUE_PLACEHOLDER) >= 0) {
        return undefined;
    }
    const namesColors = template.search(COLORS_PLACEHOLDER) >= 0 || template.search(COLORS_RGB_PLACEHOLDER) >= 0;
    let text = template
        .replace(STATE_PLACEHOLDER, (_match, id: string) => valueText(states[id]))
        .replace(VALUE_PLACEHOLDER, () => value)
        .replace(COLORS_RGB_PLACEHOLDER, () => aiColorsRgbText(names))
        .replace(COLORS_PLACEHOLDER, () => aiColorsText(names))
        .trim();
    if (!namesColors) {
        text += ` Use only ${aiColorsText(names)}.`;
    }
    return shorten(text, AI_MAX_PROMPT - AI_PALETTE_SUFFIX.length) + AI_PALETTE_SUFFIX;
}

/**
 * State ids an AI picture reads: the source and the `{{state:}}` placeholders of all rules.
 *
 * @param ai - settings of the picture
 */
export function aiStateIds(ai: AiImageOptions): string[] {
    const ids = new Set<string>();
    if (ai.source?.state) {
        ids.add(ai.source.state);
    }
    for (const rule of ai.rules ?? []) {
        for (const id of textStateIds(rule.prompt ?? '')) {
            ids.add(id);
        }
    }
    return [...ids];
}

function safe(part: string): string {
    return part.replace(/[^\w-]/g, '_').slice(0, 80) || '_';
}

/**
 * File path of an AI picture below the instance (the picture 0.2.0 and the preview show).
 *
 * @param layoutId - layout id (`inline` for a layout without id)
 * @param elementId - element id
 */
export function aiImagePath(layoutId: string | undefined, elementId: string | undefined): string {
    return `ai/${safe(layoutId || 'inline')}-${safe(elementId || 'image')}.png`;
}

/**
 * Copy of a layout in which every AI picture (also inside groups) points to its own file below `adapter`; other
 * paths of AI pictures are not kept.
 *
 * @param layout - layout, not changed
 * @param adapter - instance, e.g. `openepaperlink.0`
 */
export function withAiPaths(layout: Layout, adapter: string): Layout {
    const visit = (elements: LayoutElement[]): LayoutElement[] =>
        elements.map(element => {
            if (element.type === 'group') {
                return { ...element, elements: visit(element.elements) };
            }
            if (element.type === 'image' && element.ai) {
                return { ...element, adapter, path: aiImagePath(layout.id, element.id) };
            }
            return element;
        });
    return { ...layout, elements: visit(layout.elements ?? []) };
}

/** Rules of the template "weather picture" (prompts of the original weather script, colours as placeholders). */
export const AI_WEATHER_RULES: AiImageRule[] = [
    {
        words: 'thunder|gewitter',
        prompt: 'Create a creepy image that depicts the current weather: {{value}}, using only {{colorsRgb}}.',
    },
    {
        words: 'drizzle|niesel',
        prompt: 'Create a cheerful image of a light drizzle. Show people with umbrellas and light rain falling. Use only {{colors}}.',
    },
    {
        words: 'rain|regen|schauer|shower',
        prompt: 'Create a highly detailed and artistic image of children with umbrellas dancing in the rain. Ensure the mood is cheerful despite the rain. Use only {{colors}}.',
    },
    {
        words: 'snow|schnee|sleet|graupel',
        prompt: 'Create a cheerful and festive image of a snowy scene. Show people dressed in warm clothing, playing in the snow, building snowmen, and having snowball fights. Ensure the mood is fun and festive. Use only {{colors}}.',
    },
    {
        words: 'mist|fog|nebel|dunst|haze',
        prompt: 'Create a cheerful and mysterious image of a foggy day. Show people walking through a misty landscape with street lights glowing softly. Ensure the mood is mysterious and calm. Use only {{colors}}.',
    },
    {
        words: 'clear|sunny|klar|sonnig|heiter',
        prompt: 'Create an artistic and cheerful image of a sunny and clear sky. Show people enjoying the outdoors, having picnics, and flying kites. Ensure the mood is joyful and vibrant. Use only {{colors}}.',
    },
    {
        words: 'cloud|overcast|wolk|bewölkt|bedeckt',
        prompt: 'Create a lively and enjoyable image of a partly cloudy day. Show people flying kites and having picnics under the sky filled with fluffy clouds. Use only {{colors}}.',
    },
    {
        prompt: 'Create a funny comic image of the current weather: {{value}}. Use only {{colors}}.',
    },
];

import { AI_WEATHER_RULES, aiPaletteNames, aiStateIds, buildAiPrompt } from '../../../../packages/render/src/ai-prompt';
import type { Rgb } from '../../../../packages/render/src/colors';
import type {
    AiImageRule,
    ImageElement,
    Layout,
    LayoutElement,
    StateSnapshot,
} from '../../../../packages/render/src/model';

/** Template of the rules: "weather picture" or an own prompt. */
export type AiTemplate = 'weather' | 'custom';

/** Rules of the template "custom prompt". */
export const AI_CUSTOM_RULES: AiImageRule[] = [{ prompt: 'A calm landscape at {{value}}. Use only {{colors}}.' }];

/** Palette of the finished prompt without a preview tag. */
export const AI_DEFAULT_PALETTE: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };

/**
 * New AI picture element over the whole label at 0,0 with the weather template and `reuse` off; file storage and path
 * are set by the adapter (instance folder, `ai/<layout>-<element>.png`).
 *
 * @param size label size
 * @param size.w width
 * @param size.h height
 * @param adapter instance, e.g. `openepaperlink.0`
 * @returns element without id
 */
export function newAiElement(size: { w: number; h: number }, adapter: string): ImageElement {
    return {
        type: 'image',
        x: 0,
        y: 0,
        w: size.w,
        h: size.h,
        adapter,
        path: '',
        threshold: 128,
        ai: { rules: AI_WEATHER_RULES.map(rule => ({ ...rule })) },
    };
}

/**
 * Template the rules came from.
 *
 * @param rules rules of the element
 * @returns template
 */
export function aiTemplateOf(rules: AiImageRule[]): AiTemplate {
    return JSON.stringify(rules) === JSON.stringify(AI_WEATHER_RULES) ? 'weather' : 'custom';
}

function walk(elements: LayoutElement[], visit: (element: LayoutElement) => void): void {
    for (const element of elements) {
        visit(element);
        if (element.type === 'group') {
            walk(element.elements, visit);
        }
    }
}

/**
 * Ids of the AI pictures the preview setup has no picture for (gray area "No AI picture yet" in the editor).
 *
 * @param layout layout with paths (`withAiPaths`)
 * @param images pictures of the preview setup by `<adapter>/<path>`
 * @returns element ids
 */
export function missingAiPictures(layout: Layout, images: Record<string, unknown> | undefined): string[] {
    if (!images) {
        return [];
    }
    const missing: string[] = [];
    walk(layout.elements, element => {
        if (element.type === 'image' && element.ai && element.id && !images[`${element.adapter}/${element.path}`]) {
            missing.push(element.id);
        }
    });
    return missing;
}

/**
 * Finished prompt as the adapter builds it, with the values and palette of the preview.
 *
 * @param element AI picture element
 * @param palette palette of the preview tag, undefined without a tag
 * @param values test or live values by state id
 * @returns prompt, undefined when the source has no value or no rule matches
 */
export function aiPreviewPrompt(
    element: ImageElement,
    palette: Record<string, Rgb> | undefined,
    values: Record<string, { val: StateSnapshot['val'] } | undefined>,
): string | undefined {
    if (!element.ai) {
        return undefined;
    }
    const states: Record<string, StateSnapshot | undefined> = {};
    for (const id of aiStateIds(element.ai)) {
        const value = values[id];
        states[id] = value ? { val: value.val } : undefined;
    }
    return buildAiPrompt(element.ai, states, aiPaletteNames(palette ?? AI_DEFAULT_PALETTE));
}

/**
 * True when the source or a `{{state:}}` of the prompt holds a number: every change then makes a new picture.
 *
 * @param element AI picture element
 * @param values test or live values by state id
 * @returns warning needed
 */
export function hasNumericAiValue(
    element: ImageElement,
    values: Record<string, { val: StateSnapshot['val'] } | undefined>,
): boolean {
    return element.ai ? aiStateIds(element.ai).some(id => typeof values[id]?.val === 'number') : false;
}

/** Translation function of the admin. */
export type AiTranslate = (key: string, ...args: (string | number)[]) => string;

/**
 * Whether "Generate picture now" is locked by a block of the provider or the model.
 *
 * @param providerBlockedUntil - `providerBlockedUntil` of `aiStatus`: 0 none, -1 until restart, otherwise end in ms
 * @param now - current time in ms
 * @returns true when locked
 */
export function aiGenerateLocked(providerBlockedUntil: number | undefined, now: number): boolean {
    return providerBlockedUntil === -1 || (providerBlockedUntil ?? 0) > now;
}

/**
 * Milliseconds until a timed block of the provider ends, with half a second of margin.
 *
 * @param providerBlockedUntil end of the block from aiStatus: 0 none, -1 until restart
 * @param now current time in ms
 */
export function aiUnlockDelay(providerBlockedUntil: number | undefined, now: number): number | undefined {
    if (providerBlockedUntil === undefined || providerBlockedUntil <= now) {
        return undefined;
    }
    return providerBlockedUntil - now + 500;
}

const AI_ERROR_KINDS: Record<string, string> = {
    key: 'Key not valid',
    model: 'Model not available',
    quota: 'Credit or quota used up',
    rate: 'Too many requests',
    rejected: 'Prompt refused by the service',
    request: 'Request refused by the service',
};

/**
 * Text of the last error of the image AI service for the editor.
 *
 * @param t - translation function
 * @param lastError - `lastError` of `aiStatus` (`<kind>: <text>`)
 * @returns the line
 */
export function aiErrorText(t: AiTranslate, lastError: string): string {
    const colon = lastError.indexOf(': ');
    const label = colon > 0 ? AI_ERROR_KINDS[lastError.slice(0, colon)] : undefined;
    return t('Last error: %s', label ? `${t(label)}: ${lastError.slice(colon + 2)}` : lastError);
}

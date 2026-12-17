import type { Layout, LayoutElement, TextElement, ValueElement } from '../../../packages/render/src/model';
import { PARAM_PLACEHOLDER } from '../../../packages/render/src/params';
import { INK, LIBRARY_FONT_FILES, type Measure } from './frame';
import { elementTexts, flatElements, SAMPLE_TEXT, setTextAt, type TextPlaces } from './text-places';

type TextLike = TextElement | ValueElement;

interface Span {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

function keysIn(text: string): string[] {
    return [...text.matchAll(PARAM_PLACEHOLDER)].map(match => match[1]);
}

function usersOf(layout: Layout, place: string): TextLike[] {
    const dot = place.lastIndexOf('.');
    const elements = flatElements(layout.elements);
    const found = place.startsWith('param.')
        ? elements.filter(element =>
              Object.values(elementTexts(element)).some(text => keysIn(text).includes(place.slice(dot + 1))),
          )
        : elements.filter(element => element.id === place.slice(0, dot));
    return found as TextLike[];
}

function usesPlace(element: TextLike, place: string): boolean {
    const texts = Object.values(elementTexts(element));
    return place.startsWith('param.') ? texts.includes(`{{${place}}}`) : place.startsWith(`${element.id}.`);
}

function shownText(layout: Layout, element: TextLike, samples: TextPlaces['samples']): string | undefined {
    const sample = samples.get(element.id ?? '');
    if (element.type === 'text') {
        const filled = element.text.replace(PARAM_PLACEHOLDER, (whole, key: string) => {
            const value = (layout.params ?? []).find(def => def.key === key)?.default;
            return value === undefined ? whole : String(value);
        });
        return filled.includes('{{') ? undefined : filled;
    }
    return sample?.includes(SAMPLE_TEXT) ? undefined : sample;
}

function spanOf(
    layout: Layout,
    element: LayoutElement,
    samples: TextPlaces['samples'],
    measure: Measure,
): Span | 'none' | undefined {
    const box = element as { x?: number; y?: number; w?: number; h?: number; size?: number; align?: string };
    if (element.type === 'box' || element.type === 'line') {
        return 'none';
    }
    if (typeof box.x !== 'number' || typeof box.y !== 'number') {
        return undefined;
    }
    let width = box.w;
    let height = box.h;
    if (element.type === 'text' || element.type === 'value') {
        const shown = shownText(layout, element, samples);
        width = element.maxWidth ?? (shown === undefined ? undefined : measure.width(shown, element.size));
        height = element.wrap ? layoutHeight(layout) : element.size * INK;
    } else if (typeof box.size === 'number') {
        width = box.size;
        height = box.size;
    }
    if (typeof width !== 'number' || typeof height !== 'number') {
        return undefined;
    }
    const left = box.align === 'center' ? box.x - width / 2 : box.align === 'right' ? box.x - width : box.x;
    return { left, right: left + width, top: box.y, bottom: box.y + height };
}

function layoutHeight(layout: Layout): number {
    return typeof layout.size === 'object' ? layout.size.h : 0;
}

function hasRoom(
    layout: Layout,
    element: TextLike,
    text: string,
    samples: TextPlaces['samples'],
    measure: Measure,
): boolean {
    if (typeof layout.size !== 'object' || !layout.elements.includes(element)) {
        return false;
    }
    const width = measure.width(text, element.size);
    const left =
        element.align === 'center' ? element.x - width / 2 : element.align === 'right' ? element.x - width : element.x;
    if (left < 0 || left + width > layout.size.w) {
        return false;
    }
    return layout.elements.every(other => {
        if (other === element) {
            return true;
        }
        const span = spanOf(layout, other, samples, measure);
        if (span === 'none') {
            return true;
        }
        return (
            span !== undefined &&
            (span.bottom <= element.y ||
                span.top >= element.y + element.size * INK ||
                span.right <= left ||
                span.left >= left + width)
        );
    });
}

/**
 * Whether a text fits at a place of a layout with the font sizes and widths as they are: inside `maxWidth`, wrapped
 * texts in as many lines as before, texts without limit clear of the other elements. Where the shown text is not known,
 * only a text that is not wider than the present one fits.
 *
 * @param layout - layout, not changed
 * @param place - place of the text
 * @param current - present text
 * @param wanted - new text
 * @param samples - widest texts of the template
 * @param measure - text measure
 */
export function textFits(
    layout: Layout,
    place: string,
    current: string,
    wanted: string,
    samples: TextPlaces['samples'],
    measure: Measure,
): boolean {
    const next = structuredClone(layout);
    setTextAt(next, place, wanted);
    const before = usersOf(layout, place);
    const after = usersOf(next, place);
    return (
        before.length > 0 &&
        before.every((element, index) => {
            if (LIBRARY_FONT_FILES[element.font] === undefined) {
                return false;
            }
            const sample = samples.get(element.id ?? '');
            const shown = (text: string, own: Layout, user: TextLike): string | undefined =>
                sample?.includes(SAMPLE_TEXT) && usesPlace(element, place)
                    ? sample.replace(SAMPLE_TEXT, () => text)
                    : place.endsWith('.fallback')
                      ? text
                      : shownText(own, user, samples);
            const was = shown(current, layout, element);
            const will = shown(wanted, next, after[index]);
            const narrower = measure.width(wanted, element.size) <= measure.width(current, element.size);
            if (was === undefined || will === undefined) {
                return narrower;
            }
            if (element.wrap) {
                const width = element.maxWidth;
                if (width === undefined) {
                    return narrower;
                }
                const lines = measure.lines(will, element.size, width);
                return Number.isFinite(lines) && lines <= measure.lines(was, element.size, width);
            }
            if (element.maxWidth !== undefined) {
                return measure.width(will, element.size) <= element.maxWidth;
            }
            return narrower || hasRoom(next, after[index], will, samples, measure);
        })
    );
}

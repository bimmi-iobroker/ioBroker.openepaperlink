import { collectStateIds, type Layout, type LayoutElement } from '../../../packages/render/src/index';
import { isStateId } from '../../../packages/render/src/params';

/** Fixed text that replaces time values in the comparison layout. */
export const TIME_PLACEHOLDER = '--:--';

type AnyElement = LayoutElement & { elements?: AnyElement[] };

const DATE_TOKENS = /YYYY|YY|MM|DD|hh|mm|ss/g;
const TIME_TOKENS = new Set(['hh', 'mm', 'ss']);

function isTimeStamp(element: AnyElement): boolean {
    if (element.type !== 'value') {
        return false;
    }
    const source = element.source as { state?: string; use?: string };
    return typeof source.state === 'string' && (source.use === 'ts' || source.use === 'lc');
}

function hasTimeTokens(pattern: unknown): pattern is string {
    return typeof pattern === 'string' && [...pattern.matchAll(DATE_TOKENS)].some(match => TIME_TOKENS.has(match[0]));
}

function neutralDatePattern(pattern: string): string {
    return pattern.replace(DATE_TOKENS, token => (TIME_TOKENS.has(token) ? '--' : token));
}

function isTimeValue(element: AnyElement): boolean {
    if (element.type === 'value' && element.format?.since) {
        return false;
    }
    return isTimeStamp(element) || (element.type === 'value' && hasTimeTokens(element.format?.date));
}

function containsTime(elements: AnyElement[]): boolean {
    return elements.some(
        element => isTimeValue(element) || (element.type === 'group' && containsTime(element.elements)),
    );
}

/**
 * True when the layout shows time values (`value` elements with `source.use` 'ts' or 'lc', or with a `format.date`
 * that contains a time of day). A "time since" text counts as content.
 *
 * @param layout - layout
 */
export function hasTimeValues(layout: Layout): boolean {
    return containsTime(layout.elements);
}

function neutralElements(elements: AnyElement[]): AnyElement[] {
    return elements.map(element => {
        if (element.type === 'group') {
            return { ...element, elements: neutralElements(element.elements) };
        }
        if (element.type !== 'value' || !isTimeValue(element)) {
            return element;
        }
        if (!isTimeStamp(element)) {
            return { ...element, format: { ...element.format, date: neutralDatePattern(element.format!.date!) } };
        }
        const { thresholds: _thresholds, format, ...rest } = element;
        const neutral = { ...rest, source: { value: TIME_PLACEHOLDER } } as AnyElement & { format?: unknown };
        if (format) {
            const { date: _date, ...otherFormat } = format;
            if (Object.keys(otherFormat).length > 0) {
                neutral.format = otherFormat;
            }
        }
        return neutral;
    });
}

/**
 * Copy of the layout in which every time value is replaced by a fixed text; its result is the second comparison key
 * of the time value rule (3.9). Time stamps (`use` 'ts' or 'lc') are replaced completely, a date format on a state
 * value only loses its time parts (hh, mm, ss), so a new date still counts. Returns the layout itself when it has no
 * time values.
 *
 * @param layout - layout
 */
export function timeNeutralLayout(layout: Layout): Layout {
    if (!hasTimeValues(layout)) {
        return layout;
    }
    return { ...layout, elements: neutralElements(layout.elements) };
}

function withoutCharts(elements: AnyElement[]): AnyElement[] {
    return elements
        .filter(element => (element as { type: string }).type !== 'chart')
        .map(element =>
            element.type === 'group' ? { ...element, elements: withoutCharts(element.elements) } : element,
        );
}

/**
 * States a tag in mode "change" subscribes: all complete state ids of the layout (no patterns, no placeholders) except
 * those used only by `chart` elements (charts are redrawn in the rhythm of their aggregation instead).
 *
 * @param layout - layout after parameter resolution
 * @param collect - state collector (default `collectStateIds` of the compiler)
 */
export function subscriptionIds(layout: Layout, collect: (layout: Layout) => string[] = collectStateIds): string[] {
    return collect({ ...layout, elements: withoutCharts(layout.elements) }).filter(id => isStateId(id));
}

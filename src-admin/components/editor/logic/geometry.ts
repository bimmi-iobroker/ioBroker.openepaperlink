import { elementText, textLines } from '../../../../packages/render/src/compiler';
import { applyParams, applyStates, formatValue } from '../../../../packages/render/src/format';
import type {
    Align,
    CircleElement,
    GroupElement,
    LayoutElement,
    LineElement,
    PolygonElement,
    StateSnapshot,
    SymbolElement,
    TextElement,
    ValueElement,
} from '../../../../packages/render/src/model';
import { textWidth, type FontMetrics } from '../../../../packages/render/src/ttf';

/** Axis-aligned rectangle in label pixels; covers the pixels `x .. x + w - 1` and `y .. y + h - 1`. */
export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** Resize handle: edge or corner of the bounding rectangle. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** All resize handles. */
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Estimated advance per character as share of the font size, used when no font metrics are known. */
export const CHAR_WIDTH_ESTIMATE = 0.55;

/** Inputs for measuring texts. */
export interface MeasureOptions {
    /** Font metrics by font file name (e.g. `Signika-SB.ttf`); without metrics the width is estimated. */
    fonts?: Readonly<Record<string, FontMetrics>>;
    /** Parameter values for `{{param.key}}`; without them the raw text is measured. */
    params?: Readonly<Record<string, unknown>>;
    /** Text shown for a text or value element (e.g. the preview value); overrides the default. */
    textOf?: (element: TextElement | ValueElement) => string;
    /**
     * State values as the preview uses them (test or live values). With them texts and values are measured with the
     * text the renderer draws (`elementText`); without them each `{{state:id}}` counts as `--` and a value as its
     * fixed value or fallback.
     */
    states?: Readonly<Record<string, StateSnapshot | undefined>>;
    /** Language of "time since" texts, as the preview uses it. */
    language?: string;
    /**
     * Tag width in pixels: texts without `maxWidth` wrap and are shortened within the width the AP leaves them, like
     * the renderer. Without it only `maxWidth` limits a text.
     */
    tagWidth?: number;
    /** Absolute x of the coordinate origin of the measured element (offset of its parent groups). */
    originX?: number;
}

type TextLike = TextElement | ValueElement | SymbolElement;

/**
 * Text measured for a value element when the caller gives none: the fixed value, else the fallback text.
 *
 * @param element value element
 * @returns sample text
 */
export function sampleValueText(element: ValueElement): string {
    const prefix = element.prefix ?? '';
    if ('value' in element.source && element.source.value !== null) {
        return prefix + formatValue(element.source.value, element.format);
    }
    return prefix + (element.fallback ?? `--${element.format?.unit ?? ''}`);
}

function withParams(
    element: TextElement | ValueElement,
    params: Readonly<Record<string, unknown>> | undefined,
): TextElement | ValueElement {
    if (!params || element.type === 'text') {
        return element;
    }
    const fill = (text: string | undefined): string | undefined =>
        text === undefined ? undefined : applyParams(text, params);
    return {
        ...element,
        prefix: fill(element.prefix),
        fallback: fill(element.fallback),
        format: element.format ? { ...element.format, unit: fill(element.format.unit) } : element.format,
    };
}

function displayText(element: TextLike, options: MeasureOptions): string {
    if (element.type === 'symbol') {
        return String.fromCodePoint(element.code);
    }
    if (options.textOf) {
        return options.textOf(element);
    }
    if (options.states) {
        return elementText(withParams(element, options.params), options.states, options.params ?? {}, {
            language: options.language,
        });
    }
    if (element.type === 'value') {
        return sampleValueText(element);
    }
    const text = options.params ? applyParams(element.text, options.params) : element.text;
    return applyStates(text.replace(/\{\{\s*state:[^{}\s]+\s*\}\}/g, '--'));
}

function estimateWidth(element: TextLike, line: string): number {
    return Math.ceil(CHAR_WIDTH_ESTIMATE * element.size * [...line].length);
}

function alignStart(x: number, width: number, align: Align | undefined): number {
    if (align === 'center') {
        return x - Math.floor(width / 2);
    }
    if (align === 'right') {
        return x - width;
    }
    return x;
}

function symbolBounds(element: SymbolElement, options: MeasureOptions): Rect {
    const text = displayText(element, options);
    const metrics = options.fonts?.[element.font];
    const width = Math.max(
        1,
        Math.round(metrics ? textWidth(metrics, text, element.size) : estimateWidth(element, text)),
    );
    return {
        x: Math.round(alignStart(element.x, width, element.align)),
        y: Math.round(element.y),
        w: width,
        h: Math.max(1, Math.round(element.size)),
    };
}

/**
 * Lines of a text or value element as the renderer draws them, in the coordinates of its parent: wrapped and
 * shortened like the compiler (`textLines`), each with its own start by the alignment.
 *
 * @param element text or value element
 * @param options font metrics, values, parameters, tag width, origin
 * @returns lines with left edge, top line and width
 */
export function measureTextLines(
    element: TextElement | ValueElement,
    options: MeasureOptions = {},
): { text: string; x: number; y: number; w: number }[] {
    const text = displayText(element, options);
    const metrics = options.fonts?.[element.font];
    const originX = options.originX ?? 0;
    const absolute =
        options.tagWidth === undefined
            ? { ...element, x: element.x + originX, maxWidth: element.maxWidth ?? Number.MAX_SAFE_INTEGER }
            : { ...element, x: element.x + originX };
    const lines = textLines(absolute, text, metrics, options.tagWidth ?? Number.MAX_SAFE_INTEGER);
    return lines.map(line => {
        let width = line.width ?? estimateWidth(element, line.text);
        if (line.width === undefined && element.maxWidth !== undefined) {
            width = Math.min(width, element.maxWidth);
        }
        width = Math.max(1, Math.round(width));
        const start = line.start ?? alignStart(absolute.x, width, element.align);
        return { text: line.text, x: Math.round(start - originX), y: Math.round(line.y), w: width };
    });
}

function textBounds(element: TextLike, options: MeasureOptions): Rect {
    if (element.type === 'symbol') {
        return symbolBounds(element, options);
    }
    const size = Math.max(1, Math.round(element.size));
    const lines = measureTextLines(element, options);
    const union = unionRects(lines.map(line => ({ x: line.x, y: line.y, w: line.w, h: size })));
    if (!union) {
        return { x: Math.round(alignStart(element.x, 1, element.align)), y: Math.round(element.y), w: 1, h: size };
    }
    return union;
}

function lineBounds(element: LineElement): Rect {
    const width = Math.max(1, Math.round(element.width ?? 1));
    const first = -Math.floor((width - 1) / 2);
    const minX = Math.min(element.x1, element.x2);
    const maxX = Math.max(element.x1, element.x2);
    const minY = Math.min(element.y1, element.y2);
    const maxY = Math.max(element.y1, element.y2);
    const horizontal = maxX - minX >= maxY - minY;
    if (horizontal) {
        return { x: minX, y: minY + first, w: maxX - minX + 1, h: maxY - minY + width };
    }
    return { x: minX + first, y: minY, w: maxX - minX + width, h: maxY - minY + 1 };
}

function radii(element: CircleElement): { rx: number; ry: number } {
    return { rx: element.rx ?? element.r ?? 0, ry: element.ry ?? element.r ?? 0 };
}

function polygonBounds(element: PolygonElement): Rect {
    if (element.points.length === 0) {
        return { x: 0, y: 0, w: 0, h: 0 };
    }
    const xs = element.points.map(point => point[0]);
    const ys = element.points.map(point => point[1]);
    const x = Math.floor(Math.min(...xs));
    const y = Math.floor(Math.min(...ys));
    return { x, y, w: Math.ceil(Math.max(...xs)) - x + 1, h: Math.ceil(Math.max(...ys)) - y + 1 };
}

function groupBounds(element: GroupElement, options: MeasureOptions): Rect {
    const inner = { ...options, originX: (options.originX ?? 0) + element.x };
    const rects = element.elements.map(child => elementBounds(child, inner)).filter(rect => rect.w > 0 || rect.h > 0);
    if (element.w !== undefined && element.h !== undefined) {
        rects.push({ x: 0, y: 0, w: element.w, h: element.h });
    }
    const union = unionRects(rects);
    if (!union) {
        return { x: element.x, y: element.y, w: 0, h: 0 };
    }
    return { x: union.x + element.x, y: union.y + element.y, w: union.w, h: union.h };
}

/**
 * Smallest rectangle containing all given rectangles.
 *
 * @param rects rectangles
 * @returns union or undefined for an empty list
 */
export function unionRects(rects: readonly Rect[]): Rect | undefined {
    if (rects.length === 0) {
        return undefined;
    }
    const left = Math.min(...rects.map(rect => rect.x));
    const top = Math.min(...rects.map(rect => rect.y));
    const right = Math.max(...rects.map(rect => rect.x + rect.w));
    const bottom = Math.max(...rects.map(rect => rect.y + rect.h));
    return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Bounding rectangle of an element in the coordinates of its parent. Texts use the AP width rule (`textWidth`) when
 * metrics of the font are given, else an estimate of 0.55 x size per character; `y` is the top line, the height is
 * the size (plus further lines).
 *
 * @param element element
 * @param options font metrics, parameters, display text
 * @returns bounding rectangle in whole pixels
 */
export function elementBounds(element: LayoutElement, options: MeasureOptions = {}): Rect {
    switch (element.type) {
        case 'text':
        case 'value':
        case 'symbol':
            return textBounds(element, options);
        case 'box':
        case 'bar':
        case 'trend':
        case 'chart':
        case 'image':
            return { x: element.x, y: element.y, w: element.w, h: element.h };
        case 'line':
            return lineBounds(element);
        case 'circle': {
            const { rx, ry } = radii(element);
            return { x: element.x - rx, y: element.y - ry, w: 2 * rx + 1, h: 2 * ry + 1 };
        }
        case 'polygon':
            return polygonBounds(element);
        case 'group':
            return groupBounds(element, options);
    }
}

/**
 * Moves an element by whole pixels (line end points, polygon points, groups with their offset).
 *
 * @param element element
 * @param dx horizontal distance (rounded)
 * @param dy vertical distance (rounded)
 * @returns moved element (the same object for a zero move)
 */
export function moveElement<T extends LayoutElement>(element: T, dx: number, dy: number): T {
    const mx = Math.round(dx);
    const my = Math.round(dy);
    if (mx === 0 && my === 0) {
        return element;
    }
    if (element.type === 'line') {
        return { ...element, x1: element.x1 + mx, y1: element.y1 + my, x2: element.x2 + mx, y2: element.y2 + my };
    }
    if (element.type === 'polygon') {
        return { ...element, points: element.points.map(([x, y]) => [x + mx, y + my]) };
    }
    return { ...element, x: element.x + mx, y: element.y + my };
}

/**
 * Moves one end point of a line.
 *
 * @param element line
 * @param point end point 1 or 2
 * @param dx horizontal distance (rounded)
 * @param dy vertical distance (rounded)
 * @returns changed line
 */
export function moveLinePoint(element: LineElement, point: 1 | 2, dx: number, dy: number): LineElement {
    const mx = Math.round(dx);
    const my = Math.round(dy);
    if (mx === 0 && my === 0) {
        return element;
    }
    return point === 1
        ? { ...element, x1: element.x1 + mx, y1: element.y1 + my }
        : { ...element, x2: element.x2 + mx, y2: element.y2 + my };
}

function hasNorth(handle: Handle): boolean {
    return handle.includes('n');
}

function hasSouth(handle: Handle): boolean {
    return handle.includes('s');
}

function hasEast(handle: Handle): boolean {
    return handle.includes('e');
}

function hasWest(handle: Handle): boolean {
    return handle.includes('w');
}

function isVertical(handle: Handle): boolean {
    return hasNorth(handle) || hasSouth(handle);
}

function isHorizontal(handle: Handle): boolean {
    return hasEast(handle) || hasWest(handle);
}

/**
 * Rectangle after dragging a handle; the opposite edges stay, width and height stay at least 1.
 *
 * @param rect rectangle before
 * @param handle dragged handle
 * @param dx horizontal drag distance
 * @param dy vertical drag distance
 * @returns new rectangle in whole pixels
 */
export function resizeRect(rect: Rect, handle: Handle, dx: number, dy: number): Rect {
    const mx = Math.round(dx);
    const my = Math.round(dy);
    let { x, y, w, h } = rect;
    const right = rect.x + rect.w;
    const bottom = rect.y + rect.h;
    if (hasEast(handle)) {
        w = Math.max(1, w + mx);
    } else if (hasWest(handle)) {
        w = Math.max(1, w - mx);
        x = right - w;
    }
    if (hasSouth(handle)) {
        h = Math.max(1, h + my);
    } else if (hasNorth(handle)) {
        h = Math.max(1, h - my);
        y = bottom - h;
    }
    return { x, y, w, h };
}

function mapAxis(value: number, fromStart: number, fromExtent: number, toStart: number, toExtent: number): number {
    if (fromExtent <= 0) {
        return value + (toStart - fromStart);
    }
    return toStart + Math.round(((value - fromStart) * toExtent) / fromExtent);
}

function scaleTextExtras(element: TextLike, ratio: number): TextLike {
    if (element.type === 'symbol') {
        return element;
    }
    const scaled = { ...element };
    if (scaled.maxWidth !== undefined) {
        scaled.maxWidth = Math.max(1, Math.round(scaled.maxWidth * ratio));
    }
    if (scaled.lineHeight !== undefined) {
        scaled.lineHeight = Math.max(1, Math.round(scaled.lineHeight * ratio));
    }
    return scaled;
}

function fitText(element: TextLike, from: Rect, to: Rect, handle: Handle, options: MeasureOptions): TextLike {
    const vertical = isVertical(handle);
    const ratio = vertical ? (from.h > 0 ? to.h / from.h : 1) : from.w > 0 ? to.w / from.w : 1;
    const size = Math.max(1, Math.round(element.size * ratio));
    const scaled = scaleTextExtras({ ...element, size }, ratio);
    const next = textBounds(scaled, options);
    const shiftX = hasWest(handle) ? to.x + to.w - (next.x + next.w) : to.x - next.x;
    const shiftY = hasNorth(handle) ? to.y + to.h - (next.y + next.h) : to.y - next.y;
    return { ...scaled, x: scaled.x + shiftX, y: scaled.y + shiftY };
}

function fitLine(element: LineElement, from: Rect, to: Rect): LineElement {
    const minX = Math.min(element.x1, element.x2);
    const minY = Math.min(element.y1, element.y2);
    const extentX = Math.abs(element.x2 - element.x1);
    const extentY = Math.abs(element.y2 - element.y1);
    const centerShiftX = Math.round(to.x + to.w / 2 - (from.x + from.w / 2));
    const centerShiftY = Math.round(to.y + to.h / 2 - (from.y + from.h / 2));
    const toMinX = minX + (to.x - from.x);
    const toMinY = minY + (to.y - from.y);
    const toExtentX = Math.max(0, extentX + to.w - from.w);
    const toExtentY = Math.max(0, extentY + to.h - from.h);
    const mapX = (value: number): number =>
        extentX === 0 ? value + centerShiftX : mapAxis(value, minX, extentX, toMinX, toExtentX);
    const mapY = (value: number): number =>
        extentY === 0 ? value + centerShiftY : mapAxis(value, minY, extentY, toMinY, toExtentY);
    return { ...element, x1: mapX(element.x1), y1: mapY(element.y1), x2: mapX(element.x2), y2: mapY(element.y2) };
}

function fitPolygon(element: PolygonElement, from: Rect, to: Rect): PolygonElement {
    return {
        ...element,
        points: element.points.map(([x, y]) => [
            mapAxis(x, from.x, from.w - 1, to.x, to.w - 1),
            mapAxis(y, from.y, from.h - 1, to.y, to.h - 1),
        ]),
    };
}

function fitCircle(element: CircleElement, to: Rect, handle: Handle): CircleElement {
    const horizontal = isHorizontal(handle);
    const vertical = isVertical(handle);
    const radius = (extent: number): number => Math.max(1, Math.round((extent - 1) / 2));
    const center = (
        start: number,
        extent: number,
        r: number,
        fromEnd: boolean,
        fromStart: boolean,
        keep: number,
    ): number => (fromEnd ? start + extent - 1 - r : fromStart ? start + r : keep);
    if (element.rx === undefined && element.ry === undefined) {
        const extent = horizontal && vertical ? Math.max(to.w, to.h) : vertical ? to.h : to.w;
        const r = radius(extent);
        return {
            ...element,
            r,
            x: center(to.x, to.w, r, hasWest(handle), hasEast(handle), element.x),
            y: center(to.y, to.h, r, hasNorth(handle), hasSouth(handle), element.y),
        };
    }
    const current = radii(element);
    const rx = horizontal ? radius(to.w) : current.rx;
    const ry = vertical ? radius(to.h) : current.ry;
    return {
        ...element,
        rx,
        ry,
        x: horizontal ? center(to.x, to.w, rx, hasWest(handle), hasEast(handle), element.x) : element.x,
        y: vertical ? center(to.y, to.h, ry, hasNorth(handle), hasSouth(handle), element.y) : element.y,
    };
}

function fitGroup(element: GroupElement, from: Rect, to: Rect, options: MeasureOptions): GroupElement {
    const sx = from.w > 0 ? to.w / from.w : 1;
    const sy = from.h > 0 ? to.h / from.h : 1;
    const x = to.x + Math.round((element.x - from.x) * sx);
    const y = to.y + Math.round((element.y - from.y) * sy);
    const children = element.elements.map(child => {
        const bounds = elementBounds(child, options);
        if (bounds.w === 0 && bounds.h === 0) {
            return moveElement(child, element.x - x, element.y - y);
        }
        const absX = bounds.x + element.x;
        const absY = bounds.y + element.y;
        const target: Rect = {
            x: to.x + Math.round((absX - from.x) * sx) - x,
            y: to.y + Math.round((absY - from.y) * sy) - y,
            w: Math.max(1, Math.round(bounds.w * sx)),
            h: Math.max(1, Math.round(bounds.h * sy)),
        };
        return fitElement(child, bounds, target, 'se', options);
    });
    const next: GroupElement = { ...element, x, y, elements: children };
    if (element.w !== undefined) {
        next.w = Math.max(1, Math.round(element.w * sx));
    }
    if (element.h !== undefined) {
        next.h = Math.max(1, Math.round(element.h * sy));
    }
    return next;
}

/**
 * Fits an element from its bounding rectangle `from` into `to`: shapes take the rectangle, texts and symbols change
 * `size` (height ratio for handles with a vertical part, else width ratio) and stay at the fixed edges, lines move
 * their end points, polygons scale their points, circles change radius or axes, groups scale their children.
 *
 * @param element element
 * @param from current bounding rectangle (from `elementBounds`)
 * @param to target rectangle
 * @param handle handle that defines the fixed edges
 * @param options font metrics for texts
 * @returns changed element
 */
export function fitElement<T extends LayoutElement>(
    element: T,
    from: Rect,
    to: Rect,
    handle: Handle,
    options: MeasureOptions = {},
): T {
    const el = element;
    let result: LayoutElement;
    switch (el.type) {
        case 'text':
        case 'value':
        case 'symbol':
            result = fitText(el, from, to, handle, options);
            break;
        case 'box':
        case 'bar':
        case 'trend':
        case 'chart':
        case 'image':
            result = { ...el, x: to.x, y: to.y, w: to.w, h: to.h };
            break;
        case 'line':
            result = fitLine(el, from, to);
            break;
        case 'polygon':
            result = fitPolygon(el, from, to);
            break;
        case 'circle':
            result = fitCircle(el, to, handle);
            break;
        case 'group':
            result = fitGroup(el, from, to, options);
            break;
    }
    return result as T;
}

/**
 * Resizes an element by dragging a handle of its bounding rectangle (minimum size 1, whole pixels). A line ignores
 * the axis along which its end points do not differ.
 *
 * @param element element
 * @param handle dragged handle
 * @param dx horizontal drag distance
 * @param dy vertical drag distance
 * @param options font metrics for texts
 * @returns resized element (the same object when nothing changes)
 */
export function resizeElement<T extends LayoutElement>(
    element: T,
    handle: Handle,
    dx: number,
    dy: number,
    options: MeasureOptions = {},
): T {
    let mx = Math.round(dx);
    let my = Math.round(dy);
    if (element.type === 'line') {
        mx = element.x1 === element.x2 ? 0 : mx;
        my = element.y1 === element.y2 ? 0 : my;
    }
    const from = elementBounds(element, options);
    const to = resizeRect(from, handle, mx, my);
    if (to.x === from.x && to.y === from.y && to.w === from.w && to.h === from.h) {
        return element;
    }
    return fitElement(element, from, to, handle, options);
}

import { firmwareColor, type Rgb } from './colors';
import { applyParams, formatValue, snapshotValue, thresholdColor } from './format';
import type {
    BoxElement,
    CircleElement,
    Layout,
    LayoutElement,
    LineElement,
    PolygonElement,
    StateSnapshot,
    TextElement,
    ValueElement,
} from './model';
import { firstBearing, textWidth, type FontMetrics } from './ttf';

export type Level = 'green' | 'yellow' | 'red';

export interface ElementReport {
    id: string;
    type: string;
    level: Level;
    reasons: string[];
}

export interface CompileLimits {
    maxBytes: number;
    maxElements: number;
    maxRenderSeconds: number;
}

export const DEFAULT_LIMITS: CompileLimits = { maxBytes: 32 * 1024, maxElements: 1200, maxRenderSeconds: 4.8 };

export interface CompileContext {
    width: number;
    height: number;
    palette: Record<string, Rgb>;
    fonts: Record<string, FontMetrics | 'vlw'>;
    params?: Record<string, unknown>;
    states?: Record<string, StateSnapshot | undefined>;
    limits?: Partial<CompileLimits>;
}

export interface CompileResult {
    ok: boolean;
    path: 'json' | 'image';
    json: string;
    elements: number;
    bytes: number;
    renderEstimate: number;
    level: Level;
    reports: ElementReport[];
    reasons: string[];
    draw: FirmwareElement[];
}

/** One firmware JSON element, e.g. `{ box: [x, y, w, h, fill] }`; the JSON template is the list of them. */
export type FirmwareElement = Record<string, (number | string)[]>;

const TTF_SECONDS = 0.4;
const VLW_SECONDS = 0.1;
const BASE_SECONDS = 1.5;
const SHAPE_SECONDS = 0.0005;

/**
 * Lists the state ids a layout reads, so they can be fetched before compiling.
 *
 * @param layout - layout
 */
export function collectStateIds(layout: Layout): string[] {
    const ids = new Set<string>();
    for (const element of layout.elements) {
        if (element.type === 'value' && 'state' in element.source) {
            ids.add(element.source.state);
        }
    }
    return [...ids];
}

/**
 * Compiles a layout into a firmware JSON template. Every element gets a traffic light: green (exact), yellow
 * (shown, but changed by the AP) or red (not possible as JSON). A red element or an exceeded limit means that the
 * layout has to go the image way.
 *
 * @param layout - layout in the own layout model
 * @param context - tag size, palette, fonts, parameters and state values
 */
export function compileLayout(layout: Layout, context: CompileContext): CompileResult {
    const limits = { ...DEFAULT_LIMITS, ...context.limits };
    const params = defaultParams(layout, context.params ?? {});
    const out: FirmwareElement[] = [];
    const reports: ElementReport[] = [];
    const reasons: string[] = [];
    let ttfTexts = 0;
    let vlwTexts = 0;
    let shapes = 0;

    if (layout.size && layout.size !== 'tag' && (layout.size.w !== context.width || layout.size.h !== context.height)) {
        reasons.push(
            `layout size ${layout.size.w}x${layout.size.h} differs from tag ${context.width}x${context.height}`,
        );
    }
    if (layout.background) {
        const bg = firmwareColor(layout.background, context.palette);
        if (bg) {
            out.push({ box: [0, 0, context.width, context.height, bg.value] });
            shapes++;
        }
    }

    layout.elements.forEach((element, index) => {
        const report: ElementReport = {
            id: element.id ?? `${element.type}-${index + 1}`,
            type: element.type,
            level: 'green',
            reasons: [],
        };
        const emit = (items: FirmwareElement[]): void => {
            out.push(...items);
        };
        const flag = (level: Level, reason: string): void => {
            if (rank(level) > rank(report.level)) {
                report.level = level;
            }
            report.reasons.push(reason);
        };
        const color = (value: string | undefined, fallback = 'black'): number | string => {
            const resolved = firmwareColor(value ?? fallback, context.palette);
            if (!resolved) {
                flag('red', `unknown colour ${value}`);
                return 1;
            }
            if (!resolved.exact) {
                flag('yellow', `colour ${value} is not in the tag palette (the AP dithers it)`);
            }
            return resolved.value;
        };

        switch (element.type) {
            case 'text':
            case 'value': {
                const text = element.type === 'text' ? applyParams(element.text, params) : valueText(element, context);
                const textColor =
                    element.type === 'value' ? (valueColor(element, context) ?? element.color) : element.color;
                const font = context.fonts[element.font];
                if (!font) {
                    flag('red', `font ${element.font} is missing on at least one AP`);
                }
                const items = compileText(element, text, font, color(textColor), context.width, flag);
                if (font === 'vlw') {
                    vlwTexts += items.length;
                } else {
                    ttfTexts += items.length;
                }
                emit(items);
                break;
            }
            case 'box': {
                const items = compileBox(element, color);
                shapes += items.length;
                emit(items);
                break;
            }
            case 'line': {
                const items = compileLine(element, color(element.color));
                shapes += items.length;
                emit(items);
                break;
            }
            case 'circle': {
                const items = compileCircle(element, color);
                shapes += items.length;
                emit(items);
                break;
            }
            case 'polygon': {
                const items = compilePolygon(element, color, flag);
                shapes += items.length;
                emit(items);
                break;
            }
            default:
                flag('red', `element type ${(element as LayoutElement).type} is not supported in the JSON way`);
        }
        reports.push(report);
    });

    const json = JSON.stringify(out);
    const bytes = new TextEncoder().encode(json).length;
    const renderEstimate =
        Math.round((BASE_SECONDS + ttfTexts * TTF_SECONDS + vlwTexts * VLW_SECONDS + shapes * SHAPE_SECONDS) * 100) /
        100;
    if (bytes > limits.maxBytes) {
        reasons.push(`JSON has ${bytes} bytes, limit ${limits.maxBytes}`);
    }
    if (out.length > limits.maxElements) {
        reasons.push(`${out.length} elements, limit ${limits.maxElements}`);
    }
    if (renderEstimate > limits.maxRenderSeconds) {
        reasons.push(`estimated render time ${renderEstimate} s, limit ${limits.maxRenderSeconds} s`);
    }
    const level = reports.reduce<Level>((worst, r) => (rank(r.level) > rank(worst) ? r.level : worst), 'green');
    const red = level === 'red' || reasons.length > 0;
    return {
        ok: !red,
        path: red ? 'image' : 'json',
        json,
        elements: out.length,
        bytes,
        renderEstimate,
        level: reasons.length > 0 ? 'red' : level,
        reports,
        reasons,
        draw: out,
    };
}

function rank(level: Level): number {
    return level === 'green' ? 0 : level === 'yellow' ? 1 : 2;
}

function defaultParams(layout: Layout, given: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const param of layout.params ?? []) {
        if (param.default !== undefined) {
            result[param.key] = param.default;
        }
    }
    return { ...result, ...given };
}

function valueText(element: ValueElement, context: CompileContext): string {
    const raw =
        'state' in element.source
            ? snapshotValue(context.states?.[element.source.state], element.source.use)
            : element.source.value;
    if (raw === null || raw === undefined || raw === '') {
        return element.fallback ?? '-';
    }
    const formatted = formatValue(raw, element.format);
    if (formatted === '') {
        return element.fallback ?? '-';
    }
    return `${element.prefix ?? ''}${formatted}`;
}

function valueColor(element: ValueElement, context: CompileContext): string | undefined {
    if (!element.thresholds) {
        return undefined;
    }
    const source = element.source;
    const raw = 'state' in source ? snapshotValue(context.states?.[source.state], source.use) : source.value;
    return thresholdColor(raw, element.thresholds);
}

/**
 * Brings a text to what the AP can show: only the basic multilingual plane, no control characters, lone
 * surrogates removed.
 *
 * @param text - text
 */
export function sanitizeText(text: string): string {
    let result = '';
    for (const char of text) {
        const code = char.codePointAt(0)!;
        if (code > 0xffff || (code >= 0xd800 && code <= 0xdfff)) {
            continue;
        }
        if (code < 0x20 && code !== 0x0a) {
            continue;
        }
        result += char;
    }
    return result;
}

function compileText(
    element: TextElement | ValueElement,
    rawText: string,
    font: FontMetrics | 'vlw' | undefined,
    color: number | string,
    tagWidth: number,
    flag: (level: Level, reason: string) => void,
): FirmwareElement[] {
    const align = element.align === 'center' ? 1 : element.align === 'right' ? 2 : 0;
    const fontName = element.font.toLowerCase().endsWith('.vlw') ? element.font.slice(0, -4) : element.font;
    const lineHeight = element.lineHeight ?? element.size;
    const lines = sanitizeText(rawText).split('\n');
    const result: FirmwareElement[] = [];
    if (font === 'vlw') {
        flag('yellow', `VLW font ${element.font} is anti-aliased, the AP dithers the edges`);
    }
    lines.forEach((line, index) => {
        let text = line;
        if (text.length === 0) {
            return;
        }
        if (font && font !== 'vlw') {
            const available =
                element.maxWidth ??
                (align === 0
                    ? tagWidth - element.x
                    : align === 2
                      ? element.x
                      : 2 * Math.min(element.x, tagWidth - element.x));
            if (textWidth(font, text, element.size) > available) {
                text = truncate(font, text, element.size, available, !!element.ellipsis);
                flag('green', 'text shortened to fit');
            }
            const width = textWidth(font, text, element.size);
            const start = align === 0 ? element.x : align === 2 ? element.x - width : element.x - Math.floor(width / 2);
            if (start < 0 || firstBearing(font, text, element.size) < 0) {
                flag('red', 'text reaches left of its start point and would be cut by the AP');
            }
        }
        const length = [...text].length;
        if (length > 255) {
            flag('red', 'text longer than 255 characters');
        } else if (length > 200) {
            flag('yellow', 'text longer than 200 characters');
        }
        result.push({
            text: [
                Math.round(element.x),
                Math.round(element.y + index * lineHeight),
                text,
                fontName,
                color,
                align,
                element.size,
            ],
        });
    });
    return result;
}

function truncate(font: FontMetrics, text: string, size: number, available: number, ellipsis: boolean): string {
    const chars = [...text];
    const suffix = ellipsis ? '...' : '';
    while (chars.length > 0 && textWidth(font, chars.join('') + suffix, size) > available) {
        chars.pop();
    }
    return chars.join('').trimEnd() + (chars.length > 0 ? suffix : '');
}

function outline(points: [number, number][], color: number | string, closed: boolean): FirmwareElement[] {
    const result: FirmwareElement[] = [];
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        result.push({ line: [Math.round(a[0]), Math.round(a[1]), Math.round(b[0]), Math.round(b[1]), color] });
    }
    return result;
}

function compileBox(
    element: BoxElement,
    color: (value: string | undefined, fallback?: string) => number | string,
): FirmwareElement[] {
    const { x, y, w, h } = element;
    const radius = Math.max(0, Math.round(element.radius ?? 0));
    const borderWidth = element.border ? Math.max(1, Math.round(element.borderWidth ?? 1)) : 0;
    const fill = element.fill !== undefined ? color(element.fill) : undefined;
    const border = element.border !== undefined ? color(element.border) : undefined;
    if (fill !== undefined) {
        if (radius > 0) {
            return [
                {
                    rbox:
                        border !== undefined
                            ? [x, y, w, h, radius, fill, border, borderWidth]
                            : [x, y, w, h, radius, fill],
                },
            ];
        }
        return [{ box: border !== undefined ? [x, y, w, h, fill, border, borderWidth] : [x, y, w, h, fill] }];
    }
    if (border === undefined) {
        return [];
    }
    const result: FirmwareElement[] = [];
    for (let i = 0; i < borderWidth; i++) {
        const left = x + i;
        const top = y + i;
        const right = x + w - 1 - i;
        const bottom = y + h - 1 - i;
        if (radius > 0) {
            result.push(...outline(roundedRect(left, top, right, bottom, Math.max(0, radius - i)), border, true));
        } else {
            result.push(
                ...outline(
                    [
                        [left, top],
                        [right, top],
                        [right, bottom],
                        [left, bottom],
                    ],
                    border,
                    true,
                ),
            );
        }
    }
    return result;
}

function roundedRect(left: number, top: number, right: number, bottom: number, r: number): [number, number][] {
    const points: [number, number][] = [];
    const steps = Math.max(2, Math.ceil(r / 2));
    const corners: [number, number, number][] = [
        [right - r, top + r, -90],
        [right - r, bottom - r, 0],
        [left + r, bottom - r, 90],
        [left + r, top + r, 180],
    ];
    for (const [cx, cy, startDeg] of corners) {
        for (let s = 0; s <= steps; s++) {
            const angle = ((startDeg + (90 * s) / steps) * Math.PI) / 180;
            points.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
        }
    }
    return points;
}

function compileLine(element: LineElement, color: number | string): FirmwareElement[] {
    const width = Math.max(1, Math.round(element.width ?? 1));
    const dx = element.x2 - element.x1;
    const dy = element.y2 - element.y1;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const segments: [number, number, number, number][] = [];
    const length = Math.hypot(dx, dy);
    if (element.dash && element.dash[0] > 0 && length > 0) {
        const [on, off] = element.dash;
        for (let pos = 0; pos < length; pos += on + Math.max(0, off)) {
            const end = Math.min(length, pos + on);
            segments.push([
                element.x1 + (dx * pos) / length,
                element.y1 + (dy * pos) / length,
                element.x1 + (dx * Math.max(pos, end - 1)) / length,
                element.y1 + (dy * Math.max(pos, end - 1)) / length,
            ]);
        }
    } else {
        segments.push([element.x1, element.y1, element.x2, element.y2]);
    }
    const result: FirmwareElement[] = [];
    const first = -Math.floor((width - 1) / 2);
    for (const [x1, y1, x2, y2] of segments) {
        for (let i = 0; i < width; i++) {
            const offset = first + i;
            const ox = horizontal ? 0 : offset;
            const oy = horizontal ? offset : 0;
            result.push({
                line: [Math.round(x1 + ox), Math.round(y1 + oy), Math.round(x2 + ox), Math.round(y2 + oy), color],
            });
        }
    }
    return result;
}

function ellipsePoints(cx: number, cy: number, rx: number, ry: number): [number, number][] {
    const steps = Math.max(16, Math.ceil((Math.PI * (rx + ry)) / 3));
    const points: [number, number][] = [];
    for (let i = 0; i < steps; i++) {
        const angle = (2 * Math.PI * i) / steps;
        points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
    }
    return points;
}

function compileCircle(
    element: CircleElement,
    color: (value: string | undefined, fallback?: string) => number | string,
): FirmwareElement[] {
    const rx = Math.round(element.rx ?? element.r ?? 0);
    const ry = Math.round(element.ry ?? element.r ?? 0);
    const borderWidth = element.border ? Math.max(1, Math.round(element.borderWidth ?? 1)) : 0;
    const fill = element.fill !== undefined ? color(element.fill) : undefined;
    const border = element.border !== undefined ? color(element.border) : undefined;
    if (rx === ry) {
        if (fill !== undefined) {
            return [
                {
                    circle:
                        border !== undefined
                            ? [element.x, element.y, rx, fill, border, borderWidth]
                            : [element.x, element.y, rx, fill],
                },
            ];
        }
        if (border === undefined) {
            return [];
        }
        const result: FirmwareElement[] = [];
        for (let i = 0; i < borderWidth; i++) {
            result.push(...outline(ellipsePoints(element.x, element.y, rx - i, rx - i), border, true));
        }
        return result;
    }
    const points = ellipsePoints(element.x, element.y, rx, ry);
    const result: FirmwareElement[] = [];
    if (fill !== undefined) {
        for (let i = 0; i < points.length; i++) {
            const a = points[i];
            const b = points[(i + 1) % points.length];
            result.push({
                triangle: [
                    element.x,
                    element.y,
                    Math.round(a[0]),
                    Math.round(a[1]),
                    Math.round(b[0]),
                    Math.round(b[1]),
                    fill,
                ],
            });
        }
    }
    if (border !== undefined) {
        for (let i = 0; i < borderWidth; i++) {
            result.push(...outline(ellipsePoints(element.x, element.y, rx - i, ry - i), border, true));
        }
    }
    return result;
}

function compilePolygon(
    element: PolygonElement,
    color: (value: string | undefined, fallback?: string) => number | string,
    flag: (level: Level, reason: string) => void,
): FirmwareElement[] {
    const points = element.points;
    if (points.length < 3) {
        flag('red', 'polygon needs at least three points');
        return [];
    }
    const result: FirmwareElement[] = [];
    if (element.fill !== undefined) {
        const fill = color(element.fill);
        const triangles = triangulate(points);
        if (!triangles) {
            flag('red', 'polygon could not be split into triangles (self-intersecting)');
        } else {
            for (const [a, b, c] of triangles) {
                result.push({
                    triangle: [
                        Math.round(a[0]),
                        Math.round(a[1]),
                        Math.round(b[0]),
                        Math.round(b[1]),
                        Math.round(c[0]),
                        Math.round(c[1]),
                        fill,
                    ],
                });
            }
        }
    }
    if (element.border !== undefined) {
        result.push(...outline(points, color(element.border), true));
    }
    return result;
}

/**
 * Splits a simple polygon into triangles (ear clipping).
 *
 * @param input - polygon corners
 */
export function triangulate(input: [number, number][]): [number, number][][] | undefined {
    if (input.length === 3) {
        return [[input[0], input[1], input[2]]];
    }
    const area = input.reduce((sum, p, i) => {
        const q = input[(i + 1) % input.length];
        return sum + (p[0] * q[1] - q[0] * p[1]);
    }, 0);
    const points = area < 0 ? [...input].reverse() : [...input];
    const triangles: [number, number][][] = [];
    let guard = points.length * points.length;
    while (points.length > 3 && guard-- > 0) {
        let clipped = false;
        for (let i = 0; i < points.length; i++) {
            const prev = points[(i + points.length - 1) % points.length];
            const curr = points[i];
            const next = points[(i + 1) % points.length];
            if (cross(prev, curr, next) <= 0) {
                continue;
            }
            const inside = points.some(
                p => p !== prev && p !== curr && p !== next && pointInTriangle(p, prev, curr, next),
            );
            if (inside) {
                continue;
            }
            triangles.push([prev, curr, next]);
            points.splice(i, 1);
            clipped = true;
            break;
        }
        if (!clipped) {
            return undefined;
        }
    }
    if (points.length === 3) {
        triangles.push([points[0], points[1], points[2]]);
    }
    return triangles;
}

function cross(a: [number, number], b: [number, number], c: [number, number]): number {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointInTriangle(p: [number, number], a: [number, number], b: [number, number], c: [number, number]): boolean {
    const d1 = cross(a, b, p);
    const d2 = cross(b, c, p);
    const d3 = cross(c, a, p);
    return d1 >= 0 && d2 >= 0 && d3 >= 0;
}

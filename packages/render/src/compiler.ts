import { arrowShapes, diamondShapes, symbolShapes, type ArrowDirection } from './arrows';
import { drawChart } from './chart';
import { firmwareColor, type Rgb } from './colors';
import { evaluateCondition, type ConditionContext } from './conditions';
import { applyParams, applyStates, formatValue, snapshotValue, thresholdColor } from './format';
import { keepNumberAndUnit, type TimeContext } from './since';
import type {
    BarElement,
    BoxElement,
    ChartElement,
    ChartPoint,
    CircleElement,
    ImageElement,
    Layout,
    LayoutElement,
    LineElement,
    PolygonElement,
    StateSnapshot,
    SymbolElement,
    TextElement,
    TrendElement,
    ValueElement,
    ioBrokerLikeValue,
} from './model';
import { publicStates, qrContent, qrModules, QR_GOOD_SCALE, QR_MIN_SCALE, QR_QUIET, secretParamKeys } from './qr';
import type { QrReport } from './qr';
import type { RgbImageLike } from './raster';
import { elementStateIds, resolveElements, type LeafElement } from './resolve';
import { PIXEL_VLW_MAX_BYTES, PIXEL_VLW_MAX_SIZE, pixelVlwName } from './pixel-vlw';
import { firstBearing, metricsForEngine, textWidth, type FontMetrics, type TextEngine } from './ttf';
import { vlwMissingChars } from './vlw';

export type Level = 'green' | 'yellow' | 'red';

/** Remembered values of one `trend` element with mode `previous`. */
export interface TrendMemory {
    last: number;
    before?: number;
}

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

/** TrueType texts smaller than this size (pixels) make a layout go the image way with sharp text by default. */
export const DEFAULT_SHARP_TEXT_BELOW_PX = 14;

/**
 * Measured sizes from which on a font keeps every stroke at the raster of the `tinyttf` engine (firmware 2.95 and
 * later, measured at 3.01 with the gap probe): below them a text goes the image way. Fonts not listed, and every font
 * on APs with the `classic` engine, use `sharpTextBelowPx`.
 */
export const SHARP_TEXT_BELOW_BY_FONT: Readonly<Record<string, number>> = {
    'Barlow-SemiBold.ttf': 9,
    'Barlow-Regular.ttf': 15,
    'Signika-SB.ttf': 8,
};

/**
 * Pixel fonts on the JSON way: the VLW files of pixel font sizes that lie with the expected content on every AP of the
 * tag (`available`, names without extension, e.g. `BarlowPx1-SB-16`), why other files cannot be used (`reasons` by
 * name) and a reason that holds for all of them (`blocked`, e.g. the firmware of an AP). The metrics of every available
 * file come in `CompileContext.fonts` as `<name>.vlw`.
 */
export interface PixelJsonContext {
    available: string[];
    reasons?: Record<string, string>;
    blocked?: string;
    /** Files (`<name>.vlw.gz`) that lie on none or not on every AP of the tag, with the APs they are missing on. */
    missing?: Record<string, string[]>;
}

export interface CompileContext {
    width: number;
    height: number;
    palette: Record<string, Rgb>;
    /** Bits per pixel of the tag type: 1 makes `accent` black, 16 (TFT) keeps every colour as RGB565 when rasterised. */
    bpp?: number;
    fonts: Record<string, FontMetrics | 'vlw'>;
    params?: Record<string, unknown>;
    states?: Record<string, StateSnapshot | undefined>;
    limits?: Partial<CompileLimits>;
    /**
     * A visible TrueType text (`text`, `value`) smaller than this size in pixels sends the layout as image with sharp
     * text (`pathReason` `sharp`), unless `layout.preferJson` is set. 0 switches the rule off; default 14. With the
     * `tinyttf` engine the fonts of `SHARP_TEXT_BELOW_BY_FONT` use their measured size instead.
     */
    sharpTextBelowPx?: number;
    /** Text engine of the drawing AP: widths, alignment and the small text rule follow it; default `classic`. */
    textEngine?: TextEngine;
    /** Notes about the target (e.g. unknown firmware), passed on as `notes` of the result. */
    notes?: string[];
    /** Send the layout as image even when JSON is possible (`pathReason` `forced`). */
    forceImage?: boolean;
    /**
     * The layout is drawn upright for a tag mounted turned by 90 degrees (`isTurnedLayout`): it always goes the image
     * way (`pathReason` `turned`) without the limits of the JSON way; `width` and `height` are those of the layout.
     */
    turned?: boolean;
    /** Pixel font texts may go the JSON way as VLW files; unset: they always go the image way. */
    pixelJson?: PixelJsonContext;
    /**
     * Values of `trend` elements with mode `previous`, by element id: the value of the last send, or `last` (value of
     * the last send) and `before` (value before the last change), so that a send caused by another state keeps the
     * direction of the last change.
     */
    previous?: Record<string, number | TrendMemory>;
    /** Images of `image` elements by `<adapter>/<path>`, decoded to RGB. */
    images?: Record<string, RgbImageLike>;
    /** History points of `chart` elements by element id, one list per series (`val` null = gap). */
    series?: Record<string, ChartPoint[][]>;
    /** Values of `trend` elements with mode `history` by element id: the last value before the window. */
    historyValues?: Record<string, number | null>;
    /** End of the chart time ranges in ms (now); without it a chart ends just after its newest point. */
    now?: number;
    /** Language of "time since" texts; default English. */
    language?: string;
}

/** Why a layout goes its way: JSON, or image because of a pixel font, small text, a red element, a limit or by request. */
export type PathReason = 'json' | 'pixel' | 'sharp' | 'red' | 'limits' | 'forced' | 'turned';

export interface CompileResult {
    /** The layout can be sent as JSON (no red element, no exceeded limit); the chosen way is `path`. */
    ok: boolean;
    path: 'json' | 'image';
    pathReason: PathReason;
    json: string;
    elements: number;
    bytes: number;
    renderEstimate: number;
    level: Level;
    reports: ElementReport[];
    reasons: string[];
    /**
     * Drawing list: the elements of `json` in order plus pseudo elements `{ image: [x, y, w, h, key, threshold] }`
     * for `image` elements and `{ qr: [x, y, w, h, codeX, codeY, scale, size, modules] }` for QR codes, which are not
     * part of the JSON. The modules hold the content of the code: they never leave the adapter.
     */
    draw: FirmwareElement[];
    /** Current values of `trend` elements with mode `previous`, by element id; pass them as `previous` next time. */
    trendValues: Record<string, number>;
    /** QR codes of the layout: place, size and reason, never the content. */
    qr?: QrReport[];
    /** Notes about the target from the context, e.g. an unknown firmware of the drawing AP. */
    notes?: string[];
    /** Pixel VLW files (`<name>.vlw.gz`) the JSON template needs on the drawing AP; only on the JSON way. */
    pixelFiles?: string[];
}

/** Size figures of a compile result for the size display of the editor. */
export interface SizeReport {
    bytes: number;
    elements: number;
    renderSeconds: number;
    path: 'json' | 'image';
    pathReason: PathReason;
    summary: string;
}

/** One firmware JSON element, e.g. `{ box: [x, y, w, h, fill] }`; the JSON template is the list of them. */
export type FirmwareElement = Record<string, (number | string)[]>;

const TTF_SECONDS = 0.4;
const VLW_SECONDS = 0.1;
const VLW_FILE_SECONDS = 0.1;
const BASE_SECONDS = 1.5;
const SHAPE_SECONDS = 0.0005;
const SMALL_TEXT_HINT = 'small text: sharper as image';
const PIXEL_HINT = 'pixel font: drawn as image';

type Flag = (level: Level, reason: string) => void;
type ColorOf = (value: string | undefined, fallback?: string) => number | string;

interface Session {
    context: CompileContext;
    params: Record<string, unknown>;
    conditions: ConditionContext;
    out: FirmwareElement[];
    ttfTexts: number;
    vlwTexts: number;
    shapes: number;
    sharpBelow: (font: string) => number;
    sharpText: boolean;
    pixelText: boolean;
    vlwText: boolean;
    trendValues: Record<string, number>;
    /** Pixel VLW files used on the JSON way, by name (no extension), with their unpacked size. */
    pixelFiles: Map<string, number>;
    /** Pixel VLW files that passed all checks, by name, with their unpacked size (memory sum on the AP). */
    pixelBytes: Map<string, number>;
    /** Second pass: every pixel font text goes the image way; `pixelOffReason` tells why when its own file is fine. */
    pixelOff: boolean;
    pixelOffReason?: string;
    /** State values with those of passwords; `context.states` has them not. */
    allStates: Record<string, StateSnapshot | undefined>;
    /** Values of secret parameters of a layout that was not instantiated. */
    secrets: Record<string, unknown>;
    qr: QrReport[];
}

/**
 * Lists the state ids a layout reads (sources of `value`, `trend` and `bar`, conditions of `visibleIf`, `colorIf`
 * and symbol variants, also inside groups), so they can be fetched before compiling. The series of `chart` elements
 * are not listed: their history comes through `collectHistoryRequests`, and a new raw value does not redraw them.
 *
 * @param layout - layout
 */
export function collectStateIds(layout: Layout): string[] {
    return elementStateIds(layout.elements);
}

/**
 * Compiles a layout into a firmware JSON template. Groups are resolved, hidden elements (`visibleIf`) dropped and
 * colour rules (`colorIf`) applied first. Every top level element gets a traffic light: green (exact), yellow
 * (shown, but changed by the AP) or red (not possible as JSON); a group is as bad as its worst child. The layout goes
 * the image way when an element is red, a limit is exceeded, `turned` or `forceImage` is set, a pixel font text cannot go the JSON
 * way or a TrueType text is smaller than the small text rule (`sharpTextBelowPx`, per font with the `tinyttf` engine)
 * and `preferJson` is not set; `pathReason` tells which. A pixel font text goes the JSON way as the VLW file of its
 * size when `pixelJson` lists it as available, the font has every character and the files of the layout stay within
 * `PIXEL_VLW_MAX_BYTES`; otherwise, or when the layout goes the image way for another reason, every pixel font text of
 * the layout is stamped (a second pass). A pixel font text below the smallest pixel size uses the TrueType font of
 * the pixel font (`PixelMetrics.fallback`). Widths follow `textEngine` (the engine of the drawing AP).
 *
 * @param layout - layout in the own layout model
 * @param input - tag size, palette, fonts, text engine, parameters and state values
 */
export function compileLayout(layout: Layout, input: CompileContext): CompileResult {
    const first = compilePass(layout, input, false);
    if (first.session.pixelFiles.size === 0 || first.result.path === 'json') {
        return first.result;
    }
    const reason = first.result.pathReason === 'pixel' ? 'another pixel font text cannot go the JSON way' : undefined;
    return compilePass(layout, input, true, reason).result;
}

function compilePass(
    layout: Layout,
    input: CompileContext,
    pixelOff: boolean,
    pixelOffReason?: string,
): { result: CompileResult; session: Session } {
    const allStates = input.states ?? {};
    const context: CompileContext = {
        ...input,
        fonts: fontsForEngine(input.fonts, input.textEngine),
        states: publicStates(allStates, layout.elements),
    };
    const limits = { ...DEFAULT_LIMITS, ...context.limits };
    const params = defaultParams(layout, context.params ?? {});
    const secrets: Record<string, unknown> = {};
    for (const key of secretParamKeys(layout)) {
        secrets[key] = params[key];
        params[key] = '';
    }
    const conditions: ConditionContext = { states: context.states, params, now: context.now };
    const session: Session = {
        context,
        params,
        conditions,
        out: [],
        ttfTexts: 0,
        vlwTexts: 0,
        shapes: 0,
        sharpBelow: sharpRule(layout, context),
        sharpText: false,
        pixelText: false,
        vlwText: false,
        trendValues: {},
        pixelFiles: new Map(),
        pixelBytes: new Map(),
        pixelOff,
        pixelOffReason,
        allStates,
        secrets,
        qr: [],
    };
    const reports: ElementReport[] = [];
    const reasons: string[] = [];

    if (layout.size && layout.size !== 'tag' && (layout.size.w !== context.width || layout.size.h !== context.height)) {
        reasons.push(
            `layout size ${layout.size.w}x${layout.size.h} differs from tag ${context.width}x${context.height}`,
        );
    }
    if (layout.background) {
        const bg = firmwareColor(layout.background, context.palette, context.bpp);
        if (bg) {
            session.out.push({ box: [0, 0, context.width, context.height, bg.value] });
            session.shapes++;
        }
    }

    for (const entry of resolveElements(layout.elements, conditions)) {
        const report: ElementReport = { id: entry.id, type: entry.type, level: 'green', reasons: [] };
        if (entry.hidden) {
            report.reasons.push('hidden by visibleIf');
        }
        for (const leaf of entry.leaves) {
            const prefix = leaf.id === entry.id ? '' : `${leaf.id}: `;
            const flag: Flag = (level, reason) => {
                if (rank(level) > rank(report.level)) {
                    report.level = level;
                }
                report.reasons.push(prefix + reason);
            };
            compileElement(leaf.element, leaf.id, session, flag);
        }
        reports.push(report);
    }

    const firmware = session.out.filter(item => !Array.isArray(item.image) && !Array.isArray(item.qr));
    const json = JSON.stringify(firmware);
    const bytes = new TextEncoder().encode(json).length;
    const renderEstimate =
        Math.round(
            (BASE_SECONDS +
                session.ttfTexts * TTF_SECONDS +
                session.vlwTexts * VLW_SECONDS +
                session.pixelFiles.size * VLW_FILE_SECONDS +
                session.shapes * SHAPE_SECONDS) *
                100,
        ) / 100;
    if (!context.turned && bytes > limits.maxBytes) {
        reasons.push(`JSON has ${bytes} bytes, limit ${limits.maxBytes}`);
    }
    if (!context.turned && firmware.length > limits.maxElements) {
        reasons.push(`${firmware.length} elements, limit ${limits.maxElements}`);
    }
    if (!context.turned && renderEstimate > limits.maxRenderSeconds) {
        reasons.push(`estimated render time ${renderEstimate} s, limit ${limits.maxRenderSeconds} s`);
    }
    const level = reports.reduce<Level>((worst, r) => (rank(r.level) > rank(worst) ? r.level : worst), 'green');
    const pathReason: PathReason =
        level === 'red'
            ? 'red'
            : reasons.length > 0
              ? 'limits'
              : context.turned
                ? 'turned'
                : context.forceImage
                  ? 'forced'
                  : session.pixelText
                    ? 'pixel'
                    : session.sharpText && !session.vlwText
                      ? 'sharp'
                      : 'json';
    const result: CompileResult = {
        ok: level !== 'red' && reasons.length === 0,
        path: pathReason === 'json' ? 'json' : 'image',
        pathReason,
        json,
        elements: firmware.length,
        bytes,
        renderEstimate,
        level: reasons.length > 0 ? 'red' : level,
        reports,
        reasons,
        draw: session.out,
        trendValues: session.trendValues,
        ...(session.qr.length > 0 ? { qr: session.qr } : {}),
        ...(context.notes?.length ? { notes: [...context.notes] } : {}),
        ...(pathReason === 'json' && session.pixelFiles.size > 0
            ? { pixelFiles: [...session.pixelFiles.keys()].sort().map(name => `${name}.vlw.gz`) }
            : {}),
    };
    return { result, session };
}

function fontsForEngine(
    fonts: Record<string, FontMetrics | 'vlw'>,
    engine: TextEngine | undefined,
): Record<string, FontMetrics | 'vlw'> {
    if (engine !== 'tinyttf') {
        return fonts;
    }
    const result: Record<string, FontMetrics | 'vlw'> = {};
    for (const [name, font] of Object.entries(fonts)) {
        result[name] = font === 'vlw' ? font : metricsForEngine(font, engine);
    }
    return result;
}

function sharpRule(layout: Layout, context: CompileContext): (font: string) => number {
    const base = context.sharpTextBelowPx ?? DEFAULT_SHARP_TEXT_BELOW_PX;
    if (layout.preferJson || !(base > 0)) {
        return () => 0;
    }
    if (context.textEngine !== 'tinyttf') {
        return () => base;
    }
    return font => SHARP_TEXT_BELOW_BY_FONT[font] ?? base;
}

function vlwFlags(name: string, font: FontMetrics | 'vlw', text: string, flag: Flag): void {
    if (font === 'vlw' || !font.vlw) {
        flag('yellow', `VLW font ${name} could not be read from the drawing AP, the preview shows no text`);
        return;
    }
    if (!font.vlw.oneBit) {
        flag('yellow', `VLW font ${name} is anti-aliased, the AP dithers the edges`);
    }
    const missing = vlwMissingChars(font.vlw, text);
    if (missing.length > 0) {
        flag('yellow', `VLW font ${name} has no glyph for ${missing.join(' ')}, the AP draws a box`);
    }
}

function isVlwFont(font: FontMetrics | 'vlw' | undefined): boolean {
    return font === 'vlw' || !!font?.vlw;
}

/**
 * Size figures of a compile result: JSON bytes, firmware elements, estimated render time on the AP and the way with
 * its reason (the JPEG size of the image way is computed by the adapter).
 *
 * @param result - compile result
 */
export function sizeReport(result: CompileResult): SizeReport {
    const way = result.path === 'json' ? 'JSON' : `image (${result.pathReason})`;
    return {
        bytes: result.bytes,
        elements: result.elements,
        renderSeconds: result.renderEstimate,
        path: result.path,
        pathReason: result.pathReason,
        summary: `${result.bytes} bytes, ${result.elements} elements, about ${result.renderEstimate} s, way ${way}`,
    };
}

function compileElement(element: LeafElement, id: string, session: Session, flag: Flag): void {
    const { context, out } = session;
    const color: ColorOf = (value, fallback = 'black') => {
        const resolved = firmwareColor(value ?? fallback, context.palette, context.bpp);
        if (!resolved) {
            flag('red', `unknown colour ${value}`);
            return 1;
        }
        if (!resolved.exact) {
            flag('yellow', `colour ${value ?? fallback} is not in the tag palette (the AP dithers it)`);
        }
        return resolved.value;
    };
    const shapes = (items: FirmwareElement[]): void => {
        session.shapes += items.length;
        out.push(...items);
    };

    switch (element.type) {
        case 'text':
        case 'value':
            compileTextElement(element, session, flag, color);
            break;
        case 'symbol':
            compileSymbol(element, session, flag, color);
            break;
        case 'trend':
            shapes(compileTrend(element, id, session, flag, color));
            break;
        case 'chart':
            compileChart(element, session, flag, color, shapes);
            break;
        case 'bar':
            shapes(compileBar(element, context, flag, color));
            break;
        case 'image':
            if (element.qr) {
                compileQr(element, id, session, flag);
            } else {
                compileImage(element, session, flag);
            }
            break;
        case 'box':
            shapes(compileBox(element, color));
            break;
        case 'line':
            shapes(compileLine(element, color(element.color)));
            break;
        case 'circle':
            shapes(compileCircle(element, color));
            break;
        case 'polygon':
            shapes(compilePolygon(element, color, flag));
            break;
        default:
            flag('red', `element type ${(element as LayoutElement).type} is not supported in the JSON way`);
    }
}

function compileTextElement(original: TextElement | ValueElement, session: Session, flag: Flag, color: ColorOf): void {
    const { context } = session;
    let element = original;
    let font = context.fonts[element.font];
    const pixel = font && font !== 'vlw' ? font.pixel : undefined;
    let pixelText = false;
    let pixelVlw = false;
    const text = elementText(element, context.states, session.params, context);
    if (pixel) {
        const strike = pixel.strike(element.size);
        if (!strike) {
            flag(
                'yellow',
                `pixel font ${element.font} starts at ${pixel.minSize} px, ${element.size} px drawn as TrueType ${pixel.fallback}`,
            );
            element = { ...element, font: pixel.fallback };
            font = context.fonts[element.font];
        } else {
            const choice = pixelJsonChoice(element.font, strike.size, text, session);
            if ('metrics' in choice) {
                pixelVlw = true;
                flag('green', `pixel font: JSON way (${choice.name}.vlw.gz)`);
                element = { ...element, font: `${choice.name}.vlw` };
                font = choice.metrics;
            } else {
                pixelText = true;
                flag('green', choice.reason ? `${PIXEL_HINT}, ${choice.reason}` : PIXEL_HINT);
            }
            if (strike.size !== element.size) {
                flag('green', `pixel font ${original.font} has no ${element.size} px, drawn in ${strike.size} px`);
            }
        }
    }
    const textColor = element.type === 'value' ? (valueColor(element, context) ?? element.color) : element.color;
    if (!font) {
        flag('red', `font ${element.font} is missing on at least one AP`);
    } else if (font !== 'vlw' && (font.unsafeComposites ?? 0) > 0) {
        flag('red', unsafeFontReason(element.font, font.unsafeComposites!));
    }
    const items = compileText(element, text, font, color(textColor), context.width, flag);
    if (pixelText) {
        session.pixelText = session.pixelText || items.length > 0;
    }
    if (!pixelVlw && (isVlwFont(font) || isVlwName(element.font))) {
        session.vlwText = session.vlwText || items.length > 0;
    }
    if (isVlwFont(font)) {
        session.vlwTexts += items.length;
    } else {
        session.ttfTexts += items.length;
    }
    if (
        items.length > 0 &&
        !pixelText &&
        !isVlwFont(font) &&
        !isVlwName(element.font) &&
        element.size < session.sharpBelow(element.font)
    ) {
        session.sharpText = true;
        flag('green', SMALL_TEXT_HINT);
    }
    session.out.push(...items);
}

function compileChart(
    element: ChartElement,
    session: Session,
    flag: Flag,
    color: ColorOf,
    shapes: (items: FirmwareElement[]) => void,
): void {
    if (!Array.isArray(element.series) || element.series.length < 1 || element.series.length > 2) {
        flag('red', 'chart needs 1 or 2 series');
        return;
    }
    if (!(element.hours > 0)) {
        flag('red', 'chart needs a time range above 0 hours');
        return;
    }
    if (!element.id) {
        flag('yellow', 'chart has no id, no history data can be assigned (no id)');
    }
    const data = element.id ? session.context.series?.[element.id] : undefined;
    const drawing = drawChart(element, element.id ? data : undefined, session.context.now, color);
    for (const warning of element.id ? drawing.warnings : []) {
        flag('yellow', warning);
    }
    shapes(drawing.lines);
    for (const text of drawing.texts) {
        compileTextElement(text, session, flag, color);
    }
}

function pixelJsonChoice(
    fontName: string,
    size: number,
    text: string,
    session: Session,
): { name: string; metrics: FontMetrics } | { reason?: string } {
    const plan = session.context.pixelJson;
    if (!plan) {
        return {};
    }
    if (plan.blocked) {
        return { reason: plan.blocked };
    }
    const name = pixelVlwName(fontName, size);
    if (!name) {
        return {
            reason:
                size > PIXEL_VLW_MAX_SIZE
                    ? `JSON way only up to ${PIXEL_VLW_MAX_SIZE} px`
                    : `${fontName} has no VLW file for the JSON way`,
        };
    }
    if (!plan.available.includes(name)) {
        return { reason: plan.reasons?.[name] ?? `${name}.vlw.gz is not on every AP` };
    }
    const metrics = session.context.fonts[`${name}.vlw`];
    if (!metrics || metrics === 'vlw' || !metrics.vlw) {
        return { reason: `${name}.vlw.gz could not be built` };
    }
    const missing = vlwMissingChars(metrics.vlw, sanitizeText(text));
    if (missing.length > 0) {
        return { reason: `no glyph for ${missing.join(' ')}` };
    }
    if (!session.pixelBytes.has(name)) {
        let total = metrics.vlw.bytes ?? 0;
        for (const bytes of session.pixelBytes.values()) {
            total += bytes;
        }
        if (total > PIXEL_VLW_MAX_BYTES) {
            return { reason: `pixel fonts of the layout need more than ${PIXEL_VLW_MAX_BYTES / 1048576} MB on the AP` };
        }
        session.pixelBytes.set(name, metrics.vlw.bytes ?? 0);
    }
    if (session.pixelOff) {
        return { reason: session.pixelOffReason };
    }
    session.pixelFiles.set(name, metrics.vlw.bytes ?? 0);
    return { name, metrics };
}

function isVlwName(font: string): boolean {
    return font.toLowerCase().endsWith('.vlw');
}

function alignCode(align: string | undefined): number {
    return align === 'center' ? 1 : align === 'right' ? 2 : 0;
}

function numeric(value: ioBrokerLikeValue | undefined): number | undefined {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const number = Number(value);
        return Number.isFinite(number) ? number : undefined;
    }
    return undefined;
}

function compileSymbol(element: SymbolElement, session: Session, flag: Flag, color: ColorOf): void {
    const { context } = session;
    const variant = element.variants?.find(candidate => evaluateCondition(candidate.when, session.conditions));
    const code = variant ? variant.code : element.code;
    const name = variant ? variant.symbol : element.symbol;
    if (!Number.isInteger(code) || code < 0 || code > 0xffff || (code >= 0xd800 && code <= 0xdfff)) {
        flag(
            'red',
            `symbol code ${typeof code === 'number' ? code.toString(16) : String(code)} is outside the basic plane (U+0000 to U+FFFF)`,
        );
        return;
    }
    const align = alignCode(element.align);
    const fill = color(element.color);
    const font = context.fonts[element.font];
    if (!font) {
        const size = Math.round(element.size);
        const left = align === 1 ? element.x - Math.floor(size / 2) : align === 2 ? element.x - size : element.x;
        const replacement = symbolShapes(name, Math.round(left), Math.round(element.y), size, fill);
        if (replacement) {
            flag('green', `symbol font ${element.font} is missing on an AP, ${name} drawn as shapes`);
            session.shapes += replacement.length;
            session.out.push(...replacement);
            return;
        }
        flag('red', `symbol font missing: ${element.font} is not on all APs and ${name} has no shape replacement`);
    } else if (font !== 'vlw' && (font.unsafeComposites ?? 0) > 0) {
        flag('red', unsafeFontReason(element.font, font.unsafeComposites!));
    } else if (isVlwFont(font)) {
        vlwFlags(element.font, font, String.fromCodePoint(code), flag);
    }
    const fontName = isVlwName(element.font) ? element.font.slice(0, -4) : element.font;
    session.out.push({
        text: [
            Math.round(element.x),
            Math.round(element.y),
            String.fromCodePoint(code),
            fontName,
            fill,
            align,
            element.size,
        ],
    });
    if (isVlwFont(font) || isVlwName(element.font)) {
        session.vlwText = true;
    }
    if (isVlwFont(font)) {
        session.vlwTexts++;
    } else {
        session.ttfTexts++;
    }
}

function trendDirection(element: TrendElement, id: string, session: Session, flag: Flag): ArrowDirection {
    const raw = snapshotValue(session.context.states?.[element.source.state], element.source.use, session.context.now);
    if (element.mode === 'bool') {
        if (raw === true || raw === 'true') {
            return 'up';
        }
        return raw === false || raw === 'false' ? 'down' : 'right';
    }
    if (element.mode === 'history') {
        if (!element.id) {
            flag('yellow', 'trend from the history has no id, no history value can be assigned (no id)');
            return 'right';
        }
        const current = numeric(raw);
        const before = session.context.historyValues?.[element.id];
        if (current === undefined || typeof before !== 'number' || !Number.isFinite(before)) {
            return 'right';
        }
        return compareTrend(current - before, element.tolerance);
    }
    const current = numeric(raw);
    if (current === undefined) {
        return 'right';
    }
    session.trendValues[id] = current;
    const tolerance = Math.max(0, element.tolerance ?? 0);
    const stored = session.context.previous?.[id];
    const reference =
        typeof stored === 'number'
            ? stored
            : stored && Math.abs(current - stored.last) <= tolerance
              ? stored.before
              : stored?.last;
    if (typeof reference !== 'number' || !Number.isFinite(reference)) {
        return 'right';
    }
    return compareTrend(current - reference, element.tolerance);
}

function compareTrend(change: number, tolerance: number | undefined): ArrowDirection {
    if (Math.abs(change) <= Math.max(0, tolerance ?? 0)) {
        return 'right';
    }
    return change > 0 ? 'up' : 'down';
}

function compileTrend(
    element: TrendElement,
    id: string,
    session: Session,
    flag: Flag,
    color: ColorOf,
): FirmwareElement[] {
    const direction = trendDirection(element, id, session, flag);
    const [x, y, w, h] = [element.x, element.y, element.w, element.h].map(Math.round);
    const foreground = color(element.color);
    const arrow = arrowShapes(x, y, w, h, direction, foreground);
    if (element.style === 'diamond') {
        return [...diamondShapes(x, y, w, h, foreground, color(element.background, 'white')), ...arrow];
    }
    return arrow;
}

function compileBar(element: BarElement, context: CompileContext, flag: Flag, color: ColorOf): FirmwareElement[] {
    const [x, y, w, h] = [element.x, element.y, element.w, element.h].map(Math.round);
    const valid = element.max > element.min;
    if (!valid) {
        flag('red', 'bar needs max greater than min');
    }
    const borderWidth = element.border !== undefined ? Math.max(1, Math.round(element.borderWidth ?? 1)) : 0;
    const result = compileBox(
        { type: 'box', x, y, w, h, fill: element.background, border: element.border, borderWidth },
        color,
    );
    const source = element.source;
    const raw =
        'state' in source ? snapshotValue(context.states?.[source.state], source.use, context.now) : source.value;
    const value = numeric(raw);
    const innerX = x + borderWidth;
    const innerY = y + borderWidth;
    const innerW = w - 2 * borderWidth;
    const innerH = h - 2 * borderWidth;
    if (value === undefined || !valid || innerW <= 0 || innerH <= 0) {
        return result;
    }
    const ratio = Math.min(1, Math.max(0, (value - element.min) / (element.max - element.min)));
    const direction = element.direction ?? 'right';
    const horizontal = direction === 'right' || direction === 'left';
    const length = Math.round(ratio * (horizontal ? innerW : innerH));
    if (length <= 0) {
        return result;
    }
    const fill = color(thresholdColor(raw, element.thresholds) ?? element.fill);
    const boxes: Record<string, [number, number, number, number]> = {
        right: [innerX, innerY, length, innerH],
        left: [innerX + innerW - length, innerY, length, innerH],
        up: [innerX, innerY + innerH - length, innerW, length],
        down: [innerX, innerY, innerW, length],
    };
    result.push({ box: [...boxes[direction], fill] });
    return result;
}

function compileImage(element: ImageElement, session: Session, flag: Flag): void {
    const key = `${element.adapter}/${element.path}`;
    flag('red', 'image needs the image way');
    if (!session.context.images?.[key]) {
        flag('red', `image ${key} is missing`);
        return;
    }
    session.out.push({
        image: [
            Math.round(element.x),
            Math.round(element.y),
            Math.round(element.w),
            Math.round(element.h),
            key,
            element.threshold ?? 128,
            ...imageModeTail(element),
        ],
    });
}

function compileQr(element: ImageElement, id: string, session: Session, flag: Flag): void {
    flag('red', 'QR code needs the image way');
    const { context } = session;
    const qr = element.qr!;
    const report: QrReport = { id, kind: qr.kind === 'wifi' ? 'wifi' : 'text' };
    session.qr.push(report);
    const refuse = (reason: QrReport['reason']): void => {
        report.reason = reason;
        flag('red', `QR code: ${reason}`);
    };
    const text = qrContent(qr, session.params, session.allStates, context.states ?? {}, session.secrets);
    if ('reason' in text) {
        refuse(text.reason);
        return;
    }
    const x = Math.max(0, Math.round(element.x));
    const y = Math.max(0, Math.round(element.y));
    const w = Math.min(context.width, Math.round(element.x) + Math.round(element.w)) - x;
    const h = Math.min(context.height, Math.round(element.y) + Math.round(element.h)) - y;
    const code = qrModules(text.content, w, h);
    if (!code || code.scale < QR_MIN_SCALE) {
        refuse('too small');
        return;
    }
    if (code.scale < QR_GOOD_SCALE) {
        refuse('hard to read');
    }
    const side = (code.size + 2 * QR_QUIET) * code.scale;
    report.x = x + Math.floor((w - side) / 2);
    report.y = y + Math.floor((h - side) / 2);
    report.size = code.size;
    report.scale = code.scale;
    session.out.push({ qr: [x, y, w, h, report.x, report.y, code.scale, code.size, code.modules] });
}

function imageModeTail(element: { dither?: boolean; nearest?: boolean; fit?: string }): Array<number | string> {
    const mode = element.dither === true ? 1 : element.nearest === true ? 2 : 0;
    const fit = element.fit === 'contain' || element.fit === 'cover' ? element.fit : 'stretch';
    if (fit !== 'stretch') {
        return [mode, fit];
    }
    return mode === 0 ? [] : [mode];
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

/**
 * Text a `text` or `value` element shows: `{{param.key}}` and `{{state:id}}` filled in for a text; for a value the
 * formatted value with prefix and unit, or the fallback text, where prefix, unit and fallback may contain
 * `{{state:id}}` as well.
 *
 * @param element - text or value element (parameters of value elements already filled in by `instantiate`)
 * @param states - state values
 * @param params - parameter values for `{{param.key}}` in texts
 * @param time - present time and language for "time since"
 */
export function elementText(
    element: TextElement | ValueElement,
    states: Record<string, StateSnapshot | undefined> | undefined,
    params: Record<string, unknown> = {},
    time: TimeContext = {},
): string {
    if (element.type === 'text') {
        return applyStates(applyParams(element.text, params), states);
    }
    const fallback = element.fallback === undefined ? '-' : applyStates(element.fallback, states);
    const raw =
        'state' in element.source
            ? snapshotValue(states?.[element.source.state], element.source.use, time.now)
            : element.source.value;
    if (raw === null || raw === undefined || raw === '') {
        return fallback;
    }
    const format =
        element.format?.unit !== undefined
            ? { ...element.format, unit: applyStates(element.format.unit, states) }
            : element.format;
    const formatted = formatValue(raw, format, time);
    if (formatted === '') {
        return fallback;
    }
    return `${applyStates(element.prefix ?? '', states)}${formatted}`;
}

function valueColor(element: ValueElement, context: CompileContext): string | undefined {
    if (!element.thresholds) {
        return undefined;
    }
    const source = element.source;
    const raw =
        'state' in source ? snapshotValue(context.states?.[source.state], source.use, context.now) : source.value;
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

/** One line of a text element as the AP draws it. */
export interface TextLine {
    /** Line text after wrapping and shortening. */
    text: string;
    /** `x` of the element (alignment point). */
    x: number;
    /** Top line of this line. */
    y: number;
    /** Left edge of the drawn line; only with TrueType metrics. */
    start?: number;
    /** Width by the AP rule (`textWidth`); only with TrueType metrics. */
    width?: number;
    /** The line was shortened to fit the available width. */
    shortened: boolean;
}

/**
 * Width a text element may use: `maxWidth`, else the space to the right edge (left aligned), to the left edge (right
 * aligned) or twice the smaller distance to an edge (centred).
 *
 * @param element - text or value element (absolute `x`)
 * @param tagWidth - tag width in pixels
 */
export function availableTextWidth(element: TextElement | ValueElement, tagWidth: number): number {
    if (element.maxWidth !== undefined) {
        return element.maxWidth;
    }
    return element.align === 'right'
        ? element.x
        : element.align === 'center'
          ? 2 * Math.min(element.x, tagWidth - element.x)
          : tagWidth - element.x;
}

/**
 * Splits the shown text of a text or value element into the lines the AP draws: word wrap (`wrap`, TrueType only)
 * within the available width, line feeds, each line shortened to the available width (with `...` when `ellipsis`
 * is set), empty lines dropped; start and width by the AP rule when TrueType metrics are given. The editor measures
 * its frames with the same lines.
 *
 * @param element - text or value element (absolute `x`)
 * @param rawText - shown text (see `elementText`)
 * @param font - TrueType metrics, `vlw` or undefined
 * @param tagWidth - tag width in pixels
 */
export function textLines(
    element: TextElement | ValueElement,
    rawText: string,
    font: FontMetrics | 'vlw' | undefined,
    tagWidth: number,
): TextLine[] {
    const lineHeight = element.lineHeight ?? element.size;
    const available = availableTextWidth(element, tagWidth);
    const metrics = font && font !== 'vlw' ? font : undefined;
    const all =
        element.wrap && metrics
            ? wrapWords(metrics, wrappedText(element, rawText), element.size, available)
            : sanitizeText(rawText).split('\n');
    const limit = element.maxLines !== undefined && element.maxLines >= 1 ? Math.floor(element.maxLines) : undefined;
    const lines = limit === undefined ? all : limitLines(all, limit);
    const cut = limit !== undefined && lines.length < all.filter(line => line.length > 0).length;
    const result: TextLine[] = [];
    lines.forEach((line, index) => {
        if (line.length === 0) {
            return;
        }
        if (cut && index === lines.length - 1) {
            if (!metrics) {
                result.push({ text: `${line}...`, x: element.x, y: element.y + index * lineHeight, shortened: true });
                return;
            }
            const shown =
                textWidth(metrics, `${line}...`, element.size) <= available
                    ? `${line}...`
                    : truncate(metrics, line, element.size, available, true);
            result.push(placedLine(element, shown, index, lineHeight, metrics, true));
            return;
        }
        const y = element.y + index * lineHeight;
        if (!metrics) {
            result.push({ text: line, x: element.x, y, shortened: false });
            return;
        }
        let text = line;
        let shortened = false;
        if (textWidth(metrics, text, element.size) > available) {
            text = truncate(metrics, text, element.size, available, !!element.ellipsis);
            shortened = true;
        }
        const width = textWidth(metrics, text, element.size);
        const start =
            element.align === 'right'
                ? element.x - width
                : element.align === 'center'
                  ? element.x - Math.floor(width / 2)
                  : element.x;
        result.push({ text, x: element.x, y, start, width, shortened });
    });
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
    const result: FirmwareElement[] = [];
    const lines = textLines(element, rawText, font, tagWidth);
    if (isVlwFont(font) && lines.length > 0) {
        vlwFlags(element.font, font!, lines.map(line => line.text).join(''), flag);
    }
    for (const line of lines) {
        if (line.shortened) {
            flag('green', 'text shortened to fit');
        }
        if (font && font !== 'vlw' && line.start !== undefined) {
            if (line.start < 0 || firstBearing(font, line.text, element.size) < 0) {
                flag('red', 'text reaches left of its start point and would be cut by the AP');
            }
        }
        const length = [...line.text].length;
        if (length > 255) {
            flag('red', 'text longer than 255 characters');
        } else if (length > 200) {
            flag('yellow', 'text longer than 200 characters');
        }
        result.push({
            text: [Math.round(line.x), Math.round(line.y), line.text, fontName, color, align, element.size],
        });
    }
    return result;
}

function wrappedText(element: TextElement | ValueElement, rawText: string): string {
    const text = sanitizeText(rawText).replace(/\s+/g, ' ').trim();
    return element.type === 'value' && element.format?.since ? keepNumberAndUnit(text) : text;
}

/**
 * Splits a text into lines at word boundaries so that each line fits `available` pixels (a single longer word keeps its
 * own line); used for `wrap`. A no-break space is no boundary and becomes a normal space.
 *
 * @param font - font metrics
 * @param text - text without line breaks
 * @param size - font size in pixels
 * @param available - width in pixels
 */
export function wrapWords(font: FontMetrics, text: string, size: number, available: number): string[] {
    const lines: string[] = [];
    let line = '';
    for (const part of text.split(' ').filter(Boolean)) {
        const word = part.replace(/\u00a0/g, ' ');
        const candidate = line ? `${line} ${word}` : word;
        if (!line || textWidth(font, candidate, size) <= available) {
            line = candidate;
        } else {
            lines.push(line);
            line = word;
        }
    }
    if (line) {
        lines.push(line);
    }
    return lines;
}

function limitLines(lines: string[], limit: number): string[] {
    const result: string[] = [];
    let count = 0;
    for (const line of lines) {
        if (count === limit) {
            break;
        }
        result.push(line);
        if (line.length > 0) {
            count++;
        }
    }
    return result;
}

function placedLine(
    element: TextElement | ValueElement,
    text: string,
    index: number,
    lineHeight: number,
    metrics: FontMetrics,
    shortened: boolean,
): TextLine {
    const width = textWidth(metrics, text, element.size);
    const start =
        element.align === 'right'
            ? element.x - width
            : element.align === 'center'
              ? element.x - Math.floor(width / 2)
              : element.x;
    return { text, x: element.x, y: element.y + index * lineHeight, start, width, shortened };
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

function unsafeFontReason(name: string, count: number): string {
    return `font ${name} has ${count} composite glyphs the AP firmware cannot read (nested or scaled components); the AP would restart, so the layout goes as image`;
}

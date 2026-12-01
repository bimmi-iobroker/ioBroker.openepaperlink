import type {
    Align,
    CompareOp,
    Condition,
    Layout,
    LayoutElement,
    TextElement,
    ValueFormat,
    ioBrokerLikeValue,
} from '../../../packages/render/src/model';
import { formatValue } from '../../../packages/render/src/format';

/** Widget of a VIS 1 view (`vis-views.json`). */
export interface VisWidget {
    tpl: string;
    data?: Record<string, unknown>;
    style?: Record<string, unknown>;
}

/** View of a VIS 1 project. */
export interface VisView {
    settings?: Record<string, unknown>;
    widgets?: Record<string, VisWidget>;
}

/** CSS properties of a class from the project CSS (`vis-user.css`), keys in CSS notation. */
export type CssRules = Record<string, Record<string, string>>;

/** Where an imported image comes from and where the layout expects it. */
export interface ImageCopy {
    fromAdapter: string;
    fromPath: string;
    toAdapter: string;
    toPath: string;
}

export interface VisImportOptions {
    /** Layout id of the result */
    id: string;
    /** Name of the view (layout name) */
    name: string;
    /** Font files for normal and bold text (3.8) */
    fonts: { regular: string; bold: string };
    /** Text width in pixels; default an estimate of 0.55 x size per character */
    measure?: (text: string, font: string, size: number) => number;
    /** Classes of the project CSS */
    css?: CssRules;
    /** Target of images from the file storage: adapter and path below which copies are kept */
    imageTarget?: { adapter: string; prefix: string };
    /** Font size for widgets without one (px) */
    defaultFontPx?: number;
    /** Current value of a state, to place several bindings of one line by their real width */
    sample?: (state: string) => ioBrokerLikeValue | undefined;
}

export interface VisImportResult {
    layout: Layout & { importNotes: string[] };
    images: ImageCopy[];
}

/** Supported widget kinds (3.16). */
export const VIS_WIDGETS: ReadonlySet<string> = new Set([
    'tplHtml',
    'tplValueString',
    'tplValueFloat',
    'tplValueTimestamp',
    'tplImage',
    'tplShapes',
]);

const KEYWORD_PX: Record<string, number> = {
    'xx-small': 9,
    'x-small': 10,
    small: 13,
    medium: 16,
    large: 18,
    'x-large': 24,
    'xx-large': 32,
    'xxx-large': 48,
};

const EXACT_COLORS: Record<string, string> = {
    '#000000': 'black',
    '#ffffff': 'white',
    '#ff0000': 'red',
    '#ffff00': 'yellow',
    black: 'black',
    white: 'white',
    red: 'red',
    yellow: 'yellow',
};

const REGULAR_SHAPES: Record<string, number> = { triangle: 3, square: 4, pentagon: 5, hexagon: 6, octagon: 8 };

const TEXT_TOP_SHIFT = 0.12;

const NOTHING_SELECTED = 'nothing_selected';

const VIS_OPS: Record<string, CompareOp> = { '==': '==', '!=': '!=', '>': '>', '>=': '>=', '<': '<', '<=': '<=' };

const IGNORED_DATA = new Set([
    'g_fixed',
    'g_css_font_text',
    'g_css_background',
    'g_css_border',
    'g_visibility',
    'g_gestures',
    'g_signals',
    'g_last_change',
    'refreshInterval',
    'refreshOnWakeUp',
    'visibility-cond',
    'visibility-val',
    'visibility-groups-action',
    'visibility-oid',
    'comment',
    'name',
    'class',
]);

function px(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value !== 'string') {
        return undefined;
    }
    const match = /^\s*(-?\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(value);
    return match ? Number(match[1]) : undefined;
}

function str(value: unknown): string {
    return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/**
 * Reads the classes of a project CSS that the importer understands: rules `.name`, `.name div` and `#name` with plain
 * declarations. Later rules win.
 *
 * @param text - CSS text
 */
export function parseVisCss(text: string): CssRules {
    const rules: CssRules = {};
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const declarations: Record<string, string> = {};
        for (const part of match[2].split(';')) {
            const colon = part.indexOf(':');
            if (colon > 0) {
                const key = part.slice(0, colon).trim().toLowerCase();
                const value = part
                    .slice(colon + 1)
                    .replace(/!important/gi, '')
                    .trim();
                if (key && value) {
                    declarations[key] = value;
                }
            }
        }
        for (const selector of match[1].split(',')) {
            const plain = /^\s*[.#]([\w-]+)(\s+div)?\s*$/.exec(selector);
            if (plain) {
                rules[plain[1]] = { ...(rules[plain[1]] ?? {}), ...declarations };
            }
        }
    }
    return rules;
}

/**
 * Maps a CSS colour to a layout colour: palette names for black, white, red, yellow, `#rrggbb` otherwise.
 *
 * @param value - CSS colour
 */
export function visColor(value: unknown): { color?: string; exact: boolean } {
    const text = str(value).trim().toLowerCase();
    if (!text || text === 'transparent' || text === 'none' || text === 'inherit') {
        return { exact: true };
    }
    if (EXACT_COLORS[text]) {
        return { color: EXACT_COLORS[text], exact: true };
    }
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
    const hex = short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : text;
    if (EXACT_COLORS[hex]) {
        return { color: EXACT_COLORS[hex], exact: true };
    }
    if (/^#[0-9a-f]{6}$/.test(hex)) {
        return { color: hex, exact: false };
    }
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(text);
    if (rgb) {
        const out = `#${[rgb[1], rgb[2], rgb[3]].map(v => Number(v).toString(16).padStart(2, '0')).join('')}`;
        return { color: EXACT_COLORS[out] ?? out, exact: !!EXACT_COLORS[out] };
    }
    return { exact: false };
}

function decodeEntities(text: string): string {
    return text
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
        .replace(/&amp;/g, '&');
}

interface Piece {
    text?: string;
    state?: string;
    formula?: string;
    bold: boolean;
}

/**
 * Splits VIS HTML into lines of pieces: `<br>`, `</br>`, `<br/>` end a line, `<b>`/`<strong>` mark bold, other tags
 * are dropped, `{id}` is a binding, `{id;...}` a binding with formula.
 *
 * @param html - HTML text of the widget
 */
export function parseVisHtml(html: string): Piece[][] {
    const lines: Piece[][] = [[]];
    let bold = 0;
    const tokens = html.split(/(<[^>]*>)/);
    for (const token of tokens) {
        if (!token) {
            continue;
        }
        const tag = /^<\s*(\/?)\s*([a-z0-9]+)[^>]*?(\/?)\s*>$/i.exec(token);
        if (tag) {
            const name = tag[2].toLowerCase();
            if (name === 'br') {
                lines.push([]);
            } else if (name === 'b' || name === 'strong') {
                bold = Math.max(0, bold + (tag[1] ? -1 : 1));
            } else if ((name === 'div' || name === 'p') && tag[1] && lines[lines.length - 1].length > 0) {
                lines.push([]);
            }
            continue;
        }
        const text = decodeEntities(token);
        for (const part of text.split(/(\{[^{}]+\})/)) {
            if (!part) {
                continue;
            }
            const binding = /^\{([^{};]+)(;[^{}]*)?\}$/.exec(part);
            if (binding && /^[\w.-]+$/.test(binding[1].trim()) && binding[1].trim() !== 'nothing_selected') {
                lines[lines.length - 1].push({
                    state: binding[1].trim(),
                    formula: binding[2]?.slice(1),
                    bold: bold > 0,
                });
            } else {
                lines[lines.length - 1].push({ text: part.replace(/\s+/g, ' '), bold: bold > 0 });
            }
        }
    }
    while (lines.length > 1 && lines[lines.length - 1].every(piece => !piece.state && !piece.text?.trim())) {
        lines.pop();
    }
    return lines;
}

interface Context {
    width: number;
    height: number;
    options: VisImportOptions;
    notes: string[];
    images: ImageCopy[];
    measure: (text: string, font: string, size: number) => number;
}

interface Frame {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface TextStyle {
    font: string;
    size: number;
    color?: string;
    align: Align;
    bold: boolean;
    vcenter: boolean;
}

function styleOf(widget: VisWidget, css: CssRules): Record<string, string> {
    const merged: Record<string, string> = {};
    for (const name of str(widget.data?.class).split(/\s+/).filter(Boolean)) {
        Object.assign(merged, css[name.replace(/^[.#]/, '')] ?? {});
    }
    for (const [key, value] of Object.entries(widget.style ?? {})) {
        if (value !== '' && value !== null && value !== undefined) {
            merged[key.toLowerCase()] = str(value);
        }
    }
    return merged;
}

function fontSize(style: Record<string, string>, ctx: Context, label: string): number {
    const raw = (style['font-size'] ?? '').trim().toLowerCase();
    const direct = px(raw);
    if (direct !== undefined && direct > 0) {
        return Math.round(direct);
    }
    if (Object.hasOwn(KEYWORD_PX, raw)) {
        return KEYWORD_PX[raw];
    }
    const fallback = ctx.options.defaultFontPx ?? 16;
    if (raw) {
        ctx.notes.push(`${label}: font size "${raw}" not understood, ${fallback} px used`);
    }
    return fallback;
}

function textStyle(style: Record<string, string>, ctx: Context, label: string): TextStyle {
    const weight = (style['font-weight'] ?? '').toLowerCase();
    const family = (style['font-family'] ?? '').toLowerCase();
    const bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600 || /bold|black|heavy/.test(family);
    const color = visColor(style.color);
    if (style.color && !color.exact) {
        ctx.notes.push(`${label}: colour ${style.color} is not in the basic palette, the AP maps it`);
    }
    const align = (style['text-align'] ?? '').toLowerCase();
    return {
        font: bold ? ctx.options.fonts.bold : ctx.options.fonts.regular,
        size: fontSize(style, ctx, label),
        color: color.color,
        align: align === 'center' ? 'center' : align === 'right' ? 'right' : 'left',
        bold,
        vcenter: (style['align-items'] ?? '') === 'center' || (style['vertical-align'] ?? '') === 'middle',
    };
}

function visibility(widget: VisWidget, ctx: Context, label: string): Condition | undefined {
    const oid = str(widget.data?.['visibility-oid']).trim();
    if (!oid || oid === NOTHING_SELECTED) {
        return undefined;
    }
    const cond = str(widget.data?.['visibility-cond']) || '==';
    const op = Object.hasOwn(VIS_OPS, cond) ? VIS_OPS[cond] : undefined;
    if (!op) {
        ctx.notes.push(`${label}: visibility condition "${cond}" not supported, element always visible`);
        return undefined;
    }
    const raw = str(widget.data?.['visibility-val']);
    let value: string | number | boolean = raw;
    if (raw === 'true' || raw === 'false') {
        value = raw === 'true';
    } else if (raw.trim() !== '' && !Number.isNaN(Number(raw))) {
        value = Number(raw);
    }
    return { source: { state: oid }, op, value };
}

function textX(frame: Frame, align: Align): number {
    return Math.round(align === 'center' ? frame.x + frame.w / 2 : align === 'right' ? frame.x + frame.w : frame.x);
}

function placeLine(
    pieces: Piece[],
    frame: Frame,
    y: number,
    base: TextStyle,
    ctx: Context,
    label: string,
    extra: { format?: ValueFormat; visibleIf?: Condition },
): LayoutElement[] {
    const fontOf = (piece: Piece): string => (piece.bold || base.bold ? ctx.options.fonts.bold : base.font);
    const usable = pieces.filter(piece => piece.state || (piece.text ?? '').length > 0);
    if (usable.length === 0) {
        return [];
    }
    for (const piece of usable) {
        if (piece.formula !== undefined) {
            ctx.notes.push(`${label}: binding ${piece.state} with formula "${piece.formula}" shows the plain value`);
        }
    }
    const allText = usable.every(piece => !piece.state);
    const sameFont = usable.every(piece => fontOf(piece) === fontOf(usable[0]));
    const common = <T extends object>(element: T): T => ({
        ...element,
        ...(base.color ? { color: base.color } : {}),
        ...(extra.visibleIf ? { visibleIf: extra.visibleIf } : {}),
    });
    if (allText && sameFont) {
        const text = usable.map(piece => piece.text).join('');
        return [
            common({
                type: 'text',
                x: textX(frame, base.align),
                y,
                text: text.trim(),
                font: fontOf(usable[0]),
                size: base.size,
                align: base.align,
                maxWidth: Math.max(1, Math.round(frame.w)),
            }),
        ];
    }
    const bindings = usable.filter(piece => piece.state);
    if (bindings.length === 1 && sameFont) {
        const index = usable.indexOf(bindings[0]);
        const prefix = usable
            .slice(0, index)
            .map(piece => piece.text)
            .join('');
        const suffix = usable
            .slice(index + 1)
            .map(piece => piece.text)
            .join('');
        const format: ValueFormat = { ...(extra.format ?? {}) };
        if (suffix) {
            format.unit = `${suffix}${format.unit ?? ''}`;
        }
        return [
            common({
                type: 'value',
                x: textX(frame, base.align),
                y,
                font: fontOf(usable[0]),
                size: base.size,
                align: base.align,
                maxWidth: Math.max(1, Math.round(frame.w)),
                ...(prefix ? { prefix } : {}),
                source: { state: bindings[0].state! },
                fallback: '',
                ...(Object.keys(format).length ? { format } : {}),
            }) as unknown as TextElement,
        ];
    }
    if (sameFont) {
        const text = usable.map(piece => (piece.state ? `{{state:${piece.state}}}` : piece.text)).join('');
        return [
            common({
                type: 'text',
                x: textX(frame, base.align),
                y,
                text: text.trim(),
                font: fontOf(usable[0]),
                size: base.size,
                align: base.align,
                maxWidth: Math.max(1, Math.round(frame.w)),
            }),
        ];
    }
    const sample = (piece: Piece): string => {
        if (piece.text !== undefined) {
            return piece.text;
        }
        const value = ctx.options.sample?.(piece.state!);
        const text = value === undefined || value === null ? '' : formatValue(value, extra.format ?? {});
        return text || '00,0';
    };
    const widths = usable.map(piece => ctx.measure(sample(piece), fontOf(piece), base.size));
    const total = widths.reduce((a, b) => a + b, 0);
    let x =
        base.align === 'center'
            ? frame.x + (frame.w - total) / 2
            : base.align === 'right'
              ? frame.x + frame.w - total
              : frame.x;
    if (bindings.length > 0) {
        ctx.notes.push(
            `${label}: bindings in one line with mixed fonts placed side by side by the current values, check the positions`,
        );
    }
    const result: LayoutElement[] = [];
    usable.forEach((piece, index) => {
        const element = piece.state
            ? ({
                  type: 'value',
                  x: Math.round(x),
                  y,
                  font: fontOf(piece),
                  size: base.size,
                  source: { state: piece.state },
                  fallback: '',
                  ...(extra.format ? { format: extra.format } : {}),
              } as unknown as TextElement)
            : ({
                  type: 'text',
                  x: Math.round(x),
                  y,
                  text: piece.text!,
                  font: fontOf(piece),
                  size: base.size,
              } as TextElement);
        result.push(common(element));
        x += widths[index];
    });
    return result;
}

function textBlock(
    lines: Piece[][],
    frame: Frame,
    base: TextStyle,
    ctx: Context,
    label: string,
    extra: { format?: ValueFormat; visibleIf?: Condition },
): LayoutElement[] {
    const lineHeight = Math.round(base.size * 1.17);
    const wrap = lines.length === 1 && frame.h >= 1.8 * lineHeight;
    const blockHeight = lines.length * lineHeight;
    const top = base.vcenter ? frame.y + Math.max(0, (frame.h - blockHeight) / 2) : frame.y;
    const elements: LayoutElement[] = [];
    lines.forEach((pieces, index) => {
        const y = Math.round(top + index * lineHeight - TEXT_TOP_SHIFT * base.size);
        const placed = placeLine(pieces, frame, frame.y >= 0 ? Math.max(0, y) : y, base, ctx, label, extra);
        if (wrap && placed.length === 1 && (placed[0].type === 'text' || placed[0].type === 'value')) {
            Object.assign(placed[0], { wrap: true, lineHeight });
        }
        elements.push(...placed);
    });
    return elements;
}

function backgroundBox(
    style: Record<string, string>,
    frame: Frame,
    ctx: Context,
    label: string,
    visibleIf?: Condition,
): LayoutElement | undefined {
    const fill = visColor(style['background-color'] ?? style.background);
    const borderWidth = px(style['border-width']) ?? 0;
    const borderStyle = (style['border-style'] ?? '').toLowerCase();
    const border: { color?: string; exact: boolean } =
        borderWidth > 0 && borderStyle && borderStyle !== 'none'
            ? visColor(style['border-color'] ?? 'black')
            : { exact: true };
    if (!fill.color && !border.color) {
        return undefined;
    }
    if ((fill.color && !fill.exact) || (border.color && !border.exact)) {
        ctx.notes.push(`${label}: background or border colour is not in the basic palette, the AP maps it`);
    }
    const radius = px(style['border-radius']);
    return {
        type: 'box',
        x: Math.round(frame.x),
        y: Math.round(frame.y),
        w: Math.max(1, Math.round(frame.w)),
        h: Math.max(1, Math.round(frame.h)),
        ...(fill.color ? { fill: fill.color } : {}),
        ...(border.color ? { border: border.color, borderWidth: Math.round(borderWidth) } : {}),
        ...(radius ? { radius: Math.round(radius) } : {}),
        ...(visibleIf ? { visibleIf } : {}),
    };
}

function valueFormat(widget: VisWidget, kind: string): ValueFormat {
    const data = widget.data ?? {};
    const format: ValueFormat = {};
    if (kind === 'tplValueFloat') {
        const digits = px(data.digits);
        if (digits !== undefined) {
            format.decimals = Math.max(0, Math.min(10, Math.round(digits)));
        }
        const factor = px(data.factor);
        if (factor !== undefined && factor !== 1) {
            format.factor = factor;
        }
        if (data.is_comma === true || data.is_comma === 'true' || data.is_comma === 'True') {
            format.decimalSeparator = ',';
        }
    }
    if (kind === 'tplValueTimestamp') {
        format.date = str(data.format_date) || 'DD.MM.YYYY hh:mm';
    }
    return format;
}

function valueWidget(
    widget: VisWidget,
    style: Record<string, string>,
    frame: Frame,
    ctx: Context,
    label: string,
    visibleIf?: Condition,
): LayoutElement[] {
    const data = widget.data ?? {};
    const kind = widget.tpl;
    const base = textStyle(style, ctx, label);
    const rawOid = str(data.oid).trim();
    const oid = rawOid === NOTHING_SELECTED ? '' : rawOid;
    let append = str(data.html_append);
    if (kind === 'tplValueFloat') {
        const plural = str(data.html_append_plural);
        const singular = str(data.html_append_singular);
        if (plural || singular) {
            append = plural || singular;
            if (singular && plural && singular !== plural) {
                ctx.notes.push(`${label}: singular "${singular}" and plural "${plural}" differ, plural used`);
            }
        }
    }
    const pieces: Piece[] = [];
    const add = (html: string): void => {
        const lines = parseVisHtml(html);
        lines.forEach((line, index) => {
            if (index > 0) {
                ctx.notes.push(`${label}: line break in prefix or suffix dropped`);
            }
            pieces.push(...line);
        });
    };
    add(str(data.html_prepend));
    if (oid) {
        pieces.push(
            kind === 'tplValueTimestamp'
                ? { state: oid, bold: false, formula: undefined }
                : { state: oid, bold: false },
        );
    }
    add(append);
    if (pieces.length === 0) {
        ctx.notes.push(`${label}: no state and no text, not imported`);
        return [];
    }
    const format = valueFormat(widget, kind);
    const box = backgroundBox(style, frame, ctx, label, visibleIf);
    const elements = textBlock([pieces], frame, base, ctx, label, { format, visibleIf });
    if (kind === 'tplValueTimestamp') {
        ctx.notes.push(`${label}: time stamp taken from the time of the value (ts)`);
        for (const element of elements) {
            if (element.type === 'value' && 'state' in element.source && element.source.state === oid) {
                element.source = { state: oid, use: 'ts' };
            }
        }
    }
    return box ? [box, ...elements] : elements;
}

function htmlWidget(
    widget: VisWidget,
    style: Record<string, string>,
    frame: Frame,
    ctx: Context,
    label: string,
    visibleIf?: Condition,
): LayoutElement[] {
    const base = textStyle(style, ctx, label);
    const lines = parseVisHtml(str(widget.data?.html));
    const box = backgroundBox(style, frame, ctx, label, visibleIf);
    const elements = textBlock(lines, frame, base, ctx, label, { visibleIf });
    return box ? [box, ...elements] : elements;
}

function imageWidget(
    widget: VisWidget,
    style: Record<string, string>,
    frame: Frame,
    ctx: Context,
    label: string,
    visibleIf?: Condition,
): LayoutElement[] {
    const src = str(widget.data?.src).trim();
    const elements: LayoutElement[] = [];
    if (!src) {
        ctx.notes.push(`${label}: image without source, not imported`);
        return elements;
    }
    const local = /^\/?([a-z0-9_-]+\.\d+)\/([^?#]+)/i.exec(src);
    if (/^https?:/i.test(src) || !local) {
        ctx.notes.push(`${label}: external image ${src.replace(/\?.*$/, '')} not imported`);
        return elements;
    }
    const target = ctx.options.imageTarget;
    const fromAdapter = local[1];
    let fromPath: string;
    try {
        fromPath = decodeURIComponent(local[2]);
    } catch {
        ctx.notes.push(`${label}: image path ${local[2]} not readable, not imported`);
        return elements;
    }
    const segments = fromPath.split('/');
    if (
        !/^(vis(-2)?|0_userdata)\.\d+$/.test(fromAdapter) ||
        fromPath.includes('\\') ||
        segments.some(segment => segment === '' || segment === '.' || segment === '..')
    ) {
        ctx.notes.push(`${label}: image ${src} outside the VIS file storage, not imported`);
        return elements;
    }
    const toAdapter = target?.adapter ?? fromAdapter;
    const toPath = target ? `${target.prefix}/${fromPath}` : fromPath;
    if (target && !ctx.images.some(copy => copy.toPath === toPath)) {
        ctx.images.push({ fromAdapter, fromPath, toAdapter, toPath });
    }
    if (widget.data?.stretch !== undefined && widget.data?.stretch !== false && widget.data?.stretch !== '') {
        ctx.notes.push(`${label}: "stretch" ignored, the image is scaled into its frame`);
    }
    const border = backgroundBox(
        {
            'border-width': style['border-width'] ?? '',
            'border-style': style['border-style'] ?? '',
            'border-color': style['border-color'] ?? '',
        },
        frame,
        ctx,
        label,
        visibleIf,
    );
    elements.push({
        type: 'image',
        x: Math.round(frame.x),
        y: Math.round(frame.y),
        w: Math.max(1, Math.round(frame.w)),
        h: Math.max(1, Math.round(frame.h)),
        adapter: toAdapter,
        path: toPath,
        ...(visibleIf ? { visibleIf } : {}),
    });
    if (border) {
        elements.push(border);
    }
    return elements;
}

function rotate(points: [number, number][], cx: number, cy: number, degrees: number): [number, number][] {
    const angle = (degrees * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return points.map(([x, y]) => [
        Math.round(cx + (x - cx) * cos - (y - cy) * sin),
        Math.round(cy + (x - cx) * sin + (y - cy) * cos),
    ]);
}

function shapeWidget(
    widget: VisWidget,
    frame: Frame,
    ctx: Context,
    label: string,
    visibleIf?: Condition,
): LayoutElement[] {
    const data = widget.data ?? {};
    const kind = str(data.svgType).toLowerCase() || 'line';
    const fill = visColor(data.fill);
    const stroke = visColor(data.strokeColor);
    const strokeWidth = Math.max(0, Math.round(px(data.strokeWidth) ?? 1));
    const scaleW = px(data.scaleWidth) ?? 1;
    const scaleH = px(data.scaleHeight) ?? 1;
    const degrees = px(data.rotate) ?? 0;
    const w = frame.w * scaleW;
    const h = frame.h * scaleH;
    const cx = frame.x + frame.w / 2;
    const cy = frame.y + frame.h / 2;
    if ((fill.color && !fill.exact) || (stroke.color && !stroke.exact)) {
        ctx.notes.push(`${label}: shape colour is not in the basic palette, the AP maps it`);
    }
    const paint = {
        ...(fill.color ? { fill: fill.color } : {}),
        ...(stroke.color && strokeWidth > 0 ? { border: stroke.color } : {}),
        ...(visibleIf ? { visibleIf } : {}),
    };
    if (kind === 'circle' || kind === 'ellipse') {
        return [
            {
                type: 'circle',
                x: Math.round(cx),
                y: Math.round(cy),
                ...(Math.round(w) === Math.round(h)
                    ? { r: Math.round(w / 2) }
                    : { rx: Math.round(w / 2), ry: Math.round(h / 2) }),
                ...paint,
                ...(stroke.color && strokeWidth > 0 ? { borderWidth: strokeWidth } : {}),
            },
        ];
    }
    let points: [number, number][] | undefined;
    const corners = REGULAR_SHAPES[kind];
    if (corners) {
        const regular: [number, number][] = [];
        for (let k = 0; k < corners; k++) {
            const angle = (-90 + (k * 360) / corners) * (Math.PI / 180);
            regular.push([cx + (w / 2) * Math.cos(angle), cy + (h / 2) * Math.sin(angle)]);
        }
        points = rotate(regular, cx, cy, degrees);
        const xs = [...new Set(points.map(point => point[0]))];
        const ys = [...new Set(points.map(point => point[1]))];
        if (corners === 4 && xs.length === 2 && ys.length === 2) {
            const [x0, x1] = xs.sort((a, b) => a - b);
            const [y0, y1] = ys.sort((a, b) => a - b);
            return [
                {
                    type: 'box',
                    x: x0,
                    y: y0,
                    w: Math.max(1, x1 - x0),
                    h: Math.max(1, y1 - y0),
                    ...paint,
                    ...(stroke.color && strokeWidth > 0 ? { borderWidth: strokeWidth } : {}),
                },
            ];
        }
    } else if (kind === 'line') {
        const [a, b] = rotate(
            [
                [cx - w / 2, cy],
                [cx + w / 2, cy],
            ],
            cx,
            cy,
            degrees,
        );
        return [
            {
                type: 'line',
                x1: a[0],
                y1: a[1],
                x2: b[0],
                y2: b[1],
                color: stroke.color ?? 'black',
                width: Math.max(1, strokeWidth),
                ...(visibleIf ? { visibleIf } : {}),
            },
        ];
    }
    if (!points) {
        ctx.notes.push(`${label}: shape "${kind}" not supported, not imported`);
        return [];
    }
    if (strokeWidth > 1) {
        ctx.notes.push(`${label}: polygon border drawn 1 px wide (was ${strokeWidth} px)`);
    }
    return [{ type: 'polygon', points: rotate(points, cx, cy, degrees), ...paint }];
}

function unusedNotes(widget: VisWidget, ctx: Context, label: string, used: Set<string>): void {
    const extra = Object.entries(widget.data ?? {}).filter(
        ([key, value]) =>
            value !== '' &&
            value !== null &&
            value !== undefined &&
            value !== false &&
            !IGNORED_DATA.has(key) &&
            !used.has(key) &&
            !/^(signals-|lc-)/.test(key),
    );
    if (extra.length > 0) {
        ctx.notes.push(`${label}: not taken over: ${extra.map(([key]) => key).join(', ')}`);
    }
}

const USED_DATA: Record<string, string[]> = {
    tplHtml: ['html'],
    tplValueString: ['oid', 'html_prepend', 'html_append'],
    tplValueFloat: [
        'oid',
        'html_prepend',
        'html_append',
        'html_append_singular',
        'html_append_plural',
        'digits',
        'factor',
        'is_comma',
    ],
    tplValueTimestamp: ['oid', 'html_prepend', 'html_append', 'format_date'],
    tplImage: ['src', 'stretch'],
    tplShapes: ['svgType', 'fill', 'strokeColor', 'strokeWidth', 'scaleWidth', 'scaleHeight', 'rotate'],
};

/**
 * Translates one VIS 1 view into a start layout (3.16): position, size, font size, colour, alignment and visibility
 * are taken over; anything else is listed in `importNotes`. Widgets entirely outside the view are dropped. The
 * elements follow the `z-index` of the widgets.
 *
 * @param view - view from `vis-views.json`
 * @param options - id, name, fonts and helpers
 */
export function importVisView(view: VisView, options: VisImportOptions): VisImportResult {
    const width = Math.round(px(view.settings?.sizex) ?? 0);
    const height = Math.round(px(view.settings?.sizey) ?? 0);
    const ctx: Context = {
        width,
        height,
        options,
        notes: [],
        images: [],
        measure: options.measure ?? ((text, _font, size) => text.length * size * 0.55),
    };
    if (!(width > 0 && height > 0)) {
        ctx.notes.push('view without size, size of the tag used');
    }
    const css = options.css ?? {};
    const valid = Object.entries(view.widgets ?? {}).filter(([id, widget]) => {
        const ok = !!widget && typeof widget === 'object' && typeof widget.tpl === 'string';
        if (!ok) {
            ctx.notes.push(`${id}: not a widget, not imported`);
        }
        return ok;
    });
    const entries = valid.map(([id, widget], index) => ({
        id,
        widget,
        index,
        z: px(widget.style?.['z-index']) ?? 0,
    }));
    entries.sort((a, b) => a.z - b.z || a.index - b.index);
    const elements: LayoutElement[] = [];
    for (const { id, widget } of entries) {
        const label = `${id} (${widget.tpl})`;
        if (!VIS_WIDGETS.has(widget.tpl)) {
            ctx.notes.push(`${label}: widget kind not supported, not imported`);
            continue;
        }
        const style = styleOf(widget, css);
        const frame: Frame = {
            x: px(style.left) ?? 0,
            y: px(style.top) ?? 0,
            w: px(style.width) ?? 0,
            h: px(style.height) ?? 0,
        };
        if (!frame.w) {
            frame.w = width > 0 ? Math.max(1, width - frame.x) : 0;
        }
        if (!frame.h) {
            frame.h = Math.round(fontSize(style, { ...ctx, notes: [] }, label) * 1.2);
        }
        if (
            width > 0 &&
            height > 0 &&
            (frame.x >= width || frame.y >= height || frame.x + frame.w <= 0 || frame.y + frame.h <= 0)
        ) {
            ctx.notes.push(`${label}: outside the view, not imported`);
            continue;
        }
        const visibleIf = visibility(widget, ctx, label);
        let created: LayoutElement[];
        switch (widget.tpl) {
            case 'tplHtml':
                created = htmlWidget(widget, style, frame, ctx, label, visibleIf);
                break;
            case 'tplImage':
                created = imageWidget(widget, style, frame, ctx, label, visibleIf);
                break;
            case 'tplShapes':
                created = shapeWidget(widget, frame, ctx, label, visibleIf);
                break;
            default:
                created = valueWidget(widget, style, frame, ctx, label, visibleIf);
        }
        unusedNotes(widget, ctx, label, new Set(USED_DATA[widget.tpl] ?? []));
        created.forEach((element, index) => {
            element.id = created.length > 1 ? `${sanitizeId(id)}_${index + 1}` : sanitizeId(id);
            element.name = `${widget.tpl.replace(/^tpl/, '')} ${id}`;
        });
        elements.push(...created);
    }
    return {
        layout: {
            schema: 1,
            id: options.id,
            name: options.name,
            size: width > 0 && height > 0 ? { w: width, h: height } : 'tag',
            background: 'white',
            elements,
            importNotes: ctx.notes,
        },
        images: ctx.images,
    };
}

function sanitizeId(id: string): string {
    return id.replace(/[^A-Za-z0-9_-]/g, '_');
}

/**
 * Layout id for an imported view: `vis-<project>-<view>`, lower case ASCII, at most 40 characters.
 *
 * @param project - VIS project
 * @param view - view name
 */
export function visLayoutId(project: string, view: string): string {
    const ascii = (text: string): string =>
        text
            .replace(/ä/gi, 'ae')
            .replace(/ö/gi, 'oe')
            .replace(/ü/gi, 'ue')
            .replace(/ß/g, 'ss')
            .normalize('NFKD')
            .replace(/[^\x20-\x7e]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    return `vis-${ascii(project)}-${ascii(view)}`.slice(0, 40).replace(/-+$/, '');
}

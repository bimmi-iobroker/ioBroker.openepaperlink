import type {
    Align,
    BarElement,
    ChartElement,
    Condition,
    ColorRule,
    ImageElement,
    LayoutElement,
    StateBinding,
    SymbolVariant,
    TextElement,
    TrendElement,
    ValueElement,
    ValueFormat,
} from '../../../packages/render/src/model';
import { INK, LINE, MIN_FONT, type Measure } from './frame';

/** Placeholder font of library templates (replaced when a template is copied). */
export const TEMPLATE_FONT = '@default';
/** Symbol font of library templates. */
export const SYMBOL_FONT = 'oepl-mdi.ttf';

/** Rectangle in pixels. */
export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** Shape class of a tag size by its aspect ratio (width / height). */
export type SizeClass = 'wide' | 'compact' | 'square' | 'tall';

/** Measures of one tag size shared by all parts of a template. */
export interface Frame {
    w: number;
    h: number;
    cls: SizeClass;
    /** Margin to the tag edge. */
    pad: number;
    /** Space between stacked parts. */
    gap: number;
}

/**
 * Frame of a tag size: class by aspect ratio, margin 3 % of the short side (at least 4 px).
 *
 * @param size - tag size
 * @param size.w - width in pixels
 * @param size.h - height in pixels
 */
export function frameOf(size: { w: number; h: number }): Frame {
    const ratio = size.w / size.h;
    const cls: SizeClass = ratio < 0.85 ? 'tall' : ratio < 1.15 ? 'square' : ratio < 1.6 ? 'compact' : 'wide';
    const pad = Math.max(4, Math.round(Math.min(size.w, size.h) * 0.03));
    return { w: size.w, h: size.h, cls, pad, gap: Math.max(2, Math.round(pad / 2)) };
}

/** Importance of a part: 1 is required, 2 and 3 are left out (3 first) when the tag is too small. */
export type Rank = 1 | 2 | 3;

/** One wording of a text: what is measured and the parameter defaults or element properties that go with it. */
export interface Alt {
    sample: string;
    params?: Record<string, string>;
    props?: Partial<Omit<ValueElement, 'type'>> & { text?: string };
}

/** State of one template build. */
export interface Build {
    frame: Frame;
    measure: Measure;
    /** Parameter defaults chosen by the wordings that were used. */
    params: Record<string, string>;
    drafts: Draft[];
}

interface TextDraft {
    kind: 'text';
    node: TextNode;
    rect: Rect;
    size: number;
    alt: Alt;
}

type Draft = TextDraft | { kind: 'element'; element: LayoutElement };

/** Part of a template: a text, a value, a symbol, a bar, a chart, a picture or a row or column of parts. */
export abstract class Node {
    public dropped = false;

    /**
     * @param rank - importance
     * @param weight - share of the height in a column (or of the width in a row)
     */
    protected constructor(
        public readonly rank: Rank,
        public readonly weight: number,
    ) {}

    /** Parts inside this one. */
    public children(): Node[] {
        return [];
    }

    /**
     * Smallest height at this width, `Infinity` when the part cannot be drawn readably at this width.
     *
     * @param width - width in pixels
     * @param build - template build
     */
    public abstract min(width: number, build: Build): number;

    /**
     * Places the part into a rectangle.
     *
     * @param rect - rectangle
     * @param build - template build
     */
    public abstract place(rect: Rect, build: Build): void;
}

/** Options of a text or value part. */
export interface TextOptions {
    id: string;
    rank?: Rank;
    weight?: number;
    align?: Align;
    color?: string;
    /** Parts with the same group get the same (smallest) font size. */
    group?: string;
    /** Wrap at word boundaries (several lines). */
    wrap?: boolean;
    /**
     * Texts of the user of any length (wrapped): drawn from the top of the part with as many lines as fit (`maxLines`),
     * the last one ends with "...".
     */
    fill?: boolean;
    /** Shorten with "..." when a value of the user is too long. */
    ellipsis?: boolean;
    /** White text on a black box over the whole part. */
    inverse?: boolean;
    /** The black box reaches the tag edges left and right (headers, footers). */
    bleed?: boolean;
    /** Line above the part. */
    rule?: boolean;
    /** Largest font size relative to the tag height. */
    maxShare?: number;
    visibleIf?: Condition;
    colorIf?: ColorRule[];
    /** Wordings, longest first; the first that fits well is used. */
    alts: Alt[];
}

/** Value part: a text that shows a state. */
export interface ValueOptions extends TextOptions {
    source: StateBinding;
    format?: ValueFormat;
    prefix?: string;
    fallback?: string;
}

const INVERSE_INSET = 2;
const VALUE_RESERVE = '00';
const STACK_GAIN = 1 / 1.15;

/** Text or value part. */
export class TextNode extends Node {
    /**
     * @param options - text options
     * @param content - shown text (`text` parts) or undefined for values
     * @param value - value options (`value` parts)
     */
    public constructor(
        public readonly options: TextOptions,
        public readonly content: string | undefined,
        public readonly value?: ValueOptions,
    ) {
        super(options.rank ?? 1, options.weight ?? 1);
    }

    /**
     * The text a wording is measured with (numbers get two more digits).
     *
     * @param alt - wording
     */
    public measured(alt: Alt): string {
        return this.value?.format && !this.options.wrap ? `${alt.sample}${VALUE_RESERVE}` : alt.sample;
    }

    private ruleSpace(build: Build): number {
        return this.options.rule ? 1 + build.frame.gap : 0;
    }

    private inset(): number {
        return this.options.inverse ? INVERSE_INSET : 0;
    }

    private innerWidth(width: number, build: Build): number {
        return this.options.inverse && this.options.bleed ? build.frame.w - 2 * build.frame.pad : width;
    }

    /** @inheritdoc */
    public min(width: number, build: Build): number {
        const inner = this.innerWidth(width, build);
        const fits = this.options.alts.some(alt =>
            this.options.wrap
                ? Number.isFinite(build.measure.lines(alt.sample, MIN_FONT, inner))
                : build.measure.width(this.measured(alt), MIN_FONT) <= inner,
        );
        if (!fits) {
            return Number.POSITIVE_INFINITY;
        }
        const shortest = this.options.wrap
            ? Math.min(...this.options.alts.map(alt => build.measure.lines(alt.sample, MIN_FONT, inner)))
            : 1;
        return Math.ceil(textHeight(MIN_FONT, shortest)) + 2 * this.inset() + this.ruleSpace(build);
    }

    private sizeFor(alt: Alt, width: number, height: number, build: Build): number {
        const cap = this.options.maxShare
            ? Math.floor(build.frame.h * this.options.maxShare)
            : Number.POSITIVE_INFINITY;
        const byHeight = Math.min(cap, Math.floor(height / INK));
        if (!this.options.wrap) {
            return build.measure.fit(this.measured(alt), width, byHeight);
        }
        let low = MIN_FONT;
        let high = byHeight;
        const fits = (size: number): boolean => {
            const lines = build.measure.lines(alt.sample, size, width);
            return Number.isFinite(lines) && textHeight(size, lines) <= height;
        };
        if (high < low || !fits(low)) {
            return 0;
        }
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (fits(middle)) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        return low;
    }

    /** @inheritdoc */
    public place(rect: Rect, build: Build): void {
        const rule = this.ruleSpace(build);
        if (this.options.rule) {
            build.drafts.push({
                kind: 'element',
                element: {
                    id: `${this.options.id}-rule`,
                    type: 'line',
                    x1: rect.x,
                    y1: rect.y,
                    x2: rect.x + rect.w - 1,
                    y2: rect.y,
                    color: 'black',
                    width: 1,
                },
            });
        }
        let area: Rect = { x: rect.x, y: rect.y + rule, w: rect.w, h: rect.h - rule };
        if (this.options.inverse) {
            const box = this.options.bleed ? { x: 0, y: area.y, w: build.frame.w, h: area.h } : area;
            build.drafts.push({
                kind: 'element',
                element: {
                    id: `${this.options.id}-box`,
                    type: 'box',
                    ...box,
                    fill: 'black',
                    ...(this.options.visibleIf ? { visibleIf: this.options.visibleIf } : {}),
                },
            });
            const inner = this.innerWidth(area.w, build);
            const left = this.options.bleed ? build.frame.pad : area.x;
            area = { x: left, y: area.y + INVERSE_INSET, w: inner, h: area.h - 2 * INVERSE_INSET };
        }
        const sizes = this.options.alts.map(alt => this.sizeFor(alt, area.w, area.h, build));
        const best = Math.max(...sizes);
        const index = Math.max(
            0,
            sizes.findIndex(size => size >= Math.max(MIN_FONT, Math.floor(best * 0.8))),
        );
        const alt = this.options.alts[index];
        Object.assign(build.params, alt.params ?? {});
        build.drafts.push({ kind: 'text', node: this, rect: area, size: sizes[index], alt });
    }

    /**
     * Text or value element at its final size.
     *
     * @param rect - area of the text
     * @param size - font size
     * @param alt - chosen wording
     * @param build - template build
     */
    public element(rect: Rect, size: number, alt: Alt, build: Build): TextElement | ValueElement {
        const align = this.options.align ?? 'left';
        const x = align === 'center' ? rect.x + Math.floor(rect.w / 2) : align === 'right' ? rect.x + rect.w : rect.x;
        const lines = this.options.wrap ? build.measure.lines(alt.sample, size, rect.w) : 1;
        const y = this.options.fill ? rect.y : rect.y + Math.max(0, Math.floor((rect.h - textHeight(size, lines)) / 2));
        const base: Omit<TextElement, 'type' | 'text'> = {
            id: this.options.id,
            x,
            y,
            font: TEMPLATE_FONT,
            size,
            color: this.options.inverse ? 'white' : (this.options.color ?? 'black'),
            align,
            maxWidth: rect.w,
        };
        if (this.options.ellipsis) {
            base.ellipsis = true;
        }
        if (this.options.wrap) {
            base.wrap = true;
            base.lineHeight = Math.round(size * LINE);
            if (this.options.fill) {
                base.maxLines = linesIn(rect.h, size);
                base.ellipsis = true;
            }
        }
        if (this.options.visibleIf) {
            base.visibleIf = this.options.visibleIf;
        }
        if (this.options.colorIf) {
            base.colorIf = this.options.colorIf;
        }
        if (this.value) {
            const element: ValueElement = {
                ...base,
                type: 'value',
                source: this.value.source,
                fallback: this.value.fallback ?? '--',
            };
            if (this.value.format) {
                element.format = this.value.format;
            }
            if (this.value.prefix !== undefined) {
                element.prefix = this.value.prefix;
            }
            return { ...element, ...(alt.props ?? {}) };
        }
        return { ...base, type: 'text', text: this.content ?? '', ...(alt.props ?? {}) };
    }
}

/**
 * Height of a text from its top line to the lowest descender of the last line.
 *
 * @param size - font size
 * @param lines - number of lines
 */
export function textHeight(size: number, lines: number): number {
    return (lines - 1) * Math.round(size * LINE) + INK * size;
}

/**
 * Most lines of a text that fit a height (at least 1).
 *
 * @param height - height in pixels
 * @param size - font size
 */
export function linesIn(height: number, size: number): number {
    return Math.max(1, 1 + Math.floor((height - INK * size) / Math.round(size * LINE)));
}

/** Most rows of a list (`item1` to `item12`). */
export const LIST_ROWS = 12;

/**
 * Smallest font size of list rows: 12 px, from 300 px of the short tag side 16 px.
 *
 * @param frame - frame of the tag size
 */
export function listFont(frame: Frame): number {
    return Math.min(frame.w, frame.h) >= 300 ? 16 : 12;
}

function rowPitch(size: number): number {
    return Math.ceil(size * INK);
}

/** Options of a list part. */
export interface ListOptions {
    id: string;
    /** State of row n, `<n>` stands for the row number, e.g. `{{param.folder}}.item<n>`. */
    source: string;
    /** Shortest row text that has to fit the width. */
    sample: string;
    /** Row text that still has to fit when the font grows above the list font. */
    growSample: string;
    rows?: number;
    rank?: Rank;
    weight?: number;
}

/**
 * Rows of a list fed by a script: as many as fit at the list font, in class `wide` from 300 px height in two columns;
 * the other rows are left out. Every row is shortened with "...".
 */
export class ListNode extends Node {
    /**
     * @param options - list options
     */
    public constructor(public readonly options: ListOptions) {
        super(options.rank ?? 1, options.weight ?? 1);
    }

    private columns(build: Build): number {
        return build.frame.cls === 'wide' && build.frame.h >= 300 ? 2 : 1;
    }

    private columnWidth(width: number, build: Build): number {
        const columns = this.columns(build);
        return Math.floor((width - (columns - 1) * 2 * build.frame.gap) / columns);
    }

    /** @inheritdoc */
    public min(width: number, build: Build): number {
        const size = listFont(build.frame);
        if (build.measure.width(this.options.sample, size) > this.columnWidth(width, build)) {
            return Number.POSITIVE_INFINITY;
        }
        return Math.ceil(textHeight(size, 1));
    }

    /**
     * Font size and rows per column for a rectangle.
     *
     * @param rect - rectangle
     * @param build - template build
     */
    public measureRows(rect: Rect, build: Build): { size: number; rows: number; columns: number } {
        const columns = this.columns(build);
        const most = Math.ceil((this.options.rows ?? LIST_ROWS) / columns);
        const base = listFont(build.frame);
        const rowsAt = (size: number): number =>
            Math.min(most, Math.max(1, 1 + Math.floor((rect.h - INK * size) / rowPitch(size))));
        let size = base;
        if (rowsAt(base) === most) {
            const cap = Math.max(base, Math.round(build.frame.h * 0.08));
            const width = this.columnWidth(rect.w, build);
            while (
                size < cap &&
                rowsAt(size + 1) === most &&
                build.measure.width(this.options.growSample, size + 1) <= width
            ) {
                size++;
            }
        }
        return { size, rows: rowsAt(size), columns };
    }

    /** @inheritdoc */
    public place(rect: Rect, build: Build): void {
        const { size, rows, columns } = this.measureRows(rect, build);
        const width = this.columnWidth(rect.w, build);
        const pitch = rowPitch(size);
        const most = this.options.rows ?? LIST_ROWS;
        for (let column = 0; column < columns; column++) {
            for (let line = 0; line < rows; line++) {
                const n = column * rows + line + 1;
                if (n > most) {
                    continue;
                }
                build.drafts.push({
                    kind: 'element',
                    element: {
                        id: `${this.options.id}${n}`,
                        type: 'value',
                        x: rect.x + column * (width + 2 * build.frame.gap),
                        y: rect.y + line * pitch,
                        font: TEMPLATE_FONT,
                        size,
                        color: 'black',
                        align: 'left',
                        maxWidth: width,
                        ellipsis: true,
                        source: { state: this.options.source.replace('<n>', String(n)) },
                        fallback: '',
                    },
                });
            }
        }
    }
}

/**
 * List part.
 *
 * @param options - list options
 */
export function list(options: ListOptions): ListNode {
    return new ListNode(options);
}

/** Options of a header with symbol and count. */
export interface HeaderOptions {
    /** Title text, may contain `{{param.<key>}}`. */
    title: string;
    alts: Alt[];
    symbol: { name: string; code: number; font?: string };
    /** State with the count shown on the right. */
    count?: StateBinding;
    /** Widest count. */
    countSample?: string;
}

const HEADER_INSET = 2;

/** White symbol, title and count on a black bar over the whole width. */
export class HeaderNode extends Node {
    private readonly title: TextNode;
    private readonly count: TextNode | undefined;

    /**
     * @param options - header options
     */
    public constructor(private readonly options: HeaderOptions) {
        super(2, 1);
        this.title = text(options.title, { id: 'title', group: 'header', color: 'white', alts: options.alts });
        this.count = options.count
            ? value({
                  id: 'count',
                  group: 'header',
                  color: 'white',
                  align: 'right',
                  source: options.count,
                  fallback: '',
                  alts: [{ sample: options.countSample ?? '99' }],
              })
            : undefined;
    }

    private countWidth(height: number, build: Build): number {
        if (!this.count) {
            return 0;
        }
        const size = Math.max(MIN_FONT, Math.floor(height / INK));
        return Math.ceil(build.measure.width(this.options.countSample ?? '99', size));
    }

    /** @inheritdoc */
    public min(width: number, build: Build): number {
        const height = Math.ceil(textHeight(MIN_FONT, 1));
        const rest =
            width - height - build.frame.gap - (this.count ? this.countWidth(height, build) + build.frame.gap : 0);
        return this.title.min(rest, build) === Number.POSITIVE_INFINITY
            ? Number.POSITIVE_INFINITY
            : height + 2 * HEADER_INSET;
    }

    /** @inheritdoc */
    public place(rect: Rect, build: Build): void {
        build.drafts.push({
            kind: 'element',
            element: { id: 'title-box', type: 'box', x: 0, y: rect.y, w: build.frame.w, h: rect.h, fill: 'black' },
        });
        const inner = { x: rect.x, y: rect.y + HEADER_INSET, w: rect.w, h: rect.h - 2 * HEADER_INSET };
        const side = inner.h;
        symbol('title-symbol', this.options.symbol.name, this.options.symbol.code, {
            font: this.options.symbol.font,
            color: 'white',
        }).place({ x: inner.x, y: inner.y, w: side, h: side }, build);
        const countWidth = this.countWidth(inner.h, build);
        const left = inner.x + side + build.frame.gap;
        const titleWidth = inner.x + inner.w - left - (this.count ? countWidth + build.frame.gap : 0);
        this.title.place({ x: left, y: inner.y, w: titleWidth, h: inner.h }, build);
        this.count?.place({ x: inner.x + inner.w - countWidth, y: inner.y, w: countWidth, h: inner.h }, build);
    }
}

/**
 * Header with symbol and count.
 *
 * @param options - header options
 */
export function headerWithSymbol(options: HeaderOptions): HeaderNode {
    return new HeaderNode(options);
}

/** Element that fills a box: symbol, trend, bar, chart or picture. */
export class BoxNode extends Node {
    /**
     * @param rank - importance
     * @param weight - share
     * @param minSize - smallest width and height
     * @param minSize.w - smallest width
     * @param minSize.h - smallest height
     * @param make - builds the element for its box
     * @param square - keeps the box square (symbols, trends)
     */
    public constructor(
        rank: Rank,
        weight: number,
        private readonly minSize: { w: number; h: number },
        private readonly make: (rect: Rect, build: Build) => LayoutElement,
        private readonly square = false,
    ) {
        super(rank, weight);
    }

    /** @inheritdoc */
    public min(width: number): number {
        return width < this.minSize.w ? Number.POSITIVE_INFINITY : this.minSize.h;
    }

    /** @inheritdoc */
    public place(rect: Rect, build: Build): void {
        let box = rect;
        if (this.square) {
            const side = Math.min(rect.w, rect.h);
            box = {
                x: rect.x + Math.floor((rect.w - side) / 2),
                y: rect.y + Math.floor((rect.h - side) / 2),
                w: side,
                h: side,
            };
        }
        build.drafts.push({ kind: 'element', element: this.make(box, build) });
    }
}

/** How a row arranges its parts. */
export type Arrange = 'auto' | 'row' | 'column';

/** Options of a row or column. */
export interface StackOptions {
    rank?: Rank;
    weight?: number;
    /** `auto`: side by side unless stacked gives the required texts clearly larger fonts. */
    arrange?: Arrange;
    /** Thin lines between the parts. */
    dividers?: boolean;
    /** Space between the parts (default: the gap of the frame). */
    gap?: number;
}

function share(nodes: Node[], total: number, gap: number): number[] {
    const sum = nodes.reduce((acc, node) => acc + node.weight, 0);
    const free = total - gap * (nodes.length - 1);
    return nodes.map(node => Math.floor((free * node.weight) / sum));
}

/**
 * Splits a length by weight so that every part gets at least its minimum.
 *
 * @param total - length to split
 * @param weights - weight per part
 * @param mins - minimum per part
 */
export function distribute(total: number, weights: number[], mins: number[]): number[] {
    const sizes = new Array<number>(weights.length).fill(0);
    const fixed = new Set<number>();
    for (;;) {
        const open = weights.map((_, i) => i).filter(i => !fixed.has(i));
        const rest = total - [...fixed].reduce((acc, i) => acc + sizes[i], 0);
        const sum = open.reduce((acc, i) => acc + weights[i], 0);
        let changed = false;
        for (const i of open) {
            sizes[i] = sum > 0 ? (rest * weights[i]) / sum : 0;
            if (sizes[i] < mins[i]) {
                sizes[i] = mins[i];
                fixed.add(i);
                changed = true;
            }
        }
        if (!changed) {
            break;
        }
    }
    const result = sizes.map(Math.floor);
    let left = total - result.reduce((acc, value) => acc + value, 0);
    for (let i = result.length - 1; left > 0 && i >= 0; i--, left--) {
        result[i]++;
    }
    return result;
}

/** Row or column of parts. */
export class StackNode extends Node {
    /**
     * @param direction - `row` (side by side) or `column` (stacked)
     * @param parts - parts
     * @param options - arrangement options
     */
    public constructor(
        private readonly direction: 'row' | 'column',
        private readonly parts: Node[],
        private readonly options: StackOptions = {},
    ) {
        super(options.rank ?? 1, options.weight ?? 1);
    }

    /** @inheritdoc */
    public children(): Node[] {
        return this.parts;
    }

    private live(): Node[] {
        return this.parts.filter(part => !part.dropped);
    }

    private gap(build: Build): number {
        return this.options.gap ?? build.frame.gap;
    }

    private sideMin(width: number, build: Build): number {
        const parts = this.live();
        const widths = share(parts, width, this.gap(build));
        return Math.max(0, ...parts.map((part, i) => part.min(widths[i], build)));
    }

    private stackMin(width: number, build: Build): number {
        const parts = this.live();
        return parts.reduce((acc, part) => acc + part.min(width, build), 0) + this.gap(build) * (parts.length - 1);
    }

    /** @inheritdoc */
    public min(width: number, build: Build): number {
        if (this.live().length === 0) {
            return 0;
        }
        if (this.direction === 'column' || this.options.arrange === 'column') {
            return this.stackMin(width, build);
        }
        if (this.options.arrange === 'row') {
            return this.sideMin(width, build);
        }
        return Math.min(this.sideMin(width, build), this.stackMin(width, build));
    }

    private sideBySide(rect: Rect, build: Build): boolean {
        if (this.direction === 'column' || this.options.arrange === 'column') {
            return false;
        }
        if (this.options.arrange === 'row') {
            return true;
        }
        const side = this.sideMin(rect.w, build);
        const stack = this.stackMin(rect.w, build);
        if (side > rect.h) {
            return false;
        }
        if (stack > rect.h) {
            return true;
        }
        return textScore(rect, build, true, this) >= textScore(rect, build, false, this) * STACK_GAIN;
    }

    /** @inheritdoc */
    public place(rect: Rect, build: Build): void {
        this.placeAs(rect, build, this.sideBySide(rect, build));
    }

    /**
     * Places the parts side by side or stacked.
     *
     * @param rect - rectangle
     * @param build - template build
     * @param side - side by side
     */
    public placeAs(rect: Rect, build: Build, side: boolean): void {
        const parts = this.live();
        const gap = this.gap(build);
        if (parts.length === 0) {
            return;
        }
        if (side) {
            const widths = share(parts, rect.w, gap);
            widths[widths.length - 1] =
                rect.w - gap * (parts.length - 1) - widths.slice(0, -1).reduce((a, b) => a + b, 0);
            let x = rect.x;
            parts.forEach((part, i) => {
                part.place({ x, y: rect.y, w: widths[i], h: rect.h }, build);
                x += widths[i] + gap;
                if (this.options.dividers && i < parts.length - 1) {
                    const line = x - Math.ceil(gap / 2) - 1;
                    this.divider(build, line, rect.y, line, rect.y + rect.h - 1, i);
                }
            });
            return;
        }
        const heights = distribute(
            rect.h - gap * (parts.length - 1),
            parts.map(part => part.weight),
            parts.map(part => part.min(rect.w, build)),
        );
        let y = rect.y;
        parts.forEach((part, i) => {
            part.place({ x: rect.x, y, w: rect.w, h: heights[i] }, build);
            y += heights[i] + gap;
            if (this.options.dividers && i < parts.length - 1) {
                const line = y - Math.ceil(gap / 2) - 1;
                this.divider(build, rect.x, line, rect.x + rect.w - 1, line, i);
            }
        });
    }

    private divider(build: Build, x1: number, y1: number, x2: number, y2: number, index: number): void {
        build.drafts.push({
            kind: 'element',
            element: {
                id: `divider-${build.drafts.length}-${index}`,
                type: 'line',
                x1,
                y1,
                x2,
                y2,
                color: 'black',
                width: 1,
            },
        });
    }
}

function textScore(rect: Rect, build: Build, side: boolean, stack: StackNode): number {
    const trial: Build = { ...build, params: { ...build.params }, drafts: [] };
    stack.placeAs(rect, trial, side);
    const texts = trial.drafts.filter((draft): draft is TextDraft => draft.kind === 'text');
    const required = texts.filter(draft => draft.node.rank === 1);
    const sizes = (required.length > 0 ? required : texts).map(draft => draft.size);
    return sizes.length > 0 ? Math.min(...sizes) : 0;
}

/**
 * Text part.
 *
 * @param content - shown text, may contain `{{param.<key>}}`
 * @param options - text options
 */
export function text(content: string, options: TextOptions): TextNode {
    return new TextNode(options, content);
}

/**
 * Value part.
 *
 * @param options - value options
 */
export function value(options: ValueOptions): TextNode {
    return new TextNode(options, undefined, options);
}

/**
 * Parts side by side (or stacked, see {@link StackOptions.arrange}).
 *
 * @param parts - parts
 * @param options - arrangement
 */
export function row(parts: Node[], options: StackOptions = {}): StackNode {
    return new StackNode('row', parts, { arrange: 'auto', ...options });
}

/**
 * Parts stacked from top to bottom.
 *
 * @param parts - parts
 * @param options - arrangement
 */
export function column(parts: Node[], options: StackOptions = {}): StackNode {
    return new StackNode('column', parts, options);
}

/**
 * Symbol of the bundled MDI subset, square, centred in its box.
 *
 * @param id - element id
 * @param name - symbol name
 * @param code - code point
 * @param options - rank, weight, variants and colour rules
 * @param options.rank - importance
 * @param options.weight - share
 * @param options.variants - symbol variants
 * @param options.colorIf - colour rules
 * @param options.visibleIf - visibility rule
 * @param options.font - symbol font (default {@link SYMBOL_FONT})
 * @param options.color - colour (default black)
 */
export function symbol(
    id: string,
    name: string,
    code: number,
    options: {
        rank?: Rank;
        weight?: number;
        variants?: SymbolVariant[];
        colorIf?: ColorRule[];
        visibleIf?: Condition;
        font?: string;
        color?: string;
    } = {},
): BoxNode {
    return new BoxNode(
        options.rank ?? 3,
        options.weight ?? 1,
        { w: 16, h: 16 },
        rect => {
            const element: LayoutElement = {
                id,
                type: 'symbol',
                x: rect.x + Math.floor(rect.w / 2),
                y: rect.y,
                font: options.font ?? SYMBOL_FONT,
                symbol: name,
                code,
                size: rect.h,
                color: options.color ?? 'black',
                align: 'center',
            };
            if (options.variants) {
                element.variants = options.variants;
            }
            if (options.colorIf) {
                element.colorIf = options.colorIf;
            }
            if (options.visibleIf) {
                element.visibleIf = options.visibleIf;
            }
            return element;
        },
        true,
    );
}

/**
 * Trend sign, square.
 *
 * @param element - trend element without position
 * @param options - rank and weight
 * @param options.rank - importance
 * @param options.weight - share
 */
export function trend(
    element: Omit<TrendElement, 'x' | 'y' | 'w' | 'h'>,
    options: { rank?: Rank; weight?: number } = {},
): BoxNode {
    return new BoxNode(
        options.rank ?? 1,
        options.weight ?? 1,
        { w: 10, h: 10 },
        rect => ({ ...element, x: rect.x, y: rect.y, w: rect.w, h: rect.h }),
        true,
    );
}

/**
 * Bar over the whole width of its box.
 *
 * @param element - bar element without position
 * @param options - rank, weight and the largest thickness relative to the tag height
 * @param options.rank - importance
 * @param options.weight - share
 * @param options.maxShare - largest height relative to the tag height
 */
export function bar(
    element: Omit<BarElement, 'x' | 'y' | 'w' | 'h'>,
    options: { rank?: Rank; weight?: number; maxShare?: number } = {},
): BoxNode {
    return new BoxNode(options.rank ?? 1, options.weight ?? 1, { w: 20, h: 6 }, (rect, build) => {
        const h = Math.min(rect.h, Math.max(6, Math.round(build.frame.h * (options.maxShare ?? 1))));
        return { ...element, x: rect.x, y: rect.y + Math.floor((rect.h - h) / 2), w: rect.w, h };
    });
}

/** Axis labels of a chart: at least the size that keeps the JSON way with the `classic` engine. */
export const CHART_LABEL = 14;

/**
 * Chart filling its box.
 *
 * @param element - chart element without position and label size
 * @param options - rank and weight
 * @param options.rank - importance
 * @param options.weight - share
 */
export function chart(
    element: Omit<ChartElement, 'x' | 'y' | 'w' | 'h'>,
    options: { rank?: Rank; weight?: number } = {},
): BoxNode {
    return new BoxNode(options.rank ?? 1, options.weight ?? 1, { w: 60, h: 40 }, (rect, build) => {
        const wanted = Math.max(CHART_LABEL, Math.round(build.frame.h * 0.05));
        const labelSize = Math.max(MIN_FONT, Math.min(wanted, Math.floor(rect.h / 4)));
        return {
            ...element,
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h,
            labels: element.labels ? { ...element.labels, size: labelSize } : undefined,
        };
    });
}

/**
 * Picture filling its box.
 *
 * @param element - image element without position
 */
export function picture(element: Omit<ImageElement, 'x' | 'y' | 'w' | 'h'>): BoxNode {
    return new BoxNode(1, 1, { w: 16, h: 16 }, rect => ({ ...element, ...rect }));
}

/**
 * All drawn elements of a build: text drafts get the smallest size of their group.
 *
 * @param build - finished build
 */
export function finish(build: Build): LayoutElement[] {
    const groupSize = new Map<string, number>();
    const texts = build.drafts.filter((draft): draft is TextDraft => draft.kind === 'text');
    for (const draft of texts) {
        if (draft.node.options.group) {
            const group = draft.node.options.group;
            groupSize.set(group, Math.min(groupSize.get(group) ?? Number.POSITIVE_INFINITY, draft.size));
        }
    }
    const sizeOf = (draft: TextDraft): number =>
        draft.node.options.group ? (groupSize.get(draft.node.options.group) ?? draft.size) : draft.size;
    const required = texts.filter(draft => draft.node.rank === 1 && !draft.node.options.inverse).map(sizeOf);
    const cap = required.length > 0 ? Math.max(...required) : Number.POSITIVE_INFINITY;
    return build.drafts.map(draft => {
        if (draft.kind === 'element') {
            return draft.element;
        }
        const size = sizeOf(draft);
        const capped = draft.node.rank > 1 && !draft.node.options.inverse ? Math.min(size, cap) : size;
        return draft.node.element(draft.rect, capped, draft.alt, build);
    });
}

/**
 * Every part of a tree, depth first.
 *
 * @param node - root
 */
export function allNodes(node: Node): Node[] {
    return [node, ...node.children().flatMap(allNodes)];
}

export type Align = 'left' | 'center' | 'right';

export interface ParamDef {
    key: string;
    type?: 'string' | 'number' | 'state' | 'color' | 'symbol';
    default?: string | number;
}

export interface StateBinding {
    state: string;
    use?: 'val' | 'ts' | 'lc';
}

export type CompareOp = '<' | '<=' | '>' | '>=' | '==' | '!=';

export interface Threshold {
    op: CompareOp;
    value: number | string | boolean;
    color: string;
}

/** Left side of a comparison: a state, a layout parameter or a fixed value. */
export type Operand = StateBinding | { param: string } | { value: ioBrokerLikeValue };

/** Compares an operand with a fixed value. */
export interface Comparison {
    source: Operand;
    op: CompareOp;
    value: number | string | boolean;
}

/** Condition of `visibleIf` and colour rules: a comparison or an and/or of conditions. */
export type Condition = Comparison | { all: Condition[] } | { any: Condition[] };

/** Colour by condition ("colour by threshold") for one colour property of an element; the first match wins. */
export interface ColorRule {
    prop: 'color' | 'fill' | 'border';
    when: Condition;
    color: string;
}

export interface ValueFormat {
    decimals?: number;
    decimalSeparator?: string;
    factor?: number;
    unit?: string;
    date?: string;
}

interface ElementBase {
    id?: string;
    /** Display name in the layer list of the editor. */
    name?: string;
    locked?: boolean;
    /** Element is drawn only when the condition holds (evaluated in the adapter before sending). */
    visibleIf?: Condition;
    colorIf?: ColorRule[];
}

export interface TextElement extends ElementBase {
    type: 'text';
    x: number;
    y: number;
    text: string;
    font: string;
    size: number;
    color?: string;
    align?: Align;
    maxWidth?: number;
    lineHeight?: number;
    ellipsis?: boolean;
}

export interface ValueElement extends Omit<TextElement, 'type' | 'text'> {
    type: 'value';
    source: StateBinding | { value: string | number | boolean | null };
    format?: ValueFormat;
    fallback?: string;
    thresholds?: Threshold[];
    prefix?: string;
}

export interface BoxElement extends ElementBase {
    type: 'box';
    x: number;
    y: number;
    w: number;
    h: number;
    fill?: string;
    border?: string;
    borderWidth?: number;
    radius?: number;
}

export interface LineElement extends ElementBase {
    type: 'line';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color?: string;
    width?: number;
    dash?: [number, number];
}

export interface CircleElement extends ElementBase {
    type: 'circle';
    x: number;
    y: number;
    r?: number;
    rx?: number;
    ry?: number;
    fill?: string;
    border?: string;
    borderWidth?: number;
}

export interface PolygonElement extends ElementBase {
    type: 'polygon';
    points: [number, number][];
    fill?: string;
    border?: string;
}

/** Symbol variant chosen by condition (e.g. a trend arrow); the first match replaces `symbol`/`code`. */
export interface SymbolVariant {
    when: Condition;
    symbol: string;
    code: number;
}

/**
 * Symbol from a symbol font (Weather Icons, MDI subset). `code` is the code point inside the font file, `symbol` the
 * name shown in the editor. `x`/`y` like a text element (top line = `hhea.ascent`).
 */
export interface SymbolElement extends ElementBase {
    type: 'symbol';
    x: number;
    y: number;
    font: string;
    symbol: string;
    code: number;
    size: number;
    color?: string;
    align?: Align;
    variants?: SymbolVariant[];
}

/**
 * Trend indicator inside the box `x, y, w, h`. Source `bool`: true = rising, false = falling, other = steady.
 * Source `previous`: compares with the value of the last send (kept in memory by the adapter; none after a restart =
 * steady), `tolerance` is the change still treated as steady.
 */
export interface TrendElement extends ElementBase {
    type: 'trend';
    x: number;
    y: number;
    w: number;
    h: number;
    source: StateBinding;
    mode: 'bool' | 'previous';
    tolerance?: number;
    style: 'arrow' | 'diamond';
    color?: string;
    background?: string;
}

/** Fill level bar: value between `min` and `max`, filled from the start side given by `direction`. */
export interface BarElement extends ElementBase {
    type: 'bar';
    x: number;
    y: number;
    w: number;
    h: number;
    source: StateBinding | { value: number | null };
    min: number;
    max: number;
    direction?: 'right' | 'left' | 'up' | 'down';
    fill?: string;
    background?: string;
    border?: string;
    borderWidth?: number;
    thresholds?: Threshold[];
}

/** Image from the ioBroker file storage (`adapter` and `path`), mapped to the palette by threshold; image way only. */
export interface ImageElement extends ElementBase {
    type: 'image';
    x: number;
    y: number;
    w: number;
    h: number;
    adapter: string;
    path: string;
    threshold?: number;
}

/** Group of elements with an offset; tiles of the editor are groups. Resolved before compiling. */
export interface GroupElement extends ElementBase {
    type: 'group';
    x: number;
    y: number;
    w?: number;
    h?: number;
    tile?: string;
    elements: LayoutElement[];
}

export type LayoutElement =
    | TextElement
    | ValueElement
    | BoxElement
    | LineElement
    | CircleElement
    | PolygonElement
    | SymbolElement
    | TrendElement
    | BarElement
    | ImageElement
    | GroupElement;

export interface Layout {
    schema: 1;
    id?: string;
    name?: string;
    size?: { w: number; h: number } | 'tag';
    background?: string;
    params?: ParamDef[];
    elements: LayoutElement[];
    /** Prefer the JSON way even when small texts would look sharper as image. */
    preferJson?: boolean;
    /** Test values of the editor preview (state id or `param.<key>` to value); ignored by the compiler. */
    testValues?: Record<string, ioBrokerLikeValue>;
    /** Version counter of the stored file, raised on every save. */
    version?: number;
}

export interface StateSnapshot {
    val: ioBrokerLikeValue;
    ts?: number;
    lc?: number;
}

export type ioBrokerLikeValue = string | number | boolean | null;

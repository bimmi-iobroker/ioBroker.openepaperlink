export type Align = 'left' | 'center' | 'right';

export interface ParamDef {
    key: string;
    type?: 'string' | 'number' | 'state' | 'color' | 'symbol';
    default?: string | number;
    /** State below `tags.<MAC>` the assignment dialog offers for a tag that has it, e.g. `events.acknowledged`. */
    suggest?: string;
    /** The value is a password: it only works in `qr.password`, and neither layouts nor exports carry a default. */
    secret?: boolean;
}

export type StateUse = 'val' | 'ts' | 'lc' | 'days';

export interface StateBinding {
    state: string;
    /** Value, time stamp, last change, or the calendar days since the time stamp in the value. */
    use?: StateUse;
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

/** Unit of a "time since" text. */
export type SinceUnit = 'day' | 'hour' | 'auto';

export interface ValueFormat {
    decimals?: number;
    decimalSeparator?: string;
    factor?: number;
    unit?: string;
    date?: string;
    /** Shows how long ago the time stamp is ("3 days ago"); older versions show `date` instead. */
    since?: SinceUnit;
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
    /** Wrap at word boundaries inside `maxWidth` (white space and line breaks collapse like in HTML). */
    wrap?: boolean;
    /** Most lines drawn (wrapped or by line feeds); the last one ends with `...` when text is left over. */
    maxLines?: number;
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
 * steady), `tolerance` is the change still treated as steady. Source `history`: compares with the last value logged
 * before `windowMin` minutes (default 60) by the history instance `instance` (default: the system default history);
 * the element needs an `id`, without a value it is steady.
 */
export interface TrendElement extends ElementBase {
    type: 'trend';
    x: number;
    y: number;
    w: number;
    h: number;
    source: StateBinding;
    mode: 'bool' | 'previous' | 'history';
    tolerance?: number;
    windowMin?: number;
    instance?: string;
    style: 'arrow' | 'diamond';
    color?: string;
    background?: string;
}

/** One line of a `chart`. */
export interface ChartSeries {
    source: StateBinding;
    color?: string;
    /** Line width in pixels (1 to 3), drawn as parallel lines. */
    width?: 1 | 2 | 3;
    /** `line` connects the points directly, `step` horizontally first, then vertically. */
    style?: 'line' | 'step';
}

/**
 * Curve from the history of one or two states inside the box `x, y, w, h`, over the last `hours`, at most one point
 * per pixel column. `aggregate` is the aggregation per pixel column (`last` = last logged value). The axis runs from
 * `min` to `max`; a missing bound comes from the data with a small margin. `grid.lines` horizontal lines divide the
 * box evenly; `labels` writes the axis bounds at the top and bottom left. The data comes from the history instance
 * `instance` (default: the system default history) and needs an element `id`.
 */
export interface ChartElement extends ElementBase {
    type: 'chart';
    x: number;
    y: number;
    w: number;
    h: number;
    series: ChartSeries[];
    hours: number;
    aggregate: 'average' | 'minmax' | 'last';
    min?: number;
    max?: number;
    grid?: { lines: number; color?: string };
    labels?: { font: string; size: number; color?: string; decimals?: number };
    instance?: string;
}

/** One point of a chart series; `val` null is a gap. */
export interface ChartPoint {
    ts: number;
    val: number | null;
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
    /** Floyd-Steinberg dithering onto the palette instead of the hard mapping (default false). */
    dither?: boolean;
    /** Nearest colour of the tag palette per pixel, without dot pattern (default false); `dither` wins when both are on. */
    nearest?: boolean;
    /** How the picture fills its box: `stretch` (default, distorts), `contain` (whole picture, centred) or `cover` (fills the box, crops). */
    fit?: 'stretch' | 'contain' | 'cover';
    /** Picture made by an image AI service; `adapter` and `path` are then set by the adapter. */
    ai?: AiImageOptions;
    /** QR code drawn instead of a picture; `adapter` and `path` then have no meaning. */
    qr?: QrOptions;
}

/** Content of a QR code; every text may contain `{{param.<key>}}` and `{{state:<id>}}`. */
export interface QrOptions {
    kind: 'text' | 'wifi';
    /** Text or link (`kind` `text`). */
    text?: string;
    /** Name of the network (`kind` `wifi`). */
    ssid?: string;
    /** Encryption as a router reports it (`WPA2`, `wpapsk`, `WPA3`, `WEP`, `open`); empty: WPA. */
    security?: string;
    /** Password, stored only as `{{param.<key>}}`, `{{state:<id>}}` or `{{state:{{param.<key>}}}}`. */
    password?: string;
    /** The network does not send its name. */
    hidden?: boolean;
}

/** Rule of an AI picture: the first rule whose words occur in the source value gives the prompt. */
export interface AiImageRule {
    /** Words separated by `|`, compared lower case as substrings; empty or missing: fallback rule. */
    words?: string;
    /** Prompt with the placeholders `{{value}}`, `{{state:<id>}}`, `{{param.<key>}}`, `{{colors}}`, `{{colorsRgb}}`. */
    prompt: string;
}

/** Settings of an AI picture. */
export interface AiImageOptions {
    /** State whose value is `{{value}}` and is checked against the rule words; only `use: 'val'`. */
    source?: StateBinding;
    /** 1 to 20 rules. */
    rules: AiImageRule[];
    /** Take a stored picture for a prompt seen before instead of a new motif (default false). */
    reuse?: boolean;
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
    | ChartElement
    | ImageElement
    | GroupElement;

/** Origin of a layout copied from the library and the texts the adapter itself has set in it. */
export interface LibraryMark {
    /** Template kind (`shoppingBring`). */
    kind: string;
    /** Language the texts were last set in. */
    lang: string;
    /** Text by place (`param.title`, `<element id>.text`, `.prefix`, `.fallback`, `.unit`). */
    texts: Record<string, string>;
    /** English text by place the layout had before another language, for the way back. */
    english?: Record<string, string>;
}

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
    /** Notes of an import (for example from VIS) for the editor; ignored by the compiler. */
    importNotes?: string[];
    /** Library template the layout was copied from; ignored by the compiler. */
    library?: LibraryMark;
}

export interface StateSnapshot {
    val: ioBrokerLikeValue;
    ts?: number;
    lc?: number;
}

export type ioBrokerLikeValue = string | number | boolean | null;

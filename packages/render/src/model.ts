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

export interface Threshold {
    op: '<' | '<=' | '>' | '>=' | '==' | '!=';
    value: number | string | boolean;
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
    locked?: boolean;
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

export type LayoutElement = TextElement | ValueElement | BoxElement | LineElement | CircleElement | PolygonElement;

export interface Layout {
    schema: 1;
    id?: string;
    name?: string;
    size?: { w: number; h: number } | 'tag';
    background?: string;
    params?: ParamDef[];
    elements: LayoutElement[];
}

export interface StateSnapshot {
    val: ioBrokerLikeValue;
    ts?: number;
    lc?: number;
}

export type ioBrokerLikeValue = string | number | boolean | null;

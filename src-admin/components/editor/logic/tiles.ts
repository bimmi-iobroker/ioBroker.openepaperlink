import type {
    BarElement,
    GroupElement,
    LayoutElement,
    LineElement,
    ParamDef,
    TextElement,
    TrendElement,
    ValueElement,
} from '../../../../packages/render/src/model';
import { CHAR_WIDTH_ESTIMATE } from './geometry';

/** Kinds of building block tiles. */
export type TileKind = 'header' | 'field1' | 'field2' | 'field4' | 'valueTrend' | 'level' | 'chart';

/** Tile catalogue in display order; `disabled` tiles are shown greyed out (not usable yet). */
export const TILE_CATALOG: readonly { kind: TileKind; disabled: boolean }[] = [
    { kind: 'header', disabled: false },
    { kind: 'field1', disabled: false },
    { kind: 'field2', disabled: false },
    { kind: 'field4', disabled: false },
    { kind: 'valueTrend', disabled: false },
    { kind: 'level', disabled: false },
    { kind: 'chart', disabled: true },
];

/** Inputs of a tile. */
export interface TileOptions {
    /** Label width in pixels. */
    width: number;
    /** Label height in pixels. */
    height: number;
    /** Font file for all texts (e.g. `Barlow-SemiBold.ttf` when it is on all APs, else `Signika-SB.ttf`). */
    font: string;
    /** Colour names of the label palette (e.g. `['white', 'black', 'red']`). */
    palette: readonly string[];
}

/** Text of the chart placeholder. */
export const CHART_PLACEHOLDER_TEXT = 'Chart (stage 5)';

const VALUE_SAMPLE_CHARS = 5;

const PADDING = 4;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

interface Colors {
    ink: string;
    paper: string;
    accent: string;
}

function colors(palette: readonly string[]): Colors {
    const names = palette.map(name => name.toLowerCase());
    return { ink: 'black', paper: 'white', accent: names.includes('red') ? 'red' : 'black' };
}

/**
 * Height of the header tile for a label height.
 *
 * @param height label height
 * @returns header height in pixels
 */
export function headerHeight(height: number): number {
    return clamp(Math.round(height * 0.2), 14, 40);
}

/**
 * Layout parameters a tile refers to (`{{param.<key>}}`), to be added to the layout.
 *
 * @param kind tile kind
 * @returns parameter definitions
 */
export function tileParams(kind: TileKind): ParamDef[] {
    return kind === 'header' ? [{ key: 'title', type: 'string', default: 'Title' }] : [];
}

/**
 * True for tiles that are only placeholders (chart until stage 5).
 *
 * @param element element
 * @returns disabled placeholder tile
 */
export function isDisabledTile(element: LayoutElement): boolean {
    return element.type === 'group' && TILE_CATALOG.some(entry => entry.disabled && entry.kind === element.tile);
}

function labelSize(cellHeight: number): number {
    return clamp(Math.round(cellHeight * 0.2), 10, 18);
}

function valueSize(cellWidth: number, cellHeight: number, label: number): number {
    const byHeight = cellHeight - label - 2 * PADDING;
    const byWidth = Math.floor((cellWidth - 2 * PADDING) / (CHAR_WIDTH_ESTIMATE * VALUE_SAMPLE_CHARS));
    return clamp(Math.min(byHeight, byWidth, 64), 8, 64);
}

function label(text: string, x: number, y: number, size: number, options: TileOptions, color: string): TextElement {
    return { type: 'text', x, y, text, font: options.font, size, color };
}

function value(
    x: number,
    y: number,
    size: number,
    options: TileOptions,
    color: string,
    align: 'left' | 'center' | 'right',
): ValueElement {
    return { type: 'value', x, y, font: options.font, size, color, align, source: { value: null }, fallback: '--' };
}

function field(
    x: number,
    y: number,
    w: number,
    h: number,
    caption: string,
    options: TileOptions,
    ink: string,
): LayoutElement[] {
    const small = labelSize(h);
    const big = valueSize(w, h, small);
    const free = h - small - 2 * PADDING - big;
    const valueTop = y + small + PADDING + Math.max(0, Math.floor(free / 2));
    return [
        label(caption, x + PADDING, y + Math.floor(PADDING / 2), small, options, ink),
        value(x + Math.floor(w / 2), valueTop, big, options, ink, 'center'),
    ];
}

function divider(x1: number, y1: number, x2: number, y2: number, color: string): LineElement {
    return { type: 'line', x1, y1, x2, y2, color, width: 1 };
}

function group(
    kind: TileKind,
    y: number,
    w: number,
    h: number,
    elements: LayoutElement[],
    name?: string,
): GroupElement {
    const result: GroupElement = { type: 'group', x: 0, y, w, h, tile: kind, elements };
    if (name) {
        result.name = name;
    }
    return result;
}

/**
 * Creates a building block tile in AP look as a group. The size follows the label (296x128, 384x168, 152x152,
 * 250x122, ...): the header spans the top, all other tiles fill the area below the header. Colours come from the
 * palette only (black, white, red if present). Bindings are placeholders (`{{param.title}}`, value sources
 * `{ value: null }`, trend source with an empty state id) that the user fills in afterwards.
 *
 * @param kind tile kind
 * @param options label size, font, palette
 * @returns tile as group element without ids
 */
export function createTile(kind: TileKind, options: TileOptions): GroupElement {
    const width = Math.max(16, Math.round(options.width));
    const height = Math.max(16, Math.round(options.height));
    const { ink, paper, accent } = colors(options.palette);
    const top = headerHeight(height);
    const bodyHeight = height - top;
    switch (kind) {
        case 'header': {
            const size = Math.max(8, top - PADDING);
            return group(kind, 0, width, top, [
                { type: 'box', x: 0, y: 0, w: width, h: top, fill: ink },
                label('{{param.title}}', PADDING, Math.floor((top - size) / 2), size, options, paper),
            ]);
        }
        case 'field1':
            return group(kind, top, width, bodyHeight, field(0, 0, width, bodyHeight, 'Label', options, ink));
        case 'field2': {
            const half = Math.floor(width / 2);
            return group(kind, top, width, bodyHeight, [
                ...field(0, 0, half, bodyHeight, 'Label 1', options, ink),
                divider(half, 0, half, bodyHeight - 1, ink),
                ...field(half + 1, 0, width - half - 1, bodyHeight, 'Label 2', options, ink),
            ]);
        }
        case 'field4': {
            const half = Math.floor(width / 2);
            const middle = Math.floor(bodyHeight / 2);
            const rightWidth = width - half - 1;
            const lowerHeight = bodyHeight - middle - 1;
            return group(kind, top, width, bodyHeight, [
                ...field(0, 0, half, middle, 'Label 1', options, ink),
                ...field(half + 1, 0, rightWidth, middle, 'Label 2', options, ink),
                ...field(0, middle + 1, half, lowerHeight, 'Label 3', options, ink),
                ...field(half + 1, middle + 1, rightWidth, lowerHeight, 'Label 4', options, ink),
                divider(half, 0, half, bodyHeight - 1, ink),
                divider(0, middle, width - 1, middle, ink),
            ]);
        }
        case 'valueTrend': {
            const small = labelSize(bodyHeight);
            const trendSize = clamp(Math.round((bodyHeight - small - 2 * PADDING) * 0.6), 8, 48);
            const valueWidth = width - trendSize - 3 * PADDING;
            const big = valueSize(valueWidth, bodyHeight, small);
            const valueTop = small + PADDING + Math.max(0, Math.floor((bodyHeight - small - 2 * PADDING - big) / 2));
            const trend: TrendElement = {
                type: 'trend',
                x: width - trendSize - PADDING,
                y: small + PADDING + Math.max(0, Math.floor((bodyHeight - small - PADDING - trendSize) / 2)),
                w: trendSize,
                h: trendSize,
                source: { state: '' },
                mode: 'previous',
                style: 'diamond',
                color: accent,
            };
            return group(kind, top, width, bodyHeight, [
                label('Label', PADDING, Math.floor(PADDING / 2), small, options, ink),
                value(PADDING + Math.floor(valueWidth / 2), valueTop, big, options, ink, 'center'),
                trend,
            ]);
        }
        case 'level': {
            const small = labelSize(bodyHeight);
            const barTop = small + PADDING + Math.floor(PADDING / 2);
            const barHeight = clamp(Math.round(bodyHeight * 0.35), 6, Math.max(6, bodyHeight - barTop - PADDING));
            const bar: BarElement = {
                type: 'bar',
                x: PADDING,
                y: barTop,
                w: width - 2 * PADDING,
                h: barHeight,
                source: { value: null },
                min: 0,
                max: 100,
                direction: 'right',
                fill: ink,
                background: paper,
                border: ink,
                borderWidth: 1,
            };
            return group(kind, top, width, barTop + barHeight + PADDING, [
                label('Label', PADDING, Math.floor(PADDING / 2), small, options, ink),
                bar,
            ]);
        }
        case 'chart': {
            const size = clamp(Math.round(bodyHeight * 0.12), 10, 16);
            return group(
                kind,
                top,
                width,
                bodyHeight,
                [
                    { type: 'box', x: 0, y: 0, w: width, h: bodyHeight, fill: paper, border: ink, borderWidth: 1 },
                    {
                        type: 'text',
                        x: Math.floor(width / 2),
                        y: Math.floor((bodyHeight - size) / 2),
                        text: CHART_PLACEHOLDER_TEXT,
                        font: options.font,
                        size,
                        color: ink,
                        align: 'center',
                    },
                ],
                CHART_PLACEHOLDER_TEXT,
            );
        }
    }
}

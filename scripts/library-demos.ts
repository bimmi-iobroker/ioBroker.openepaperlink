import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
    BarElement,
    BoxElement,
    Condition,
    LayoutElement,
    ParamDef,
    SymbolElement,
    TextElement,
    TrendElement,
    ValueElement,
    ValueFormat,
} from '../packages/render/src/model';
import { LIBRARY_FONT } from '../src/lib/ui/library-api';

/** Demo layouts of the library, designed for 296x128 and scaled to other sizes. */
export const DEMO_NAMES = {
    waterLevel: 'Water level',
    plantCare: 'Plant care',
    greeting: 'Greeting with reminder',
    quote: 'Quote of the day',
    doorsWindows: 'Doors and windows',
    deviceStatus: 'Device status',
    nowPlaying: 'Now playing',
} as const;

export type DemoKind = keyof typeof DEMO_NAMES;

export interface DemoBuilt {
    params: ParamDef[];
    elements: LayoutElement[];
    testValues: Record<string, string | number | boolean | null>;
}

const BASE = { w: 296, h: 128 };
const SYMBOL_FONT = 'oepl-mdi.ttf';
const SYMBOLS = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'fonts', 'mdi', 'symbols.json'), 'utf8'),
) as Record<string, number>;

class Scale {
    public readonly sx: number;
    public readonly sy: number;

    public constructor(public readonly size: { w: number; h: number }) {
        this.sx = size.w / BASE.w;
        this.sy = size.h / BASE.h;
    }

    public x(value: number): number {
        return Math.round(value * this.sx);
    }

    public y(value: number): number {
        return Math.round(value * this.sy);
    }

    public f(value: number): number {
        return Math.round(value * Math.min(this.sx, this.sy));
    }
}

function symbolCode(name: string): number {
    const code = SYMBOLS[name];
    if (code === undefined) {
        throw new Error(`symbol ${name} is not in the bundled subset`);
    }
    return code;
}

function header(s: Scale, height = 24): LayoutElement[] {
    const h = s.y(height);
    const box: BoxElement = { id: 'header-box', type: 'box', x: 0, y: 0, w: s.size.w, h, fill: 'black' };
    const title: TextElement = {
        id: 'title',
        type: 'text',
        x: Math.round(s.size.w / 2),
        y: s.y(2),
        text: '{{param.title}}',
        font: LIBRARY_FONT,
        size: s.f(18),
        color: 'white',
        align: 'center',
        maxWidth: s.size.w - s.x(8),
        ellipsis: true,
    };
    return [box, title];
}

function text(
    s: Scale,
    id: string,
    x: number,
    y: number,
    content: string,
    size: number,
    extra: Partial<TextElement> = {},
): TextElement {
    return {
        id,
        type: 'text',
        x: s.x(x),
        y: s.y(y),
        text: content,
        font: LIBRARY_FONT,
        size: s.f(size),
        color: 'black',
        ...extra,
    };
}

function value(
    s: Scale,
    id: string,
    x: number,
    y: number,
    param: string,
    size: number,
    format: ValueFormat,
    extra: Partial<ValueElement> = {},
): ValueElement {
    return {
        id,
        type: 'value',
        x: s.x(x),
        y: s.y(y),
        source: { state: `{{param.${param}}}` },
        format,
        fallback: '--',
        font: LIBRARY_FONT,
        size: s.f(size),
        color: 'black',
        ...extra,
    };
}

function symbol(s: Scale, id: string, x: number, y: number, name: string, size: number): SymbolElement {
    return {
        id,
        type: 'symbol',
        x: s.x(x),
        y: s.y(y),
        font: SYMBOL_FONT,
        symbol: name,
        code: symbolCode(name),
        size: s.f(size),
        color: 'black',
        align: 'center',
    };
}

function isTrue(param: string): Condition {
    return { source: { state: `{{param.${param}}}` }, op: '==', value: true };
}

function waterLevel(s: Scale): DemoBuilt {
    const trend: TrendElement = {
        id: 'trend',
        type: 'trend',
        x: s.x(10),
        y: s.y(42),
        w: s.f(36),
        h: s.f(36),
        source: { state: '{{param.value}}' },
        mode: 'previous',
        tolerance: 0.001,
        style: 'arrow',
        color: 'black',
    };
    const footer: BoxElement = {
        id: 'footer-box',
        type: 'box',
        x: 0,
        y: s.y(104),
        w: s.size.w,
        h: s.size.h - s.y(104),
        fill: 'black',
    };
    return {
        params: [
            { key: 'title', type: 'string', default: 'WATER LEVEL' },
            { key: 'value', type: 'state' },
            { key: 'unit', type: 'string', default: ' m' },
        ],
        elements: [
            ...header(s),
            trend,
            value(s, 'level', 286, 36, 'value', 46, { decimals: 3, unit: '{{param.unit}}' }, { align: 'right' }),
            footer,
            value(
                s,
                'updated',
                148,
                106,
                'value',
                16,
                { date: 'DD.MM.YYYY hh:mm' },
                {
                    align: 'center',
                    color: 'white',
                    prefix: 'Updated: ',
                    source: { state: '{{param.value}}', use: 'ts' },
                },
            ),
        ],
        testValues: { '{{param.value}}': 3.904 },
    };
}

function plantCare(s: Scale): DemoBuilt {
    const range = (id: string, y: number, label: string, min: string, max: string, unit: string): LayoutElement[] => [
        value(s, `${id}-min`, 10, y, min, 18, { decimals: 1, unit }, { prefix: label }),
        value(s, `${id}-max`, 118, y, max, 18, { decimals: 1, unit }, { prefix: 'to ' }),
    ];
    return {
        params: [
            { key: 'title', type: 'string', default: 'HYDROPONICS Lettuce' },
            { key: 'heading', type: 'string', default: 'Optimal values:' },
            { key: 'ecMin', type: 'state' },
            { key: 'ecMax', type: 'state' },
            { key: 'phMin', type: 'state' },
            { key: 'phMax', type: 'state' },
        ],
        elements: [
            ...header(s),
            text(s, 'heading', 10, 34, '{{param.heading}}', 18),
            ...range('ec', 60, 'EC: ', 'ecMin', 'ecMax', ' mS'),
            ...range('ph', 86, 'pH: ', 'phMin', 'phMax', ''),
            symbol(s, 'plant', 252, 40, 'sprout', 64),
        ],
        testValues: { '{{param.ecMin}}': 0.8, '{{param.ecMax}}': 1.8, '{{param.phMin}}': 5.8, '{{param.phMax}}': 6.8 },
    };
}

function greeting(s: Scale): DemoBuilt {
    return {
        params: [
            { key: 'title', type: 'string', default: 'Good morning!' },
            { key: 'message', type: 'string', default: 'A fresh cup of coffee chases every worry away.' },
            { key: 'reminder', type: 'state' },
            { key: 'reminderText', type: 'string', default: 'Last descaled: ' },
        ],
        elements: [
            text(s, 'title', 148, 6, '{{param.title}}', 26, { align: 'center', maxWidth: s.x(280), ellipsis: true }),
            symbol(s, 'icon', 28, 50, 'weather-sunny', 36),
            text(s, 'message', 56, 44, '{{param.message}}', 16, {
                maxWidth: s.x(232),
                wrap: true,
            }),
            {
                id: 'rule',
                type: 'line',
                x1: s.x(8),
                y1: s.y(104),
                x2: s.size.w - s.x(8),
                y2: s.y(104),
                color: 'black',
                width: 1,
            },
            value(
                s,
                'reminder',
                288,
                108,
                'reminder',
                14,
                { date: 'DD.MM.YYYY' },
                { align: 'right', prefix: '{{param.reminderText}}' },
            ),
        ],
        testValues: { '{{param.reminder}}': Date.UTC(2026, 0, 3, 8, 0) },
    };
}

function quote(s: Scale): DemoBuilt {
    const frame: BoxElement = {
        id: 'frame',
        type: 'box',
        x: s.x(6),
        y: s.y(6),
        w: s.size.w - 2 * s.x(6),
        h: s.size.h - 2 * s.y(6),
        border: 'black',
        borderWidth: 2,
    };
    return {
        params: [
            { key: 'title', type: 'string', default: 'Quote of the day' },
            { key: 'text', type: 'state' },
        ],
        elements: [
            frame,
            text(s, 'title', 148, 12, '{{param.title}}', 16, { align: 'center' }),
            value(
                s,
                'text',
                148,
                42,
                'text',
                18,
                {},
                { align: 'center', maxWidth: s.x(268), wrap: true, fallback: '' },
            ),
        ],
        testValues: { '{{param.text}}': 'Simplicity is the soul of efficiency.' },
    };
}

function doorsWindows(s: Scale): DemoBuilt {
    const params: ParamDef[] = [{ key: 'title', type: 'string', default: 'DOORS AND WINDOWS' }];
    const elements: LayoutElement[] = [...header(s)];
    const rows = [
        { n: 1, label: 'Front door', closed: 'door-closed', open: 'door-open' },
        { n: 2, label: 'Kitchen window', closed: 'window-closed', open: 'window-open' },
        { n: 3, label: 'Garage', closed: 'garage', open: 'garage-open' },
    ];
    for (const row of rows) {
        const y = 28 + (row.n - 1) * 33;
        const icon = symbol(s, `icon${row.n}`, 22, y, row.closed, 28);
        icon.variants = [{ when: isTrue(`open${row.n}`), symbol: row.open, code: symbolCode(row.open) }];
        const open = text(s, `open-text${row.n}`, 286, y + 6, 'OPEN', 18, { align: 'right' });
        open.visibleIf = isTrue(`open${row.n}`);
        elements.push(icon, text(s, `label${row.n}`, 46, y + 6, `{{param.label${row.n}}}`, 18), open);
        params.push(
            { key: `label${row.n}`, type: 'string', default: row.label },
            { key: `open${row.n}`, type: 'state' },
        );
    }
    return {
        params,
        elements,
        testValues: { '{{param.open1}}': false, '{{param.open2}}': true, '{{param.open3}}': false },
    };
}

function deviceStatus(s: Scale): DemoBuilt {
    const bar: BarElement = {
        id: 'progress',
        type: 'bar',
        x: s.x(10),
        y: s.y(70),
        w: s.size.w - 2 * s.x(10),
        h: s.y(18),
        source: { state: '{{param.progress}}' },
        min: 0,
        max: 100,
        direction: 'right',
        fill: 'black',
        background: 'white',
        border: 'black',
        borderWidth: 1,
    };
    return {
        params: [
            { key: 'title', type: 'string', default: 'WASHING MACHINE' },
            { key: 'status', type: 'state' },
            { key: 'progress', type: 'state' },
            { key: 'remaining', type: 'state' },
        ],
        elements: [
            ...header(s),
            symbol(s, 'icon', 28, 30, 'washing-machine', 34),
            value(s, 'status', 56, 36, 'status', 22, {}, { maxWidth: s.x(150), ellipsis: true }),
            value(s, 'percent', 286, 36, 'progress', 22, { decimals: 0, unit: ' %' }, { align: 'right' }),
            bar,
            value(s, 'remaining', 148, 96, 'remaining', 18, { decimals: 0, unit: ' min left' }, { align: 'center' }),
        ],
        testValues: { '{{param.status}}': 'Spinning', '{{param.progress}}': 72, '{{param.remaining}}': 14 },
    };
}

function nowPlaying(s: Scale): DemoBuilt {
    return {
        params: [
            { key: 'title', type: 'string', default: 'NOW PLAYING' },
            { key: 'artist', type: 'state' },
            { key: 'track', type: 'state' },
        ],
        elements: [
            ...header(s),
            text(s, 'artist-label', 10, 32, 'Artist', 14),
            value(s, 'artist', 10, 48, 'artist', 22, {}, { maxWidth: s.x(276), ellipsis: true, fallback: '' }),
            text(s, 'track-label', 10, 78, 'Title', 14),
            value(s, 'track', 10, 94, 'track', 22, {}, { maxWidth: s.x(276), ellipsis: true, fallback: '' }),
        ],
        testValues: { '{{param.artist}}': 'The Example Band', '{{param.track}}': 'Sunday Morning Song' },
    };
}

/**
 * Builds one demo layout in the given size.
 *
 * @param kind - demo kind
 * @param size - tag size
 * @param size.w - width in pixels
 * @param size.h - height in pixels
 */
export function buildDemo(kind: DemoKind, size: { w: number; h: number }): DemoBuilt {
    const s = new Scale(size);
    switch (kind) {
        case 'waterLevel':
            return waterLevel(s);
        case 'plantCare':
            return plantCare(s);
        case 'greeting':
            return greeting(s);
        case 'quote':
            return quote(s);
        case 'doorsWindows':
            return doorsWindows(s);
        case 'deviceStatus':
            return deviceStatus(s);
        case 'nowPlaying':
            return nowPlaying(s);
    }
}

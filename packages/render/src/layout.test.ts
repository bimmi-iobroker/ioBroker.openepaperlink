import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { collectStateIds, compileLayout, sizeReport, type CompileContext, type FirmwareElement } from './compiler';
import { evaluateCondition } from './conditions';
import type { Condition, Layout, LayoutElement, StateSnapshot } from './model';
import { renderFirmwareElements, renderLayout } from './render';
import { BW, BWR, RENDER_FIXTURES, signikaFont } from './support.test';

const FONT = 'Signika-SB.ttf';

function context(extra: Partial<CompileContext> = {}): CompileContext {
    return { width: 384, height: 168, palette: BWR, fonts: { [FONT]: signikaFont().metrics }, ...extra };
}

function states(values: Record<string, StateSnapshot['val']>): Record<string, StateSnapshot> {
    return Object.fromEntries(Object.entries(values).map(([id, val]) => [id, { val }]));
}

function compile(elements: LayoutElement[], extra: Partial<CompileContext> = {}): ReturnType<typeof compileLayout> {
    return compileLayout({ schema: 1, elements }, context(extra));
}

function parse(json: string): FirmwareElement[] {
    return JSON.parse(json) as FirmwareElement[];
}

const PROBE_JSON =
    '[{"box":[0,0,384,34,1]},{"text":[192,2,"LEVEL","Signika-SB.ttf",0,1,28]},' +
    '{"triangle":[12,84,46,50,80,84,1]},{"triangle":[12,84,80,84,46,118,1]},' +
    '{"triangle":[15,84,46,53,77,84,0]},{"triangle":[15,84,77,84,46,115,0]},' +
    '{"triangle":[46,62,31,80,61,80,1]},{"box":[41,80,10,24,1]},' +
    '{"text":[238,44,"3,904 m","Signika-SB.ttf",2,1,64]},{"box":[0,136,384,32,1]},' +
    '{"text":[192,139,"Stand: 29.11.2026 22:12 Uhr","Signika-SB.ttf",0,1,22]}]';

describe('Conditions', () => {
    const ctx = {
        states: { 'test.0.a': { val: 5, ts: 1000, lc: 900 }, 'test.0.flag': { val: true } },
        params: { mode: 'eco', limit: 3 },
    };

    it('compares states, parameters and fixed values like the thresholds', () => {
        expect(evaluateCondition({ source: { state: 'test.0.a' }, op: '>', value: 4 }, ctx)).to.equal(true);
        expect(evaluateCondition({ source: { state: 'test.0.a' }, op: '<=', value: 4 }, ctx)).to.equal(false);
        expect(evaluateCondition({ source: { state: 'test.0.a', use: 'lc' }, op: '==', value: 900 }, ctx)).to.equal(
            true,
        );
        expect(evaluateCondition({ source: { state: 'test.0.flag' }, op: '==', value: true }, ctx)).to.equal(true);
        expect(evaluateCondition({ source: { param: 'mode' }, op: '==', value: 'eco' }, ctx)).to.equal(true);
        expect(evaluateCondition({ source: { param: 'mode' }, op: '!=', value: 'eco' }, ctx)).to.equal(false);
        expect(evaluateCondition({ source: { value: '7' }, op: '>=', value: 7 }, ctx)).to.equal(true);
    });

    it('combines with all and any', () => {
        const high: Condition = { source: { state: 'test.0.a' }, op: '>', value: 4 };
        const low: Condition = { source: { state: 'test.0.a' }, op: '<', value: 4 };
        expect(evaluateCondition({ all: [high, { source: { param: 'limit' }, op: '==', value: 3 }] }, ctx)).to.equal(
            true,
        );
        expect(evaluateCondition({ all: [high, low] }, ctx)).to.equal(false);
        expect(evaluateCondition({ any: [low, { all: [high] }] }, ctx)).to.equal(true);
        expect(evaluateCondition({ any: [] }, ctx)).to.equal(false);
        expect(evaluateCondition({ all: [] }, ctx)).to.equal(true);
    });

    it('hides elements by visibleIf before the traffic light and compiling', () => {
        const result = compile(
            [
                {
                    id: 'alarm',
                    type: 'text',
                    x: 0,
                    y: 0,
                    text: 'x',
                    font: 'Missing.ttf',
                    size: 20,
                    visibleIf: { source: { state: 'test.0.alarm' }, op: '==', value: true },
                },
                { id: 'base', type: 'box', x: 0, y: 0, w: 10, h: 10, fill: 'black' },
            ],
            { states: states({ 'test.0.alarm': false }) },
        );
        expect(result.ok).to.equal(true);
        expect(result.level).to.equal('green');
        expect(parse(result.json)).to.deep.equal([{ box: [0, 0, 10, 10, 1] }]);
        expect(result.reports[0]).to.deep.equal({
            id: 'alarm',
            type: 'text',
            level: 'green',
            reasons: ['hidden by visibleIf'],
        });
        const shown = compile(
            [
                {
                    type: 'text',
                    x: 0,
                    y: 0,
                    text: 'x',
                    font: FONT,
                    size: 20,
                    visibleIf: { source: { state: 'test.0.alarm' }, op: '==', value: true },
                },
            ],
            { states: states({ 'test.0.alarm': true }) },
        );
        expect(parse(shown.json)).to.have.length(1);
    });

    it('overrides colour, fill and border by colorIf, first matching rule per property', () => {
        const hot: Condition = { source: { state: 'test.0.t' }, op: '>', value: 30 };
        const warm: Condition = { source: { state: 'test.0.t' }, op: '>', value: 20 };
        const result = compile(
            [
                {
                    type: 'box',
                    x: 0,
                    y: 0,
                    w: 10,
                    h: 10,
                    fill: 'white',
                    border: 'black',
                    colorIf: [
                        { prop: 'fill', when: warm, color: 'red' },
                        { prop: 'fill', when: hot, color: 'black' },
                        { prop: 'border', when: hot, color: 'white' },
                    ],
                },
                {
                    type: 'value',
                    x: 20,
                    y: 0,
                    font: FONT,
                    size: 20,
                    source: { state: 'test.0.t' },
                    thresholds: [{ op: '>', value: 0, color: 'black' }],
                    colorIf: [{ prop: 'color', when: warm, color: 'red' }],
                },
                {
                    type: 'line',
                    x1: 0,
                    y1: 20,
                    x2: 10,
                    y2: 20,
                    colorIf: [{ prop: 'color', when: hot, color: 'red' }],
                },
            ],
            { states: states({ 'test.0.t': 25 }) },
        );
        const items = parse(result.json);
        expect(items[0]).to.deep.equal({ box: [0, 0, 10, 10, 2, 1, 1] });
        expect(items[1].text[4]).to.equal(2);
        expect(items[2]).to.deep.equal({ line: [0, 20, 10, 20, 1] });
    });
});

describe('Groups', () => {
    const group: LayoutElement = {
        id: 'tile',
        type: 'group',
        x: 100,
        y: 50,
        elements: [
            { id: 'frame', type: 'box', x: 0, y: 0, w: 40, h: 30, border: 'black' },
            { type: 'line', x1: 0, y1: 10, x2: 39, y2: 12, color: 'black' },
            {
                type: 'polygon',
                points: [
                    [0, 0],
                    [10, 0],
                    [5, 8],
                ],
                fill: 'black',
            },
            { type: 'circle', x: 20, y: 20, r: 4, fill: 'red' },
            { type: 'text', x: 2, y: 2, text: 'A', font: FONT, size: 16 },
            {
                id: 'inner',
                type: 'group',
                x: 5,
                y: 6,
                elements: [{ type: 'box', x: 1, y: 1, w: 2, h: 2, fill: 'black' }],
            },
        ],
    };

    it('adds the offset to all children, line end points, polygon points and circles included', () => {
        const items = parse(compile([group]).json);
        expect(items.slice(0, 4)).to.deep.equal([
            { line: [100, 50, 139, 50, 1] },
            { line: [139, 50, 139, 79, 1] },
            { line: [139, 79, 100, 79, 1] },
            { line: [100, 79, 100, 50, 1] },
        ]);
        expect(items[4]).to.deep.equal({ line: [100, 60, 139, 62, 1] });
        expect(items[5]).to.deep.equal({ triangle: [100, 50, 110, 50, 105, 58, 1] });
        expect(items[6]).to.deep.equal({ circle: [120, 70, 4, 2] });
        expect(items[7].text.slice(0, 3)).to.deep.equal([102, 52, 'A']);
        expect(items[8]).to.deep.equal({ box: [106, 57, 2, 2, 1] });
    });

    it('reports per top level element, as bad as the worst child, with recognisable child ids', () => {
        const bad: LayoutElement = {
            id: 'tile',
            type: 'group',
            x: 0,
            y: 0,
            elements: [
                { id: 'ok', type: 'box', x: 0, y: 0, w: 4, h: 4, fill: 'black' },
                { type: 'box', x: 0, y: 0, w: 4, h: 4, fill: '#808080' },
                { id: 'label', type: 'text', x: 0, y: 0, text: 'x', font: 'Missing.ttf', size: 20 },
            ],
        };
        const result = compile([bad, { id: 'free', type: 'box', x: 0, y: 0, w: 2, h: 2, fill: 'black' }]);
        expect(result.reports.map(r => [r.id, r.type, r.level])).to.deep.equal([
            ['tile', 'group', 'red'],
            ['free', 'box', 'green'],
        ]);
        expect(result.reports[0].reasons).to.include(
            'tile/box-2: colour #808080 is not in the tag palette (the AP dithers it)',
        );
        expect(result.reports[0].reasons).to.include('label: font Missing.ttf is missing on at least one AP');
        expect(result.path).to.equal('image');
        expect(result.pathReason).to.equal('red');
    });

    it('chains visibleIf of groups and children and applies colorIf of the group to all children', () => {
        const on: Condition = { source: { state: 'test.0.on' }, op: '==', value: true };
        const alarm: Condition = { source: { state: 'test.0.alarm' }, op: '==', value: true };
        const layout = (): LayoutElement[] => [
            {
                type: 'group',
                x: 0,
                y: 0,
                visibleIf: on,
                colorIf: [
                    { prop: 'fill', when: alarm, color: 'red' },
                    { prop: 'color', when: alarm, color: 'red' },
                ],
                elements: [
                    { type: 'box', x: 0, y: 0, w: 4, h: 4, fill: 'black' },
                    {
                        type: 'box',
                        x: 10,
                        y: 0,
                        w: 4,
                        h: 4,
                        fill: 'black',
                        colorIf: [{ prop: 'fill', when: alarm, color: 'white' }],
                    },
                    {
                        type: 'line',
                        x1: 0,
                        y1: 9,
                        x2: 9,
                        y2: 9,
                        visibleIf: { source: { state: 'test.0.alarm' }, op: '==', value: false },
                    },
                    { type: 'line', x1: 0, y1: 10, x2: 9, y2: 10 },
                ],
            },
        ];
        const values = (onValue: boolean): Partial<CompileContext> => ({
            states: states({ 'test.0.on': onValue, 'test.0.alarm': true }),
        });
        expect(parse(compile(layout(), values(true)).json)).to.deep.equal([
            { box: [0, 0, 4, 4, 2] },
            { box: [10, 0, 4, 4, 0] },
            { line: [0, 10, 9, 10, 2] },
        ]);
        const hidden = compile(layout(), values(false));
        expect(parse(hidden.json)).to.deep.equal([]);
        expect(hidden.reports[0].reasons).to.deep.equal(['hidden by visibleIf']);
    });

    it('collects the state ids of sources and conditions, also inside groups', () => {
        const when = (id: string): Condition => ({ source: { state: id }, op: '==', value: 1 });
        const layout: Layout = {
            schema: 1,
            elements: [
                { type: 'value', x: 0, y: 0, font: FONT, size: 20, source: { state: 'test.0.value' } },
                {
                    type: 'group',
                    x: 0,
                    y: 0,
                    visibleIf: { any: [when('test.0.group'), { all: [when('test.0.nested')] }] },
                    elements: [
                        {
                            type: 'trend',
                            x: 0,
                            y: 0,
                            w: 10,
                            h: 10,
                            source: { state: 'test.0.trend' },
                            mode: 'bool',
                            style: 'arrow',
                        },
                        { type: 'bar', x: 0, y: 0, w: 10, h: 4, source: { state: 'test.0.bar' }, min: 0, max: 1 },
                        {
                            type: 'symbol',
                            x: 0,
                            y: 0,
                            font: FONT,
                            symbol: 'a',
                            code: 0x41,
                            size: 20,
                            variants: [{ when: when('test.0.variant'), symbol: 'b', code: 0x42 }],
                        },
                        {
                            type: 'box',
                            x: 0,
                            y: 0,
                            w: 1,
                            h: 1,
                            colorIf: [{ prop: 'fill', when: when('test.0.color'), color: 'red' }],
                        },
                    ],
                },
            ],
        };
        expect(collectStateIds(layout).sort()).to.deep.equal(
            [
                'test.0.value',
                'test.0.group',
                'test.0.nested',
                'test.0.trend',
                'test.0.bar',
                'test.0.variant',
                'test.0.color',
            ].sort(),
        );
    });
});

describe('Symbols', () => {
    it('compiles to a text element with the symbol font and the variant chosen by condition', () => {
        const symbol: LayoutElement = {
            id: 'sym',
            type: 'symbol',
            x: 10,
            y: 20,
            font: FONT,
            symbol: 'letter-a',
            code: 0x41,
            size: 30,
            color: 'red',
            align: 'center',
            variants: [{ when: { source: { state: 'test.0.v' }, op: '>', value: 5 }, symbol: 'letter-b', code: 0x42 }],
        };
        expect(parse(compile([symbol]).json)).to.deep.equal([{ text: [10, 20, 'A', FONT, 2, 1, 30] }]);
        const variant = compile([symbol], { states: states({ 'test.0.v': 6 }) });
        expect(parse(variant.json)[0].text[2]).to.equal('B');
        expect(variant.level).to.equal('green');
    });

    it('goes red for code points outside the basic plane', () => {
        const result = compile([{ type: 'symbol', x: 0, y: 0, font: FONT, symbol: 'x', code: 0x1f600, size: 20 }]);
        expect(result.level).to.equal('red');
        expect(parse(result.json)).to.deep.equal([]);
    });

    it('draws known arrow and trend names as shapes when the symbol font is missing on an AP', () => {
        const arrow = compile([
            { type: 'symbol', x: 12, y: 50, font: 'mdi.ttf', symbol: 'arrow-up', code: 0xf05d, size: 68 },
        ]);
        expect(arrow.level).to.equal('green');
        expect(parse(arrow.json)).to.deep.equal([
            { triangle: [46, 62, 31, 80, 61, 80, 1] },
            { box: [41, 80, 10, 24, 1] },
        ]);
        const caret = compile([
            { type: 'symbol', x: 0, y: 0, font: 'mdi.ttf', symbol: 'menu-down', code: 0xf035d, size: 24 },
        ]);
        expect(caret.level).to.equal('red');
        const caretBasic = compile([
            { type: 'symbol', x: 0, y: 0, font: 'mdi.ttf', symbol: 'menu-down', code: 0xf35d, size: 24 },
        ]);
        expect(caretBasic.level).to.equal('green');
        expect(parse(caretBasic.json)).to.deep.equal([{ triangle: [12, 13, 7, 8, 17, 8, 1] }]);
        const trending = compile([
            { type: 'symbol', x: 0, y: 0, font: 'mdi.ttf', symbol: 'trending-up', code: 0xf535, size: 40 },
        ]);
        const items = parse(trending.json);
        expect(items).to.have.length(3);
        expect(items.every(item => Array.isArray(item.triangle))).to.equal(true);
        const tip = items[0].triangle;
        expect(tip[0]).to.be.greaterThan(20);
        expect(tip[1]).to.be.lessThan(20);
    });

    it('goes red with a reason for other symbols when the font is missing', () => {
        const result = compile([
            { id: 'sun', type: 'symbol', x: 0, y: 0, font: 'weather.ttf', symbol: 'sunny', code: 0xf00d, size: 30 },
        ]);
        expect(result.level).to.equal('red');
        expect(result.reports[0].reasons.join(' ')).to.contain('symbol font missing');
    });
});

describe('Trend', () => {
    const trend = (extra: Partial<Extract<LayoutElement, { type: 'trend' }>> = {}): LayoutElement => ({
        id: 'trend',
        type: 'trend',
        x: 12,
        y: 50,
        w: 68,
        h: 68,
        source: { state: 'test.0.t' },
        mode: 'bool',
        style: 'diamond',
        color: 'black',
        background: 'white',
        ...extra,
    });
    const arrowOf = (value: StateSnapshot['val'], extra: Parameters<typeof trend>[0] = {}): FirmwareElement[] =>
        parse(compile([trend({ style: 'arrow', ...extra })], { states: states({ 'test.0.t': value }) }).json);

    it('draws the diamond of the probe with an upward arrow', () => {
        const items = parse(compile([trend()], { states: states({ 'test.0.t': true }) }).json);
        expect(items).to.deep.equal([
            { triangle: [12, 84, 46, 50, 80, 84, 1] },
            { triangle: [12, 84, 80, 84, 46, 118, 1] },
            { triangle: [15, 84, 46, 53, 77, 84, 0] },
            { triangle: [15, 84, 77, 84, 46, 115, 0] },
            { triangle: [46, 62, 31, 80, 61, 80, 1] },
            { box: [41, 80, 10, 24, 1] },
        ]);
    });

    it('mirrors the arrow for down and turns it right for steady', () => {
        expect(arrowOf(false)).to.deep.equal([
            { triangle: [46, 105, 31, 87, 61, 87, 1] },
            { box: [41, 64, 10, 24, 1] },
        ]);
        expect(arrowOf(null)).to.deep.equal([{ triangle: [67, 84, 49, 69, 49, 99, 1] }, { box: [26, 79, 24, 10, 1] }]);
        expect(arrowOf('true')).to.deep.equal(arrowOf(true));
    });

    it('scales the geometry to other boxes', () => {
        const items = arrowOf(true, { x: 0, y: 0, w: 34, h: 34 });
        expect(items).to.deep.equal([{ triangle: [17, 6, 9, 15, 25, 15, 1] }, { box: [14, 15, 6, 12, 1] }]);
    });

    it('compares with the previous value in mode previous and returns the value used', () => {
        const run = (
            value: number | string | null,
            previous?: Record<string, number>,
            tolerance?: number,
        ): ReturnType<typeof compileLayout> =>
            compile([trend({ style: 'arrow', mode: 'previous', tolerance })], {
                states: states({ 'test.0.t': value }),
                previous,
            });
        const up = run(3.904, { trend: 3.9 });
        expect(parse(up.json)).to.deep.equal(arrowOf(true));
        expect(up.trendValues).to.deep.equal({ trend: 3.904 });
        expect(parse(run(3.8, { trend: 3.9 }).json)).to.deep.equal(arrowOf(false));
        expect(parse(run(3.904, { trend: 3.9 }, 0.01).json)).to.deep.equal(arrowOf(null));
        expect(parse(run(3.9, { trend: 3.9 }).json)).to.deep.equal(arrowOf(null));
        expect(parse(run(3.904).json)).to.deep.equal(arrowOf(null));
        expect(run('4.5').trendValues).to.deep.equal({ trend: 4.5 });
        expect(run(null).trendValues).to.deep.equal({});
    });

    it('compiles the probe-like layout to the structure of the probe of stage 0 (11 elements, 424 bytes)', () => {
        const layout = JSON.parse(
            fs.readFileSync(path.join(RENDER_FIXTURES, 'probe-like-384x168.json'), 'utf8'),
        ) as Layout;
        const result = compileLayout(
            layout,
            context({ states: states({ 'test.0.rising': true, 'test.0.level': 3.904 }) }),
        );
        expect(result.ok).to.equal(true);
        expect(result.path).to.equal('json');
        expect(result.json).to.equal(PROBE_JSON);
        expect(result.elements).to.equal(11);
        expect(result.bytes).to.equal(424);
    });
});

describe('Bar', () => {
    const bar = (
        value: number | null,
        extra: Partial<Extract<LayoutElement, { type: 'bar' }>> = {},
    ): LayoutElement => ({
        type: 'bar',
        x: 10,
        y: 20,
        w: 104,
        h: 14,
        source: { value },
        min: 0,
        max: 100,
        fill: 'black',
        background: 'white',
        border: 'black',
        borderWidth: 2,
        ...extra,
    });

    it('fills from the start side given by the direction', () => {
        expect(parse(compile([bar(25)]).json)).to.deep.equal([
            { box: [10, 20, 104, 14, 0, 1, 2] },
            { box: [12, 22, 25, 10, 1] },
        ]);
        expect(parse(compile([bar(25, { direction: 'left' })]).json)[1]).to.deep.equal({ box: [87, 22, 25, 10, 1] });
        const vertical = { w: 14, h: 104 };
        expect(parse(compile([bar(50, { direction: 'up', ...vertical })]).json)[1]).to.deep.equal({
            box: [12, 72, 10, 50, 1],
        });
        expect(parse(compile([bar(50, { direction: 'down', ...vertical })]).json)[1]).to.deep.equal({
            box: [12, 22, 10, 50, 1],
        });
    });

    it('clamps values outside the range and leaves the bar empty without a value', () => {
        expect(parse(compile([bar(250)]).json)[1]).to.deep.equal({ box: [12, 22, 100, 10, 1] });
        expect(parse(compile([bar(-5)]).json)).to.have.length(1);
        expect(parse(compile([bar(null)]).json)).to.deep.equal([{ box: [10, 20, 104, 14, 0, 1, 2] }]);
        const fromState = compile([bar(0, { source: { state: 'test.0.missing' } })]);
        expect(parse(fromState.json)).to.have.length(1);
    });

    it('colours the fill by thresholds and draws a frame without background as lines', () => {
        const red = compile([bar(90, { thresholds: [{ op: '>', value: 80, color: 'red' }] })]);
        expect(parse(red.json)[1]).to.deep.equal({ box: [12, 22, 90, 10, 2] });
        const plain = parse(compile([bar(50, { background: undefined, borderWidth: 1 })]).json);
        expect(plain.slice(0, 4).every(item => Array.isArray(item.line))).to.equal(true);
        expect(plain[4]).to.deep.equal({ box: [11, 21, 51, 12, 1] });
        expect(compile([bar(5, { min: 10, max: 10 })]).level).to.equal('red');
    });
});

describe('Images', () => {
    const image = {
        width: 4,
        height: 2,
        rgb: new Uint8Array([
            0, 0, 0, 255, 255, 255, 220, 30, 30, 100, 100, 100, 200, 200, 200, 127, 127, 127, 129, 129, 129, 255, 0, 0,
        ]),
    };
    const element: LayoutElement = {
        id: 'photo',
        type: 'image',
        x: 2,
        y: 1,
        w: 8,
        h: 4,
        adapter: 'test.0',
        path: 'a.png',
    };

    it('goes red and draws the image in the image way, scaled and mapped by threshold and red rule', () => {
        const ctx = { ...context({ width: 12, height: 6, images: { 'test.0/a.png': image } }), renderFonts: {} };
        const result = renderLayout({ schema: 1, elements: [element] }, ctx);
        expect(result.compile.level).to.equal('red');
        expect(result.compile.pathReason).to.equal('red');
        expect(result.compile.reports[0].reasons).to.deep.equal(['image needs the image way']);
        expect(result.compile.json).to.equal('[]');
        expect(result.compile.draw).to.deep.equal([{ image: [2, 1, 8, 4, 'test.0/a.png', 128] }]);
        const row = (y: number): string => Array.from(result.raster.indices.subarray(y * 12, y * 12 + 12)).join('');
        expect(row(0)).to.equal('000000000000');
        expect(row(1)).to.equal('001100221100');
        expect(row(2)).to.equal('001100221100');
        expect(row(3)).to.equal('000011002200');
        expect(row(4)).to.equal('000011002200');
        expect(row(5)).to.equal('000000000000');
    });

    it('maps red pixels by brightness when the palette has no red', () => {
        const raster = renderFirmwareElements([{ image: [0, 0, 4, 2, 'k', 128] }], {
            width: 4,
            height: 2,
            palette: BW,
            renderFonts: {},
            images: { k: image },
        });
        expect(Array.from(raster.indices)).to.deep.equal([1, 0, 1, 1, 0, 1, 0, 1]);
    });

    it('uses the threshold of the element', () => {
        const raster = renderFirmwareElements([{ image: [0, 0, 4, 2, 'k', 220] }], {
            width: 4,
            height: 2,
            palette: BW,
            renderFonts: {},
            images: { k: image },
        });
        expect(Array.from(raster.indices.subarray(4))).to.deep.equal([1, 1, 1, 1]);
    });

    it('does not draw transparent pixels, so shapes behind the image stay visible', () => {
        const raster = renderFirmwareElements([{ box: [0, 0, 4, 2, 1] }, { image: [0, 0, 4, 2, 'k', 128] }], {
            width: 4,
            height: 2,
            palette: BW,
            renderFonts: {},
            images: { k: { ...image, alpha: new Uint8Array([255, 0, 255, 0, 255, 0, 255, 0]) } },
        });
        const plain = renderFirmwareElements([{ image: [0, 0, 4, 2, 'k', 128] }], {
            width: 4,
            height: 2,
            palette: BW,
            renderFonts: {},
            images: { k: image },
        });
        const black = raster.colors.findIndex(c => c[0] === 0 && c[1] === 0 && c[2] === 0);
        Array.from(raster.indices).forEach((value, index) => {
            expect(value).to.equal(index % 2 === 1 ? black : plain.indices[index]);
        });
    });

    it('maps yellow pixels to yellow after the red rule when the palette has yellow', () => {
        const bwry = { ...BWR, yellow: [255, 255, 0] as [number, number, number] };
        const colours = {
            width: 4,
            height: 1,
            rgb: new Uint8Array([255, 255, 0, 230, 200, 40, 255, 128, 0, 255, 255, 200]),
        };
        const raster = renderFirmwareElements([{ image: [0, 0, 4, 1, 'k', 128] }], {
            width: 4,
            height: 1,
            palette: bwry,
            renderFonts: {},
            images: { k: colours },
        });
        const name = (index: number): string => Object.keys(bwry)[index];
        expect(Array.from(raster.indices).map(name)).to.deep.equal(['yellow', 'yellow', 'red', 'white']);
        const withoutYellow = renderFirmwareElements([{ image: [0, 0, 4, 1, 'k', 128] }], {
            width: 4,
            height: 1,
            palette: BWR,
            renderFonts: {},
            images: { k: colours },
        });
        expect(Array.from(withoutYellow.indices).map(index => Object.keys(BWR)[index])).to.deep.equal([
            'white',
            'white',
            'red',
            'white',
        ]);
    });

    it('passes the dither switch to the drawing list only when it is on', () => {
        const ctx = { ...context({ width: 12, height: 6, images: { 'test.0/a.png': image } }), renderFonts: {} };
        const on = renderLayout({ schema: 1, elements: [{ ...element, dither: true }] }, ctx);
        expect(on.compile.draw).to.deep.equal([{ image: [2, 1, 8, 4, 'test.0/a.png', 128, 1] }]);
        const off = renderLayout({ schema: 1, elements: [{ ...element, dither: false }] }, ctx);
        expect(off.compile.draw).to.deep.equal([{ image: [2, 1, 8, 4, 'test.0/a.png', 128] }]);
    });

    it('passes nearest and fit to the drawing list', () => {
        const ctx = { ...context({ width: 12, height: 6, images: { 'test.0/a.png': image } }), renderFonts: {} };
        const nearest = renderLayout({ schema: 1, elements: [{ ...element, nearest: true }] }, ctx);
        expect(nearest.compile.draw).to.deep.equal([{ image: [2, 1, 8, 4, 'test.0/a.png', 128, 2] }]);
        const cover = renderLayout({ schema: 1, elements: [{ ...element, fit: 'cover' }] }, ctx);
        expect(cover.compile.draw).to.deep.equal([{ image: [2, 1, 8, 4, 'test.0/a.png', 128, 0, 'cover'] }]);
        const dithered = renderLayout({ schema: 1, elements: [{ ...element, dither: true, fit: 'contain' }] }, ctx);
        expect(dithered.compile.draw).to.deep.equal([{ image: [2, 1, 8, 4, 'test.0/a.png', 128, 1, 'contain'] }]);
    });

    it('takes the nearest palette colour per pixel without a dot pattern', () => {
        const bwry = { ...BWR, yellow: [255, 255, 0] as [number, number, number] };
        const orange = { width: 2, height: 1, rgb: new Uint8Array([250, 190, 20, 90, 90, 90]) };
        const raster = renderFirmwareElements([{ image: [0, 0, 2, 1, 'k', 128, 2] }], {
            width: 2,
            height: 1,
            palette: bwry,
            renderFonts: {},
            images: { k: orange },
        });
        expect(Array.from(raster.indices).map(index => Object.keys(bwry)[index])).to.deep.equal(['yellow', 'black']);
    });

    it('fits a picture into its box: contain keeps the proportions, cover fills and crops the middle', () => {
        const wide = { width: 4, height: 2, rgb: new Uint8Array(4 * 2 * 3) };
        for (let i = 0; i < 8; i++) {
            const dark = i % 4 === 1 || i % 4 === 2;
            wide.rgb.fill(dark ? 0 : 255, i * 3, i * 3 + 3);
        }
        const draw = (fit: string): string[][] => {
            const raster = renderFirmwareElements([{ image: [0, 0, 4, 4, 'k', 128, 0, fit] }], {
                width: 4,
                height: 4,
                palette: BW,
                renderFonts: {},
                images: { k: wide },
            });
            const names = Array.from(raster.indices).map(index => Object.keys(BW)[index]);
            return [0, 1, 2, 3].map(row => names.slice(row * 4, row * 4 + 4));
        };
        const contain = draw('contain');
        expect(contain[0]).to.deep.equal(['white', 'white', 'white', 'white']);
        expect(contain[1]).to.deep.equal(['white', 'black', 'black', 'white']);
        expect(contain[3]).to.deep.equal(['white', 'white', 'white', 'white']);
        const cover = draw('cover');
        expect(cover.every(row => row.every(name => name === 'black'))).to.equal(true);
    });

    it('dithers a grey area into a mix of black and white and keeps flat palette colours', () => {
        const size = 16;
        const grey = { width: size, height: size, rgb: new Uint8Array(size * size * 3).fill(128) };
        const raster = renderFirmwareElements([{ image: [0, 0, size, size, 'k', 128, 1] }], {
            width: size,
            height: size,
            palette: BW,
            renderFonts: {},
            images: { k: grey },
        });
        const black = raster.colors.findIndex(c => c[0] === 0);
        const share = Array.from(raster.indices).filter(index => index === black).length / (size * size);
        expect(share).to.be.within(0.4, 0.6);
        const hard = renderFirmwareElements([{ image: [0, 0, size, size, 'k', 128] }], {
            width: size,
            height: size,
            palette: BW,
            renderFonts: {},
            images: { k: grey },
        });
        expect(new Set(hard.indices).size).to.equal(1);
        const red = { width: 4, height: 4, rgb: new Uint8Array(48).map((_, i) => (i % 3 === 0 ? 255 : 0)) };
        const flat = renderFirmwareElements([{ image: [0, 0, 4, 4, 'k', 128, 1] }], {
            width: 4,
            height: 4,
            palette: BWR,
            renderFonts: {},
            images: { k: red },
        });
        expect(new Set(flat.indices)).to.deep.equal(new Set([Object.keys(BWR).indexOf('red')]));
    });

    it('goes red with a reason and draws nothing when the image is missing', () => {
        const result = compile([element]);
        expect(result.reports[0].reasons).to.deep.equal(['image needs the image way', 'image test.0/a.png is missing']);
        expect(result.draw).to.deep.equal([]);
    });
});

describe('Way choice', () => {
    const text = (size: number, font = FONT): LayoutElement => ({
        id: 'small',
        type: 'text',
        x: 4,
        y: 4,
        text: 'Humidity 48 %',
        font,
        size,
    });
    const withVlw = context({ fonts: { [FONT]: signikaFont().metrics, 'tiny.vlw': 'vlw' } });

    it('keeps the JSON way at the threshold and goes the sharp image way below it', () => {
        const at = compile([text(14)]);
        expect([at.ok, at.path, at.pathReason]).to.deep.equal([true, 'json', 'json']);
        expect(at.reports[0].reasons).to.deep.equal([]);
        const below = compile([text(13)]);
        expect([below.ok, below.path, below.pathReason, below.level]).to.deep.equal([true, 'image', 'sharp', 'green']);
        expect(below.reports[0]).to.deep.equal({
            id: 'small',
            type: 'text',
            level: 'green',
            reasons: ['small text: sharper as image'],
        });
        expect(compile([text(20)], { sharpTextBelowPx: 21 }).pathReason).to.equal('sharp');
    });

    it('leaves out VLW texts, symbols, hidden texts, threshold 0 and preferJson', () => {
        expect(compileLayout({ schema: 1, elements: [text(10, 'tiny.vlw')] }, withVlw).pathReason).to.equal('json');
        expect(
            compile([{ type: 'symbol', x: 0, y: 0, font: FONT, symbol: 'a', code: 0x41, size: 10 }]).pathReason,
        ).to.equal('json');
        expect(compile([{ ...text(10), visibleIf: { source: { value: 1 }, op: '==', value: 2 } }]).pathReason).to.equal(
            'json',
        );
        expect(compile([text(10)], { sharpTextBelowPx: 0 }).pathReason).to.equal('json');
        const preferred = compileLayout({ schema: 1, preferJson: true, elements: [text(10)] }, context());
        expect([preferred.path, preferred.pathReason]).to.deep.equal(['json', 'json']);
        expect(preferred.reports[0].reasons).to.deep.equal([]);
    });

    it('applies the rule to values and children of groups', () => {
        const value = compile([{ type: 'value', x: 0, y: 0, font: FONT, size: 12, source: { value: 4 } }]);
        expect(value.pathReason).to.equal('sharp');
        const grouped = compile([{ id: 'g', type: 'group', x: 0, y: 0, elements: [text(12)] }]);
        expect(grouped.pathReason).to.equal('sharp');
        expect(grouped.reports[0].reasons).to.deep.equal(['small: small text: sharper as image']);
    });

    it('names forced, red and limits as reason, red before forced', () => {
        expect(compile([text(20)], { forceImage: true }).pathReason).to.equal('forced');
        expect(compile([text(20)], { forceImage: true }).ok).to.equal(true);
        expect(compile([text(20, 'Missing.ttf')], { forceImage: true }).pathReason).to.equal('red');
        expect(compile([text(10)], { limits: { maxElements: 0 } }).pathReason).to.equal('limits');
    });

    it('renders the image way with sharp text and the JSON way like the AP', () => {
        const font = signikaFont();
        const render = (extra: Partial<CompileContext>): ReturnType<typeof renderLayout> =>
            renderLayout(
                { schema: 1, elements: [text(11)] },
                { ...context({ width: 120, height: 24, ...extra }), renderFonts: { [FONT]: font } },
            );
        const sharp = render({});
        const json = render({ sharpTextBelowPx: 0 });
        expect(sharp.compile.path).to.equal('image');
        expect(json.compile.path).to.equal('json');
        expect(sharp.compile.json).to.equal(json.compile.json);
        const ap = renderFirmwareElements(json.compile.draw, {
            width: 120,
            height: 24,
            palette: BWR,
            renderFonts: { [FONT]: font },
        });
        expect(Array.from(json.raster.indices)).to.deep.equal(Array.from(ap.indices));
        expect(Array.from(sharp.raster.indices)).not.to.deep.equal(Array.from(json.raster.indices));
        const forced = render({ sharpTextBelowPx: 0, forceImage: true });
        expect(Array.from(forced.raster.indices)).to.deep.equal(Array.from(sharp.raster.indices));
    });

    it('reports bytes, elements, render time and the way', () => {
        const result = compile([text(13)]);
        const report = sizeReport(result);
        expect(report).to.deep.include({
            bytes: result.bytes,
            elements: 1,
            renderSeconds: 1.9,
            path: 'image',
            pathReason: 'sharp',
        });
        expect(report.summary).to.equal(`${result.bytes} bytes, 1 elements, about 1.9 s, way image (sharp)`);
    });
});

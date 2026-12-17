import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { firmwareColor, type Rgb } from './colors';
import {
    collectStateIds,
    compileLayout,
    elementText,
    sanitizeText,
    textLines,
    triangulate,
    type CompileContext,
} from './compiler';
import { formatDate, formatValue } from './format';
import type { Layout } from './model';
import { isTurnedLayout } from './setup';
import { readFontMetrics, textWidth } from './ttf';

const FONT = readFontMetrics(
    fs.readFileSync(path.join(__dirname, '..', '..', '..', 'fonts', 'barlow', 'Barlow-Regular.ttf')),
);
const BWR: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };
const BWY: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], yellow: [255, 255, 0] };
const BWRY: Record<string, Rgb> = { ...BWR, yellow: [255, 255, 0] };
const FOUR: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], orange: [255, 128, 0] };

function context(extra: Partial<CompileContext> = {}): CompileContext {
    return {
        width: 296,
        height: 128,
        palette: BWR,
        fonts: { 'Barlow-Regular.ttf': FONT, 'bahnschrift20.vlw': 'vlw' },
        ...extra,
    };
}

function parse(json: string): Record<string, unknown[]>[] {
    return JSON.parse(json) as Record<string, unknown[]>[];
}

describe('TrueType metrics like the AP', () => {
    it('matches widths computed independently with fontTools', () => {
        expect(textWidth(FONT, 'Hello 123', 24)).to.equal(88);
        expect(textWidth(FONT, 'Temperatur 21,5 °C', 20)).to.equal(160);
        expect(textWidth(FONT, 'ÄÖÜ äöü ß', 30)).to.equal(132);
        expect(textWidth(FONT, 'W', 100)).to.equal(87);
        expect(FONT.ascender).to.equal(1000);
    });
});

describe('Colour mapping', () => {
    it('sends fixed RGB constants, never palette indices', () => {
        expect(firmwareColor('black', BWR)).to.deep.equal({ value: 1, exact: true });
        expect(firmwareColor('red', BWR)).to.deep.equal({ value: 2, exact: true });
        expect(firmwareColor('yellow', BWY)).to.deep.equal({ value: 3, exact: true });
        expect(firmwareColor('#ffff00', BWRY)).to.deep.equal({ value: 3, exact: true });
        expect(firmwareColor('red', BWRY)).to.deep.equal({ value: 2, exact: true });
    });

    it('uses #rrggbb for palette colours without a constant and marks other colours as dithered', () => {
        expect(firmwareColor('orange', FOUR)).to.deep.equal({ value: '#ff8000', exact: true });
        expect(firmwareColor('#808080', BWR)).to.deep.equal({ value: '#808080', exact: false });
        expect(firmwareColor('yellow', BWR)?.exact).to.equal(false);
    });
});

describe('Layout compiler', () => {
    it('compiles the basic shapes and texts', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                { type: 'box', x: 0, y: 0, w: 296, h: 24, fill: 'black' },
                {
                    type: 'text',
                    x: 4,
                    y: 2,
                    text: '{{param.title}}',
                    font: 'Barlow-Regular.ttf',
                    size: 18,
                    color: 'white',
                },
                { type: 'line', x1: 0, y1: 30, x2: 295, y2: 30, color: 'red', width: 2 },
                { type: 'circle', x: 270, y: 80, r: 10, fill: 'red', border: 'black', borderWidth: 2 },
                {
                    type: 'polygon',
                    points: [
                        [10, 100],
                        [30, 100],
                        [20, 80],
                    ],
                    fill: 'black',
                },
            ],
            params: [{ key: 'title', default: 'Garden' }],
        };
        const result = compileLayout(layout, context());
        expect(result.ok).to.equal(true);
        expect(result.level).to.equal('green');
        expect(parse(result.json)).to.deep.equal([
            { box: [0, 0, 296, 24, 1] },
            { text: [4, 2, 'Garden', 'Barlow-Regular.ttf', 0, 0, 18] },
            { line: [0, 30, 295, 30, 2] },
            { line: [0, 31, 295, 31, 2] },
            { circle: [270, 80, 10, 2, 1, 2] },
            { triangle: [10, 100, 30, 100, 20, 80, 1] },
        ]);
        expect(result.renderEstimate).to.be.closeTo(1.5 + 0.4 + 5 * 0.0005, 0.01);
        expect(result.draw).to.deep.equal(parse(result.json));
        expect(JSON.stringify(result.draw)).to.equal(result.json);
    });

    it('formats values from states with unit, decimals and threshold colour', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'value',
                    x: 10,
                    y: 40,
                    font: 'Barlow-Regular.ttf',
                    size: 30,
                    source: { state: 'demo.0.level' },
                    format: { decimals: 3, decimalSeparator: ',', unit: ' m' },
                    thresholds: [{ op: '<=', value: 2.8, color: 'red' }],
                },
                {
                    type: 'value',
                    x: 10,
                    y: 80,
                    font: 'Barlow-Regular.ttf',
                    size: 14,
                    source: { state: 'demo.0.level', use: 'lc' },
                    format: { date: 'DD.MM.YYYY' },
                },
                {
                    type: 'value',
                    x: 10,
                    y: 100,
                    font: 'Barlow-Regular.ttf',
                    size: 14,
                    source: { state: 'demo.0.missing' },
                    fallback: 'n/a',
                },
            ],
        };
        expect(collectStateIds(layout)).to.deep.equal(['demo.0.level', 'demo.0.missing']);
        const lc = new Date(2026, 10, 29, 22, 12).getTime();
        const result = compileLayout(layout, context({ states: { 'demo.0.level': { val: 2.5, lc } } }));
        const items = parse(result.json);
        expect(items[0].text.slice(2, 5)).to.deep.equal(['2,500 m', 'Barlow-Regular.ttf', 2]);
        expect(items[1].text[2]).to.equal('29.11.2026');
        expect(items[2].text[2]).to.equal('n/a');
    });

    it('splits multi line text and shortens text that would wrap on the AP', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                { type: 'text', x: 0, y: 0, text: 'first\nsecond', font: 'Barlow-Regular.ttf', size: 20 },
                {
                    type: 'text',
                    x: 200,
                    y: 50,
                    text: 'A very long text that does not fit',
                    font: 'Barlow-Regular.ttf',
                    size: 20,
                },
            ],
        };
        const items = parse(compileLayout(layout, context()).json);
        expect(items[0].text.slice(0, 3)).to.deep.equal([0, 0, 'first']);
        expect(items[1].text.slice(0, 3)).to.deep.equal([0, 20, 'second']);
        const shortened = items[2].text[2] as string;
        expect(textWidth(FONT, shortened, 20)).to.be.at.most(96);
        expect(shortened.length).to.be.lessThan(34);
    });

    it('wraps text at word boundaries inside maxWidth when wrap is set, like HTML', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'text',
                    x: 148,
                    y: 10,
                    text: '\nCoffee in the  morning\nchases all worries away.',
                    font: 'Barlow-Regular.ttf',
                    size: 20,
                    align: 'center',
                    maxWidth: 160,
                    lineHeight: 24,
                    wrap: true,
                },
            ],
        };
        const items = parse(compileLayout(layout, context()).json);
        const lines = items.map(item => item.text[2] as string);
        expect(lines.join(' ')).to.equal('Coffee in the morning chases all worries away.');
        expect(lines.length).to.be.greaterThan(1);
        for (const line of lines) {
            expect(textWidth(FONT, line, 20)).to.be.at.most(160);
        }
        expect(items.map(item => item.text[1])).to.deep.equal(lines.map((_, index) => 10 + index * 24));
    });

    it('keeps number and unit of a wrapped "time since" text on one line', () => {
        const now = new Date(2026, 11, 20, 12).getTime();
        const layout = (since?: 'day'): Layout => ({
            schema: 1,
            elements: [
                {
                    type: 'value',
                    x: 60,
                    y: 10,
                    source: since ? { state: 'a.0.done' } : { value: 'il y a 3 jours' },
                    format: since ? { since } : undefined,
                    font: 'Barlow-Regular.ttf',
                    size: 20,
                    align: 'center',
                    maxWidth: 90,
                    wrap: true,
                },
            ],
        });
        const lines = (since?: 'day'): unknown[] =>
            parse(
                compileLayout(layout(since), {
                    ...context(),
                    states: { 'a.0.done': { val: now - 3 * 24 * 60 * 60_000 } },
                    now,
                    language: 'fr',
                }).json,
            ).map(item => item.text[2]);
        expect(lines('day')).to.deep.equal(['il y a', '3 jours']);
        expect(lines()).to.deep.equal(['il y a 3', 'jours']);
    });

    it('keeps at most maxLines lines and ends the last one with an ellipsis', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'text',
                    x: 0,
                    y: 10,
                    text: 'Coffee in the morning chases all worries away and keeps the day bright and warm.',
                    font: 'Barlow-Regular.ttf',
                    size: 20,
                    maxWidth: 160,
                    lineHeight: 24,
                    wrap: true,
                    maxLines: 2,
                },
            ],
        };
        const items = parse(compileLayout(layout, context()).json);
        expect(items).to.have.length(2);
        expect(items.map(item => item.text[1])).to.deep.equal([10, 34]);
        const last = items[1].text[2] as string;
        expect(last.endsWith('...')).to.equal(true);
        expect(textWidth(FONT, last, 20)).to.be.at.most(160);
    });

    it('applies maxLines to line feeds too and leaves shorter texts alone', () => {
        const element = {
            type: 'text' as const,
            x: 0,
            y: 0,
            text: 'one\ntwo\nthree',
            font: 'Barlow-Regular.ttf',
            size: 20,
            maxWidth: 160,
            maxLines: 2,
        };
        const items = parse(compileLayout({ schema: 1, elements: [element] }, context()).json);
        expect(items.map(item => item.text[2])).to.deep.equal(['one', 'two...']);
        const short = parse(compileLayout({ schema: 1, elements: [{ ...element, text: 'one' }] }, context()).json);
        expect(short.map(item => item.text[2])).to.deep.equal(['one']);
    });

    it('shortens a single word longer than maxWidth even with wrap', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'text',
                    x: 0,
                    y: 0,
                    text: 'Supercalifragilistic',
                    font: 'Barlow-Regular.ttf',
                    size: 30,
                    maxWidth: 80,
                    wrap: true,
                },
            ],
        };
        const items = parse(compileLayout(layout, context()).json);
        expect(items).to.have.length(1);
        expect(textWidth(FONT, items[0].text[2] as string, 30)).to.be.at.most(80);
    });

    it('inserts state values into text with {{state:id}} and collects the ids', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'text',
                    x: 0,
                    y: 0,
                    text: 'pH {{state:a.0.min}} to {{ state:a.0.max }} ({{state:a.0.none}})',
                    font: 'Barlow-Regular.ttf',
                    size: 20,
                },
            ],
        };
        const states = { 'a.0.min': { val: 5.5 }, 'a.0.max': { val: 'six' } };
        const items = parse(compileLayout(layout, context({ states })).json);
        expect(items[0].text[2]).to.equal('pH 5.5 to six ()');
        expect(collectStateIds(layout).sort()).to.deep.equal(['a.0.max', 'a.0.min', 'a.0.none']);
    });

    it('inserts state values into prefix, unit and fallback of a value and collects their ids', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'value',
                    x: 0,
                    y: 0,
                    source: { state: 'a.0.level' },
                    prefix: '{{state:a.0.name}}: ',
                    format: { decimals: 1, unit: ' {{state:a.0.unit}}' },
                    fallback: 'no {{state:a.0.name}}',
                    font: 'Barlow-Regular.ttf',
                    size: 20,
                },
            ],
        };
        const states = { 'a.0.level': { val: 3.25 }, 'a.0.name': { val: 'Tank' }, 'a.0.unit': { val: 'm' } };
        expect(parse(compileLayout(layout, context({ states })).json)[0].text[2]).to.equal('Tank: 3.3 m');
        const missing = { 'a.0.name': { val: 'Tank' } };
        expect(parse(compileLayout(layout, context({ states: missing })).json)[0].text[2]).to.equal('no Tank');
        expect(collectStateIds(layout).sort()).to.deep.equal(['a.0.level', 'a.0.name', 'a.0.unit']);
        expect(elementText(layout.elements[0] as never, states)).to.equal('Tank: 3.3 m');
    });

    it('splits a centred wrapped text into lines centred on x, the same lines the editor measures', () => {
        const element = {
            type: 'text' as const,
            x: 148,
            y: 10,
            text: 'Why did the scarecrow win an award? Because he was outstanding in his field',
            font: 'Barlow-Regular.ttf',
            size: 20,
            align: 'center' as const,
            wrap: true,
            maxWidth: 200,
            lineHeight: 22,
        };
        const lines = textLines(element, element.text, FONT, 296);
        expect(lines.length).to.be.greaterThan(1);
        lines.forEach((line, index) => {
            expect(line.y).to.equal(10 + index * 22);
            expect(line.width).to.equal(textWidth(FONT, line.text, 20));
            expect(line.width!).to.be.at.most(200);
            expect(line.start).to.equal(148 - Math.floor(line.width! / 2));
        });
        const items = parse(compileLayout({ schema: 1, elements: [element] }, context()).json);
        expect(items.map(item => item.text[2])).to.deep.equal(lines.map(line => line.text));
    });

    it('marks centred text and right aligned text with their AP alignment code', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                { type: 'text', x: 148, y: 0, text: 'mid', font: 'Barlow-Regular.ttf', size: 20, align: 'center' },
                { type: 'text', x: 290, y: 0, text: 'end', font: 'Barlow-Regular.ttf', size: 20, align: 'right' },
            ],
        };
        const items = parse(compileLayout(layout, context()).json);
        expect(items[0].text[5]).to.equal(1);
        expect(items[1].text[5]).to.equal(2);
    });

    it('goes red for missing fonts, text cut at the left and too long texts', () => {
        const missing = compileLayout(
            { schema: 1, elements: [{ type: 'text', x: 0, y: 0, text: 'x', font: 'Nope.ttf', size: 10 }] },
            context(),
        );
        expect(missing.ok).to.equal(false);
        expect(missing.path).to.equal('image');
        const left = compileLayout(
            {
                schema: 1,
                elements: [{ type: 'text', x: -3, y: 0, text: 'Wide text', font: 'Barlow-Regular.ttf', size: 30 }],
            },
            context(),
        );
        expect(left.level).to.equal('red');
        const long = compileLayout(
            {
                schema: 1,
                elements: [
                    {
                        type: 'text',
                        x: 0,
                        y: 0,
                        text: 'i'.repeat(300),
                        font: 'Barlow-Regular.ttf',
                        size: 1,
                        maxWidth: 5000,
                    },
                ],
            },
            context({ width: 5000 }),
        );
        expect(long.level).to.equal('red');
    });

    it('accepts VLW fonts as yellow without width rules', () => {
        const result = compileLayout(
            { schema: 1, elements: [{ type: 'text', x: 0, y: 0, text: 'Hi', font: 'bahnschrift20.vlw', size: 20 }] },
            context(),
        );
        expect(result.ok).to.equal(true);
        expect(result.level).to.equal('yellow');
        expect(parse(result.json)[0].text[3]).to.equal('bahnschrift20');
    });

    it('switches to the image way when a limit is exceeded', () => {
        const elements: Layout['elements'] = [];
        for (let i = 0; i < 1300; i++) {
            elements.push({ type: 'line', x1: 0, y1: i % 128, x2: 10, y2: i % 128 });
        }
        const result = compileLayout({ schema: 1, elements }, context());
        expect(result.ok).to.equal(false);
        expect(result.reasons.some(r => /elements, limit 1200/.test(r))).to.equal(true);
    });

    it('draws outlines without fill as lines and dashed lines as segments', () => {
        const result = compileLayout(
            {
                schema: 1,
                elements: [
                    { type: 'box', x: 0, y: 0, w: 10, h: 10, border: 'black' },
                    { type: 'line', x1: 0, y1: 20, x2: 9, y2: 20, dash: [3, 2] },
                ],
            },
            context(),
        );
        const items = parse(result.json);
        expect(items.slice(0, 4)).to.deep.equal([
            { line: [0, 0, 9, 0, 1] },
            { line: [9, 0, 9, 9, 1] },
            { line: [9, 9, 0, 9, 1] },
            { line: [0, 9, 0, 0, 1] },
        ]);
        expect(items.slice(4)).to.deep.equal([{ line: [0, 20, 2, 20, 1] }, { line: [5, 20, 7, 20, 1] }]);
    });

    it('fills ellipses as triangle fans', () => {
        const result = compileLayout(
            { schema: 1, elements: [{ type: 'circle', x: 50, y: 50, rx: 20, ry: 10, fill: 'black' }] },
            context(),
        );
        const items = parse(result.json);
        expect(items.length).to.be.greaterThan(15);
        expect(Object.keys(items[0])).to.deep.equal(['triangle']);
    });

    it('triangulates concave polygons', () => {
        const triangles = triangulate([
            [0, 0],
            [10, 0],
            [10, 10],
            [5, 5],
            [0, 10],
        ]);
        expect(triangles).to.have.length(3);
    });

    it('keeps only characters of the basic plane', () => {
        expect(sanitizeText('a\u{1F600}b\u0007c\nd')).to.equal('abc\nd');
    });

    it('formats numbers and dates', () => {
        expect(formatValue(3.9041, { decimals: 2, decimalSeparator: ',' })).to.equal('3,90');
        expect(formatValue(0.5, { factor: 100, decimals: 0, unit: ' %' })).to.equal('50 %');
        expect(formatDate(new Date(2026, 0, 2, 3, 4, 5), 'YYYY-MM-DD hh:mm:ss')).to.equal('2026-01-02 03:04:05');
        expect(
            formatValue(new Date(2026, 10, 29, 22, 12).getTime(), { date: 'DD.MM.YYYY hh:mm', unit: ' Uhr' }),
        ).to.equal('29.11.2026 22:12 Uhr');
    });
});

describe('layouts for a tag mounted turned by 90 degrees', () => {
    const layout: Layout = {
        schema: 1,
        size: { w: 128, h: 296 },
        elements: [{ type: 'box', x: 0, y: 0, w: 128, h: 296, fill: 'black' }],
    };

    it('are those with the swapped size of a tag that is not square', () => {
        expect(isTurnedLayout(layout, 296, 128)).to.equal(true);
        expect(isTurnedLayout(layout, 128, 296)).to.equal(false);
        expect(isTurnedLayout(layout, 296, 160)).to.equal(false);
        expect(isTurnedLayout({ size: { w: 200, h: 200 } }, 200, 200)).to.equal(false);
        expect(isTurnedLayout({ size: 'tag' }, 296, 128)).to.equal(false);
        expect(isTurnedLayout({}, 296, 128)).to.equal(false);
    });

    it('go the image way without red report, without the limits of the JSON way', () => {
        const many: Layout = {
            ...layout,
            elements: Array.from({ length: 1300 }, (_entry, i) => ({
                type: 'box',
                x: i % 100,
                y: 5,
                w: 2,
                h: 2,
                fill: 'black',
            })),
        };
        const turned = compileLayout(many, context({ width: 128, height: 296, turned: true }));
        expect([turned.path, turned.pathReason]).to.deep.equal(['image', 'turned']);
        expect(turned.reports.filter(report => report.level === 'red')).to.deep.equal([]);
        const upright = compileLayout(many, context({ width: 128, height: 296 }));
        expect(upright.pathReason).to.equal('limits');
    });
});

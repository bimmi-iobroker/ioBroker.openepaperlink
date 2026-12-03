import { expect } from 'chai';
import { describe, it } from 'mocha';
import type {
    BoxElement,
    ChartElement,
    CircleElement,
    GroupElement,
    LineElement,
    PolygonElement,
    SymbolElement,
    TextElement,
    ValueElement,
} from '../../../../packages/render/src/model';
import { metricsForEngine, type FontMetrics } from '../../../../packages/render/src/ttf';
import {
    elementBounds,
    fitElement,
    measureTextLines,
    moveElement,
    moveLinePoint,
    resizeElement,
    resizeRect,
    sampleValueText,
    unionRects,
} from './geometry';

const halfWidthFont: FontMetrics = {
    unitsPerEm: 1000,
    ascender: 800,
    glyphIndex: code => code,
    advance: () => 500,
    leftSideBearing: () => 0,
};

const fonts = { 'test.ttf': halfWidthFont };

const text = (extra: Partial<TextElement> = {}): TextElement => ({
    type: 'text',
    x: 10,
    y: 20,
    text: 'abcd',
    font: 'test.ttf',
    size: 20,
    ...extra,
});

const box: BoxElement = { type: 'box', x: 5, y: 6, w: 20, h: 10 };

describe('editor geometry: bounds', () => {
    it('measures text with the AP width rule and alignment', () => {
        expect(elementBounds(text(), { fonts })).to.deep.equal({ x: 10, y: 20, w: 40, h: 20 });
        expect(elementBounds(text({ text: 'a b' }), { fonts })).to.deep.equal({ x: 10, y: 20, w: 25, h: 20 });
        expect(elementBounds(text({ align: 'center' }), { fonts }).x).to.equal(-10);
        expect(elementBounds(text({ align: 'right' }), { fonts }).x).to.equal(-30);
    });

    it('measures a space by the text engine of the drawing AP', () => {
        const tinyttf = { 'test.ttf': metricsForEngine(halfWidthFont, 'tinyttf') };
        expect(elementBounds(text({ text: 'a b' }), { fonts: tinyttf }).w).to.equal(30);
        expect(elementBounds(text({ text: 'a b', align: 'center' }), { fonts: tinyttf }).x).to.equal(-5);
    });

    it('estimates text width without metrics', () => {
        expect(elementBounds(text())).to.deep.equal({ x: 10, y: 20, w: 44, h: 20 });
        expect(elementBounds(text({ font: 'missing.ttf' }), { fonts }).w).to.equal(44);
    });

    it('handles several lines, maximum width and parameters', () => {
        const lines = elementBounds(text({ text: 'ab\nabcdef', lineHeight: 24 }), { fonts });
        expect(lines).to.deep.equal({ x: 10, y: 20, w: 60, h: 44 });
        expect(elementBounds(text({ maxWidth: 30 }), { fonts }).w).to.equal(30);
        const param = text({ text: '{{param.title}}' });
        expect(elementBounds(param, { fonts, params: { title: 'xy' } }).w).to.equal(20);
        expect(elementBounds(text({ text: '' }), { fonts }).w).to.equal(1);
    });

    it('measures values from the fixed value, fallback or the caller', () => {
        const value: ValueElement = {
            type: 'value',
            x: 0,
            y: 0,
            font: 'test.ttf',
            size: 10,
            source: { state: 'test.0.temperature' },
            format: { unit: '°C', decimals: 1 },
        };
        expect(sampleValueText(value)).to.equal('--°C');
        expect(sampleValueText({ ...value, fallback: 'n/a' })).to.equal('n/a');
        expect(sampleValueText({ ...value, source: { value: 21.25 }, prefix: 'T ' })).to.equal('T 21.3°C');
        expect(elementBounds(value, { fonts, textOf: () => '12345' }).w).to.equal(25);
    });

    it('measures a symbol like one character', () => {
        const symbol: SymbolElement = {
            type: 'symbol',
            x: 50,
            y: 0,
            font: 'test.ttf',
            symbol: 'sun',
            code: 0xf00d,
            size: 32,
            align: 'center',
        };
        expect(elementBounds(symbol, { fonts })).to.deep.equal({ x: 42, y: 0, w: 16, h: 32 });
        expect(elementBounds(symbol).w).to.equal(18);
    });

    it('uses x, y, w, h for boxes, bars, trends and images', () => {
        expect(elementBounds(box)).to.deep.equal({ x: 5, y: 6, w: 20, h: 10 });
        expect(
            elementBounds({ type: 'image', x: 1, y: 2, w: 3, h: 4, adapter: 'test.0', path: 'a.png' }),
        ).to.deep.equal({ x: 1, y: 2, w: 3, h: 4 });
        const chart: ChartElement = {
            type: 'chart',
            x: 3,
            y: 4,
            w: 100,
            h: 40,
            series: [{ source: { state: 'a.0.b' } }],
            hours: 24,
            aggregate: 'average',
        };
        expect(elementBounds(chart)).to.deep.equal({ x: 3, y: 4, w: 100, h: 40 });
        expect(resizeElement(chart, 'se', 10, -5)).to.include({ x: 3, y: 4, w: 110, h: 35 });
    });

    it('builds line bounds from end points and width', () => {
        const line: LineElement = { type: 'line', x1: 10, y1: 5, x2: 0, y2: 5 };
        expect(elementBounds(line)).to.deep.equal({ x: 0, y: 5, w: 11, h: 1 });
        expect(elementBounds({ ...line, width: 3 })).to.deep.equal({ x: 0, y: 4, w: 11, h: 3 });
        expect(elementBounds({ type: 'line', x1: 4, y1: 0, x2: 4, y2: 9, width: 2 })).to.deep.equal({
            x: 4,
            y: 0,
            w: 2,
            h: 10,
        });
    });

    it('builds circle and ellipse bounds', () => {
        expect(elementBounds({ type: 'circle', x: 10, y: 10, r: 5 })).to.deep.equal({ x: 5, y: 5, w: 11, h: 11 });
        expect(elementBounds({ type: 'circle', x: 10, y: 10, rx: 6, ry: 2 })).to.deep.equal({
            x: 4,
            y: 8,
            w: 13,
            h: 5,
        });
    });

    it('builds polygon bounds from the points', () => {
        const polygon: PolygonElement = {
            type: 'polygon',
            points: [
                [2, 3],
                [12, 3],
                [7, 9],
            ],
        };
        expect(elementBounds(polygon)).to.deep.equal({ x: 2, y: 3, w: 11, h: 7 });
        expect(elementBounds({ type: 'polygon', points: [] })).to.deep.equal({ x: 0, y: 0, w: 0, h: 0 });
    });

    it('unites the children of a group plus its offset', () => {
        const group: GroupElement = {
            type: 'group',
            x: 100,
            y: 50,
            elements: [box, { type: 'circle', x: 0, y: 0, r: 2 }],
        };
        expect(elementBounds(group)).to.deep.equal({ x: 98, y: 48, w: 27, h: 18 });
        expect(elementBounds({ type: 'group', x: 3, y: 4, elements: [] })).to.deep.equal({ x: 3, y: 4, w: 0, h: 0 });
        expect(elementBounds({ ...group, elements: [], w: 10, h: 5 })).to.deep.equal({ x: 100, y: 50, w: 10, h: 5 });
        expect(unionRects([])).to.equal(undefined);
    });
});

describe('editor geometry: texts as the preview shows them', () => {
    const states = { 'a.0.joke': { val: 'Hallo Welt' } };

    it('measures {{state:id}} with the value of the preview, without values as "--"', () => {
        const joke = text({ text: '{{state:a.0.joke}}', x: 100, align: 'center' });
        expect(elementBounds(joke, { fonts })).to.deep.equal({ x: 90, y: 20, w: 20, h: 20 });
        expect(elementBounds(joke, { fonts, states })).to.deep.equal({ x: 53, y: 20, w: 95, h: 20 });
    });

    it('takes prefix, unit and fallback of a value with states', () => {
        const value: ValueElement = {
            type: 'value',
            x: 10,
            y: 20,
            font: 'test.ttf',
            size: 20,
            source: { state: 'a.0.level' },
            prefix: '{{state:a.0.name}} ',
            format: { unit: ' m' },
        };
        const measured = elementBounds(value, {
            fonts,
            states: { 'a.0.level': { val: 3 }, 'a.0.name': { val: 'ab' } },
        });
        expect(measured.w).to.equal(50);
    });

    it('wraps a centred text within the tag width and frames every line', () => {
        const long = text({ text: 'aaaa bbbb cccc dddd', x: 50, align: 'center', wrap: true });
        const lines = measureTextLines(long, { fonts, tagWidth: 100 });
        expect(lines.length).to.be.greaterThan(1);
        const bounds = elementBounds(long, { fonts, tagWidth: 100 });
        for (const line of lines) {
            expect(line.x).to.be.at.least(bounds.x);
            expect(line.x + line.w).to.be.at.most(bounds.x + bounds.w);
        }
        expect(bounds.x + Math.floor(bounds.w / 2)).to.equal(50);
        expect(bounds.h).to.equal(lines.length * 20);
    });

    it('measures a child of a group with the absolute origin for the tag width', () => {
        const long = text({ text: 'aaaa bbbb cccc dddd', x: 0, wrap: true });
        const atStart = measureTextLines(long, { fonts, tagWidth: 100 });
        const shifted = measureTextLines(long, { fonts, tagWidth: 100, originX: 40 });
        expect(shifted.length).to.be.greaterThan(atStart.length);
    });
});

describe('editor geometry: move', () => {
    it('moves all element kinds by whole pixels', () => {
        expect(moveElement(box, 2.4, -1.6)).to.include({ x: 7, y: 4 });
        expect(moveElement({ type: 'line', x1: 0, y1: 0, x2: 5, y2: 5 }, 1, 2)).to.include({
            x1: 1,
            y1: 2,
            x2: 6,
            y2: 7,
        });
        expect(
            moveElement(
                {
                    type: 'polygon',
                    points: [
                        [0, 0],
                        [4, 0],
                        [2, 3],
                    ],
                },
                1,
                1,
            ).points,
        ).to.deep.equal([
            [1, 1],
            [5, 1],
            [3, 4],
        ]);
        const group: GroupElement = { type: 'group', x: 10, y: 10, elements: [box] };
        const moved = moveElement(group, 5, 0);
        expect(moved).to.include({ x: 15, y: 10 });
        expect(moved.elements[0]).to.equal(box);
    });

    it('returns the same object for a zero move', () => {
        expect(moveElement(box, 0.2, -0.3)).to.equal(box);
    });

    it('moves one line end point', () => {
        const line: LineElement = { type: 'line', x1: 0, y1: 0, x2: 10, y2: 0 };
        expect(moveLinePoint(line, 2, 3, 4)).to.include({ x1: 0, y1: 0, x2: 13, y2: 4 });
        expect(moveLinePoint(line, 1, -1, 0)).to.include({ x1: -1, x2: 10 });
        expect(moveLinePoint(line, 1, 0, 0)).to.equal(line);
    });
});

describe('editor geometry: resize', () => {
    it('resizes rectangles at every handle with minimum size 1', () => {
        const rect = { x: 10, y: 10, w: 20, h: 10 };
        expect(resizeRect(rect, 'e', 5, 99)).to.deep.equal({ x: 10, y: 10, w: 25, h: 10 });
        expect(resizeRect(rect, 'w', 5, 0)).to.deep.equal({ x: 15, y: 10, w: 15, h: 10 });
        expect(resizeRect(rect, 'n', 0, -4)).to.deep.equal({ x: 10, y: 6, w: 20, h: 14 });
        expect(resizeRect(rect, 'se', 2, 3)).to.deep.equal({ x: 10, y: 10, w: 22, h: 13 });
        expect(resizeRect(rect, 'nw', 50, 50)).to.deep.equal({ x: 29, y: 19, w: 1, h: 1 });
        expect(resizeRect(rect, 'sw', -2.6, 1.4)).to.deep.equal({ x: 7, y: 10, w: 23, h: 11 });
    });

    it('resizes boxes and keeps the opposite edge', () => {
        expect(resizeElement(box, 'nw', -5, -6)).to.include({ x: 0, y: 0, w: 25, h: 16 });
        expect(resizeElement(box, 'e', -100, 0)).to.include({ x: 5, w: 1 });
        expect(resizeElement(box, 'e', 0, 0)).to.equal(box);
    });

    it('changes the text size with the height and keeps the fixed edge', () => {
        const bigger = resizeElement(text(), 'se', 0, 10, { fonts });
        expect(bigger).to.include({ size: 30, x: 10, y: 20 });
        const fromTop = resizeElement(text(), 'n', 0, -20, { fonts });
        expect(fromTop).to.include({ size: 40, y: 0 });
        const right = resizeElement(text({ align: 'right', x: 100 }), 'sw', 0, 20, { fonts });
        expect(right).to.include({ size: 40, x: 100 });
        const tiny = resizeElement(text(), 's', 0, -100, { fonts });
        expect(tiny).to.include({ size: 1 });
    });

    it('changes the text size with the width for side handles and scales maxWidth and lineHeight', () => {
        const wider = resizeElement(text({ maxWidth: 100, lineHeight: 22 }), 'e', 40, 0, { fonts });
        expect(wider).to.include({ size: 40, maxWidth: 200, lineHeight: 44, x: 10 });
        const fromLeft = resizeElement(text(), 'w', -40, 0, { fonts });
        expect(fromLeft).to.include({ size: 40, x: -30 });
        expect(elementBounds(fromLeft, { fonts }).x + elementBounds(fromLeft, { fonts }).w).to.equal(50);
    });

    it('resizes a symbol through its size', () => {
        const symbol: SymbolElement = {
            type: 'symbol',
            x: 0,
            y: 0,
            font: 'test.ttf',
            symbol: 'sun',
            code: 65,
            size: 20,
        };
        expect(resizeElement(symbol, 'se', 0, 20, { fonts })).to.include({ size: 40 });
    });

    it('moves line end points with the handles', () => {
        const line: LineElement = { type: 'line', x1: 0, y1: 0, x2: 10, y2: 10 };
        expect(resizeElement(line, 'se', 5, 5)).to.include({ x1: 0, y1: 0, x2: 15, y2: 15 });
        expect(resizeElement(line, 'nw', 2, 3)).to.include({ x1: 2, y1: 3, x2: 10, y2: 10 });
        const falling: LineElement = { type: 'line', x1: 0, y1: 10, x2: 10, y2: 0 };
        expect(resizeElement(falling, 'e', 4, 0)).to.include({ x1: 0, y1: 10, x2: 14, y2: 0 });
        expect(resizeElement(line, 'e', -50, 0)).to.include({ x1: 0, x2: 0 });
    });

    it('ignores the axis along which a line is flat', () => {
        const horizontal: LineElement = { type: 'line', x1: 0, y1: 5, x2: 10, y2: 5, width: 3 };
        expect(resizeElement(horizontal, 's', 0, 10)).to.equal(horizontal);
        expect(resizeElement(horizontal, 'se', 2, 10)).to.include({ x2: 12, y1: 5, y2: 5 });
    });

    it('scales polygon points', () => {
        const polygon: PolygonElement = {
            type: 'polygon',
            points: [
                [0, 0],
                [10, 0],
                [10, 10],
            ],
        };
        const result = resizeElement(polygon, 'se', 10, 0);
        expect(result.points).to.deep.equal([
            [0, 0],
            [20, 0],
            [20, 10],
        ]);
        const fromLeft = resizeElement(polygon, 'w', -10, 0);
        expect(fromLeft.points).to.deep.equal([
            [-10, 0],
            [10, 0],
            [10, 10],
        ]);
    });

    it('changes circle radius and ellipse axes', () => {
        const circle: CircleElement = { type: 'circle', x: 10, y: 10, r: 5 };
        expect(resizeElement(circle, 'se', 4, 4)).to.include({ r: 7, x: 12, y: 12 });
        expect(resizeElement(circle, 'n', 0, -4)).to.include({ r: 7, x: 10, y: 8 });
        expect(resizeElement(circle, 'w', 100, 0)).to.include({ r: 1 });
        const ellipse: CircleElement = { type: 'circle', x: 10, y: 10, rx: 6, ry: 3 };
        expect(resizeElement(ellipse, 'e', 4, 0)).to.include({ rx: 8, ry: 3, x: 12, y: 10 });
        expect(resizeElement(ellipse, 's', 0, 2)).to.include({ rx: 6, ry: 4, x: 10, y: 11 });
    });

    it('scales the children of a group', () => {
        const group: GroupElement = {
            type: 'group',
            x: 10,
            y: 10,
            w: 40,
            h: 20,
            elements: [
                { type: 'box', x: 0, y: 0, w: 40, h: 20 },
                { type: 'box', x: 20, y: 10, w: 20, h: 10 },
                text({ x: 0, y: 0, size: 10, text: 'ab' }),
            ],
        };
        const result = resizeElement(group, 'se', 40, 20, { fonts });
        expect(result).to.include({ x: 10, y: 10, w: 80, h: 40 });
        expect(result.elements[0]).to.include({ x: 0, y: 0, w: 80, h: 40 });
        expect(result.elements[1]).to.include({ x: 40, y: 20, w: 40, h: 20 });
        expect(result.elements[2]).to.include({ size: 20, x: 0, y: 0 });
        expect(elementBounds(result, { fonts })).to.deep.equal({ x: 10, y: 10, w: 80, h: 40 });
    });

    it('fits an element into a given rectangle', () => {
        expect(fitElement(box, elementBounds(box), { x: 0, y: 0, w: 3, h: 4 }, 'se')).to.include({
            x: 0,
            y: 0,
            w: 3,
            h: 4,
        });
    });

    it('measures wrapped text in lines and state placeholders as short values', () => {
        const wrapped = elementBounds(text({ text: 'aaaa bbbb cccc', maxWidth: 25, wrap: true, lineHeight: 12 }), {
            fonts,
        });
        const single = elementBounds(text({ text: 'aaaa bbbb cccc', maxWidth: 25 }), { fonts });
        expect(wrapped.h).to.be.greaterThan(single.h);
        expect(wrapped.w).to.be.at.most(25);
        const placeholder = elementBounds(
            { type: 'text', x: 0, y: 0, text: 'pH {{state:a.0.very.long.state.id}}', font: 'F', size: 10 },
            {},
        );
        expect(placeholder.w).to.equal(Math.ceil(0.55 * 10 * 'pH --'.length));
        const valued = elementBounds(
            { type: 'text', x: 0, y: 0, text: 'pH {{state:a.0.x}}', font: 'F', size: 10 },
            { states: { 'a.0.x': { val: 12.5 } } },
        );
        expect(valued.w).to.equal(Math.ceil(0.55 * 10 * 'pH 12.5'.length));
    });
});

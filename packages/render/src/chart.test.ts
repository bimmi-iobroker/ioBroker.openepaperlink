import { expect } from 'chai';
import { chartBucketMs, collectHistoryRequests } from './chart';
import { collectStateIds, compileLayout, type CompileContext, type FirmwareElement } from './compiler';
import type { ChartElement, ChartPoint, Layout, LayoutElement, StateSnapshot, TrendElement } from './model';
import { BWR, signikaFont } from './support.test';

const FONT = 'Signika-SB.ttf';
const HOUR = 3_600_000;

function context(extra: Partial<CompileContext> = {}): CompileContext {
    return { width: 296, height: 128, palette: BWR, fonts: { [FONT]: signikaFont().metrics }, ...extra };
}

function compile(elements: LayoutElement[], extra: Partial<CompileContext> = {}): ReturnType<typeof compileLayout> {
    return compileLayout({ schema: 1, elements }, context({ sharpTextBelowPx: 0, ...extra }));
}

function parse(json: string): FirmwareElement[] {
    return JSON.parse(json) as FirmwareElement[];
}

function chart(extra: Partial<ChartElement> = {}): ChartElement {
    return {
        type: 'chart',
        id: 'c',
        x: 10,
        y: 20,
        w: 4,
        h: 11,
        series: [{ source: { state: 's.a' } }],
        hours: 4,
        aggregate: 'average',
        min: 0,
        max: 10,
        ...extra,
    };
}

function points(...values: (number | null)[]): ChartPoint[] {
    return values.map((val, index) => ({ ts: index * HOUR + HOUR / 2, val }));
}

function lines(series: ChartPoint[][], extra: Partial<ChartElement> = {}): FirmwareElement[] {
    return parse(compile([chart(extra)], { series: { c: series }, now: 4 * HOUR }).json);
}

describe('Chart history requests', () => {
    const layout: Layout = {
        schema: 1,
        elements: [
            chart({
                id: 'day',
                w: 240,
                hours: 24,
                series: [{ source: { state: 's.a' } }, { source: { state: 's.b' } }],
            }),
            chart({ id: undefined, w: 100, hours: 1 }),
            {
                type: 'group',
                x: 0,
                y: 0,
                elements: [chart({ id: 'inner', w: 100, hours: 2, aggregate: 'last', instance: 'sql.0' })],
            },
            {
                type: 'trend',
                id: 'th',
                x: 0,
                y: 0,
                w: 10,
                h: 10,
                source: { state: 's.t' },
                mode: 'history',
                windowMin: 30,
                style: 'arrow',
            },
            {
                type: 'trend',
                id: 'tp',
                x: 0,
                y: 0,
                w: 10,
                h: 10,
                source: { state: 's.p' },
                mode: 'previous',
                style: 'arrow',
            },
            { type: 'value', x: 0, y: 0, font: FONT, size: 20, source: { state: 's.v' } },
        ],
    };

    it('lists charts and history trends with an id, also inside groups', () => {
        expect(collectHistoryRequests(layout)).to.deep.equal([
            { id: 'day', kind: 'chart', stateIds: ['s.a', 's.b'], hours: 24, aggregate: 'average', width: 240 },
            {
                id: 'inner',
                kind: 'chart',
                stateIds: ['s.a'],
                hours: 2,
                aggregate: 'last',
                width: 100,
                instance: 'sql.0',
            },
            { id: 'th', kind: 'trend', stateIds: ['s.t'], windowMin: 30 },
        ]);
    });

    it('uses 60 minutes as default window of a history trend', () => {
        const trend: TrendElement = {
            type: 'trend',
            id: 't',
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            source: { state: 'x' },
            mode: 'history',
            style: 'arrow',
            instance: 'history.0',
        };
        expect(collectHistoryRequests({ schema: 1, elements: [trend] })).to.deep.equal([
            { id: 't', kind: 'trend', stateIds: ['x'], windowMin: 60, instance: 'history.0' },
        ]);
    });

    it('gives the smallest bucket of all charts, 0 without a chart', () => {
        expect(chartBucketMs(layout)).to.equal(36_000);
        expect(chartBucketMs({ schema: 1, elements: [chart({ w: 240, hours: 24 })] })).to.equal(360_000);
        expect(chartBucketMs({ schema: 1, elements: [] })).to.equal(0);
    });

    it('keeps chart states out of the change trigger list, but not the source of a history trend', () => {
        expect(collectStateIds(layout).sort()).to.deep.equal(['s.p', 's.t', 's.v']);
    });
});

describe('Chart compiler', () => {
    it('draws a line chart as one firmware line per segment, one point per pixel column', () => {
        expect(lines([points(0, 10, 5, 5)])).to.deep.equal([
            { line: [10, 30, 11, 20, 1] },
            { line: [11, 20, 12, 25, 1] },
            { line: [12, 25, 13, 25, 1] },
        ]);
    });

    it('draws a step chart horizontally first, then vertically, and joins straight runs', () => {
        expect(lines([points(0, 10, 10, 5)], { series: [{ source: { state: 's.a' }, style: 'step' }] })).to.deep.equal([
            { line: [10, 30, 11, 30, 1] },
            { line: [11, 30, 11, 20, 1] },
            { line: [11, 20, 13, 20, 1] },
            { line: [13, 20, 13, 25, 1] },
        ]);
    });

    it('draws width n as n parallel lines and uses the series colour', () => {
        const result = lines([points(0, 10, 5, 5)], { series: [{ source: { state: 's.a' }, width: 2, color: 'red' }] });
        expect(result).to.have.length(6);
        expect(result.slice(0, 2)).to.deep.equal([{ line: [10, 30, 11, 20, 2] }, { line: [11, 30, 12, 20, 2] }]);
        expect(result.slice(4)).to.deep.equal([{ line: [12, 25, 13, 25, 2] }, { line: [12, 26, 13, 26, 2] }]);
    });

    it('breaks the line at gaps and draws a lone point as a dot', () => {
        expect(lines([points(0, null, 5, 5)])).to.deep.equal([
            { line: [10, 30, 10, 30, 1] },
            { line: [12, 25, 13, 25, 1] },
        ]);
    });

    it('draws several values of one column as a vertical span (min/max)', () => {
        const series: ChartPoint[] = [
            { ts: 1_000_000, val: 2 },
            { ts: 2_000_000, val: 8 },
            { ts: 1.5 * HOUR, val: 5 },
        ];
        expect(lines([series])).to.deep.equal([{ line: [10, 22, 10, 28, 1] }, { line: [10, 22, 11, 25, 1] }]);
    });

    it('never uses more points than pixel columns and drops points outside the time range', () => {
        const dense: ChartPoint[] = [];
        for (let ts = -HOUR; ts <= 5 * HOUR; ts += 60_000) {
            dense.push({ ts, val: (ts / 60_000) % 2 === 0 ? 0 : 10 });
        }
        const result = lines([dense]);
        expect(result.length).to.be.at.most(4 + 3);
        for (const item of result) {
            expect(item.line[0]).to.be.within(10, 13);
            expect(item.line[2]).to.be.within(10, 13);
        }
    });

    it('takes the axis from the data with a margin and writes min and max at the left', () => {
        const result = compile(
            [
                chart({
                    w: 4,
                    h: 23,
                    min: undefined,
                    max: undefined,
                    labels: { font: FONT, size: 10 },
                }),
            ],
            { series: { c: [points(10, 20, 15, 15)] }, now: 4 * HOUR },
        );
        const items = parse(result.json);
        expect(items.slice(0, 3)).to.deep.equal([
            { line: [10, 41, 11, 21, 1] },
            { line: [11, 21, 12, 31, 1] },
            { line: [12, 31, 13, 31, 1] },
        ]);
        expect(items.slice(3)).to.deep.equal([
            { text: [11, 20, '21', FONT, 1, 0, 10] },
            { text: [11, 33, '10', FONT, 1, 0, 10] },
        ]);
        expect(result.renderEstimate).to.equal(Math.round((1.5 + 2 * 0.4 + 3 * 0.0005) * 100) / 100);
        expect(result.reports[0].level).to.equal('green');
    });

    it('uses fixed axis bounds, decimals of the labels and clamps values outside', () => {
        const items = parse(
            compile([chart({ min: 0, max: 1, labels: { font: FONT, size: 10, decimals: 1, color: 'red' } })], {
                series: { c: [points(-5, 0.5, 5, 0.5)] },
                now: 4 * HOUR,
            }).json,
        );
        expect(items.slice(0, 3)).to.deep.equal([
            { line: [10, 30, 11, 25, 1] },
            { line: [11, 25, 12, 20, 1] },
            { line: [12, 20, 13, 25, 1] },
        ]);
        expect(items.slice(3).map(item => item.text[2])).to.deep.equal(['1.0', '0.0']);
        expect(items[3].text[4]).to.equal(2);
    });

    it('draws the grid below the lines and both series in their order', () => {
        const items = lines([points(0, 0, 0, 0), points(10, 10, 10, 10)], {
            grid: { lines: 1, color: 'red' },
            series: [{ source: { state: 's.a' } }, { source: { state: 's.b' }, color: 'red' }],
        });
        expect(items).to.deep.equal([
            { line: [10, 25, 13, 25, 2] },
            { line: [10, 30, 13, 30, 1] },
            { line: [10, 20, 13, 20, 2] },
        ]);
    });

    it('draws only the grid and "no data" without data, traffic light yellow', () => {
        const result = compile([chart({ x: 40, grid: { lines: 1 }, labels: { font: FONT, size: 10 } })], {
            series: { c: [[]] },
            now: 4 * HOUR,
        });
        expect(parse(result.json)).to.deep.equal([
            { line: [40, 25, 43, 25, 1] },
            { text: [42, 21, 'no data', FONT, 1, 1, 10] },
        ]);
        expect(result.reports[0].level).to.equal('yellow');
        expect(result.reports[0].reasons.join()).to.match(/no data/);
        const missing = compile([chart()], {});
        expect(missing.reports[0].level).to.equal('yellow');
        expect(missing.reports[0].reasons.join()).to.match(/no history data/);
        expect(missing.json).to.equal('[]');
    });

    it('marks a chart without id yellow', () => {
        const result = compile([chart({ id: undefined })], { series: { 'chart-1': [points(1, 2, 3, 4)] } });
        expect(result.reports[0].level).to.equal('yellow');
        expect(result.reports[0].reasons.join()).to.match(/no id/);
        expect(result.json).to.equal('[]');
    });

    it('marks invalid charts red', () => {
        expect(compile([chart({ series: [] })]).reports[0].level).to.equal('red');
        expect(compile([chart({ hours: 0 })]).reports[0].level).to.equal('red');
    });

    it('takes the newest point as end of the range when no time is given', () => {
        const shifted = points(0, 10, 5, 5).map(point => ({ ...point, ts: point.ts + 100 * HOUR }));
        expect(parse(compile([chart()], { series: { c: [shifted] } }).json)).to.have.length(3);
    });

    it('counts the lines in the size figures and goes the image way over the limits', () => {
        const values: number[] = [];
        for (let i = 0; i < 280; i++) {
            values.push(i % 2 === 0 ? 0 : 100);
        }
        const series = values.map((val, index) => ({ ts: index * 60_000 + 30_000, val }));
        const big = chart({ w: 280, h: 100, hours: 280 / 60, min: 0, max: 100 });
        const result = compile([big], { series: { c: [series] }, now: 280 * 60_000 });
        expect(result.elements).to.equal(279);
        expect(result.renderEstimate).to.equal(Math.round((1.5 + 279 * 0.0005) * 100) / 100);
        const wide = compile([{ ...big, series: [{ source: { state: 's.a' }, width: 3 }] }], {
            series: { c: [series] },
            now: 280 * 60_000,
            limits: { maxElements: 800 },
        });
        expect(wide.elements).to.equal(837);
        expect(wide.path).to.equal('image');
        expect(wide.pathReason).to.equal('limits');
    });
});

describe('Trend from the history', () => {
    function trendOf(
        value: number | null,
        history: Record<string, number | null> | undefined,
        extra: Partial<TrendElement> = {},
    ): ReturnType<typeof compileLayout> {
        const element: TrendElement = {
            type: 'trend',
            id: 'th',
            x: 0,
            y: 0,
            w: 34,
            h: 34,
            source: { state: 's.t' },
            mode: 'history',
            style: 'arrow',
            ...extra,
        };
        const states: Record<string, StateSnapshot> = { 's.t': { val: value } };
        return compile([element], { states, historyValues: history });
    }
    const up = [{ triangle: [17, 6, 9, 15, 25, 15, 1] }, { box: [14, 15, 6, 12, 1] }];

    it('compares the current value with the value before the window', () => {
        expect(parse(trendOf(5, { th: 4 }).json)).to.deep.equal(up);
        const down = parse(trendOf(3, { th: 4 }).json);
        const steady = parse(trendOf(4, { th: 4 }).json);
        expect(down).to.not.deep.equal(up);
        expect(steady).to.not.deep.equal(up);
        expect(steady).to.not.deep.equal(down);
        expect(parse(trendOf(4.05, { th: 4 }, { tolerance: 0.1 }).json)).to.deep.equal(steady);
        expect(parse(trendOf(4.2, { th: 4 }, { tolerance: 0.1 }).json)).to.deep.equal(up);
        expect(parse(trendOf(5, { th: null }).json)).to.deep.equal(steady);
        expect(parse(trendOf(5, undefined).json)).to.deep.equal(steady);
        expect(parse(trendOf(null, { th: 4 }).json)).to.deep.equal(steady);
        expect(trendOf(5, { th: 4 }).trendValues).to.deep.equal({});
        expect(trendOf(5, { th: 4 }).reports[0].level).to.equal('green');
    });

    it('marks a history trend without id yellow and shows it steady', () => {
        const result = trendOf(5, { 'trend-1': 4 }, { id: undefined });
        expect(result.reports[0].level).to.equal('yellow');
        expect(result.reports[0].reasons.join()).to.match(/no id/);
        expect(parse(result.json)).to.deep.equal(parse(trendOf(4, { th: 4 }).json));
    });
});

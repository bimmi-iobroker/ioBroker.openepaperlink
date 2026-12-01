import { expect } from 'chai';
import { describe, it } from 'mocha';
import type { Layout } from '../../../../packages/render/src/model';
import { chartDataFromAnswer, chartDataKey, fakeChartData, previewNow } from './chart-data';

const NOW = 1_700_000_000_000;

const layout = (): Layout => ({
    schema: 1,
    id: 'c',
    elements: [
        {
            type: 'chart',
            id: 'ch',
            x: 0,
            y: 0,
            w: 50,
            h: 20,
            series: [{ source: { state: 'a.0.t' } }, { source: { state: 'a.0.h' } }],
            hours: 6,
            aggregate: 'average',
        },
        {
            type: 'trend',
            id: 'tr',
            x: 0,
            y: 0,
            w: 8,
            h: 8,
            source: { state: 'a.0.t' },
            mode: 'history',
            windowMin: 30,
            style: 'arrow',
        },
        {
            type: 'trend',
            id: 'tp',
            x: 0,
            y: 0,
            w: 8,
            h: 8,
            source: { state: 'a.0.t' },
            mode: 'previous',
            style: 'arrow',
        },
    ],
});

describe('editor chart data', () => {
    it('keys the needed history data and is empty without charts', () => {
        expect(chartDataKey(layout())).to.contain('"ch"').and.contain('"tr"').and.not.contain('"tp"');
        expect(chartDataKey({ schema: 1, elements: [] })).to.equal('');
        const longer = layout();
        (longer.elements[0] as { hours: number }).hours = 12;
        expect(chartDataKey(longer)).to.not.equal(chartDataKey(layout()));
    });

    it('rounds the preview time to the minute', () => {
        expect(previewNow(NOW + 39_999)).to.equal(previewNow(NOW));
        expect(previewNow(NOW + 40_000)).to.equal(previewNow(NOW) + 60_000);
        expect(previewNow(NOW) % 60_000).to.equal(0);
    });

    it('makes up one wave per series inside the time range that ends at the test value', () => {
        const data = fakeChartData(layout(), { 'a.0.t': 21.5 }, NOW);
        expect(data.now).to.equal(NOW);
        const [temp, hum] = data.series.ch;
        expect(temp).to.have.length(50);
        expect(hum).to.have.length(50);
        expect(temp.every(point => point.ts > NOW - 6 * 3_600_000 && point.ts <= NOW)).to.equal(true);
        expect(temp[temp.length - 1].val).to.equal(21.5);
        expect(new Set(temp.map(point => point.val)).size).to.be.greaterThan(5);
        expect(hum.every(point => typeof point.val === 'number' && point.val > 10 && point.val < 40)).to.equal(true);
        expect(fakeChartData(layout(), { 'a.0.t': 21.5 }, NOW)).to.deep.equal(data);
    });

    it('gives a trend from the history an old value one step away, none without a number', () => {
        const value = fakeChartData(layout(), { 'a.0.t': 20 }, NOW).historyValues.tr;
        expect(value === 18 || value === 22).to.equal(true);
        expect(fakeChartData(layout(), { 'a.0.t': 'x' }, NOW).historyValues).to.deep.equal({ tr: null });
        expect(fakeChartData(layout(), {}, NOW).historyValues).to.not.have.property('tp');
    });

    it('reads the adapter answer defensively', () => {
        const data = chartDataFromAnswer(
            {
                ok: true,
                now: NOW,
                series: { ch: [[{ ts: 1, val: 2 }, { ts: 3, val: null }, { val: 4 }], 'x'] },
                historyValues: { tr: 5, tq: 'x' },
                errors: { ch: 'no instance' },
            },
            0,
        );
        expect(data).to.deep.equal({
            now: NOW,
            series: {
                ch: [
                    [
                        { ts: 1, val: 2 },
                        { ts: 3, val: null },
                    ],
                    [],
                ],
            },
            historyValues: { tr: 5, tq: null },
            errors: { ch: 'no instance' },
        });
        expect(chartDataFromAnswer({ ok: false, error: 'timeout' }, 7)).to.deep.equal({
            now: 7,
            series: {},
            historyValues: {},
            errors: { '': 'timeout' },
        });
    });
});

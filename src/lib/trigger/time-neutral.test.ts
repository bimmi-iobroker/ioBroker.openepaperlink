import { expect } from 'chai';
import { instantiate, type Layout } from '../../../packages/render/src/index';
import { buildTemplate } from '../library/catalog';
import { hasTimeValues, subscriptionIds, TIME_PLACEHOLDER, timeNeutralLayout } from './time-neutral';

const LAYOUT: Layout = {
    schema: 1,
    elements: [
        { type: 'value', x: 0, y: 0, font: 'f.ttf', size: 12, source: { state: 'a.0.temp' } },
        { type: 'value', x: 0, y: 20, font: 'f.ttf', size: 12, source: { state: 'a.0.temp', use: 'ts' } },
        {
            type: 'group',
            x: 0,
            y: 40,
            elements: [
                {
                    type: 'value',
                    x: 0,
                    y: 0,
                    font: 'f.ttf',
                    size: 12,
                    source: { state: 'a.0.stamp', use: 'lc' },
                    format: { date: 'hh:mm', unit: ' Uhr' },
                    thresholds: [{ op: '>', value: 1, color: 'red' }],
                },
            ],
        },
    ],
};

describe('time value rule (comparison key without time values)', () => {
    it('replaces value elements with ts, lc or a date format by a fixed text', () => {
        expect(hasTimeValues(LAYOUT)).to.equal(true);
        const neutral = timeNeutralLayout(LAYOUT);
        const [plain, stamp, group] = neutral.elements;
        expect(plain).to.deep.equal(LAYOUT.elements[0]);
        expect(stamp).to.include({ type: 'value' });
        expect((stamp as { source: unknown }).source).to.deep.equal({ value: TIME_PLACEHOLDER });
        const inner = (group as unknown as { elements: Record<string, unknown>[] }).elements[0];
        expect(inner.source).to.deep.equal({ value: TIME_PLACEHOLDER });
        expect(inner.format).to.deep.equal({ unit: ' Uhr' });
        expect(inner.thresholds).to.equal(undefined);
        expect((LAYOUT.elements[1] as { source: unknown }).source).to.deep.equal({ state: 'a.0.temp', use: 'ts' });
    });

    it('keeps the date of a state value with a date format and hides only its time parts', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'value',
                    x: 0,
                    y: 0,
                    font: 'f.ttf',
                    size: 12,
                    source: { state: 'a.0.day' },
                    format: { date: 'DD.MM.YYYY hh:mm:ss', unit: ' h' },
                },
                {
                    type: 'value',
                    x: 0,
                    y: 20,
                    font: 'f.ttf',
                    size: 12,
                    source: { state: 'a.0.day' },
                    format: { date: 'DD.MM.YY' },
                },
            ],
        };
        expect(hasTimeValues({ ...layout, elements: [layout.elements[1]] })).to.equal(false);
        const [withTime, dateOnly] = timeNeutralLayout(layout).elements as unknown as Record<string, unknown>[];
        expect(withTime.source).to.deep.equal({ state: 'a.0.day' });
        expect(withTime.format).to.deep.equal({ date: 'DD.MM.YYYY --:--:--', unit: ' h' });
        expect(dateOnly).to.deep.equal(layout.elements[1]);
    });

    it('library template "date": the neutral layout still shows the value, so a new date sends', () => {
        const built = buildTemplate('date', { w: 296, h: 128 });
        if (!built.available) {
            throw new Error('date 296x128 not available');
        }
        const template = built.layout;
        const layout = instantiate(template, { value: 'a.0.day' });
        const neutral = timeNeutralLayout(layout);
        expect(JSON.stringify(neutral)).to.equal(JSON.stringify(layout));
        expect(JSON.stringify(neutral)).to.contain('"state":"a.0.day"');
        expect(JSON.stringify(neutral)).not.to.contain(TIME_PLACEHOLDER);
    });

    it('takes a "time since" text as content, also from ts or with a time of day as fallback format', () => {
        const layout = {
            schema: 1,
            elements: [
                {
                    type: 'value',
                    x: 0,
                    y: 0,
                    font: 'f.ttf',
                    size: 20,
                    source: { state: 'a.0.stamp', use: 'ts' },
                    format: { since: 'auto', date: 'DD.MM. hh:mm' },
                },
            ],
        } as Layout;
        expect(hasTimeValues(layout)).to.equal(false);
        expect(timeNeutralLayout(layout)).to.equal(layout);
    });

    it('returns the same layout object when there are no time values', () => {
        const plain: Layout = { schema: 1, elements: [LAYOUT.elements[0]] };
        expect(hasTimeValues(plain)).to.equal(false);
        expect(timeNeutralLayout(plain)).to.equal(plain);
    });

    it('subscribes the states of the layout but not those used only in charts', () => {
        const layout = {
            schema: 1,
            elements: [
                ...LAYOUT.elements,
                { type: 'chart', x: 0, y: 0, w: 10, h: 10, series: [{ source: { state: 'a.0.history' } }] },
            ],
        } as unknown as Layout;
        const collect = (input: Layout): string[] => {
            const ids: string[] = [];
            const visit = (elements: unknown[]): void => {
                for (const element of elements as {
                    type: string;
                    source?: { state?: string };
                    series?: { source: { state: string } }[];
                    elements?: unknown[];
                }[]) {
                    if (element.source?.state) {
                        ids.push(element.source.state);
                    }
                    element.series?.forEach(series => ids.push(series.source.state));
                    if (element.elements) {
                        visit(element.elements);
                    }
                }
            };
            visit(input.elements);
            return [...new Set(ids)];
        };
        expect(subscriptionIds(layout, collect).sort()).to.deep.equal(['a.0.stamp', 'a.0.temp']);
    });

    it('subscribes only complete state ids, no patterns and no placeholders', () => {
        const ids = ['a.0.temp', 'a.0.*', '*', '{{param.x}}', 'a.0.{{param.dev}}.t', 'nodot', '', 'b.1.ok'];
        expect(subscriptionIds(LAYOUT, () => ids)).to.deep.equal(['a.0.temp', 'b.1.ok']);
    });
});

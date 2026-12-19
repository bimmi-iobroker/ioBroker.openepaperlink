import { expect } from 'chai';
import {
    DEFAULT_HOME_AFTER_MIN,
    MAX_PAGES,
    checkCondition,
    nameOfPage,
    pageButtons,
    pageCount,
    parsePages,
    triggerOfPage,
} from './pages-config';

const PAGES = {
    pages: [
        { name: 'Solar', layout: 'pv-board', trigger: { mode: 'interval', intervalMin: 30 } },
        {
            layout: 'waste',
            trigger: { mode: 'change' },
            when: { any: [{ source: { state: 'example.0.count' }, op: '>', value: 0 }] },
        },
    ],
    startName: 'Weather',
    plan: {
        mode: 'times',
        times: [
            { page: 1, at: '05:00' },
            { page: 2, at: '11:00', days: [1, 2, 3, 4, 5] },
            { page: 3, at: '17:00' },
        ],
    },
    buttons: { 1: 'next', 2: 'prev' },
    homeAfterMin: 5,
};

describe('pages of a tag (content.pages)', () => {
    it('reads an empty value as "no pages"', () => {
        for (const value of [undefined, null, '', '  ', JSON.stringify({ pages: [] })]) {
            const parsed = parsePages(value);
            expect(parsed.ok, String(value)).to.equal(true);
            expect(parsed.config).to.equal(undefined);
        }
        expect(pageCount(undefined)).to.equal(1);
    });

    it('accepts pages with plan, buttons, condition and the default return time', () => {
        const parsed = parsePages(JSON.stringify(PAGES));
        expect(parsed.ok, parsed.error).to.equal(true);
        expect(pageCount(parsed.config)).to.equal(3);
        expect(parsed.config?.homeAfterMin).to.equal(5);
        expect(parsed.config?.buttons).to.deep.equal({ 1: 'next', 2: 'prev' });
        expect(parsePages({ pages: [{ layout: 'a' }] }).config?.homeAfterMin).to.equal(DEFAULT_HOME_AFTER_MIN);
        expect(pageButtons(parsed.config)).to.deep.equal([1, 2]);
    });

    it('refuses unknown keys and the reserved notice when written, but leaves them out of a stored value', () => {
        const withNotice = { ...PAGES, notice: { layout: 'x' } };
        expect(parsePages(withNotice).error).to.match(/notice is reserved/);
        expect(parsePages({ ...PAGES, colour: 1 }).error).to.match(/unknown key colour/);
        const lenient = parsePages(withNotice, false);
        expect(lenient.ok).to.equal(true);
        expect(lenient.ignored).to.deep.equal(['notice']);
        expect(pageCount(lenient.config)).to.equal(3);
        const pageKey = parsePages({ pages: [{ layout: 'a', extra: 1 }] }, false);
        expect(pageKey.ignored).to.deep.equal(['pages[0].extra']);
        const later = {
            pages: [
                {
                    layout: 'a',
                    trigger: { mode: 'interval', intervalMin: 10, jitter: 2 },
                    when: { any: [{ source: { state: 'a.0.b' }, op: '==', value: 1, hold: 5 }] },
                },
            ],
        };
        expect(parsePages(later).error).to.match(/unknown trigger key/);
        const read = parsePages(later, false);
        expect(read.ok, read.error).to.equal(true);
        expect(read.ignored).to.deep.equal(['pages[0].trigger.jitter', 'pages[0].when.any[0].hold']);
        expect(read.config?.pages[0].trigger).to.deep.include({ mode: 'interval', intervalMin: 10 });
    });

    it('refuses quiet time and daily limit in the trigger of a page', () => {
        for (const trigger of [
            { mode: 'interval', intervalMin: 10, quiet: { from: '22:00', to: '05:00' } },
            { mode: 'change', maxPerDay: 5 },
        ]) {
            expect(parsePages({ pages: [{ layout: 'a', trigger }] }).error).to.match(/whole tag/);
        }
        expect(parsePages({ pages: [{ layout: 'a', trigger: { mode: 'interval' } }] }).error).to.match(/intervalMin/);
    });

    it('checks numbers and limits', () => {
        const many = { pages: Array.from({ length: MAX_PAGES }, () => ({ layout: 'a' })) };
        expect(parsePages(many).error).to.match(/up to 7 pages/);
        expect(parsePages({ pages: [{ layout: 'Bad Id' }] }).error).to.match(/layout id/);
        expect(parsePages({ pages: [{ layout: 'a' }], buttons: { 1: 3 } }).error).to.match(/page number from 1 to 2/);
        expect(parsePages({ pages: [{ layout: 'a' }], buttons: { 11: 'next' } }).error).to.match(/button number/);
        expect(parsePages({ pages: [{ layout: 'a' }], buttons: { 1: 'up' } }).error).to.match(/page number/);
        expect(parsePages({ pages: [{ layout: 'a' }], homeAfterMin: 1441 }).error).to.match(/homeAfterMin/);
        expect(parsePages({ pages: [{ layout: 'a' }], plan: { mode: 'cycle', minutes: [10] } }).error).to.match(
            /list of 2/,
        );
        expect(parsePages({ pages: [{ layout: 'a' }], plan: { mode: 'cycle', minutes: [0, 0] } }).error).to.match(
            /more than 0/,
        );
        expect(
            parsePages({ pages: [{ layout: 'a' }], plan: { mode: 'times', times: [{ page: 3, at: '05:00' }] } }).error,
        ).to.match(/page number from 1 to 2/);
        expect(
            parsePages({ pages: [{ layout: 'a' }], plan: { mode: 'times', times: [{ page: 1, at: '5:00' }] } }).error,
        ).to.match(/HH:MM/);
        expect(
            parsePages({
                pages: [{ layout: 'a' }],
                plan: { mode: 'times', times: [{ page: 1, at: '05:00', days: [0] }] },
            }).error,
        ).to.match(/weekdays/);
        expect(parsePages('{').error).to.match(/not valid JSON/);
    });

    it('drops a weekday list with all days and keeps the days sorted', () => {
        const parsed = parsePages({
            pages: [{ layout: 'a' }],
            plan: {
                mode: 'times',
                times: [
                    { page: 1, at: '05:00', days: [7, 1, 2, 3, 4, 5, 6] },
                    { page: 2, at: '06:00', days: [5, 1, 1] },
                ],
            },
        });
        expect(parsed.config?.plan).to.deep.equal({
            mode: 'times',
            times: [
                { page: 1, at: '05:00' },
                { page: 2, at: '06:00', days: [1, 5] },
            ],
        });
    });

    it('checks conditions like the layout editor writes them', () => {
        expect(checkCondition({ source: { state: 'a.0.b', use: 'days' }, op: '<=', value: 3 })).to.deep.equal({
            source: { state: 'a.0.b', use: 'days' },
            op: '<=',
            value: 3,
        });
        expect(() => checkCondition({ source: { state: 'a.0.b' }, op: '=', value: 1 })).to.throw(/op/);
        expect(() => checkCondition({ source: {}, op: '==', value: 1 })).to.throw(/needs state/);
        expect(() => checkCondition({ all: [], any: [] })).to.throw(/only key/);
        expect(() => checkCondition({ source: { state: 'a.0.b' }, op: '==', value: [1] })).to.throw(/value/);
    });

    it('gives pages 2 to n quiet time and daily limit of page 1', () => {
        const config = parsePages(JSON.stringify(PAGES)).config;
        const first = { mode: 'command' as const, quiet: { from: '22:00', to: '05:00' }, maxPerDay: 30 };
        expect(triggerOfPage(config, 1, first)).to.equal(first);
        expect(triggerOfPage(config, 2, first)).to.deep.equal({
            mode: 'interval',
            intervalMin: 30,
            quiet: { from: '22:00', to: '05:00' },
            maxPerDay: 30,
        });
        expect(triggerOfPage(config, 3, { mode: 'command' })).to.deep.equal({ mode: 'change' });
        expect(nameOfPage(config, 1, 'weather')).to.equal('Weather');
        expect(nameOfPage(config, 2, 'weather')).to.equal('Solar');
        expect(nameOfPage(config, 3, 'weather')).to.equal('waste');
        expect(nameOfPage(undefined, 1, '{"elements":[]}')).to.equal('');
    });
});

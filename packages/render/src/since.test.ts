import { expect } from 'chai';
import { evaluateCondition, formatValue, nextSinceChange, sinceText, timeStampOf, type SinceUnit } from './index';

const at = new Date(2026, 11, 1, 23, 30).getTime();
const time = (day: number, hour: number, minute = 0): number => new Date(2026, 11, day, hour, minute).getTime();
const LANGUAGES = ['en', 'de', 'es', 'fr', 'it', 'nl', 'pl', 'pt'];

describe('time since', () => {
    const text = (since: SinceUnit, now: number, language = 'de'): string => sinceText(at, since, { now, language });

    it('"day" counts calendar days, not 24 hours', () => {
        expect(text('day', time(1, 23, 59))).to.equal('heute');
        expect(text('day', time(2, 0, 0))).to.equal('gestern');
        expect(text('day', time(3, 0, 0))).to.equal('vorgestern');
        expect(text('day', time(4, 12))).to.equal('vor 3 Tagen');
        expect(text('day', time(1, 8))).to.equal('heute');
        expect(text('day', time(4, 12), 'en')).to.equal('3 days ago');
    });

    it('counts one day over the change of the clocks', () => {
        for (const [month, day] of [
            [2, 28],
            [9, 24],
        ]) {
            const from = new Date(2026, month, day, 12).getTime();
            const to = new Date(2026, month, day + 1, 12).getTime();
            expect(sinceText(from, 'day', { now: to, language: 'en' })).to.equal('yesterday');
        }
    });

    it('"hour" and "auto" show the time of day below one hour, then hours; "auto" days from 24 hours on', () => {
        for (const since of ['hour', 'auto'] as const) {
            expect(text(since, time(2, 0, 29))).to.equal('23:30');
            expect(text(since, time(2, 0, 30))).to.equal('vor 1 Stunde');
            expect(text(since, time(2, 23, 29))).to.equal('vor 23 Stunden');
        }
        expect(text('hour', time(2, 23, 30))).to.equal('vor 24 Stunden');
        expect(text('auto', time(2, 23, 30))).to.equal('gestern');
        expect(text('auto', time(1, 8))).to.equal('heute');
    });

    it('has plain characters in every library language', () => {
        for (const language of LANGUAGES) {
            for (const now of [time(1, 23, 45), time(2, 5), time(2, 12), time(3, 12), time(9, 12)]) {
                for (const since of ['day', 'hour', 'auto'] as const) {
                    expect(sinceText(at, since, { now, language })).to.match(/^[^\u2000-\u20ff\u00a0]+$/);
                }
            }
        }
    });

    it('knows the next change: the text stays the same until then and differs from then on', () => {
        for (const since of ['day', 'hour', 'auto'] as const) {
            let now = at;
            for (let i = 0; i < 40; i++) {
                const next = nextSinceChange(at, since, now);
                expect(next).to.be.greaterThan(now);
                expect(text(since, next - 1), `${since} ${i}`).to.equal(text(since, now));
                expect(text(since, next), `${since} ${i}`).to.not.equal(text(since, now));
                now = next;
            }
        }
    });

    it('is a format of a value, from a number, a date text or nothing', () => {
        const now = time(4, 12);
        const format = { since: 'day', date: 'DD.MM.YYYY' } as const;
        expect(formatValue(at, format, { now, language: 'en' })).to.equal('3 days ago');
        expect(formatValue(new Date(at).toISOString(), format, { now, language: 'en' })).to.equal('3 days ago');
        expect(formatValue('never', format, { now })).to.equal('');
        expect(formatValue(at, { date: 'DD.MM.YYYY' }, { now })).to.equal('01.12.2026');
        expect(timeStampOf(null)).to.equal(undefined);
        expect(timeStampOf(true)).to.equal(undefined);
    });

    it('"days" in a condition counts the calendar days since the value', () => {
        const due = (val: string | number | null, now: number, value = 3): boolean =>
            evaluateCondition(
                { source: { state: 'a.b', use: 'days' }, op: '>=', value },
                { states: { 'a.b': { val } }, now },
            );
        expect(due(at, time(3, 23, 59))).to.equal(false);
        expect(due(at, time(4, 0))).to.equal(true);
        expect(due(null, time(4, 0))).to.equal(false);
        expect(due('text', time(4, 0))).to.equal(false);
    });
});

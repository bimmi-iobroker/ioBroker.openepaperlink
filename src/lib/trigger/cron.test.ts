import { expect } from 'chai';
import { nextCronTime, parseCron } from './cron';

const at = (y: number, mo: number, d: number, h: number, mi: number): number => new Date(y, mo - 1, d, h, mi).getTime();

describe('cron subset (5 fields)', () => {
    it('accepts numbers, *, */n, lists and ranges', () => {
        const cron = parseCron('*/15 6-8,20 * 1-6 1-5');
        expect(cron.minute).to.deep.equal([0, 15, 30, 45]);
        expect(cron.hour).to.deep.equal([6, 7, 8, 20]);
        expect(cron.month).to.deep.equal([1, 2, 3, 4, 5, 6]);
        expect(cron.weekday).to.deep.equal([1, 2, 3, 4, 5]);
        expect(cron.dayRestricted).to.equal(false);
        expect(cron.weekdayRestricted).to.equal(true);
    });

    it('accepts a step on a range and 7 as Sunday', () => {
        expect(parseCron('10-40/10 * * * *').minute).to.deep.equal([10, 20, 30, 40]);
        expect(parseCron('0 0 * * 7').weekday).to.deep.equal([0]);
    });

    it('rejects wrong field counts, values out of range and unknown syntax', () => {
        for (const text of [
            '* * * *',
            '60 * * * *',
            '* 24 * * *',
            '* * 0 * *',
            '* * * 13 *',
            '* * * * 8',
            '*/0 * * * *',
            'a * * * *',
            '5-1 * * * *',
            '1-2-3 * * * *',
            '* 1-5-9 * * *',
            '@hourly',
        ]) {
            expect(() => parseCron(text), text).to.throw();
        }
    });

    it('finds the next minute strictly after the given time', () => {
        expect(nextCronTime(parseCron('* * * * *'), at(2026, 12, 1, 10, 0) + 30_000)).to.equal(at(2026, 12, 1, 10, 1));
        expect(nextCronTime(parseCron('*/15 * * * *'), at(2026, 12, 1, 10, 0))).to.equal(at(2026, 12, 1, 10, 15));
        expect(nextCronTime(parseCron('30 6 * * *'), at(2026, 12, 1, 7, 0))).to.equal(at(2026, 12, 2, 6, 30));
    });

    it('crosses months and years and uses day of month OR weekday when both are set', () => {
        expect(nextCronTime(parseCron('0 0 1 1 *'), at(2026, 12, 1, 0, 0))).to.equal(at(2027, 1, 1, 0, 0));
        expect(nextCronTime(parseCron('0 12 * * 0'), at(2026, 12, 1, 0, 0))).to.equal(at(2026, 12, 6, 12, 0));
        expect(nextCronTime(parseCron('0 12 3 * 0'), at(2026, 12, 1, 0, 0))).to.equal(at(2026, 12, 3, 12, 0));
        expect(nextCronTime(parseCron('0 0 31 2 *'), at(2026, 12, 1, 0, 0))).to.equal(undefined);
    });

    it('treats day of month and weekday as restricted when the field does not start with * (vixie)', () => {
        const stepped = parseCron('0 12 */2 * 1');
        expect(stepped.dayRestricted).to.equal(false);
        expect(stepped.weekdayRestricted).to.equal(true);
        expect(parseCron('0 12 * * */2').weekdayRestricted).to.equal(false);
        expect(parseCron('0 12 1-31 * *').dayRestricted).to.equal(true);
        expect(nextCronTime(parseCron('0 12 */2 * 1'), at(2026, 12, 1, 0, 0))).to.equal(at(2026, 12, 7, 12, 0));
    });

    describe('daylight saving time (Europe/Berlin)', () => {
        let saved: string | undefined;
        const utc = (text: string): number => new Date(text).getTime();
        const iso = (time: number | undefined): string | undefined =>
            time === undefined ? undefined : new Date(time).toISOString();

        before(() => {
            saved = process.env.TZ;
            process.env.TZ = 'Europe/Berlin';
        });

        after(() => {
            if (saved === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = saved;
            }
        });

        it('runs the test in Europe/Berlin', () => {
            expect(new Date(utc('2027-03-28T00:59:00Z')).getHours()).to.equal(1);
            expect(new Date(utc('2027-03-28T01:00:00Z')).getHours()).to.equal(3);
        });

        it('jumps over the missing hour in spring without a gap in the 15 min rhythm', () => {
            const cron = parseCron('*/15 * * * *');
            const times: (string | undefined)[] = [];
            let time: number | undefined = utc('2027-03-28T00:40:00Z');
            for (let i = 0; i < 3; i++) {
                time = nextCronTime(cron, time!);
                times.push(iso(time));
            }
            expect(times).to.deep.equal([
                '2027-03-28T00:45:00.000Z',
                '2027-03-28T01:00:00.000Z',
                '2027-03-28T01:15:00.000Z',
            ]);
        });

        it('skips a fixed time inside the missing hour on that day only', () => {
            expect(iso(nextCronTime(parseCron('30 2 * * *'), utc('2027-03-27T23:00:00Z')))).to.equal(
                '2027-03-29T00:30:00.000Z',
            );
        });

        it('runs a fixed time in the repeated hour in autumn once', () => {
            const cron = parseCron('30 2 * * *');
            const first = nextCronTime(cron, utc('2027-10-30T22:00:00Z'));
            expect(iso(first)).to.equal('2027-10-31T00:30:00.000Z');
            expect(iso(nextCronTime(cron, first!))).to.equal('2027-11-01T01:30:00.000Z');
        });

        it('keeps the times strictly increasing across the autumn change', () => {
            const cron = parseCron('*/30 * * * *');
            let time: number | undefined = utc('2027-10-30T23:50:00Z');
            for (let i = 0; i < 8; i++) {
                const next = nextCronTime(cron, time!);
                expect(next).to.be.greaterThan(time!);
                expect(next! - time!).to.be.at.most(90 * 60_000);
                time = next;
            }
        });
    });
});

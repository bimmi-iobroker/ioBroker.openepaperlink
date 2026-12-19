import { expect } from 'chai';
import { minutesToNextPlanChange, nextPlanChange, planPageAt, wallTimeOf } from './page-plan';
import type { PagesConfig } from './pages-config';

const MON = 1;
const SAT = 6;
const SUN = 7;
const wall = (weekday: number, hhmm: string): { weekday: number; minute: number } => {
    const [h, m] = hhmm.split(':').map(Number);
    return { weekday, minute: h * 60 + m };
};
const pages = (n: number): PagesConfig['pages'] => Array.from({ length: n - 1 }, (_, i) => ({ layout: `p${i + 2}` }));

const DAY_PLAN: PagesConfig = {
    pages: pages(3),
    buttons: {},
    homeAfterMin: 10,
    plan: {
        mode: 'times',
        times: [
            { page: 1, at: '05:00' },
            { page: 2, at: '11:00', days: [1, 2, 3, 4, 5] },
            { page: 3, at: '17:00' },
        ],
    },
};

describe('plan of the pages', () => {
    it('shows page 1 without a plan', () => {
        expect(planPageAt(undefined, wall(MON, '12:00'))).to.equal(1);
        expect(planPageAt({ ...DAY_PLAN, plan: undefined }, wall(MON, '12:00'))).to.equal(1);
        expect(minutesToNextPlanChange(undefined, wall(MON, '12:00'))).to.equal(undefined);
    });

    it('takes the last entry before or at the time, across midnight and weekdays', () => {
        expect(planPageAt(DAY_PLAN, wall(MON, '04:59'))).to.equal(3);
        expect(planPageAt(DAY_PLAN, wall(MON, '05:00'))).to.equal(1);
        expect(planPageAt(DAY_PLAN, wall(MON, '10:59'))).to.equal(1);
        expect(planPageAt(DAY_PLAN, wall(MON, '11:00'))).to.equal(2);
        expect(planPageAt(DAY_PLAN, wall(MON, '17:00'))).to.equal(3);
        expect(planPageAt(DAY_PLAN, wall(SAT, '11:30'))).to.equal(1);
        expect(planPageAt(DAY_PLAN, wall(SUN, '23:59'))).to.equal(3);
    });

    it('looks back over the week for an entry on one weekday only', () => {
        const weekly: PagesConfig = {
            ...DAY_PLAN,
            plan: { mode: 'times', times: [{ page: 2, at: '08:00', days: [3] }] },
        };
        expect(planPageAt(weekly, wall(3, '08:00'))).to.equal(2);
        expect(planPageAt(weekly, wall(2, '23:00'))).to.equal(2);
        expect(planPageAt(weekly, wall(3, '07:59'))).to.equal(2);
    });

    it('skips an unreachable page and falls back to page 1', () => {
        const noThree = (page: number): boolean => page !== 3;
        expect(planPageAt(DAY_PLAN, wall(MON, '18:00'), noThree)).to.equal(2);
        expect(planPageAt(DAY_PLAN, wall(SAT, '18:00'), noThree)).to.equal(1);
        expect(planPageAt(DAY_PLAN, wall(MON, '12:00'), () => false)).to.equal(1);
    });

    it('counts a cycle from midnight round and round, giving the time of an unreachable page to the next', () => {
        const cycle: PagesConfig = { ...DAY_PLAN, plan: { mode: 'cycle', minutes: [10, 20, 30] } };
        expect(planPageAt(cycle, wall(MON, '00:00'))).to.equal(1);
        expect(planPageAt(cycle, wall(MON, '00:10'))).to.equal(2);
        expect(planPageAt(cycle, wall(MON, '00:29'))).to.equal(2);
        expect(planPageAt(cycle, wall(MON, '00:30'))).to.equal(3);
        expect(planPageAt(cycle, wall(MON, '01:00'))).to.equal(1);
        expect(planPageAt(cycle, wall(MON, '00:15'), page => page !== 2)).to.equal(3);
        expect(planPageAt(cycle, wall(MON, '00:45'), page => page !== 3)).to.equal(1);
        const skipZero: PagesConfig = { ...DAY_PLAN, plan: { mode: 'cycle', minutes: [10, 0, 10] } };
        expect(planPageAt(skipZero, wall(MON, '00:10'))).to.equal(3);
        expect(minutesToNextPlanChange(cycle, wall(MON, '00:15'))).to.equal(15);
        expect(minutesToNextPlanChange(cycle, wall(MON, '23:50'))).to.equal(10);
    });

    it('finds the next entry, also on a later weekday', () => {
        expect(minutesToNextPlanChange(DAY_PLAN, wall(MON, '04:00'))).to.equal(60);
        expect(minutesToNextPlanChange(DAY_PLAN, wall(MON, '05:00'))).to.equal(6 * 60);
        expect(minutesToNextPlanChange(DAY_PLAN, wall(SAT, '06:00'))).to.equal(11 * 60);
        expect(minutesToNextPlanChange(DAY_PLAN, wall(MON, '17:00'))).to.equal(12 * 60);
    });

    it('reads Sunday as day 7 and follows the wall clock on days of 23 or 25 hours', () => {
        const sunday = new Date(2026, 2, 29, 1, 30).getTime();
        expect(wallTimeOf(sunday)).to.deep.equal({ weekday: SUN, minute: 90 });
        const next = new Date(nextPlanChange(DAY_PLAN, sunday) as number);
        expect([next.getDate(), next.getHours(), next.getMinutes()]).to.deep.equal([29, 5, 0]);
        const autumn = new Date(2026, 9, 25, 2, 30).getTime();
        const later = new Date(nextPlanChange(DAY_PLAN, autumn) as number);
        expect([later.getDate(), later.getHours(), later.getMinutes()]).to.deep.equal([25, 5, 0]);
        expect(planPageAt(DAY_PLAN, wallTimeOf(autumn))).to.equal(3);
    });
});

import { expect } from 'chai';
import { planBudget } from './plan-budget';
import type { PagesConfig } from './pages-config';

const QUIET = { from: '22:00', to: '05:00' };

/** Example "daily routine" of the manual and of the budget calculation of the specification. */
const DAY: PagesConfig = {
    pages: [
        { name: 'Solar', layout: 'solar', trigger: { mode: 'interval', intervalMin: 30 } },
        { name: 'Waste', layout: 'waste', trigger: { mode: 'change' } },
    ],
    buttons: { 1: 'next', 2: 'prev' },
    homeAfterMin: 10,
    plan: {
        mode: 'times',
        times: [
            { page: 1, at: '05:00' },
            { page: 2, at: '11:00' },
            { page: 3, at: '17:00' },
        ],
    },
};
const WEATHER = { mode: 'interval' as const, cron: '0 5,11,16 * * *', quiet: QUIET };

describe('sends a plan of pages needs a day', () => {
    it('counts 3 changes and 11 sends of the solar page for the daily routine, plus changes', () => {
        const budget = planBudget(DAY, WEATHER, 48);
        expect(budget).to.include({ sends: 14, changes: 3, ticks: 11, plusChanges: true, level: 'ok', limit: 48 });
        expect(budget.sends).not.to.equal(16);
    });

    it('counts 102 changes for three pages in a cycle of 10 minutes with quiet time and warns above the limit', () => {
        const cycle: PagesConfig = { ...DAY, plan: { mode: 'cycle', minutes: [10, 10, 10] } };
        const budget = planBudget(cycle, { mode: 'command', quiet: QUIET }, 48);
        expect(budget.changes).to.equal(102);
        expect(budget.level).to.equal('warn');
        expect(planBudget(cycle, { mode: 'command', quiet: QUIET }, 120).level).to.equal('hint');
    });

    it('counts 30 minutes per page as 33 changes (the page at the end of the quiet time is the same), without quiet time 48', () => {
        const cycle: PagesConfig = { ...DAY, pages: DAY.pages.map(page => ({ layout: page.layout })) };
        cycle.plan = { mode: 'cycle', minutes: [30, 30, 30] };
        expect(planBudget(cycle, { mode: 'command', quiet: QUIET }, 48).changes).to.equal(33);
        expect(planBudget(cycle, { mode: 'command' }, 48).changes).to.equal(48);
    });

    it('counts only the trigger of page 1 without pages and catches up once after the quiet time', () => {
        expect(planBudget(undefined, { mode: 'interval', intervalMin: 60 }, 48)).to.include({ sends: 24, changes: 0 });
        expect(planBudget(undefined, { mode: 'interval', intervalMin: 60, quiet: QUIET }, 48).sends).to.equal(17);
        expect(planBudget(undefined, { mode: 'change' }, 48)).to.include({ sends: 0, plusChanges: true });
    });

    it('takes the weekday with the most sends and names conditions', () => {
        const weekdays: PagesConfig = {
            ...DAY,
            pages: [{ ...DAY.pages[0], when: { source: { state: 'a.0.b' }, op: '>', value: 0 } }, DAY.pages[1]],
            plan: {
                mode: 'times',
                times: [
                    { page: 1, at: '05:00' },
                    { page: 2, at: '11:00', days: [6] },
                ],
            },
        };
        const budget = planBudget(weekdays, { mode: 'command', quiet: QUIET }, 48);
        expect(budget.weekday).to.equal(6);
        expect(budget.changes).to.equal(1);
        expect(budget.ticks).to.equal(21);
        expect(budget.plusConditions).to.equal(true);
    });
});

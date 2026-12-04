import { expect } from 'chai';
import { REPORT_LIMITS, ReportBudget, budgetKey, type BudgetStore } from './budget';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function memoryStore(initial?: string): BudgetStore & { text: string | undefined } {
    const store = {
        text: initial,
        load: () => store.text,
        save: (text: string) => {
            store.text = text;
        },
    };
    return store;
}

describe('ReportBudget', () => {
    it('sends the same error once a day, also every 40 s for 24 h', () => {
        let now = 0;
        const budget = new ReportBudget(memoryStore(), () => now);
        let sent = 0;
        for (; now < 24 * HOUR; now += 40_000) {
            if (budget.take('render|TypeError|x') === 'ok') {
                sent++;
            }
        }
        expect(sent).to.equal(1);
        expect(budget.take('render|TypeError|x')).to.equal('ok');
    });

    it('allows 3 events per hour and 10 per day', () => {
        let now = 0;
        const budget = new ReportBudget(memoryStore(), () => now);
        const sentInFirstHour = Array.from({ length: 20 }, (_, i) => budget.take(`e${i}`)).filter(d => d === 'ok');
        expect(sentInFirstHour).to.have.length(REPORT_LIMITS.perHour);
        expect(budget.take('another')).to.equal('hour-limit');
        now = 0;
        const day = new ReportBudget(memoryStore(), () => now);
        let dayCount = 0;
        for (let i = 0; i < 70; i++) {
            now = i * 20 * MINUTE;
            if (day.take(`d${i}`) === 'ok') {
                dayCount++;
            }
        }
        expect(dayCount).to.equal(REPORT_LIMITS.perDay);
        now = 23 * HOUR + 50 * MINUTE;
        expect(day.take('more')).to.equal('day-limit');
    });

    it('keeps its state across restarts and holds no error text', () => {
        let now = 1_000_000;
        const store = memoryStore();
        expect(new ReportBudget(store, () => now).take('area|TypeError|secret text')).to.equal('ok');
        expect(store.text).to.not.include('secret');
        expect(store.text).to.include(budgetKey('area|TypeError|secret text'));
        now += HOUR;
        expect(new ReportBudget(store, () => now).take('area|TypeError|secret text')).to.equal('same-error');
    });

    it('treats a broken or missing file as empty', () => {
        expect(new ReportBudget(memoryStore('{broken'), () => 0).take('x')).to.equal('ok');
        expect(new ReportBudget(memoryStore('[1,2]'), () => 0).take('x')).to.equal('ok');
        expect(
            new ReportBudget(
                {
                    load: () => {
                        throw new Error('EACCES');
                    },
                    save: () => undefined,
                },
                () => 0,
            ).take('x'),
        ).to.equal('ok');
    });

    it('drops entries from the future after the clock was set back', () => {
        const store = memoryStore();
        const later = 10 * 24 * HOUR;
        const first = new ReportBudget(store, () => later);
        for (let i = 0; i < 3; i++) {
            first.take(`f${i}`);
        }
        const now = later - 2 * HOUR;
        expect(new ReportBudget(store, () => now).take('f0')).to.equal('ok');
    });

    it('never throws when the store cannot write', () => {
        const budget = new ReportBudget(
            {
                load: () => undefined,
                save: () => {
                    throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
                },
            },
            () => 0,
        );
        expect(budget.take('x')).to.equal('ok');
        expect(budget.take('x')).to.equal('same-error');
    });
});

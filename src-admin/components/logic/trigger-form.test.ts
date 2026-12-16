import { expect } from 'chai';
import { describe, it } from 'mocha';
import {
    checkCron,
    dailyLimitOfTrigger,
    effectiveMinIntervalMin,
    estimateSendsPerDay,
    exceedsDailyLimit,
    formToTrigger,
    splitSendsToday,
    triggerRate,
    triggerToForm,
    type TriggerForm,
} from './trigger-form';

const form = (patch: Partial<TriggerForm> = {}): TriggerForm => ({ ...triggerToForm(''), ...patch });

describe('trigger form', () => {
    it('reads the stored trigger, falling back to "only by command"', () => {
        expect(triggerToForm('')).to.deep.equal({
            mode: 'command',
            debounceSec: '',
            minIntervalMin: '',
            schedule: 'minutes',
            intervalMin: '',
            cron: '',
            quiet: false,
            quietFrom: '23:00',
            quietTo: '06:00',
            timeOnly: false,
            watch: '',
            maxPerDay: '',
        });
        expect(triggerToForm('{broken')).to.include({ mode: 'command' });
        expect(triggerToForm({ mode: 'weird' })).to.include({ mode: 'command' });
        expect(
            triggerToForm(
                '{"mode":"change","debounceSec":5,"minIntervalMin":20,"quiet":{"from":"22:30","to":"07:00"},"timeOnly":true}',
            ),
        ).to.deep.include({
            mode: 'change',
            debounceSec: '5',
            minIntervalMin: '20',
            quiet: true,
            quietFrom: '22:30',
            quietTo: '07:00',
            timeOnly: true,
        });
        expect(triggerToForm({ mode: 'interval', cron: '*/15 * * * *' })).to.include({
            schedule: 'cron',
            cron: '*/15 * * * *',
        });
        expect(triggerToForm({ mode: 'interval', intervalMin: 30 })).to.include({
            schedule: 'minutes',
            intervalMin: '30',
        });
    });

    it('writes only the fields of the chosen mode', () => {
        expect(formToTrigger(form({ mode: 'command', debounceSec: '5', timeOnly: true }))).to.deep.equal({
            ok: true,
            trigger: { mode: 'command' },
        });
        expect(formToTrigger(form({ mode: 'change' }))).to.deep.equal({ ok: true, trigger: { mode: 'change' } });
        expect(
            formToTrigger(
                form({ mode: 'change', debounceSec: '5', minIntervalMin: '15', quiet: true, timeOnly: true }),
            ),
        ).to.deep.equal({
            ok: true,
            trigger: {
                mode: 'change',
                debounceSec: 5,
                minIntervalMin: 15,
                quiet: { from: '23:00', to: '06:00' },
                timeOnly: true,
            },
        });
        expect(
            formToTrigger(form({ mode: 'interval', debounceSec: '5', intervalMin: '30', cron: '* * * * *' })),
        ).to.deep.equal({ ok: true, trigger: { mode: 'interval', intervalMin: 30 } });
        expect(
            formToTrigger(form({ mode: 'interval', schedule: 'cron', intervalMin: '30', cron: ' 0  6,18 * * 1-5 ' })),
        ).to.deep.equal({ ok: true, trigger: { mode: 'interval', cron: '0 6,18 * * 1-5' } });
    });

    it('checks the ranges like the adapter', () => {
        const errors = (patch: Partial<TriggerForm>): Record<string, unknown> => {
            const result = formToTrigger(form(patch));
            return result.ok ? {} : result.errors;
        };
        expect(errors({ mode: 'change', debounceSec: '0' })).to.deep.equal({
            debounceSec: { key: 'Enter a number from %s to %s', args: [1, 3600] },
        });
        expect(errors({ mode: 'change', debounceSec: 'x' })).to.have.property('debounceSec');
        expect(errors({ mode: 'change', minIntervalMin: '10081' })).to.have.property('minIntervalMin');
        expect(errors({ mode: 'interval', intervalMin: '' })).to.deep.equal({
            intervalMin: { key: 'Enter the interval in minutes' },
        });
        expect(errors({ mode: 'interval', intervalMin: '0' })).to.have.nested.property('intervalMin.args');
        expect(errors({ mode: 'interval', schedule: 'cron', cron: '' })).to.deep.equal({
            cron: { key: 'Enter a cron expression' },
        });
        expect(errors({ mode: 'change', quiet: true, quietFrom: '24:00', quietTo: '6:00' })).to.deep.equal({
            quietFrom: { key: 'Time as HH:MM' },
            quietTo: { key: 'Time as HH:MM' },
        });
    });

    it('accepts a minimum interval only above the instance value', () => {
        const result = formToTrigger(form({ mode: 'change', minIntervalMin: '15' }), { minIntervalMin: 15 });
        expect(result).to.deep.equal({
            ok: false,
            errors: {
                minIntervalMin: { key: 'Only values above the instance value (%s min) take effect', args: [15] },
            },
        });
        expect(formToTrigger(form({ mode: 'change', minIntervalMin: '16' }), { minIntervalMin: 15 }).ok).to.equal(true);
        expect(formToTrigger(form({ mode: 'change', minIntervalMin: '5' }), { minIntervalMin: 0 }).ok).to.equal(true);
    });

    it('checks cron expressions with numbers, stars, steps, lists and ranges', () => {
        expect(checkCron('*/15 * * * *')).to.deep.include({ ok: true, minutes: [0, 15, 30, 45] });
        expect(checkCron('0 6-8 * * 7')).to.deep.include({ ok: true, hours: [6, 7, 8] });
        expect(checkCron('1-30/10 * 1 1 0')).to.deep.include({ ok: true, minutes: [1, 11, 21] });
        expect(checkCron('5/20 * * * *')).to.deep.include({ ok: true, minutes: [5, 25, 45] });
        expect(checkCron('* * * *')).to.deep.equal({
            ok: false,
            error: { key: 'Cron needs 5 fields: minute hour day month weekday' },
        });
        expect(checkCron('60 * * * *')).to.deep.equal({
            ok: false,
            error: { key: 'Cron field %s not understood', args: ['minute'] },
        });
        expect(checkCron('* 5-3 * * *')).to.have.nested.property('error.args[0]', 'hour');
        expect(checkCron('* * 0 * *')).to.have.nested.property('error.args[0]', 'day of month');
        expect(checkCron('* * * 13 *')).to.have.nested.property('error.args[0]', 'month');
        expect(checkCron('* * * * 8')).to.have.nested.property('error.args[0]', 'weekday');
        expect(checkCron('*/0 * * * *').ok).to.equal(false);
        expect(checkCron('1,,2 * * * *').ok).to.equal(false);
        expect(checkCron('a * * * *').ok).to.equal(false);
        expect(checkCron('1-2-3 * * * *').ok).to.equal(false);
        expect(checkCron('* 1-5-9 * * *').ok).to.equal(false);
    });

    it('estimates sends per day and warns above the daily limit', () => {
        expect(estimateSendsPerDay({ mode: 'command' })).to.equal(undefined);
        expect(estimateSendsPerDay({ mode: 'change' })).to.equal(144);
        expect(estimateSendsPerDay({ mode: 'change', minIntervalMin: 60 })).to.equal(24);
        expect(estimateSendsPerDay({ mode: 'change' }, { minIntervalMin: 30 })).to.equal(48);
        expect(estimateSendsPerDay({ mode: 'interval', intervalMin: 60 })).to.equal(24);
        expect(estimateSendsPerDay({ mode: 'interval', intervalMin: 1 })).to.equal(144);
        expect(estimateSendsPerDay({ mode: 'interval', cron: '0 6,18 * * *' })).to.equal(2);
        expect(exceedsDailyLimit({ mode: 'change' })).to.equal(true);
        expect(exceedsDailyLimit({ mode: 'change' }, { maxSendsPerDay: 200 })).to.equal(false);
        expect(exceedsDailyLimit({ mode: 'interval', intervalMin: 30 })).to.equal(false);
        expect(exceedsDailyLimit({ mode: 'command' })).to.equal(false);
    });

    it('keeps the triggering states of mode "change" (watch)', () => {
        const form = triggerToForm({ mode: 'change', watch: ['a.0.x', 'b.0.y'] });
        expect(form.watch).to.equal('a.0.x\nb.0.y');
        const back = formToTrigger({ ...form, watch: ' a.0.x \n\nb.0.y, a.0.x ' }, {});
        expect(back).to.deep.equal({ ok: true, trigger: { mode: 'change', watch: ['a.0.x', 'b.0.y'] } });
        expect(formToTrigger({ ...form, watch: '' }, {})).to.deep.equal({ ok: true, trigger: { mode: 'change' } });
        expect(formToTrigger({ ...form, watch: 'system.*' }, {}).ok).to.equal(false);
    });

    it('keeps a daily limit of the tag from 1 to the instance value, empty = instance value', () => {
        const stored = triggerToForm({ mode: 'change', maxPerDay: 6 });
        expect(stored.maxPerDay).to.equal('6');
        expect(formToTrigger(stored, { maxSendsPerDay: 48 })).to.deep.equal({
            ok: true,
            trigger: { mode: 'change', maxPerDay: 6 },
        });
        expect(formToTrigger({ ...stored, maxPerDay: '' }, {})).to.deep.equal({
            ok: true,
            trigger: { mode: 'change' },
        });
        expect(formToTrigger({ ...stored, maxPerDay: '48' }, { maxSendsPerDay: 48 })).to.deep.equal({
            ok: true,
            trigger: { mode: 'change' },
        });
        for (const bad of ['0', '49', '2.5', 'x']) {
            const result = formToTrigger({ ...stored, maxPerDay: bad }, { maxSendsPerDay: 48 });
            expect(result.ok, bad).to.equal(false);
            expect(result.ok ? undefined : result.errors.maxPerDay?.args, bad).to.deep.equal([1, 48]);
        }
        expect(formToTrigger({ ...stored, mode: 'command' }, {})).to.deep.equal({
            ok: true,
            trigger: { mode: 'command' },
        });
        expect(dailyLimitOfTrigger({ maxPerDay: 6 }, { maxSendsPerDay: 48 })).to.equal(6);
        expect(dailyLimitOfTrigger({}, { maxSendsPerDay: 20 })).to.equal(20);
        expect(exceedsDailyLimit({ mode: 'interval', intervalMin: 60, maxPerDay: 6 })).to.equal(true);
    });

    it('uses the longer of base value and own minimum interval, as the adapter does', () => {
        expect(effectiveMinIntervalMin({})).to.equal(10);
        expect(effectiveMinIntervalMin({}, { minIntervalMin: 5 })).to.equal(5);
        expect(effectiveMinIntervalMin({ minIntervalMin: 5 }, { baseMinIntervalMin: 10 })).to.equal(10);
        expect(effectiveMinIntervalMin({ minIntervalMin: 15 }, { baseMinIntervalMin: 1 })).to.equal(15);
        expect(effectiveMinIntervalMin({}, { baseMinIntervalMin: 0 })).to.equal(1);
        expect(estimateSendsPerDay({ mode: 'change', minIntervalMin: 5 }, { baseMinIntervalMin: 10 })).to.equal(144);
    });

    it('states how often a tag sends automatically at most, with the chart only in mode "change"', () => {
        const chart = ((24 * 60) / 250) * 60_000;
        expect(triggerRate({ mode: 'command' }, {}, chart)).to.deep.equal([]);
        expect(triggerRate({ mode: 'interval', intervalMin: 15 }, { baseMinIntervalMin: 1 }, chart)).to.deep.equal([
            { key: 'Sends automatically at most every %s min.', args: [15] },
            { key: 'The chart is drawn with each send and does not send on its own.' },
        ]);
        expect(triggerRate({ mode: 'interval', intervalMin: 15 }, { baseMinIntervalMin: 20 })).to.deep.equal([
            { key: 'Sends automatically at most every %s min.', args: [20] },
        ]);
        expect(triggerRate({ mode: 'interval', cron: '*/15 * * * *', minIntervalMin: 15 }, {})).to.deep.equal([
            { key: 'Sends automatically at most at the cron times, at least %s min apart.', args: [15] },
        ]);
        expect(triggerRate({ mode: 'change' }, { baseMinIntervalMin: 1 }, chart)).to.deep.equal([
            { key: 'Sends automatically on changes, at least %s min apart.', args: [1] },
            { key: 'The chart also sends about every %s min, even without changes.', args: [6] },
        ]);
        expect(triggerRate({ mode: 'change', minIntervalMin: 15 }, { baseMinIntervalMin: 1 }, chart)).to.deep.equal([
            { key: 'Sends automatically on changes, at least %s min apart.', args: [15] },
            { key: 'The chart also sends about every %s min, even without changes.', args: [15] },
        ]);
    });
});

describe('splitSendsToday', () => {
    it('splits the sends into automatic ones and sends by hand', () => {
        expect(splitSendsToday(7, 5)).to.deep.equal({ counted: true, auto: 5, byHand: 2 });
        expect(splitSendsToday(3, 5)).to.deep.equal({ counted: true, auto: 3, byHand: 0 });
        expect(splitSendsToday(undefined, 0)).to.deep.equal({ counted: true, auto: 0, byHand: 0 });
    });

    it('gives only the total without automatic sends counted today', () => {
        expect(splitSendsToday(7, null)).to.deep.equal({ counted: false, total: 7 });
        expect(splitSendsToday(7, undefined)).to.deep.equal({ counted: false, total: 7 });
        expect(splitSendsToday(undefined, null)).to.deep.equal({ counted: false, total: 0 });
    });
});

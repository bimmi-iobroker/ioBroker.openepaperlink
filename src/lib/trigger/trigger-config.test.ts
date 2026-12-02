import { expect } from 'chai';
import { dailyLimitOf, DEFAULT_TRIGGER, inQuiet, parseTrigger, quietEnd } from './trigger-config';

const at = (h: number, mi: number, d = 1): number => new Date(2026, 11, d, h, mi).getTime();

describe('trigger configuration (content.trigger)', () => {
    it('defaults to "command" for empty values', () => {
        for (const raw of [undefined, null, '', '  ']) {
            expect(parseTrigger(raw)).to.deep.equal({ ok: true, trigger: DEFAULT_TRIGGER });
        }
        expect(DEFAULT_TRIGGER).to.deep.equal({ mode: 'command' });
    });

    it('accepts an object or JSON text and normalizes it', () => {
        const parsed = parseTrigger(
            '{"mode":"interval","intervalMin":15,"quiet":{"from":"23:00","to":"06:00"},"timeOnly":false,"minIntervalMin":20}',
        );
        expect(parsed.ok).to.equal(true);
        expect(parsed.trigger).to.deep.equal({
            mode: 'interval',
            intervalMin: 15,
            minIntervalMin: 20,
            quiet: { from: '23:00', to: '06:00' },
        });
        expect(parseTrigger({ mode: 'change', debounceSec: 5, timeOnly: true }).trigger).to.deep.equal({
            mode: 'change',
            debounceSec: 5,
            timeOnly: true,
        });
        expect(parseTrigger({ mode: 'interval', cron: '*/5 * * * *' }).trigger).to.deep.equal({
            mode: 'interval',
            cron: '*/5 * * * *',
        });
    });

    it('rejects wrong values with a reason', () => {
        const bad: unknown[] = [
            '{no json',
            [],
            { mode: 'sometimes' },
            { mode: 'change', debounceSec: 0 },
            { mode: 'change', debounceSec: 3601 },
            { mode: 'change', minIntervalMin: 0.5 },
            { mode: 'interval' },
            { mode: 'interval', intervalMin: 0 },
            { mode: 'interval', intervalMin: 5, cron: '* * * * *' },
            { mode: 'interval', cron: '* * *' },
            { mode: 'change', quiet: { from: '25:00', to: '06:00' } },
            { mode: 'change', quiet: { from: '23:00' } },
            { mode: 'change', timeOnly: 'yes' },
            { mode: 'change', extra: 1 },
        ];
        for (const value of bad) {
            const parsed = parseTrigger(value);
            expect(parsed.ok, JSON.stringify(value)).to.equal(false);
            expect(parsed.error).to.be.a('string');
        }
    });

    it('knows quiet times, also across midnight, and their end', () => {
        const night = { from: '23:00', to: '06:00' };
        expect(inQuiet(night, at(23, 30))).to.equal(true);
        expect(inQuiet(night, at(5, 59))).to.equal(true);
        expect(inQuiet(night, at(6, 0))).to.equal(false);
        expect(inQuiet(night, at(12, 0))).to.equal(false);
        expect(quietEnd(night, at(23, 30))).to.equal(at(6, 0, 2));
        expect(quietEnd(night, at(2, 0))).to.equal(at(6, 0));
        const day = { from: '12:00', to: '13:30' };
        expect(inQuiet(day, at(12, 0))).to.equal(true);
        expect(inQuiet(day, at(13, 30))).to.equal(false);
        expect(quietEnd(day, at(12, 10))).to.equal(at(13, 30));
        expect(inQuiet({ from: '10:00', to: '10:00' }, at(10, 0))).to.equal(false);
    });

    it('accepts a list of triggering states for mode "change" (watch)', () => {
        expect(parseTrigger({ mode: 'change', watch: [' a.0.x ', 'b.0.y'] }).trigger).to.deep.equal({
            mode: 'change',
            watch: ['a.0.x', 'b.0.y'],
        });
        expect(parseTrigger({ mode: 'change', watch: [] }).trigger).to.deep.equal({ mode: 'change' });
        expect(parseTrigger({ mode: 'change', watch: 'a.0.x' }).error).to.match(/watch/);
        expect(parseTrigger({ mode: 'change', watch: [''] }).error).to.match(/watch/);
        expect(parseTrigger({ mode: 'change', watch: [1] }).error).to.match(/watch/);
        expect(parseTrigger({ mode: 'change', watch: ['system.*'] }).error).to.match(/wildcards/);
        expect(parseTrigger({ mode: 'change', watch: ['a b'] }).error).to.match(/watch/);
        expect(parseTrigger({ mode: 'interval', intervalMin: 5, watch: ['a.0.x'] }).error).to.match(/watch/);
    });

    it('accepts a daily limit of the tag and takes the smaller of tag and instance value', () => {
        expect(parseTrigger({ mode: 'change', maxPerDay: 6 }).trigger).to.deep.equal({ mode: 'change', maxPerDay: 6 });
        for (const bad of [0, -1, 1.5, 10_001, '6']) {
            expect(parseTrigger({ mode: 'change', maxPerDay: bad }).ok, String(bad)).to.equal(false);
        }
        expect(dailyLimitOf(48, { maxPerDay: 6 })).to.deep.equal({ limit: 6, own: true });
        expect(dailyLimitOf(48, { maxPerDay: 60 })).to.deep.equal({ limit: 48, own: false });
        expect(dailyLimitOf(48, undefined)).to.deep.equal({ limit: 48, own: false });
        expect(dailyLimitOf(0, {})).to.deep.equal({ limit: 48, own: false });
        expect(dailyLimitOf(10, { maxPerDay: 10 })).to.deep.equal({ limit: 10, own: false });
    });
});

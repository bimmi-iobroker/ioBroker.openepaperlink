import { expect } from 'chai';
import { DEFAULT_TRIGGER, inQuiet, parseTrigger, quietEnd } from './trigger-config';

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
});

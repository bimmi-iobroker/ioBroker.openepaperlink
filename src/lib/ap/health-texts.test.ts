import { expect } from 'chai';
import { tagSilenceText, timeText } from './health-texts';

const SEC = Date.UTC(2026, 11, 4, 14, 39, 19) / 1000;

describe('health texts in local time with the alias (UA-11)', () => {
    const MAC = '0000021EAABBCCDD';
    let zone: string | undefined;
    const trusted = { trusted: true };
    const untrusted = { trusted: false };

    before(() => {
        zone = process.env.TZ;
        process.env.TZ = 'Europe/Berlin';
    });

    after(() => {
        if (zone === undefined) {
            delete process.env.TZ;
        } else {
            process.env.TZ = zone;
        }
    });

    it('writes the local time of the adapter host without "UTC"', () => {
        expect(timeText(SEC * 1000)).to.equal('2026-12-04 15:39:19');
    });

    it('names the alias and gives the expected time only when trusted and at least 1 min later', () => {
        const base = { mac: MAC, apKey: 'ap1', lastCheckin: SEC };
        expect(tagSilenceText({ ...base, expected: SEC + 300, ...trusted }, 'Desk sign')).to.equal(
            `Tag "Desk sign" (${MAC}): no check-in since 2026-12-04 15:39:19, expected at 2026-12-04 15:44:19`,
        );
        expect(tagSilenceText({ ...base, expected: SEC, ...untrusted }, '')).to.equal(
            `Tag ${MAC}: no check-in since 2026-12-04 15:39:19`,
        );
        expect(tagSilenceText({ ...base, expected: SEC + 300, ...untrusted }, '')).to.equal(
            `Tag ${MAC}: no check-in since 2026-12-04 15:39:19`,
        );
        expect(tagSilenceText({ ...base, expected: SEC + 30, ...trusted }, '')).to.equal(
            `Tag ${MAC}: no check-in since 2026-12-04 15:39:19`,
        );
    });
});

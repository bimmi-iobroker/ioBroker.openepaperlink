import { expect } from 'chai';
import { apSilenceText, tagSilenceText, timeText } from './health-texts';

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
            `Tag "Desk sign" (${MAC}): no check-in since 2026-12-04 15:39, expected 2026-12-04 15:44`,
        );
        expect(tagSilenceText({ ...base, expected: SEC, ...untrusted }, '')).to.equal(
            `Tag ${MAC}: no check-in since 2026-12-04 15:39`,
        );
        expect(tagSilenceText({ ...base, expected: SEC + 300, ...untrusted }, '')).to.equal(
            `Tag ${MAC}: no check-in since 2026-12-04 15:39`,
        );
        expect(tagSilenceText({ ...base, expected: SEC + 30, ...trusted }, '')).to.equal(
            `Tag ${MAC}: no check-in since 2026-12-04 15:39`,
        );
    });
});

describe('short monitoring lines (UA-27)', () => {
    const MAC = '0000021EAABBCCDD';
    const NOW = new Date(2026, 11, 4, 18, 0, 0).getTime();
    const SAME_DAY = new Date(2026, 11, 4, 15, 39, 19).getTime();
    const DAY_BEFORE = new Date(2026, 11, 3, 23, 5, 0).getTime();

    it('names the AP and the watched tags in one short line, time without date on the same day', () => {
        const text = apSilenceText('kitchen', 10, SAME_DAY, NOW);
        expect(text).to.equal('AP "kitchen": no tag checked in since 15:39 (10 watched)');
        expect(text.length).to.be.below(80);
    });

    it('keeps the date for an earlier day', () => {
        expect(apSilenceText('kitchen', 2, DAY_BEFORE, NOW)).to.equal(
            'AP "kitchen": no tag checked in since 2026-12-03 23:05 (2 watched)',
        );
    });

    it('writes the tag line with short times', () => {
        const found = {
            mac: MAC,
            apKey: 'ap1',
            lastCheckin: SAME_DAY / 1000,
            expected: SAME_DAY / 1000 + 300,
            trusted: true,
        };
        expect(tagSilenceText(found, 'Desk sign', NOW)).to.equal(
            `Tag "Desk sign" (${MAC}): no check-in since 15:39, expected 15:44`,
        );
    });
});

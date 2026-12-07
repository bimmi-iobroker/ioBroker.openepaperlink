import { expect } from 'chai';
import { formatAbsolute, formatBytes, formatPast, formatRelative, formatUsd, resolveText } from './format';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

describe('format', () => {
    describe('resolveText', () => {
        it('returns plain strings unchanged', () => {
            expect(resolveText('Kitchen', 'de')).to.equal('Kitchen');
        });

        it('picks the requested language, then English, then the first entry', () => {
            expect(resolveText({ en: 'Kitchen', de: 'Küche' }, 'de')).to.equal('Küche');
            expect(resolveText({ en: 'Kitchen', de: 'Küche' }, 'fr')).to.equal('Kitchen');
            expect(resolveText({ it: 'Cucina' }, 'de')).to.equal('Cucina');
        });

        it('returns an empty string for missing values', () => {
            expect(resolveText(null, 'en')).to.equal('');
            expect(resolveText(undefined, 'en')).to.equal('');
            expect(resolveText({}, 'en')).to.equal('');
        });
    });

    describe('formatRelative', () => {
        it('formats minutes, hours and days in the past', () => {
            expect(formatRelative(NOW - 5 * 60_000, NOW, 'de')).to.equal('vor 5 Min.');
            expect(formatRelative(NOW - 5 * 60_000, NOW, 'en')).to.equal('5 min. ago');
            expect(formatRelative(NOW - 2 * 3_600_000 - 59 * 60_000, NOW, 'de')).to.equal('vor 2 Std.');
            expect(formatRelative(NOW - 3 * 86_400_000, NOW, 'de')).to.equal('vor 3 Tagen');
        });

        it('formats seconds and the present', () => {
            expect(formatRelative(NOW - 30_000, NOW, 'en')).to.equal('30 sec. ago');
            expect(formatRelative(NOW, NOW, 'de')).to.equal('jetzt');
            expect(formatRelative(NOW - 400, NOW, 'de')).to.equal('jetzt');
        });

        it('formats future times', () => {
            expect(formatRelative(NOW + 3 * 60_000, NOW, 'de')).to.equal('in 3 Min.');
        });

        it('returns an empty string without a time', () => {
            expect(formatRelative(null, NOW, 'de')).to.equal('');
        });
    });

    describe('formatAbsolute', () => {
        it('formats date and time in the given time zone', () => {
            expect(formatAbsolute(Date.UTC(2026, 10, 30, 12, 5), 'de', 'UTC')).to.equal('30.11.2026, 12:05');
        });

        it('returns an empty string without a time', () => {
            expect(formatAbsolute(null, 'de')).to.equal('');
        });
    });

    describe('formatBytes', () => {
        it('uses B, kB and MB', () => {
            expect(formatBytes(512, 'de')).to.equal('512 B');
            expect(formatBytes(1536, 'de')).to.equal('1,5 kB');
            expect(formatBytes(3 * 1024 * 1024, 'en')).to.equal('3 MB');
        });

        it('returns an empty string for unknown sizes', () => {
            expect(formatBytes(null, 'de')).to.equal('');
        });
    });
});

describe('cost of AI pictures (UA-19)', () => {
    it('writes three decimals in the UI language', () => {
        expect(formatUsd(0.034, 'de')).to.equal('0,034');
        expect(formatUsd(0.034, 'en')).to.equal('0.034');
    });
});

describe('"Last seen" (UA-31)', () => {
    it('reads a moment up to a minute in the future as now', () => {
        expect(formatPast(NOW + 1000, NOW, 'en')).to.equal('now');
        expect(formatPast(NOW + 59_000, NOW, 'de')).to.equal('jetzt');
        expect(formatPast(NOW - 120_000, NOW, 'en')).to.equal(formatRelative(NOW - 120_000, NOW, 'en'));
    });
});

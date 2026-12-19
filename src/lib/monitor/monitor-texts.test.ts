import { expect } from 'chai';
import { MONITOR_LANGUAGES, MONITOR_TEXTS } from './monitor-text-table';
import { adviceText, durationText, hideAddresses, lineText, monitorLanguage, type MonitorLine } from './monitor-texts';

const NOW = new Date(2026, 11, 19, 15, 0, 0).getTime();
const MAC = '0000021EAABBCCDD';

describe('monitor texts', () => {
    it('has every template in all 11 languages with the same placeholders', () => {
        expect(MONITOR_LANGUAGES).to.have.length(11);
        const keys = Object.keys(MONITOR_TEXTS.en);
        for (const language of MONITOR_LANGUAGES) {
            expect(Object.keys(MONITOR_TEXTS[language]), language).to.have.members(keys);
            for (const key of keys) {
                const placeholders = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();
                expect(
                    placeholders(MONITOR_TEXTS[language][key as keyof typeof MONITOR_TEXTS.en]),
                    `${language} ${key}`,
                ).to.deep.equal(placeholders(MONITOR_TEXTS.en[key as keyof typeof MONITOR_TEXTS.en]));
            }
        }
    });

    it('takes the system language and falls back to English', () => {
        expect(monitorLanguage('de')).to.equal('de');
        expect(monitorLanguage('zh-cn')).to.equal('zh-cn');
        expect(monitorLanguage('xx')).to.equal('en');
        expect(monitorLanguage(undefined)).to.equal('en');
    });

    it('names a tag by its alias and shows the MAC only without one', () => {
        const named: MonitorLine = {
            kind: 'tagSilent',
            apKey: 'kitchen',
            mac: MAC,
            alias: 'Hall calendar',
            lastCheckinMs: NOW - 3_600_000,
        };
        const text = lineText('en', named, NOW);
        expect(text).to.contain('"Hall calendar"');
        expect(text).not.to.contain(MAC);
        const unnamed = lineText('en', { ...named, alias: '' }, NOW);
        expect(unnamed).to.contain(MAC);
    });

    it('writes the battery line with the threshold, the decimal sign of the language and the advice', () => {
        const line: MonitorLine = {
            kind: 'battery',
            apKey: 'kitchen',
            mac: MAC,
            alias: 'Hall calendar',
            voltage: 2.35,
            threshold: 2.4,
            empty: false,
            advice: { type: 'level', level: 'weak' },
        };
        expect(lineText('de', line, NOW)).to.equal(
            'Etikett "Hall calendar" (AP kitchen): Batterie schwach, 2,35 V (Grenze 2,40 V). Bald wechseln.',
        );
        expect(lineText('en', line, NOW)).to.contain('2.35 V (threshold 2.40 V)');
        const empty = lineText(
            'de',
            { ...line, alias: '', voltage: 2.15, empty: true, advice: { type: 'level', level: 'empty' } },
            NOW,
        );
        expect(empty).to.equal(`Etikett ${MAC} (AP kitchen): Batterie fast leer (unter 2,2 V). Jetzt wechseln.`);
    });

    it('writes a forecast in weeks under 2 months and in months above, "more than 2 years" above 24', () => {
        expect(
            adviceText('en', { type: 'number', months: 0.7, minMonths: 0.3, maxMonths: 1.4, noLoad: false }),
        ).to.equal('Lasts about 3 weeks (1 to 6).');
        expect(adviceText('de', { type: 'number', months: 5, minMonths: 3, maxMonths: 30, noLoad: true })).to.equal(
            'Hält noch etwa 5 Monate (3 bis mehr als 2 Jahre), gemessen ohne Last, das Ende kommt oft plötzlich.',
        );
        expect(adviceText('de', { type: 'none', reason: 'history' })).to.equal(
            'Prognose: keine Aussage, zu wenig Verlauf.',
        );
    });

    it('writes durations in minutes, hours and days', () => {
        expect(durationText('en', 25 * 60_000)).to.equal('25 min');
        expect(durationText('en', 3 * 3_600_000)).to.equal('3 h');
        expect(durationText('de', 3 * 86_400_000)).to.equal('3 Tagen');
    });

    it('hides IP addresses and host names but keeps times', () => {
        const filter = { names: ['iobroker-host', 'oepl-ap.example'] };
        const text = hideAddresses(
            'AP x: crashed at 23:05:12 on 192.168.10.20:80 (fe80::1 and 2001:db8:0:0:1:2:3:4) from iobroker-host and OEPL-AP.example',
            filter,
        );
        expect(text).to.contain('23:05:12');
        expect(text).not.to.match(/\d+\.\d+\.\d+\.\d+/);
        expect(text).not.to.contain('fe80');
        expect(text).not.to.contain('2001:db8');
        expect(text.toLowerCase()).not.to.contain('iobroker-host');
        expect(text.toLowerCase()).not.to.contain('oepl-ap.example');
    });

    it('builds every line kind in every language without a leftover placeholder', () => {
        const lines: MonitorLine[] = [
            { kind: 'tagSilent', apKey: 'a', mac: MAC, alias: 'x', lastCheckinMs: NOW, expectedMs: NOW + 60_000 },
            { kind: 'apNoCheckin', apKey: 'a', lastCheckinMs: NOW, watched: 3 },
            { kind: 'apCrash', apKey: 'a', bootTime: NOW, crashText: 'Guru Meditation', crashes: 2 },
            { kind: 'apRadioDown', apKey: 'a', sinceMs: NOW },
            { kind: 'apUnreachable', apKey: 'a', sinceMs: NOW },
            { kind: 'back', of: 'apUnreachable', apKey: 'a', durationMs: 60_000 },
            { kind: 'back', of: 'battery', apKey: 'a', mac: MAC, durationMs: 0, voltage: 2.6 },
            { kind: 'batteryChanged', apKey: 'a', mac: MAC, voltage: 2.6 },
            { kind: 'frequent', apKey: 'a', mac: MAC },
        ];
        for (const language of MONITOR_LANGUAGES) {
            for (const line of lines) {
                expect(lineText(language, line, NOW), `${language} ${line.kind}`).not.to.match(/\{\w+\}/);
            }
        }
    });
});

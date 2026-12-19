import { expect } from 'chai';
import type { TagHealthView } from '../../../src/lib/ui/ui-types';
import { cardForecast, forecastText, signalText, voltageText } from './tag-health';

const t = (key: string, ...args: (string | number)[]): string =>
    args.reduce<string>((text, arg) => text.replace('%s', String(arg)), key);

const base: TagHealthView = {
    advice: null,
    batteryChanged: null,
    possibleChange: null,
    signal: 'unknown',
    rssiMedian: null,
};

describe('tag health texts', () => {
    it('shows the forecast with range in the UI language and "not computed yet" before the first run', () => {
        expect(forecastText(base, 'en', t)).to.equal('Forecast not computed yet.');
        const health: TagHealthView = {
            ...base,
            advice: { type: 'number', months: 5, minMonths: 3, maxMonths: 9, noLoad: false },
        };
        expect(forecastText(health, 'de', t)).to.equal('Hält noch etwa 5 Monate (3 bis 9).');
        expect(forecastText({ ...base, advice: { type: 'none', reason: 'history' } }, 'en', t)).to.equal(
            'Forecast: no statement, too little history.',
        );
    });

    it('adds a short forecast to the card only for a number or a level from "replace soon" on', () => {
        expect(
            cardForecast(
                { ...base, advice: { type: 'number', months: 5.4, minMonths: 3, maxMonths: 9, noLoad: true } },
                t,
            ),
        ).to.equal('about 5 mo.');
        expect(
            cardForecast(
                { ...base, advice: { type: 'number', months: 1, minMonths: 0.5, maxMonths: 2, noLoad: true } },
                t,
            ),
        ).to.equal('about 4 wk.');
        expect(
            cardForecast(
                { ...base, advice: { type: 'number', months: 30, minMonths: 20, maxMonths: 40, noLoad: true } },
                t,
            ),
        ).to.equal('over 2 yr.');
        expect(cardForecast({ ...base, advice: { type: 'level', level: 'weak' } }, t)).to.equal('replace');
        expect(cardForecast({ ...base, advice: { type: 'level', level: 'last' } }, t)).to.equal('');
        expect(cardForecast(base, t)).to.equal('');
    });

    it('shows the top voltage step as "at least" and the radio check with median', () => {
        expect(voltageText(2600, { ...base, advice: { type: 'level', level: 'full' } }, 'de', t)).to.equal(
            'at least 2,60 V',
        );
        expect(voltageText(2950, base, 'en', t)).to.equal('2.95 V');
        expect(signalText({ ...base, signal: 'weak', rssiMedian: -88 }, t)).to.equal(
            'poorly reachable (median -88 dBm over 7 days)',
        );
        expect(signalText(base, t)).to.equal('no statement');
    });
});

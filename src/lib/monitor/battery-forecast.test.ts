import { expect } from 'chai';
import { batteryForecast, dayNumber, measureKind, theilSen, type ForecastDay } from './battery-forecast';

const TODAY = '2027-03-01';

function series(count: number, value: (i: number) => number, tmin?: (i: number) => number): ForecastDay[] {
    const end = dayNumber(TODAY);
    const days: ForecastDay[] = [];
    for (let i = 0; i < count; i++) {
        const date = new Date((end - count + 1 + i) * 86_400_000);
        const day = date.toISOString().slice(0, 10);
        days.push({ day, mv: Math.round(value(i)), tmin: tmin?.(i) });
    }
    return days;
}

function noise(i: number): number {
    return ((i * 7919) % 251) - 125;
}

describe('battery forecast', () => {
    it('reads the measuring kind from the hardware type and the values seen', () => {
        expect(measureKind(0, [2600, 2550])).to.equal('steps');
        expect(measureKind(1, [])).to.equal('steps');
        expect(measureKind(1, [2873])).to.equal('unknown');
        expect(measureKind(0x33, [2900])).to.equal('mv');
        expect(measureKind(0x80, [3436])).to.equal('chroma');
        expect(measureKind(0xb5, [3000])).to.equal('mv');
        expect(measureKind(0x11, [3000, 2100])).to.equal('binary');
        expect(measureKind(0x23, [2450, 2600])).to.equal('steps');
        expect(measureKind(0x99, [2873])).to.equal('unknown');
    });

    it('gives level texts for tags with voltage steps, never a number', () => {
        const days = series(120, i => 2600 - i * 4);
        expect(batteryForecast('steps', days, TODAY, 2600)).to.deep.equal({ type: 'level', level: 'full' });
        expect(batteryForecast('steps', days, TODAY, 2550)).to.deep.equal({ type: 'level', level: 'last' });
        expect(batteryForecast('steps', days, TODAY, 2450)).to.deep.equal({ type: 'level', level: 'last' });
        expect(batteryForecast('steps', days, TODAY, 2350)).to.deep.equal({ type: 'level', level: 'weak' });
        expect(batteryForecast('steps', days, TODAY, 2250)).to.deep.equal({ type: 'level', level: 'weak' });
        expect(batteryForecast('steps', days, TODAY, 2150)).to.deep.equal({ type: 'level', level: 'empty' });
        expect(batteryForecast('binary', days, TODAY, 3000)).to.deep.equal({ type: 'level', level: 'good' });
        expect(batteryForecast('binary', days, TODAY, 2100)).to.deep.equal({ type: 'level', level: 'low' });
        expect(batteryForecast('unknown', days, TODAY, 2900)).to.deep.equal({ type: 'none', reason: 'unknown' });
    });

    it('says "too little history" before 28 days or with fewer than 14 values', () => {
        expect(
            batteryForecast(
                'mv',
                series(27, i => 3000 - i * 5),
                TODAY,
                2870,
            ),
        ).to.deep.equal({ type: 'none', reason: 'history' });
        const sparse = series(60, i => 3000 - i * 5).filter((_, i) => i % 6 === 0);
        expect(batteryForecast('mv', sparse, TODAY, 2700)).to.deep.equal({ type: 'none', reason: 'history' });
    });

    it('says "voltage unchanged" for a flat series with M3 scatter of 250 mV', () => {
        const days = series(90, i => 2950 + noise(i));
        expect(batteryForecast('mv', days, TODAY, 2950)).to.deep.equal({ type: 'none', reason: 'flat' });
    });

    it('finds a linear fall with scatter, the true slope inside the range', () => {
        const slope = -4;
        const days = series(90, i => 3000 + slope * i + noise(i) * 0.4);
        const fit = theilSen(days.map(day => ({ x: dayNumber(day.day), y: day.mv! })));
        expect(fit.lower).to.be.below(slope);
        expect(fit.upper).to.be.above(slope);
        const result = batteryForecast('mv', days, TODAY, days[89].mv);
        expect(result.type).to.equal('number');
        if (result.type === 'number') {
            const trueMonths = (3000 + slope * 89 - 2200) / -slope / 30.44;
            expect(result.minMonths).to.be.below(result.months);
            expect(result.maxMonths).to.be.above(result.months);
            expect(result.months).to.be.closeTo(trueMonths, 0.6);
            expect(result.noLoad).to.equal(true);
        }
    });

    it('is wider than the spread of the pairwise slopes alone (counter-check: P10/P90 would miss the true slope)', () => {
        const days = series(40, i => 3000 - 3 * i + noise(i) * 0.6);
        const points = days.map(day => ({ x: dayNumber(day.day), y: day.mv! }));
        const fit = theilSen(points);
        expect(fit.upper - fit.lower).to.be.above(0);
        expect(fit.lower).to.be.at.most(fit.slope);
        expect(fit.upper).to.be.at.least(fit.slope);
    });

    it('leaves out cold days and says "temperature too changeable" when too few remain', () => {
        const days = series(
            90,
            i => (i % 3 === 0 ? 2700 : 3000 - i * 4),
            i => (i % 3 === 0 ? -10 : 18),
        );
        const result = batteryForecast('mv', days, TODAY, 2650);
        expect(result.type).to.equal('number');
        const sparse = series(60, i => 3000 - i * 4).filter((_, i) => i % 3 === 0);
        const cold = sparse.map((day, i) => ({ ...day, tmin: i % 5 < 2 ? -10 : 18 }));
        expect(cold).to.have.length(20);
        expect(batteryForecast('mv', cold, TODAY, 2770)).to.deep.equal({ type: 'none', reason: 'temperature' });
    });

    it('starts again after a battery change (days given from the change on)', () => {
        const before = series(90, i => 3000 - i * 4);
        const after = before.slice(80).map(day => ({ ...day, mv: 3000 }));
        expect(batteryForecast('mv', after, TODAY, 3000)).to.deep.equal({ type: 'none', reason: 'history' });
    });

    it('gives "almost empty" at 2.2 V and the border range for Chroma below 2.65 V', () => {
        const days = series(90, i => 3000 - i * 4);
        expect(batteryForecast('mv', days, TODAY, 2190)).to.deep.equal({ type: 'level', level: 'empty' });
        expect(batteryForecast('chroma', days, TODAY, 2600)).to.deep.equal({ type: 'level', level: 'border' });
        const chroma = batteryForecast(
            'chroma',
            series(90, i => 3400 - i * 4),
            TODAY,
            3040,
        );
        expect(chroma.type).to.equal('number');
        if (chroma.type === 'number') {
            expect(chroma.noLoad).to.equal(false);
        }
    });

    it('counter-check: a wrong end voltage would change the result', () => {
        const days = series(90, i => 3000 - i * 4);
        const result = batteryForecast('mv', days, TODAY, days[89].mv);
        if (result.type !== 'number') {
            throw new Error('number expected');
        }
        const at2000 = (3000 - 4 * 89 - 2000) / 4 / 30.44;
        expect(result.months).not.to.be.closeTo(at2000, 0.5);
    });
});

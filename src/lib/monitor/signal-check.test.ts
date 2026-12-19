import { expect } from 'chai';
import { signalCheck, type SignalDay } from './signal-check';

const TODAY = '2026-12-20';

function week(medians: (number | undefined)[], count = 50): SignalDay[] {
    return medians.map((rssiMedian, i) => ({ day: `2026-12-${String(19 - i).padStart(2, '0')}`, count, rssiMedian }));
}

describe('signal check', () => {
    it('is weak with 3 of 7 days below -85 dBm', () => {
        expect(signalCheck(week([-86, -70, -90, -70, -88, -70, -70]), TODAY, 'ok').state).to.equal('weak');
        expect(signalCheck(week([-86, -70, -90, -70, -70, -70, -70]), TODAY, 'ok').state).to.equal('ok');
    });

    it('does not count days with fewer than 12 check-ins and gives no statement below 3 days', () => {
        expect(signalCheck(week([-90, -90, -90], 11), TODAY, 'unknown').state).to.equal('unknown');
        expect(signalCheck(week([-60, -61]), TODAY, 'unknown').state).to.equal('unknown');
    });

    it('ends a weak state only with at most 1 weak day and a median of at least -82 dBm', () => {
        expect(signalCheck(week([-84, -84, -84, -84, -84, -84, -84]), TODAY, 'weak').state).to.equal('weak');
        expect(signalCheck(week([-80, -80, -86, -80, -81, -80, -80]), TODAY, 'weak').state).to.equal('ok');
        expect(signalCheck(week([-80, -86, -86, -80, -80, -80, -80]), TODAY, 'weak').state).to.equal('weak');
    });

    it('does not count today and days older than 7 days', () => {
        const days: SignalDay[] = [
            { day: TODAY, count: 50, rssiMedian: -95 },
            ...week([-60, -60, -60, -60, -60, -60, -60]),
            { day: '2026-12-12', count: 50, rssiMedian: -95 },
        ];
        const result = signalCheck(days, TODAY, 'ok');
        expect(result).to.deep.equal({ state: 'ok', median: -60 });
    });
});

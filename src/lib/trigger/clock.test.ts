import { expect } from 'chai';
import { ManualClock } from './clock';

describe('manual clock', () => {
    it('runs due timers in time order without real waiting', async () => {
        const clock = new ManualClock(1_000);
        const seen: string[] = [];
        clock.setTimeout(() => seen.push(`b@${clock.now()}`), 200);
        clock.setTimeout(() => seen.push(`a@${clock.now()}`), 100);
        await clock.advance(150);
        expect(seen).to.deep.equal(['a@1100']);
        expect(clock.now()).to.equal(1_150);
        await clock.advance(100);
        expect(seen).to.deep.equal(['a@1100', 'b@1200']);
        expect(clock.now()).to.equal(1_250);
    });

    it('cancels timers and awaits asynchronous callbacks, also timers they start', async () => {
        const clock = new ManualClock(0);
        const seen: number[] = [];
        const handle = clock.setTimeout(() => seen.push(1), 10);
        clock.clearTimeout(handle);
        clock.setTimeout(async () => {
            await Promise.resolve();
            seen.push(2);
            clock.setTimeout(() => seen.push(3), 5);
        }, 20);
        await clock.advance(30);
        expect(seen).to.deep.equal([2, 3]);
        expect(clock.pending()).to.equal(0);
    });
});

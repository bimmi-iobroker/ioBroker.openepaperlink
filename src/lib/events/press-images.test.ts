import { expect } from 'chai';
import type { HeldPress, RenderAnswer } from '../content/content-service';
import { ManualClock } from '../trigger/clock';
import { pressLimitOf } from '../trigger/trigger-config';
import type { TagPress } from './button-events';
import { MAX_RETRIES, PressImages, RETRY_MS, START_DELAY_MS } from './press-images';

const MAC = '0000021EAABBCCDD';
const DUE = `tags.${MAC}.events.imageDue`;
const HOUR = 60 * 60_000;
const START = new Date(2026, 11, 1, 20, 0).getTime();
const MIDNIGHT = new Date(2026, 11, 2).getTime();

class Bench {
    public readonly clock = new ManualClock(START);
    public readonly states = new Map<string, ioBroker.StateValue>([
        [`tags.${MAC}.content.source`, 'layout'],
        [`tags.${MAC}.content.layout`, 'kitchen'],
    ]);
    public readonly sends: number[] = [];
    public readonly drawn: { readAt: number; unchanged: boolean }[] = [];
    public quietEnd: number | undefined;
    public mayAct = true;
    public held?: HeldPress;
    public answer: RenderAnswer = { ok: true };
    public images = this.create();

    public create(): PressImages {
        return new PressImages(
            {
                log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
                getState: id => Promise.resolve(this.states.get(id)),
                setState: (id, value) => Promise.resolve(void this.states.set(id, value)),
                dueImages: () => Promise.resolve({ [MAC]: this.states.get(DUE) ?? null }),
                send: async mac => {
                    this.sends.push(this.clock.now());
                    if (this.held) {
                        await this.images.hold(mac, this.held);
                        return { ok: true, skipped: 'pressLimit' };
                    }
                    return this.answer;
                },
                drawn: (_mac, readAt, unchanged) => Promise.resolve(void this.drawn.push({ readAt, unchanged })),
                quietUntil: () =>
                    Promise.resolve(
                        this.quietEnd !== undefined && this.clock.now() < this.quietEnd ? this.quietEnd : undefined,
                    ),
                allowed: () => this.mayAct,
            },
            this.clock,
        );
    }

    public press(change: Partial<TagPress> = {}): Promise<void> {
        return this.images.onPress({ mac: MAC, kind: 'button', button: 1, at: 0, count: 1, late: false, ...change });
    }
}

describe('images after a button press', () => {
    let b: Bench;

    beforeEach(() => {
        b = new Bench();
    });

    it('draws at once, also in the quiet time, and tells the scheduler', async () => {
        b.quietEnd = START + HOUR;
        await b.press();
        expect(b.sends).to.deep.equal([START]);
        expect(b.drawn).to.deep.equal([{ readAt: START, unchanged: false }]);
        b.answer = { ok: true, skipped: 'unchanged' };
        await b.press();
        expect(b.drawn[1].unchanged).to.equal(true);
        expect(b.states.get(DUE)).to.equal(undefined);
        expect(b.clock.pending()).to.equal(0);
    });

    it('draws nothing for NFC, for contents of the AP, without a layout or where it is not allowed', async () => {
        await b.press({ kind: 'nfc', button: undefined });
        b.states.set(`tags.${MAC}.content.source`, 'ap');
        await b.press();
        b.states.set(`tags.${MAC}.content.source`, 'layout');
        b.states.set(`tags.${MAC}.content.layout`, '');
        await b.press();
        b.states.set(`tags.${MAC}.content.layout`, 'kitchen');
        b.mayAct = false;
        await b.press();
        expect(b.sends).to.have.length(0);
    });

    it('at the limit: catches up exactly once on the next day, after the quiet time', async () => {
        b.held = { at: MIDNIGHT, why: 'limit', quiet: true };
        await b.press();
        await b.press();
        expect(b.states.get(DUE)).to.equal(true);
        expect(b.drawn).to.have.length(0);
        b.held = undefined;
        b.quietEnd = MIDNIGHT + 6 * HOUR;
        await b.clock.advanceTo(b.quietEnd - 1);
        expect(b.sends).to.have.length(2);
        await b.clock.advance(48 * HOUR);
        expect(b.sends.slice(2)).to.deep.equal([b.quietEnd]);
        expect(b.states.get(DUE)).to.equal(false);
    });

    it('catches up after the sleep time of the AP without waiting for the quiet time', async () => {
        b.held = { at: START + HOUR, why: 'sleep', quiet: false };
        b.quietEnd = START + 5 * HOUR;
        await b.press();
        b.held = undefined;
        await b.clock.advance(HOUR);
        expect(b.sends).to.deep.equal([START, START + HOUR]);
    });

    it('any other send of the layout cancels the catch-up', async () => {
        b.held = { at: MIDNIGHT, why: 'limit', quiet: true };
        await b.press();
        await b.images.done(MAC);
        expect(b.states.get(DUE)).to.equal(false);
        await b.clock.advance(48 * HOUR);
        expect(b.sends).to.have.length(1);
    });

    it('catches up after a restart, and waits for the quiet time then', async () => {
        b.held = { at: MIDNIGHT, why: 'limit', quiet: true };
        await b.press();
        b.images.stop();
        expect(b.clock.pending()).to.equal(0);
        expect(b.states.get(DUE)).to.equal(true);
        b.held = undefined;
        b.quietEnd = START + HOUR;
        b.images = b.create();
        await b.images.start();
        await b.clock.advance(START_DELAY_MS);
        expect(b.sends).to.have.length(1);
        await b.clock.advanceTo(b.quietEnd);
        expect(b.sends).to.have.length(2);
        expect(b.states.get(DUE)).to.equal(false);
    });

    it('tries a failed catch-up again after 30 min and stops when the layout is no longer assigned', async () => {
        b.states.set(DUE, true);
        b.answer = { ok: false, error: 'no AP available for this tag' };
        await b.images.start();
        await b.clock.advance(START_DELAY_MS + RETRY_MS);
        expect(b.sends).to.deep.equal([START + START_DELAY_MS, START + START_DELAY_MS + RETRY_MS]);
        b.states.set(`tags.${MAC}.content.source`, 'ap');
        await b.clock.advance(5 * RETRY_MS);
        expect(b.sends).to.have.length(2);
        expect(b.states.get(DUE)).to.equal(false);
        expect(b.clock.pending()).to.equal(0);
    });

    it('tries a failed image after a press again, respects the quiet time then and gives up in the end', async () => {
        b.answer = { ok: false, error: 'upload failed' };
        await b.press();
        expect(b.states.get(DUE)).to.equal(true);
        b.quietEnd = START + HOUR;
        await b.clock.advance(RETRY_MS);
        expect(b.sends).to.deep.equal([START]);
        await b.clock.advance(RETRY_MS);
        expect(b.sends).to.deep.equal([START, START + HOUR]);
        await b.clock.advance(48 * HOUR);
        expect(b.sends).to.have.length(1 + MAX_RETRIES);
        expect(b.clock.pending()).to.equal(0);
        expect(b.states.get(DUE)).to.equal(true);
        b.answer = { ok: true };
        await b.press();
        expect(b.states.get(DUE)).to.equal(false);
    });

    it('still respects the quiet time when the sleep time of the AP holds the image back once more', async () => {
        b.states.set(DUE, true);
        b.held = { at: START + 2 * HOUR, why: 'sleep', quiet: false };
        await b.images.start();
        await b.clock.advance(START_DELAY_MS);
        b.held = undefined;
        b.quietEnd = START + 6 * HOUR;
        await b.clock.advanceTo(START + 2 * HOUR);
        expect(b.sends).to.have.length(1);
        await b.clock.advanceTo(b.quietEnd);
        expect(b.sends).to.deep.equal([START + START_DELAY_MS, b.quietEnd]);
    });

    it('a press found too late waits for the end of the quiet time', async () => {
        b.quietEnd = START + HOUR;
        await b.press({ late: true });
        expect(b.sends).to.have.length(0);
        expect(b.states.get(DUE)).to.equal(true);
        await b.clock.advance(HOUR);
        expect(b.sends).to.deep.equal([b.quietEnd]);
    });

    it('the tag can lower the limit of the instance, not raise it', () => {
        expect(pressLimitOf(undefined, undefined)).to.equal(20);
        expect(pressLimitOf('', undefined)).to.equal(20);
        expect(pressLimitOf(0, undefined)).to.equal(0);
        expect(pressLimitOf(20, 5)).to.equal(5);
        expect(pressLimitOf(20, 50)).to.equal(20);
        expect(pressLimitOf(20, 0)).to.equal(0);
    });
});

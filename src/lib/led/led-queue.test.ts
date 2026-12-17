import { expect } from 'chai';
import type { TagRecord } from '../ap/types';
import type { MergedTag } from '../tags/tag-registry';
import { ManualClock } from '../trigger/clock';
import { LED_STOP } from './led-pattern';
import { LED_HOLD_MS, LedQueue } from './led-queue';

const MAC = '0000021EAABBCCDD';
const RED = '21e0321e0000000000000900';
const GREEN = '211c321e0000000000000900';

class Refused extends Error {}

interface Setup {
    clock: ManualClock;
    events: string[];
    records: Record<string, { pending: number; hash: string; lastseen: number }>;
    state: { busy: boolean; failure: Error | undefined; linkAp: string | undefined };
    queue: LedQueue;
    releasing: { work: () => Promise<void> };
}

function setup(drawing = 'one'): Setup {
    const clock = new ManualClock();
    const events: string[] = [];
    const records: Setup['records'] = {
        one: { pending: 0, hash: 'ab'.repeat(8), lastseen: 0 },
        two: { pending: 0, hash: 'ab'.repeat(8), lastseen: 0 },
    };
    const state: Setup['state'] = { busy: false, failure: undefined, linkAp: 'one' };
    const releasing = { work: () => Promise.resolve() };
    const queue: LedQueue = new LedQueue(
        {
            log: { debug: () => undefined, info: () => undefined, warn: text => events.push(`warn ${text}`) },
            tag: mac =>
                mac === MAC
                    ? ({
                          mac,
                          isApDisplay: false,
                          linkAp: state.linkAp,
                          drawingAp: drawing,
                          entries: new Map(Object.entries(records)) as unknown as Map<string, TagRecord>,
                      } as MergedTag)
                    : undefined,
            flash: (ap, _mac, hex) => {
                events.push(`flash ${ap} ${hex}`);
                return state.failure ? Promise.reject(state.failure) : Promise.resolve();
            },
            refused: error => error instanceof Refused,
            imageBusy: () => state.busy,
            released: () => {
                events.push(`released ${queue.holds(MAC) ?? 'free'}`);
                return releasing.work();
            },
            imageCompleted: (_mac, ap) => {
                events.push(`image ${ap}`);
                return Promise.resolve();
            },
            taken: (_mac, hex) => events.push(`taken ${hex}`),
        },
        clock,
    );
    return { clock, events, records, state, queue, releasing };
}

describe('LED commands between the images', () => {
    it('gives the pattern to the linked AP and holds images back until the tag took it', async () => {
        const { events, queue, records } = setup();
        expect(await queue.request(MAC, RED)).to.deep.equal({ ok: true, ap: 'one' });
        expect(queue.holds(MAC)).to.equal('wait');
        records.one.pending = 1;
        await queue.onTag(MAC, 'one');
        expect(queue.holds(MAC)).to.equal('wait');
        expect(queue.complete(MAC, 'one')).to.equal('led');
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events).to.deep.equal([`flash one ${RED}`, `taken ${RED}`, 'released free']);
    });

    it('counts the report of the other AP once to the LED, a later one to an image', async () => {
        const { clock, queue } = setup('two');
        await queue.request(MAC, RED);
        expect(queue.complete(MAC, 'one')).to.equal('led');
        expect(queue.complete(MAC, 'two')).to.equal('led');
        expect(queue.complete(MAC, 'two')).to.equal('image');
        expect(queue.complete(MAC, 'one')).to.equal('image');
        await queue.request(MAC, RED);
        expect(queue.complete(MAC, 'one')).to.equal('led');
        await clock.advance(31_000);
        expect(queue.complete(MAC, 'two')).to.equal('image');
        expect(queue.complete(MAC, 'two', 'cd'.repeat(8))).to.equal('led');
        expect(queue.complete(MAC, 'two', 'cd'.repeat(8))).to.equal('image');
    });

    it('waits while a transfer is open at any AP or an image is on its way, the newest pattern wins', async () => {
        const { events, queue, records, state } = setup();
        records.two.pending = 1;
        expect(await queue.request(MAC, RED)).to.deep.equal({ ok: true, ap: 'one', waiting: true });
        records.two.pending = 0;
        state.busy = true;
        await queue.onTag(MAC, 'two');
        expect((await queue.request(MAC, GREEN)).waiting).to.equal(true);
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events).to.deep.equal([]);
        state.busy = false;
        await queue.tick();
        expect(events).to.deep.equal([`flash one ${GREEN}`]);
        await queue.request(MAC, LED_STOP);
        queue.complete(MAC, 'one');
        await queue.onTag(MAC, 'one');
        expect(events.filter(event => event.startsWith('flash'))).to.deep.equal([
            `flash one ${GREEN}`,
            `flash one ${LED_STOP}`,
        ]);
    });

    it('lets an image pass after two minutes and then tells the reports apart by the hash', async () => {
        const { clock, events, queue, records } = setup();
        await queue.request(MAC, RED);
        records.one.pending = 1;
        await clock.advance(LED_HOLD_MS - 1);
        expect(queue.holds(MAC)).to.equal('wait');
        await clock.advance(1);
        expect(queue.holds(MAC)).to.equal('pass');
        expect(events.pop()).to.equal('released pass');
        expect(queue.complete(MAC, 'one')).to.equal('later');
        records.one.hash = 'cd'.repeat(8);
        await queue.onTag(MAC, 'one');
        expect(events.pop()).to.equal('image one');
        expect(queue.holds(MAC)).to.equal('pass');
        expect(queue.complete(MAC, 'one')).to.equal('later');
        records.one.hash = RED.slice(0, 16);
        await queue.onTag(MAC, 'one');
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events.slice(-2)).to.deep.equal([`taken ${RED}`, 'released free']);
    });

    it('decides by the hash of a full read at once', async () => {
        const { clock, queue } = setup();
        await queue.request(MAC, RED);
        await clock.advance(LED_HOLD_MS);
        expect(queue.complete(MAC, 'one', 'cd'.repeat(8))).to.equal('image');
        expect(queue.complete(MAC, 'one', RED.slice(0, 16))).to.equal('led');
    });

    it('counts an undecided report to the LED when no tag message follows', async () => {
        const { clock, events, queue } = setup();
        await queue.request(MAC, RED);
        await clock.advance(LED_HOLD_MS);
        expect(queue.complete(MAC, 'one')).to.equal('later');
        await clock.advance(10_000);
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events).to.include(`taken ${RED}`);
    });

    it('notices a pattern the tag took while the connection was down, but not from an equal older one', async () => {
        const { events, queue, records } = setup();
        await queue.request(MAC, RED);
        records.one.hash = RED.slice(0, 16);
        await queue.onTag(MAC, 'one');
        expect(events).to.include(`taken ${RED}`);
        await queue.request(MAC, RED);
        await queue.onTag(MAC, 'one');
        expect(queue.holds(MAC)).to.equal('wait');
    });

    it('gives up a pattern without report one minute after the next check-in', async () => {
        const { clock, events, queue, records } = setup();
        await queue.request(MAC, RED);
        await clock.advance(40_000);
        records.one.lastseen = clock.now() / 1000;
        records.one.pending = 1;
        await clock.advance(61_000);
        await queue.tick();
        expect(queue.holds(MAC)).to.equal('wait');
        records.one.pending = 0;
        await queue.tick();
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events).to.not.include(`taken ${RED}`);
        expect(events.pop()).to.equal('released free');
    });

    it('gives up a lost pattern although the tag checks in every 40 s, and leaves the next report to the image', async () => {
        const { clock, events, queue, records } = setup();
        await queue.request(MAC, RED);
        for (let passed = 0; passed < 160; passed += 40) {
            await clock.advance(40_000);
            records.one.lastseen = clock.now() / 1000;
            await queue.onTag(MAC, 'one');
        }
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events).to.not.include(`taken ${RED}`);
        expect(queue.complete(MAC, 'one')).to.equal('image');
        expect(queue.complete(MAC, 'two', 'cd'.repeat(8))).to.equal('image');
        expect(await queue.request(MAC, GREEN)).to.include({ ok: true, ap: 'one' });
    });

    it('does not take a late report of the image before for the LED command', async () => {
        const { clock, queue } = setup('two');
        expect(queue.complete(MAC, 'one')).to.equal('image');
        await queue.request(MAC, RED);
        expect(queue.complete(MAC, 'two')).to.equal('image');
        expect(queue.holds(MAC)).to.equal('wait');
        expect(queue.complete(MAC, 'one')).to.equal('led');
        await clock.advance(11 * 60_000);
        expect(queue.complete(MAC, 'two', 'cd'.repeat(8))).to.equal('image');
    });

    it('sends a waiting pattern when the image is done after the tag message of the same check-in', async () => {
        const { events, queue, state } = setup();
        state.busy = true;
        await queue.request(MAC, RED);
        await queue.onTag(MAC, 'one');
        expect(events).to.deep.equal([]);
        state.busy = false;
        await queue.afterImage(MAC);
        expect(events).to.deep.equal([`flash one ${RED}`]);
    });

    it('hands out what waited before it sends the next pattern', async () => {
        const { events, queue, records, releasing } = setup();
        await queue.request(MAC, RED);
        await queue.request(MAC, GREEN);
        let sent = (): void => undefined;
        releasing.work = () =>
            new Promise<void>(resolve => {
                sent = () => {
                    events.push('image sent');
                    resolve();
                };
            });
        records.one.hash = RED.slice(0, 16);
        const told = queue.onTag(MAC, 'one');
        await new Promise(resolve => setImmediate(resolve));
        expect(events).to.not.include(`flash one ${GREEN}`);
        sent();
        await told;
        expect(events.slice(-2)).to.deep.equal(['image sent', `flash one ${GREEN}`]);
    });

    it('frees the images at once when the AP refuses, but not when the answer is missing', async () => {
        const { events, queue, state } = setup();
        state.failure = new Refused('blocked');
        expect(await queue.request(MAC, RED)).to.deep.equal({ ok: false, ap: 'one', error: 'blocked' });
        expect(queue.holds(MAC)).to.equal(undefined);
        expect(events.pop()).to.equal('released free');
        state.failure = new Error('timeout');
        expect((await queue.request(MAC, RED)).ok).to.equal(false);
        expect(queue.holds(MAC)).to.equal('wait');
    });

    it('refuses unknown tags and tags without a linked AP, and forgets everything on stop', async () => {
        const { clock, queue, state } = setup();
        expect((await queue.request('FFFF', RED)).ok).to.equal(false);
        state.linkAp = undefined;
        expect((await queue.request(MAC, RED)).ok).to.equal(false);
        state.linkAp = 'one';
        await queue.request(MAC, RED);
        queue.stop();
        expect(clock.pending()).to.equal(0);
        expect(queue.holds(MAC)).to.equal(undefined);
    });
});

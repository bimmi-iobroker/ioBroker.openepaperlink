import { expect } from 'chai';
import type { TagRecord } from '../ap/types';
import { TagRegistry } from '../tags/tag-registry';
import { ButtonEvents, type TagPress } from './button-events';

const MAC = '0000021EAABBCCDD';
const START = Date.UTC(2026, 11, 1, 20, 0, 0);

class Bench {
    public time = START;
    public readonly states = new Map<string, ioBroker.StateValue>();
    public readonly written: string[] = [];
    public readonly created = new Set<string>();
    public readonly warnings: string[] = [];
    public readonly presses: TagPress[] = [];
    public registry = new TagRegistry(['ap1', 'ap2']);
    public events!: ButtonEvents;
    public readonly clock: Record<string, number> = { ap1: 0, ap2: 0 };
    public readonly offline = new Set<string>();

    public constructor() {
        this.restart();
    }

    public restart(): void {
        this.registry = new TagRegistry(['ap1', 'ap2']);
        this.events = new ButtonEvents(
            {
                log: { warn: text => this.warnings.push(text), debug: () => undefined },
                getState: id => Promise.resolve(this.states.get(id)),
                setState: (id, value) => {
                    this.states.set(id, value);
                    this.written.push(id.split('.').at(-1)!);
                    return Promise.resolve();
                },
                ensureStates: (_mac, names) => {
                    names.forEach(name => this.created.add(name));
                    return Promise.resolve();
                },
                connected: ap => !this.offline.has(ap),
            },
            () => this.time,
        );
        this.events.onPress(press => void this.presses.push(press));
    }

    public async report(
        ap: 'ap1' | 'ap2',
        reason: number,
        change: Partial<TagRecord> = {},
        sync = false,
    ): Promise<void> {
        const record = {
            mac: MAC,
            wakeupReason: reason,
            isexternal: ap !== 'ap2',
            lastseen: Math.floor(this.time / 1000) + this.clock[ap],
            contentMode: ap === 'ap1' ? 24 : 12,
            hwType: 0x2e,
            ...change,
        } as TagRecord;
        await this.events.note(ap, record, this.registry.update(ap, record, this.time), sync);
        await new Promise(resolve => setImmediate(resolve));
    }

    public async both(reason: number, change: Partial<TagRecord> = {}): Promise<void> {
        await this.report('ap2', reason, change);
        await this.report('ap1', reason, change);
    }

    public get count(): number {
        return Number(this.states.get(`tags.${MAC}.events.buttonCount`) ?? 0);
    }

    public event(name: string): ioBroker.StateValue | undefined {
        return this.states.get(`tags.${MAC}.events.${name}`);
    }
}

describe('button events', () => {
    let b: Bench;

    beforeEach(async () => {
        b = new Bench();
        await b.both(0);
        b.time += 30_000;
    });

    it('counts a press once, though both APs report it, one of them twice and with another clock', async () => {
        b.clock.ap1 = 2;
        await b.report('ap2', 4);
        b.time += 40;
        await b.report('ap1', 4);
        b.time += 60;
        await b.report('ap2', 4);
        expect(b.count).to.equal(1);
        expect(b.event('button1')).to.equal(START + 30_000);
        expect(b.event('lastButton')).to.equal(1);
        expect(b.written).to.deep.equal(['button1', 'lastButton', 'buttonCount']);
        expect(b.presses).to.deep.equal([
            { mac: MAC, kind: 'button', button: 1, at: START + 30_000, count: 1, late: false },
        ]);
    });

    it('counts a second press of the same button 3 s later', async () => {
        await b.both(4);
        const first = b.event('button1');
        b.time += 3_000;
        await b.both(4);
        expect(b.count).to.equal(2);
        expect(b.event('button1')).to.not.equal(first);
    });

    it('counts a press 0.5 s after an ordinary check-in and another button at once', async () => {
        await b.both(0);
        b.time += 500;
        await b.both(5);
        expect([b.count, b.event('lastButton')]).to.deep.equal([1, 2]);
        b.time += 500;
        await b.both(4);
        expect([b.count, b.event('lastButton')]).to.deep.equal([2, 1]);
    });

    it('does not count a standing reason again: same time stamp, below 1 s, or later than 15 s', async () => {
        await b.both(4);
        const lastseen = Math.floor(b.time / 1000);
        b.time += 5_000;
        await b.both(4, { lastseen });
        expect(b.count).to.equal(1);
        b.time += 10_500;
        await b.both(4);
        expect(b.count).to.equal(1);
        await b.both(0);
        b.time += 30_000;
        await b.both(4);
        expect(b.count).to.equal(2);
        b.time += 900;
        await b.both(4, { lastseen: Math.floor(b.time / 1000) + 1 });
        expect(b.count).to.equal(2);
    });

    it('counts button 3 once during ten short check-ins that keep the reason', async () => {
        await b.both(6);
        for (let i = 0; i < 10; i++) {
            b.time += i === 0 ? 5_000 : 30_000;
            await b.both(6);
        }
        expect(b.count).to.equal(1);
        expect([...b.created]).to.include('events.button3');
        await b.both(0);
        b.time += 30_000;
        await b.both(6);
        expect(b.count).to.equal(2);
    });

    it('ignores an old reason the other AP writes back', async () => {
        await b.both(4);
        b.time += 10_000;
        await b.report('ap2', 0);
        b.time += 1_000;
        await b.report('ap2', 4);
        expect(b.count).to.equal(1);
    });

    it('goes on counting while the other AP, which still holds the reason, is not connected', async () => {
        await b.both(4);
        b.offline.add('ap1');
        for (let press = 0; press < 3; press++) {
            b.time += 60_000;
            await b.report('ap2', 0);
            b.time += 60_000;
            await b.report('ap2', 4);
        }
        expect(b.count).to.equal(4);
    });

    it('counts NFC as an event of its own, not as a button', async () => {
        await b.both(3);
        expect(b.event('nfc')).to.equal(START + 30_000);
        expect(b.event('buttonCount')).to.equal(undefined);
        expect(b.presses.map(press => [press.kind, press.button])).to.deep.equal([['nfc', undefined]]);
    });

    it('ignores other wake-up reasons', async () => {
        for (const reason of [0, 2, 14, 15, 224, 252, 254]) {
            await b.both(reason);
            b.time += 2_000;
        }
        expect(b.presses).to.have.length(0);
    });

    it('counts at the AP with the newest record when the connecting AP is not set up', async () => {
        b.registry = new TagRegistry(['ap1']);
        await b.report('ap1', 4, { isexternal: true });
        expect(b.count).to.equal(1);
    });

    it('does not count a standing reason again after a restart, but a newer press', async () => {
        await b.both(4);
        b.restart();
        b.time += 4_000;
        await b.report('ap1', 4, { lastseen: Math.floor((START + 32_000) / 1000) }, true);
        await b.report('ap2', 4, { lastseen: Math.floor((START + 32_000) / 1000) }, true);
        expect(b.count).to.equal(1);
        b.restart();
        b.time += 60_000;
        await b.report('ap2', 4, {}, true);
        expect(b.count).to.equal(2);
        expect(b.presses.at(-1)?.late).to.equal(false);
    });

    it('does not count button 3 again after a restart during its short check-ins', async () => {
        await b.both(6);
        b.time += 200_000;
        b.restart();
        await b.report('ap2', 6, {}, true);
        b.time += 30_000;
        await b.report('ap2', 6);
        expect(b.count).to.equal(1);
    });

    it('ignores a stored time in the future', async () => {
        b.states.set(`tags.${MAC}.events.button1`, b.time + 86_400_000);
        b.restart();
        await b.report('ap2', 4, {}, true);
        expect(b.event('button1')).to.equal(b.time);
    });

    it('marks a press older than 5 min from a full list as late, with its real time', async () => {
        const pressed = b.time;
        b.time += 6 * 60_000;
        await b.report('ap2', 4, { lastseen: pressed / 1000 }, true);
        expect(b.presses).to.deep.equal([{ mac: MAC, kind: 'button', button: 1, at: pressed, count: 1, late: true }]);
    });

    it('never calls a live message late and takes the receive time, also with a wrong AP clock', async () => {
        b.clock.ap2 = -3_600;
        await b.report('ap2', 4);
        expect(b.presses.map(press => [press.at, press.late])).to.deep.equal([[b.time, false]]);
        b.clock.ap2 = 7_200;
        b.time += 30_000;
        await b.report('ap2', 0);
        b.time += 30_000;
        await b.report('ap2', 4, {}, true);
        expect(b.presses.at(-1)?.at).to.equal(b.time);
    });

    it('runs the listeners in order, one press after the other, and goes on after a failing one', async () => {
        const order: string[] = [];
        b.events.onPress(async press => {
            await new Promise(resolve => setTimeout(resolve, press.count === 1 ? 20 : 0));
            order.push(`a${press.count}`);
        });
        b.events.onPress(press => {
            order.push(`b${press.count}`);
            throw new Error('broken');
        });
        b.events.onPress(press => void order.push(`c${press.count}`));
        await b.both(4);
        b.time += 2_000;
        await b.both(4);
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(order).to.deep.equal(['a1', 'b1', 'c1', 'a2', 'b2', 'c2']);
        expect(b.warnings).to.have.length(2);
    });

    it('forgets a removed tag', async () => {
        await b.both(4);
        b.events.forget(MAC);
        b.states.clear();
        b.time += 60_000;
        await b.report('ap2', 4);
        expect(b.count).to.equal(1);
    });
});

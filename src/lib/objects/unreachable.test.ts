import { expect } from 'chai';
import { apStateDefs, tagStateDefs } from './object-defs';
import { UNREACHABLE_OF, syncUnreachable, writeReachable, type ReachabilityHost } from './unreachable';

class FakeStates implements ReachabilityHost {
    public readonly values = new Map<string, ioBroker.StateValue>();
    public readonly writes: [string, boolean][] = [];

    public getState(id: string): Promise<ioBroker.State | null | undefined> {
        return Promise.resolve(
            this.values.has(id) ? ({ val: this.values.get(id), ack: true } as ioBroker.State) : null,
        );
    }

    public setStateChanged(id: string, value: boolean): Promise<unknown> {
        if (this.values.get(id) !== value) {
            this.writes.push([id, value]);
            this.values.set(id, value);
        }
        return Promise.resolve();
    }
}

describe('unreachable states (indicator.maintenance.unreach)', () => {
    it('exist for every state with the role indicator.reachable, read-only and boolean', () => {
        const defs = [
            ...apStateDefs().map(def => ({ ...def, id: `aps.${def.id}` })),
            ...tagStateDefs(['ap1'], {}).map(def => ({ ...def, id: `tags.${def.id}` })),
        ];
        const reachable = defs.filter(def => def.role === 'indicator.reachable').map(def => def.id);
        expect(reachable).to.deep.equal(['aps.info.online', 'tags.status.available']);
        for (const id of reachable) {
            const [prefix, ...rest] = id.split('.');
            const partner = `${prefix}.${UNREACHABLE_OF[rest.join('.') as keyof typeof UNREACHABLE_OF]}`;
            const def = defs.find(entry => entry.id === partner);
            expect(def, partner).to.include({ type: 'boolean', role: 'indicator.maintenance.unreach' });
            expect(def?.write ?? false).to.equal(false);
            expect(def?.read ?? true).to.equal(true);
        }
    });

    it('keep the old reachable states unchanged', () => {
        expect(apStateDefs().find(def => def.id === 'info.online')).to.include({ role: 'indicator.reachable' });
        expect(tagStateDefs(['ap1'], {}).find(def => def.id === 'status.available')).to.include({
            role: 'indicator.reachable',
        });
    });

    it('are written together with the reachable state, always as its opposite', async () => {
        const states = new FakeStates();
        await writeReachable(states, 'aps.ap1', 'info.online', true);
        expect(states.values.get('aps.ap1.info.online')).to.equal(true);
        expect(states.values.get('aps.ap1.info.unreachable')).to.equal(false);
        await writeReachable(states, 'tags.0000021EAABBCCDD', 'status.available', false);
        expect(states.values.get('tags.0000021EAABBCCDD.status.available')).to.equal(false);
        expect(states.values.get('tags.0000021EAABBCCDD.status.unreachable')).to.equal(true);
        await writeReachable(states, 'aps.ap1', 'info.online', false);
        expect(states.values.get('aps.ap1.info.unreachable')).to.equal(true);
    });

    it('write only on a change', async () => {
        const states = new FakeStates();
        await writeReachable(states, 'aps.ap1', 'info.online', false);
        await writeReachable(states, 'aps.ap1', 'info.online', false);
        expect(states.writes).to.have.length(2);
    });

    it('take the opposite of the stored reachable state on the start after an update', async () => {
        const states = new FakeStates();
        states.values.set('tags.0000021EAABBCCDD.status.available', true);
        states.values.set('aps.ap1.info.online', false);
        expect(await syncUnreachable(states, 'tags.0000021EAABBCCDD', 'status.available')).to.equal(true);
        expect(await syncUnreachable(states, 'aps.ap1', 'info.online')).to.equal(true);
        expect(states.values.get('tags.0000021EAABBCCDD.status.unreachable')).to.equal(false);
        expect(states.values.get('aps.ap1.info.unreachable')).to.equal(true);
    });

    it('stay without a value when the reachable state has none', async () => {
        const states = new FakeStates();
        states.values.set('tags.0000021EAABBCCDD.status.available', null);
        expect(await syncUnreachable(states, 'tags.0000021EAABBCCDD', 'status.available')).to.equal(false);
        expect(await syncUnreachable(states, 'aps.ap2', 'info.online')).to.equal(false);
        expect(states.writes).to.deep.equal([]);
    });
});

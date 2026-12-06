import { expect } from 'chai';
import { LatestQueue } from './latest-queue';

interface Gate {
    promise: Promise<void>;
    open: () => void;
}

function gate(): Gate {
    let open = (): void => undefined;
    const promise = new Promise<void>(resolve => {
        open = resolve;
    });
    return { promise, open };
}

describe('LatestQueue', () => {
    it('handles the items of one key one after the other, keeping only the newest waiting one', async () => {
        const handled: string[] = [];
        const first = gate();
        const queue = new LatestQueue<string>(async (_key, item) => {
            handled.push(`start ${item}`);
            if (item === 'a') {
                await first.promise;
            }
            handled.push(`end ${item}`);
        });
        void queue.push('ap1', 'a');
        void queue.push('ap1', 'b');
        void queue.push('ap1', 'c');
        expect(handled).to.deep.equal(['start a']);
        first.open();
        await queue.idle('ap1');
        expect(handled).to.deep.equal(['start a', 'end a', 'start c', 'end c']);
    });

    it('runs different keys independently', async () => {
        const handled: string[] = [];
        const blocked = gate();
        const queue = new LatestQueue<string>(async (key, item) => {
            if (key === 'ap1') {
                await blocked.promise;
            }
            handled.push(`${key} ${item}`);
        });
        void queue.push('ap1', 'a');
        await queue.push('ap2', 'b');
        expect(handled).to.deep.equal(['ap2 b']);
        blocked.open();
        await queue.idle('ap1');
        expect(handled).to.deep.equal(['ap2 b', 'ap1 a']);
    });

    it('goes on after a failing item and reports the error', async () => {
        const handled: string[] = [];
        const errors: string[] = [];
        const first = gate();
        const queue = new LatestQueue<string>(
            async (_key, item) => {
                await first.promise;
                if (item === 'a') {
                    throw new Error('broken');
                }
                handled.push(item);
            },
            error => errors.push((error as Error).message),
        );
        void queue.push('ap1', 'a');
        void queue.push('ap1', 'b');
        first.open();
        await queue.idle('ap1');
        expect(errors).to.deep.equal(['broken']);
        expect(handled).to.deep.equal(['b']);
        await queue.push('ap1', 'c');
        expect(handled).to.deep.equal(['b', 'c']);
    });
});

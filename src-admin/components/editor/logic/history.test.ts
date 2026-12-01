import { expect } from 'chai';
import { describe, it } from 'mocha';
import {
    breakCoalescing,
    canRedo,
    canUndo,
    createHistory,
    HISTORY_LIMIT,
    recordChange,
    redoHistory,
    undoHistory,
    type History,
} from './history';

describe('editor history', () => {
    it('undoes and redoes snapshots', () => {
        let history = createHistory<number>();
        expect(canUndo(history)).to.equal(false);
        history = recordChange(history, 0, { now: 0 });
        history = recordChange(history, 1, { now: 10 });
        const back = undoHistory(history, 2)!;
        expect(back.value).to.equal(1);
        expect(canRedo(back.history)).to.equal(true);
        const again = redoHistory(back.history, back.value)!;
        expect(again.value).to.equal(2);
        expect(again.history.past).to.deep.equal([0, 1]);
        expect(undoHistory(createHistory<number>(), 5)).to.equal(undefined);
        expect(redoHistory(createHistory<number>(), 5)).to.equal(undefined);
    });

    it('keeps at most 100 steps', () => {
        let history: History<number> = createHistory();
        for (let i = 0; i < 150; i++) {
            history = recordChange(history, i, { now: i * 5000 });
        }
        expect(HISTORY_LIMIT).to.equal(100);
        expect(history.past).to.have.length(100);
        expect(history.past[0]).to.equal(50);
    });

    it('merges changes with the same key inside the time span', () => {
        let history = createHistory<string>();
        history = recordChange(history, 'a', { coalesceKey: 'text:1', now: 0 });
        history = recordChange(history, 'ab', { coalesceKey: 'text:1', now: 500 });
        history = recordChange(history, 'abc', { coalesceKey: 'text:1', now: 1400 });
        expect(history.past).to.deep.equal(['a']);
        history = recordChange(history, 'abcd', { coalesceKey: 'text:1', now: 3000 });
        expect(history.past).to.deep.equal(['a', 'abcd']);
        history = recordChange(history, 'x', { coalesceKey: 'text:2', now: 3100 });
        expect(history.past).to.have.length(3);
    });

    it('does not merge without key, after a break or after undo', () => {
        let history = createHistory<number>();
        history = recordChange(history, 1, { now: 0 });
        history = recordChange(history, 2, { now: 1 });
        expect(history.past).to.have.length(2);
        history = recordChange(history, 3, { coalesceKey: 'k', now: 2 });
        history = breakCoalescing(history);
        history = recordChange(history, 4, { coalesceKey: 'k', now: 3 });
        expect(history.past).to.have.length(4);
        const back = undoHistory(history, 5)!;
        const after = recordChange(back.history, 4, { coalesceKey: 'k', now: 4 });
        expect(after.past).to.have.length(4);
    });

    it('drops the redo list on a new change', () => {
        let history = createHistory<number>();
        history = recordChange(history, 1, { now: 0 });
        const back = undoHistory(history, 2)!;
        expect(back.history.future).to.deep.equal([2]);
        const changed = recordChange(back.history, 1, { now: 10 });
        expect(changed.future).to.deep.equal([]);
    });

    it('merges a gesture of any length with an infinite window', () => {
        let history = createHistory<number>();
        history = recordChange(history, 0, { coalesceKey: 'drag', now: 0, windowMs: Infinity });
        history = recordChange(history, 1, { coalesceKey: 'drag', now: 60_000, windowMs: Infinity });
        expect(history.past).to.deep.equal([0]);
    });
});

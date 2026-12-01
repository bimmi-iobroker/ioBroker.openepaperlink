import { expect } from 'chai';
import { describe, it } from 'mocha';
import { keyToAction, NUDGE_COALESCE_KEY, type KeyContext } from './keyboard';

const context = (extra: Partial<KeyContext> = {}): KeyContext => ({
    dialogOpen: false,
    selectionCount: 1,
    view: 'embedded',
    ...extra,
});

describe('editor keyboard', () => {
    it('maps undo and redo with Ctrl or Cmd', () => {
        expect(keyToAction({ key: 'z', ctrlKey: true }, context())).to.deep.equal({ type: 'undo' });
        expect(keyToAction({ key: 'z', metaKey: true }, context())).to.deep.equal({ type: 'undo' });
        expect(keyToAction({ key: 'y', ctrlKey: true }, context())).to.deep.equal({ type: 'redo' });
        expect(keyToAction({ key: 'Z', ctrlKey: true, shiftKey: true }, context())).to.deep.equal({ type: 'redo' });
        expect(keyToAction({ key: 'z' }, context())).to.equal(undefined);
        expect(keyToAction({ key: 'z', ctrlKey: true }, context({ selectionCount: 0 }))).to.deep.equal({
            type: 'undo',
        });
    });

    it('deletes with Delete and Backspace only when something is selected', () => {
        expect(keyToAction({ key: 'Delete' }, context())).to.deep.equal({ type: 'delete' });
        expect(keyToAction({ key: 'Backspace' }, context())).to.deep.equal({ type: 'delete' });
        expect(keyToAction({ key: 'Delete' }, context({ selectionCount: 0 }))).to.equal(undefined);
    });

    it('moves by 1 px with arrows and 8 px with Shift, without snapping', () => {
        expect(keyToAction({ key: 'ArrowLeft' }, context())).to.deep.equal({
            type: 'move',
            dx: -1,
            dy: 0,
            snap: false,
            coalesceKey: NUDGE_COALESCE_KEY,
        });
        expect(keyToAction({ key: 'ArrowDown', shiftKey: true }, context())).to.include({ dx: 0, dy: 8 });
        expect(keyToAction({ key: 'ArrowUp' }, context())).to.include({ dx: 0, dy: -1 });
        expect(keyToAction({ key: 'ArrowRight', shiftKey: true }, context())).to.include({ dx: 8, dy: 0 });
        expect(keyToAction({ key: 'ArrowRight' }, context({ selectionCount: 0 }))).to.equal(undefined);
        expect(keyToAction({ key: 'ArrowRight', ctrlKey: true }, context())).to.equal(undefined);
    });

    it('duplicates, groups and ungroups', () => {
        expect(keyToAction({ key: 'd', ctrlKey: true }, context())).to.deep.equal({ type: 'duplicate' });
        expect(keyToAction({ key: 'd', ctrlKey: true }, context({ selectionCount: 0 }))).to.equal(undefined);
        expect(keyToAction({ key: 'g', ctrlKey: true }, context({ selectionCount: 2 }))).to.deep.equal({
            type: 'group',
        });
        expect(keyToAction({ key: 'g', ctrlKey: true }, context())).to.equal(undefined);
        expect(keyToAction({ key: 'G', ctrlKey: true, shiftKey: true }, context())).to.deep.equal({ type: 'ungroup' });
        expect(keyToAction({ key: 'a', ctrlKey: true }, context())).to.deep.equal({ type: 'selectAll' });
    });

    it('Escape clears the selection first, then leaves full screen', () => {
        expect(keyToAction({ key: 'Escape' }, context({ view: 'fullscreen' }))).to.deep.equal({
            type: 'select',
            ids: [],
        });
        expect(keyToAction({ key: 'Escape' }, context({ view: 'fullscreen', selectionCount: 0 }))).to.deep.equal({
            type: 'setView',
            view: 'embedded',
        });
        expect(keyToAction({ key: 'Escape' }, context({ selectionCount: 0 }))).to.equal(undefined);
    });

    it('leaves all keys to an open dialog or a text field', () => {
        const dialog = context({ dialogOpen: true, view: 'fullscreen', selectionCount: 0 });
        expect(keyToAction({ key: 'Escape' }, dialog)).to.equal(undefined);
        expect(keyToAction({ key: 'z', ctrlKey: true }, dialog)).to.equal(undefined);
        expect(keyToAction({ key: 'Delete' }, context({ inTextField: true }))).to.equal(undefined);
        expect(keyToAction({ key: 'ArrowLeft' }, context({ inTextField: true }))).to.equal(undefined);
    });

    it('ignores other keys and Alt combinations', () => {
        expect(keyToAction({ key: 'x' }, context())).to.equal(undefined);
        expect(keyToAction({ key: 'z', ctrlKey: true, altKey: true }, context())).to.equal(undefined);
        expect(keyToAction({ key: 'ArrowLeft', altKey: true }, context())).to.equal(undefined);
    });
});

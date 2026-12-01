import { expect } from 'chai';
import { afterEach, describe, it } from 'mocha';
import { createDraftStore, editorDrafts } from './draft-store';
import { createEditorState, editorReducer } from './editor-state';

describe('editor draft store', () => {
    afterEach(() => editorDrafts.clearAll());

    it('keeps drafts per instance and layout', () => {
        const store = createDraftStore<{ dirty: boolean; n: number }>();
        store.set('openepaperlink.0', 'main', { dirty: false, n: 1 });
        store.set('openepaperlink.1', 'main', { dirty: true, n: 2 });
        expect(store.get('openepaperlink.0', 'main')?.n).to.equal(1);
        expect(store.get('openepaperlink.1', 'main')?.n).to.equal(2);
        expect(store.get('openepaperlink.0', 'other')).to.equal(undefined);
        expect(store.hasUnsaved('openepaperlink.0')).to.equal(false);
        expect(store.hasUnsaved('openepaperlink.1')).to.equal(true);
        expect(store.hasUnsaved()).to.equal(true);
        expect(store.unsavedLayouts('openepaperlink.1')).to.deep.equal(['main']);
        store.clear('openepaperlink.1', 'main');
        expect(store.hasUnsaved()).to.equal(false);
        expect(store.unsavedLayouts('openepaperlink.1')).to.deep.equal([]);
        expect(store.hasUnsaved('missing')).to.equal(false);
    });

    it('clears one instance or everything', () => {
        const store = createDraftStore<{ dirty: boolean }>();
        store.set('a.0', 'x', { dirty: true });
        store.set('b.0', 'x', { dirty: true });
        store.clearAll('a.0');
        expect(store.get('a.0', 'x')).to.equal(undefined);
        expect(store.get('b.0', 'x')).to.deep.equal({ dirty: true });
        store.clearAll();
        expect(store.hasUnsaved()).to.equal(false);
    });

    it('lets the editor state survive an unmount (module memory)', () => {
        const layout = { schema: 1 as const, id: 'main', elements: [] };
        const edited = editorReducer(createEditorState(layout), {
            type: 'add',
            element: { type: 'box', x: 0, y: 0, w: 1, h: 1 },
        });
        editorDrafts.set('openepaperlink.0', 'main', edited);
        const restored = editorDrafts.get('openepaperlink.0', 'main');
        expect(restored).to.equal(edited);
        expect(editorDrafts.hasUnsaved()).to.equal(true);
        editorDrafts.set('openepaperlink.0', 'main', editorReducer(edited, { type: 'markSaved' }));
        expect(editorDrafts.hasUnsaved()).to.equal(false);
    });
});

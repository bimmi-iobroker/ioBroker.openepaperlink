import { expect } from 'chai';
import { describe, it } from 'mocha';
import type {
    BoxElement,
    GroupElement,
    Layout,
    LayoutElement,
    TextElement,
} from '../../../../packages/render/src/model';
import type { FontMetrics } from '../../../../packages/render/src/ttf';
import {
    absoluteElementBounds,
    createEditorState,
    DUPLICATE_OFFSET,
    editorReducer,
    type EditorAction,
    type EditorState,
    sendBlockedReason,
} from './editor-state';
import { findElement } from './tree';

const box = (id: string, x: number, y = 0, extra: Partial<BoxElement> = {}): BoxElement => ({
    type: 'box',
    id,
    x,
    y,
    w: 10,
    h: 10,
    ...extra,
});

const baseLayout = (): Layout => ({
    schema: 1,
    id: 'test',
    name: 'Test',
    size: { w: 296, h: 128 },
    elements: [box('a', 10, 10), box('b', 50, 10), box('c', 90, 10)],
});

function run(state: EditorState, ...actions: EditorAction[]): EditorState {
    return actions.reduce(editorReducer, state);
}

function ids(state: EditorState): (string | undefined)[] {
    return state.layout.elements.map(element => element.id);
}

function el(state: EditorState, id: string): LayoutElement {
    const found = findElement(state.layout.elements, id);
    if (!found) {
        throw new Error(`element ${id} missing`);
    }
    return found;
}

const noSnap = (): EditorState => createEditorState(baseLayout(), { snap: false });

describe('editor state: setup and load', () => {
    it('starts clean with defaults', () => {
        const state = createEditorState(baseLayout());
        expect(state).to.include({ zoom: 1, view: 'embedded', valueMode: 'live', grid: 4, snap: true, dirty: false });
        expect(state.selection).to.deep.equal([]);
        expect(state.labelSize).to.deep.equal({ w: 296, h: 128 });
    });

    it('fixes missing ids on load without becoming dirty and keeps view settings', () => {
        const layout: Layout = {
            schema: 1,
            id: 'x',
            size: 'tag',
            version: 7,
            elements: [{ type: 'box', x: 0, y: 0, w: 1, h: 1 }],
        };
        let state = run(
            noSnap(),
            { type: 'setView', view: 'fullscreen' },
            { type: 'setZoom', zoom: 3 },
            { type: 'setValueMode', mode: 'test' },
        );
        state = editorReducer(state, { type: 'load', layout });
        expect(state.layout.elements[0].id).to.equal('box_1');
        expect(state).to.include({ dirty: false, view: 'fullscreen', zoom: 3, valueMode: 'test', savedVersion: 7 });
        expect(state.history.past).to.have.length(0);
        expect(editorReducer(state, { type: 'load', layout, version: 9 }).savedVersion).to.equal(9);
    });
});

describe('editor state: elements', () => {
    it('adds elements with a stable unique id and selects them', () => {
        let state = run(noSnap(), { type: 'add', element: { type: 'box', x: 0, y: 0, w: 5, h: 5 } });
        expect(ids(state)).to.deep.equal(['a', 'b', 'c', 'box_1']);
        expect(state.selection).to.deep.equal(['box_1']);
        expect(state.dirty).to.equal(true);
        state = run(state, { type: 'add', element: { type: 'box', id: 'a', x: 0, y: 0, w: 5, h: 5 }, select: false });
        expect(ids(state)[4]).to.equal('box_2');
        expect(state.selection).to.deep.equal(['box_1']);
    });

    it('adds a tile with ids for all children and its parameters', () => {
        const state = run(noSnap(), {
            type: 'addTile',
            kind: 'header',
            font: 'Signika-SB.ttf',
            palette: ['white', 'black'],
        });
        const tile = state.layout.elements[3] as GroupElement;
        expect(tile.tile).to.equal('header');
        expect(tile.id).to.equal('group_1');
        expect(tile.elements.every(child => typeof child.id === 'string')).to.equal(true);
        expect(state.layout.params).to.deep.equal([{ key: 'title', type: 'string', default: 'Title' }]);
        const twice = run(state, { type: 'addTile', kind: 'header', font: 'f.ttf', palette: [], y: 40 });
        expect(twice.layout.params).to.have.length(1);
        expect(twice.layout.elements[4]).to.include({ y: 40 });
    });

    it('patches elements and removes undefined properties, never id or type', () => {
        let state = run(noSnap(), { type: 'update', ids: ['a', 'b'], patch: { fill: 'red' } });
        expect(el(state, 'a')).to.include({ fill: 'red' });
        expect(el(state, 'b')).to.include({ fill: 'red' });
        state = run(state, { type: 'update', ids: ['a'], patch: { fill: undefined, id: 'z', type: 'line' } as never });
        expect(el(state, 'a')).to.not.have.property('fill');
        expect(el(state, 'a').type).to.equal('box');
        const same = run(state, { type: 'update', ids: ['a'], patch: { x: 10 } });
        expect(same).to.equal(state);
    });

    it('moves the selection and skips locked elements', () => {
        let state = run(noSnap(), { type: 'select', ids: ['a', 'b'] }, { type: 'lock', ids: ['b'], locked: true });
        state = run(state, { type: 'move', dx: 5, dy: 3 });
        expect(el(state, 'a')).to.include({ x: 15, y: 13 });
        expect(el(state, 'b')).to.include({ x: 50, y: 10 });
        const locked = run(state, { type: 'move', ids: ['b'], dx: 5, dy: 0 });
        expect(locked).to.equal(state);
    });

    it('does not move a child of a locked group, nor a child twice with its group', () => {
        const layout: Layout = {
            schema: 1,
            id: 'g',
            elements: [{ type: 'group', id: 'g', x: 10, y: 10, elements: [box('in', 0, 0)] }],
        };
        let state = createEditorState(layout, { snap: false });
        state = run(state, { type: 'move', ids: ['g', 'in'], dx: 4, dy: 0 });
        expect(el(state, 'g')).to.include({ x: 14 });
        expect(el(state, 'in')).to.include({ x: 0 });
        state = run(state, { type: 'lock', ids: ['g'], locked: true }, { type: 'move', ids: ['in'], dx: 4, dy: 0 });
        expect(el(state, 'in')).to.include({ x: 0 });
    });

    it('resizes and refuses locked elements', () => {
        let state = run(noSnap(), { type: 'resize', id: 'a', handle: 'se', dx: 5, dy: 5 });
        expect(el(state, 'a')).to.include({ w: 15, h: 15 });
        state = run(state, { type: 'lock', ids: ['a'], locked: true });
        expect(run(state, { type: 'resize', id: 'a', handle: 'se', dx: 5, dy: 5 })).to.equal(state);
        state = run(state, { type: 'lock', ids: ['a'], locked: false });
        expect(el(state, 'a')).to.not.have.property('locked');
    });

    it('moves a line end point', () => {
        const layout: Layout = {
            schema: 1,
            id: 'l',
            elements: [{ type: 'line', id: 'l', x1: 0, y1: 0, x2: 10, y2: 0 }],
        };
        const state = run(createEditorState(layout), { type: 'moveLinePoint', id: 'l', point: 2, dx: 0, dy: 5 });
        expect(el(state, 'l')).to.include({ x2: 10, y2: 5 });
    });

    it('deletes the selection except locked elements', () => {
        let state = run(noSnap(), { type: 'lock', ids: ['c'], locked: true }, { type: 'select', ids: ['a', 'c'] });
        state = run(state, { type: 'delete' });
        expect(ids(state)).to.deep.equal(['b', 'c']);
        expect(state.selection).to.deep.equal(['c']);
    });

    it('duplicates with new ids, offset and above the original', () => {
        const state = run(noSnap(), { type: 'select', ids: ['a', 'c'] }, { type: 'duplicate' });
        expect(ids(state)).to.deep.equal(['a', 'box_1', 'b', 'c', 'box_2']);
        expect(el(state, 'box_1')).to.include({ x: 10 + DUPLICATE_OFFSET, y: 10 + DUPLICATE_OFFSET });
        expect(state.selection).to.deep.equal(['box_1', 'box_2']);
    });

    it('duplicates a group with fresh ids for the children', () => {
        const layout: Layout = {
            schema: 1,
            id: 'g',
            elements: [{ type: 'group', id: 'g', x: 0, y: 0, elements: [box('in', 0, 0)] }],
        };
        const state = run(createEditorState(layout), { type: 'duplicate', ids: ['g'] });
        const copy = state.layout.elements[1] as GroupElement;
        expect(copy.id).to.equal('group_1');
        expect(copy.elements[0].id).to.equal('box_1');
        expect(copy).to.include({ x: DUPLICATE_OFFSET, y: DUPLICATE_OFFSET });
    });

    it('changes the layer order', () => {
        const state = noSnap();
        expect(ids(run(state, { type: 'order', ids: ['a'], to: 'up' }))).to.deep.equal(['b', 'a', 'c']);
        expect(ids(run(state, { type: 'order', ids: ['c'], to: 'down' }))).to.deep.equal(['a', 'c', 'b']);
        expect(ids(run(state, { type: 'order', ids: ['a'], to: 'top' }))).to.deep.equal(['b', 'c', 'a']);
        expect(ids(run(state, { type: 'order', ids: ['c', 'b'], to: 'bottom' }))).to.deep.equal(['b', 'c', 'a']);
        expect(ids(run(state, { type: 'order', ids: ['a', 'b'], to: 'up' }))).to.deep.equal(['c', 'a', 'b']);
        expect(run(state, { type: 'order', ids: ['c'], to: 'up' })).to.equal(state);
    });

    it('groups siblings at the position of the topmost and ungroups again', () => {
        let state = run(noSnap(), { type: 'select', ids: ['a', 'b'] }, { type: 'group' });
        expect(ids(state)).to.deep.equal(['group_1', 'c']);
        const group = el(state, 'group_1') as GroupElement;
        expect(group).to.include({ x: 10, y: 10 });
        expect(group.elements.map(child => [child.id, (child as BoxElement).x])).to.deep.equal([
            ['a', 0],
            ['b', 40],
        ]);
        expect(state.selection).to.deep.equal(['group_1']);
        state = run(state, { type: 'move', dx: 2, dy: 0 }, { type: 'ungroup' });
        expect(ids(state)).to.deep.equal(['a', 'b', 'c']);
        expect(el(state, 'a')).to.include({ x: 12 });
        expect(el(state, 'b')).to.include({ x: 52 });
        expect(state.selection).to.deep.equal(['a', 'b']);
    });

    it('needs two siblings to group and keeps visibility when ungrouping', () => {
        expect(run(noSnap(), { type: 'group', ids: ['a'] })).to.include({ dirty: false });
        const condition = { source: { state: 'test.0.temperature' }, op: '>' as const, value: 5 };
        const own = { source: { param: 'show' }, op: '==' as const, value: 1 };
        const layout: Layout = {
            schema: 1,
            id: 'g',
            elements: [
                {
                    type: 'group',
                    id: 'g',
                    x: 1,
                    y: 1,
                    visibleIf: condition,
                    elements: [box('p', 0, 0), box('q', 0, 0, { visibleIf: own })],
                },
            ],
        };
        const state = run(createEditorState(layout), { type: 'ungroup', ids: ['g'] });
        expect(el(state, 'p').visibleIf).to.deep.equal(condition);
        expect(el(state, 'q').visibleIf).to.deep.equal({ all: [condition, own] });
    });

    it('does not ungroup a locked group', () => {
        const layout: Layout = {
            schema: 1,
            id: 'g',
            elements: [{ type: 'group', id: 'g', x: 0, y: 0, locked: true, elements: [box('p', 0, 0)] }],
        };
        const state = createEditorState(layout);
        expect(run(state, { type: 'ungroup', ids: ['g'] })).to.equal(state);
    });
});

describe('editor state: selection and view', () => {
    it('sets, extends and toggles the selection, ignoring unknown ids', () => {
        let state = run(noSnap(), { type: 'select', ids: ['a', 'x'] });
        expect(state.selection).to.deep.equal(['a']);
        state = run(state, { type: 'select', ids: ['b'], mode: 'add' });
        expect(state.selection).to.deep.equal(['a', 'b']);
        state = run(state, { type: 'select', ids: ['a', 'c'], mode: 'toggle' });
        expect(state.selection).to.deep.equal(['b', 'c']);
        state = run(state, { type: 'selectAll' });
        expect(state.selection).to.deep.equal(['a', 'b', 'c']);
        expect(state.dirty).to.equal(false);
    });

    it('switches the view without touching dirty, layout, selection or history', () => {
        const edited = run(noSnap(), { type: 'move', ids: ['a'], dx: 1, dy: 0 }, { type: 'select', ids: ['a'] });
        const full = run(edited, { type: 'toggleView' });
        expect(full.view).to.equal('fullscreen');
        expect(full.layout).to.equal(edited.layout);
        expect(full.dirty).to.equal(true);
        expect(full.selection).to.equal(edited.selection);
        expect(full.history).to.equal(edited.history);
        const back = run(full, { type: 'setView', view: 'embedded' });
        expect(back.view).to.equal('embedded');
        expect(back.dirty).to.equal(true);
        const clean = run(noSnap(), { type: 'toggleView' });
        expect(clean.dirty).to.equal(false);
    });

    it('clamps the zoom to 1 to 4 and sets value mode, grid and snapping', () => {
        expect(run(noSnap(), { type: 'setZoom', zoom: 9 }).zoom).to.equal(4);
        expect(run(noSnap(), { type: 'setZoom', zoom: 0 }).zoom).to.equal(1);
        expect(run(noSnap(), { type: 'setZoom', zoom: 2.4 }).zoom).to.equal(2);
        expect(run(noSnap(), { type: 'setZoom', zoom: Number.NaN }).zoom).to.equal(1);
        const state = run(
            noSnap(),
            { type: 'setValueMode', mode: 'test' },
            { type: 'setGrid', grid: 8 },
            { type: 'setSnap', snap: true },
        );
        expect(state).to.include({ valueMode: 'test', grid: 8, snap: true, dirty: false });
    });

    it('uses the layout size before the tag size', () => {
        const state = run(noSnap(), { type: 'setLabelSize', size: { w: 152, h: 152 } });
        expect(state.labelSize).to.deep.equal({ w: 296, h: 128 });
        const tagSized = createEditorState({ schema: 1, id: 't', size: 'tag', elements: [] });
        expect(run(tagSized, { type: 'setLabelSize', size: { w: 152, h: 152 } }).labelSize).to.deep.equal({
            w: 152,
            h: 152,
        });
        const resized = run(tagSized, { type: 'updateLayout', patch: { size: { w: 384, h: 168 }, name: 'New' } });
        expect(resized.labelSize).to.deep.equal({ w: 384, h: 168 });
        expect(resized.layout.name).to.equal('New');
        expect(resized.dirty).to.equal(true);
    });
});

describe('editor state: test values, saving, undo', () => {
    it('stores test values in the layout', () => {
        let state = run(noSnap(), { type: 'setTestValue', key: 'test.0.temperature', value: 21.5 });
        expect(state.layout.testValues).to.deep.equal({ 'test.0.temperature': 21.5 });
        expect(state.dirty).to.equal(true);
        state = run(state, { type: 'setTestValue', key: 'test.0.temperature', value: undefined });
        expect(state.layout).to.not.have.property('testValues');
        expect(run(state, { type: 'setTestValue', key: 'none', value: undefined })).to.equal(state);
    });

    it('marks as saved and becomes dirty only on a new change', () => {
        let state = run(noSnap(), { type: 'move', ids: ['a'], dx: 1, dy: 0 }, { type: 'markSaved', version: 3 });
        expect(state).to.include({ dirty: false, savedVersion: 3 });
        state = run(state, { type: 'undo' });
        expect(state.dirty).to.equal(true);
        state = run(state, { type: 'redo' });
        expect(state.dirty).to.equal(false);
    });

    it('undoes and redoes, the first undo goes back to the loaded layout', () => {
        const start = noSnap();
        let state = run(
            start,
            { type: 'move', ids: ['a'], dx: 1, dy: 0, now: 0 },
            { type: 'move', ids: ['a'], dx: 1, dy: 0, now: 10 },
        );
        expect(el(state, 'a')).to.include({ x: 12 });
        state = run(state, { type: 'undo' });
        expect(el(state, 'a')).to.include({ x: 11 });
        state = run(state, { type: 'undo' });
        expect(state.layout).to.equal(start.layout);
        expect(state.dirty).to.equal(false);
        expect(run(state, { type: 'undo' })).to.equal(state);
        state = run(state, { type: 'redo' }, { type: 'redo' });
        expect(el(state, 'a')).to.include({ x: 12 });
    });

    it('drops redo steps after a new change and removes deleted ids from the selection on undo', () => {
        let state = run(noSnap(), { type: 'add', element: { type: 'box', x: 0, y: 0, w: 1, h: 1 } });
        expect(state.selection).to.deep.equal(['box_1']);
        state = run(state, { type: 'undo' });
        expect(state.selection).to.deep.equal([]);
        state = run(state, { type: 'move', ids: ['a'], dx: 1, dy: 0 });
        expect(state.history.future).to.have.length(0);
    });

    it('merges typing in one field into one undo step', () => {
        let state = noSnap();
        for (const [index, text] of ['A', 'AB', 'ABC'].entries()) {
            state = run(state, { type: 'update', ids: ['a'], patch: { name: text }, now: index * 200 });
        }
        expect(state.history.past).to.have.length(1);
        state = run(state, { type: 'update', ids: ['a'], patch: { name: 'ABCD' }, now: 5000 });
        expect(state.history.past).to.have.length(2);
        state = run(state, { type: 'update', ids: ['b'], patch: { name: 'x' }, now: 5100 });
        expect(state.history.past).to.have.length(3);
    });

    it('turns a drag gesture into one undo step with distances from the start', () => {
        let state = noSnap();
        state = run(
            state,
            { type: 'move', ids: ['a'], dx: 0, dy: 0, gesture: 'drag-1', now: 0 },
            { type: 'move', ids: ['a'], dx: 3, dy: 1, gesture: 'drag-1', now: 100 },
            { type: 'move', ids: ['a'], dx: 7, dy: 2, gesture: 'drag-1', now: 60_000 },
            { type: 'endGesture' },
        );
        expect(el(state, 'a')).to.include({ x: 17, y: 12 });
        expect(state.history.past).to.have.length(1);
        expect(state.gesture).to.equal(undefined);
        state = run(state, { type: 'move', ids: ['a'], dx: 1, dy: 0, gesture: 'drag-1', now: 60_100 });
        expect(state.history.past).to.have.length(2);
        state = run(state, { type: 'undo' }, { type: 'undo' });
        expect(el(state, 'a')).to.include({ x: 10, y: 10 });
    });

    it('resizes in a gesture from the start size', () => {
        const state = run(
            noSnap(),
            { type: 'resize', id: 'a', handle: 'e', dx: 4, dy: 0, gesture: 'r' },
            { type: 'resize', id: 'a', handle: 'e', dx: 6, dy: 0, gesture: 'r' },
        );
        expect(el(state, 'a')).to.include({ w: 16 });
        expect(state.history.past).to.have.length(1);
    });

    it('snaps moves and reports guides when snapping is on', () => {
        const state = createEditorState(baseLayout());
        const moved = run(state, { type: 'move', ids: ['a'], dx: 39, dy: 0, gesture: 'g' });
        expect(el(moved, 'a')).to.include({ x: 50 });
        expect(moved.guides).to.deep.include({ axis: 'x', pos: 50 });
        const nudged = run(state, { type: 'move', ids: ['a'], dx: 1, dy: 0, snap: false });
        expect(el(nudged, 'a')).to.include({ x: 11 });
        expect(run(moved, { type: 'endGesture' }).guides).to.deep.equal([]);
    });

    it('merges arrow moves with the same key', () => {
        const state = run(
            noSnap(),
            { type: 'move', ids: ['a'], dx: 1, dy: 0, coalesceKey: 'nudge', now: 0 },
            { type: 'move', ids: ['a'], dx: 1, dy: 0, coalesceKey: 'nudge', now: 300 },
        );
        expect(state.history.past).to.have.length(1);
        expect(el(state, 'a')).to.include({ x: 12 });
    });
});

describe('editor state: measuring with preview values and centring', () => {
    const halfWidth: FontMetrics = {
        unitsPerEm: 1000,
        ascender: 800,
        glyphIndex: code => code,
        advance: () => 500,
        leftSideBearing: () => 0,
    };
    const joke: TextElement = {
        type: 'text',
        id: 'joke',
        x: 200,
        y: 30,
        text: '{{state:a.0.joke}}',
        font: 'test.ttf',
        size: 20,
        align: 'center',
    };
    const layout = (): Layout => ({
        schema: 1,
        id: 'm',
        name: 'M',
        size: { w: 384, h: 168 },
        elements: [joke, box('b', 7, 100, { w: 31 })],
    });
    const values = {
        states: { 'a.0.joke': { val: 'Hallo Welt' } },
        params: {},
        width: 384,
    };
    const start = (): EditorState =>
        run(createEditorState(layout(), { labelSize: { w: 384, h: 168 }, fonts: { 'test.ttf': halfWidth } }), {
            type: 'setMeasureValues',
            values,
        });

    it('frames a text with the value the preview shows', () => {
        const state = start();
        expect(absoluteElementBounds(state, state.layout, 'joke')).to.deep.equal({ x: 153, y: 30, w: 95, h: 20 });
        const plain = createEditorState(layout(), { labelSize: { w: 384, h: 168 }, fonts: { 'test.ttf': halfWidth } });
        expect(absoluteElementBounds(plain, plain.layout, 'joke')?.w).to.equal(20);
    });

    it('frames a "time since" text in the language of the preview', () => {
        const since: Layout = {
            ...layout(),
            elements: [
                {
                    type: 'value',
                    id: 'since',
                    x: 10,
                    y: 30,
                    source: { state: 'a.0.done' },
                    format: { since: 'day', date: 'DD.MM.YYYY' },
                    font: 'test.ttf',
                    size: 20,
                },
            ],
        };
        const width = (language?: string): number => {
            const state = run(
                createEditorState(since, { labelSize: { w: 384, h: 168 }, fonts: { 'test.ttf': halfWidth } }),
                {
                    type: 'setMeasureValues',
                    values: { states: { 'a.0.done': { val: Date.now() } }, params: {}, width: 384, language },
                },
            );
            return absoluteElementBounds(state, state.layout, 'since')?.w ?? 0;
        };
        const letters = (text: string): number => text.length * 10;
        expect(width('de')).to.be.closeTo(letters('heute'), 6);
        expect(width('fr')).to.be.closeTo(letters("aujourd'hui"), 6);
        expect(width()).to.equal(width('en'));
    });

    it('keeps the values over a load', () => {
        const state = run(start(), { type: 'load', layout: layout() });
        expect(state.measureValues).to.equal(values);
    });

    it('centres a centred text by its anchor and a box by its frame on floor(width/2)', () => {
        const state = run(start(), { type: 'centerHorizontally', ids: ['joke', 'b'] });
        expect((el(state, 'joke') as TextElement).x).to.equal(192);
        const moved = el(state, 'b') as BoxElement;
        expect(moved.x + Math.floor(moved.w / 2)).to.equal(192);
        expect(state.dirty).to.equal(true);
        const again = run(state, { type: 'centerHorizontally', ids: ['joke', 'b'] });
        expect(again).to.equal(state);
    });

    it('centres a member of a moved group on the label, not inside the group', () => {
        const grouped: Layout = {
            ...layout(),
            elements: [{ type: 'group', id: 'g', x: 40, y: 0, elements: [joke] }],
        };
        const state = run(
            createEditorState(grouped, { labelSize: { w: 384, h: 168 }, fonts: { 'test.ttf': halfWidth } }),
            { type: 'setMeasureValues', values },
            { type: 'centerHorizontally', ids: ['joke'] },
        );
        expect((el(state, 'joke') as TextElement).x).to.equal(152);
    });
});

describe('reason of the grey "Send to the tag" (UA-32)', () => {
    const t = (key: string): string => `T:${key}`;

    it('names the missing step and nothing while the button works', () => {
        expect(sendBlockedReason(t, { dirty: true, hasTag: true })).to.equal('T:Save first');
        expect(sendBlockedReason(t, { dirty: false, hasTag: false })).to.equal('T:Choose a target tag first');
        expect(sendBlockedReason(t, { dirty: false, hasTag: true })).to.equal('');
    });
});

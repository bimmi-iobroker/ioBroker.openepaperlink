import type {
    Condition,
    GroupElement,
    Layout,
    LayoutElement,
    StateSnapshot,
    ioBrokerLikeValue,
} from '../../../../packages/render/src/model';
import type { FontMetrics } from '../../../../packages/render/src/ttf';
import {
    elementBounds,
    moveElement,
    moveLinePoint,
    resizeElement,
    unionRects,
    type Handle,
    type MeasureOptions,
    type Rect,
} from './geometry';
import { breakCoalescing, createHistory, recordChange, redoHistory, undoHistory, type History } from './history';
import { snapMove, snapResize, type Guide, type SnapOptions } from './snap';
import { createTile, tileParams, type TileKind } from './tiles';
import {
    assignIds,
    collectIds,
    ensureIds,
    findElement,
    findPath,
    isLocked,
    mapChildLists,
    parentOffset,
    removeElements,
    uniqueId,
    updateElements,
} from './tree';
import { limitQrDrag, qrMinSide } from './qr';

/** Editor view: inside the settings panel or as full screen overlay. */
export type EditorView = 'embedded' | 'fullscreen';

/** Values of the preview: live states or test values of the layout. */
export type ValueMode = 'live' | 'test';

/** Target of a layer order change. */
export type OrderTarget = 'up' | 'down' | 'top' | 'bottom';

/** Label size in pixels. */
export interface Size {
    w: number;
    h: number;
}

/** Smallest zoom factor. */
export const ZOOM_MIN = 1;
/** Largest zoom factor. */
export const ZOOM_MAX = 4;
/** Default grid size in pixels. */
export const DEFAULT_GRID = 4;
/** Offset of duplicated elements in pixels. */
export const DUPLICATE_OFFSET = 8;
/** Label size used when the layout has no fixed size. */
export const DEFAULT_LABEL_SIZE: Size = { w: 296, h: 128 };

/** State of the layout editor. */
export interface EditorState {
    readonly layout: Layout;
    /** Layout as last loaded or saved; `dirty` is true while `layout` is a different object. */
    readonly savedLayout: Layout;
    /** Version of the stored file as last loaded or saved. */
    readonly savedVersion?: number;
    readonly dirty: boolean;
    readonly selection: readonly string[];
    readonly zoom: number;
    readonly view: EditorView;
    readonly valueMode: ValueMode;
    readonly grid: number;
    readonly snap: boolean;
    /** Label size for snapping and tiles (from `layout.size` or the chosen tag). */
    readonly labelSize: Size;
    /** Font metrics by font file name, used to measure texts. */
    readonly fonts: Readonly<Record<string, FontMetrics>>;
    readonly history: History<Layout>;
    /** Running drag gesture: distances of its actions count from `base`. */
    readonly gesture?: { readonly key: string; readonly base: Layout };
    /** Guides of the last snapped move or resize. */
    readonly guides: readonly Guide[];
    /** Values the preview draws with; frames, hits, snapping and grouping measure texts with them. */
    readonly measureValues?: MeasureValues;
}

/** Values of the preview for measuring: states (test or live), resolved parameters and the drawn tag width. */
export interface MeasureValues {
    readonly states: Readonly<Record<string, StateSnapshot | undefined>>;
    readonly params: Readonly<Record<string, unknown>>;
    readonly width: number;
    /** Language of "time since" texts. */
    readonly language?: string;
}

/** Settings of a new editor state. */
export interface EditorOptions {
    zoom?: number;
    view?: EditorView;
    valueMode?: ValueMode;
    grid?: number;
    snap?: boolean;
    labelSize?: Size;
    fonts?: Readonly<Record<string, FontMetrics>>;
    version?: number;
}

/** Partial change of an element; `id` and `type` cannot be changed, `undefined` removes a property. */
export type ElementPatch = LayoutElement extends infer T
    ? T extends LayoutElement
        ? Partial<Omit<T, 'id' | 'type'>>
        : never
    : never;

/** Partial change of the layout itself. */
export type LayoutPatch = Partial<
    Pick<Layout, 'name' | 'size' | 'background' | 'params' | 'preferJson' | 'elements' | 'testValues'>
>;

interface Targets {
    ids?: readonly string[];
}

interface Gesture {
    gesture?: string;
}

/**
 * Actions of `editorReducer`. Without `ids` an action works on the selection. With `gesture` set (drag), `dx`/`dy`
 * count from the start of the gesture (state when the first action with this key arrived) and all actions of the
 * gesture form one undo step; `endGesture` closes it. `now` (milliseconds) is used for merging undo steps (default
 * `Date.now()`).
 */
export type EditorAction = (
    | { type: 'load'; layout: Layout; version?: number }
    | { type: 'updateLayout'; patch: LayoutPatch }
    | { type: 'add'; element: LayoutElement; select?: boolean }
    | { type: 'addTile'; kind: TileKind; font: string; palette: readonly string[]; x?: number; y?: number }
    | { type: 'update'; ids: readonly string[]; patch: ElementPatch; coalesceKey?: string }
    | ({ type: 'move'; dx: number; dy: number; snap?: boolean; coalesceKey?: string } & Targets & Gesture)
    | ({ type: 'resize'; id: string; handle: Handle; dx: number; dy: number; snap?: boolean } & Gesture)
    | ({ type: 'moveLinePoint'; id: string; point: 1 | 2; dx: number; dy: number } & Gesture)
    | { type: 'endGesture' }
    | ({ type: 'delete' } & Targets)
    | ({ type: 'duplicate' } & Targets)
    | ({ type: 'order'; to: OrderTarget } & Targets)
    | ({ type: 'lock'; locked: boolean } & Targets)
    | ({ type: 'group' } & Targets)
    | ({ type: 'ungroup' } & Targets)
    | { type: 'select'; ids: readonly string[]; mode?: 'replace' | 'add' | 'toggle' }
    | { type: 'selectAll' }
    | { type: 'setZoom'; zoom: number }
    | { type: 'setView'; view: EditorView }
    | { type: 'toggleView' }
    | { type: 'setValueMode'; mode: ValueMode }
    | { type: 'setTestValue'; key: string; value: ioBrokerLikeValue | undefined }
    | { type: 'setGrid'; grid: number }
    | { type: 'setSnap'; snap: boolean }
    | { type: 'setLabelSize'; size: Size }
    | { type: 'setFonts'; fonts: Readonly<Record<string, FontMetrics>> }
    | { type: 'setMeasureValues'; values: MeasureValues | undefined }
    | ({ type: 'centerHorizontally' } & Targets)
    | { type: 'markSaved'; version?: number }
    | { type: 'undo' }
    | { type: 'redo' }
) & { now?: number };

function sizeOf(layout: Layout, fallback: Size): Size {
    return layout.size && layout.size !== 'tag' ? { w: layout.size.w, h: layout.size.h } : fallback;
}

function prepare(layout: Layout): Layout {
    const elements = ensureIds(layout.elements ?? []);
    return elements === layout.elements ? layout : { ...layout, elements };
}

/**
 * Creates the editor state for a layout (missing or duplicate element ids are fixed, the result counts as saved).
 *
 * @param layout layout to edit
 * @param options view settings, label size, fonts, stored version
 * @returns editor state
 */
export function createEditorState(layout: Layout, options: EditorOptions = {}): EditorState {
    const prepared = prepare(layout);
    const state: EditorState = {
        layout: prepared,
        savedLayout: prepared,
        dirty: false,
        selection: [],
        zoom: clampZoom(options.zoom ?? ZOOM_MIN),
        view: options.view ?? 'embedded',
        valueMode: options.valueMode ?? 'live',
        grid: Math.max(0, Math.round(options.grid ?? DEFAULT_GRID)),
        snap: options.snap ?? true,
        labelSize: sizeOf(prepared, options.labelSize ?? DEFAULT_LABEL_SIZE),
        fonts: options.fonts ?? {},
        history: createHistory<Layout>(),
        guides: [],
    };
    const version = options.version ?? layout.version;
    return version === undefined ? state : { ...state, savedVersion: version };
}

function clampZoom(zoom: number): number {
    return Number.isFinite(zoom) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom))) : ZOOM_MIN;
}

/**
 * Measure options of the editor: fonts and the values, parameters and width the preview draws with.
 *
 * @param state editor state
 * @param originX absolute x of the parent origin of the measured element
 * @returns options for `elementBounds`
 */
export function measureOptions(state: EditorState, originX = 0): MeasureOptions {
    const values = state.measureValues;
    return values
        ? {
              fonts: state.fonts,
              states: values.states,
              params: values.params,
              tagWidth: values.width,
              language: values.language,
              originX,
          }
        : { fonts: state.fonts, originX };
}

function measure(state: EditorState): MeasureOptions {
    return measureOptions(state);
}

/**
 * Bounding rectangle of an element on the label (offset of its groups added), measured like the preview draws it.
 *
 * @param state editor state
 * @param layout layout to look in
 * @param id element id
 * @returns rectangle or undefined when the element does not exist
 */
export function absoluteElementBounds(state: EditorState, layout: Layout, id: string): Rect | undefined {
    const element = findElement(layout.elements, id);
    if (!element) {
        return undefined;
    }
    const offset = parentOffset(layout.elements, id);
    const rect = elementBounds(element, measureOptions(state, offset.x));
    return { x: rect.x + offset.x, y: rect.y + offset.y, w: rect.w, h: rect.h };
}

function targetIds(state: EditorState, ids: readonly string[] | undefined): string[] {
    const existing = collectIds(state.layout.elements);
    return [...new Set(ids ?? state.selection)].filter(id => existing.has(id));
}

function withoutNested(elements: readonly LayoutElement[], ids: readonly string[]): string[] {
    const set = new Set(ids);
    return ids.filter(id => {
        const path = findPath(elements, id) ?? [];
        return !path.slice(0, -1).some(ancestor => ancestor.id !== undefined && set.has(ancestor.id));
    });
}

function editable(elements: readonly LayoutElement[], ids: readonly string[]): string[] {
    return withoutNested(elements, ids).filter(id => !isLocked(elements, id));
}

function keepSelection(layout: Layout, selection: readonly string[]): readonly string[] {
    const existing = collectIds(layout.elements);
    const kept = selection.filter(id => existing.has(id));
    return kept.length === selection.length ? selection : kept;
}

interface CommitOptions {
    coalesceKey?: string;
    windowMs?: number;
    selection?: readonly string[];
    gesture?: EditorState['gesture'];
    guides?: readonly Guide[];
}

function commit(state: EditorState, layout: Layout, now: number | undefined, options: CommitOptions = {}): EditorState {
    const selection = options.selection ?? state.selection;
    const gesture = options.gesture;
    const guides = options.guides ?? [];
    if (layout === state.layout) {
        return selection === state.selection &&
            gesture === state.gesture &&
            guides.length === 0 &&
            state.guides.length === 0
            ? state
            : { ...state, selection, gesture, guides };
    }
    const history = recordChange(state.history, state.layout, {
        coalesceKey: options.coalesceKey,
        windowMs: options.windowMs,
        now,
    });
    return {
        ...state,
        layout,
        history,
        dirty: layout !== state.savedLayout,
        selection,
        gesture,
        guides,
    };
}

function setElements(layout: Layout, elements: LayoutElement[]): Layout {
    return elements === layout.elements ? layout : { ...layout, elements };
}

function applyPatch(element: LayoutElement, patch: ElementPatch | { locked?: boolean }): LayoutElement {
    const next: Record<string, unknown> = { ...element };
    let changed = false;
    for (const [key, value] of Object.entries(patch)) {
        if (key === 'id' || key === 'type') {
            continue;
        }
        if (value === undefined) {
            if (key in next) {
                delete next[key];
                changed = true;
            }
        } else if (next[key] !== value) {
            next[key] = value;
            changed = true;
        }
    }
    return changed ? (next as unknown as LayoutElement) : element;
}

function absoluteBounds(state: EditorState, layout: Layout, id: string): Rect | undefined {
    return absoluteElementBounds(state, layout, id);
}

function snapOptions(state: EditorState, layout: Layout, exclude: ReadonlySet<string>): SnapOptions {
    const others = layout.elements
        .filter(element => element.id === undefined || !exclude.has(element.id))
        .map(element => elementBounds(element, measure(state)))
        .filter(rect => rect.w > 0 || rect.h > 0);
    return { grid: state.grid, labelSize: state.labelSize, others };
}

function gestureStart(state: EditorState, key: string | undefined): { base: Layout; gesture: EditorState['gesture'] } {
    if (key === undefined) {
        return { base: state.layout, gesture: undefined };
    }
    if (state.gesture?.key === key) {
        return { base: state.gesture.base, gesture: state.gesture };
    }
    return { base: state.layout, gesture: { key, base: state.layout } };
}

function move(state: EditorState, action: Extract<EditorAction, { type: 'move' }>): EditorState {
    const { base, gesture } = gestureStart(state, action.gesture);
    const ids = editable(base.elements, targetIds({ ...state, layout: base }, action.ids));
    if (ids.length === 0) {
        return state;
    }
    let dx = Math.round(action.dx);
    let dy = Math.round(action.dy);
    let guides: Guide[] = [];
    if (action.snap ?? state.snap) {
        const rect = unionRects(ids.map(id => absoluteBounds(state, base, id)).filter((r): r is Rect => !!r));
        if (rect) {
            const snapped = snapMove(rect, dx, dy, snapOptions(state, base, new Set(ids)));
            ({ dx, dy, guides } = snapped);
        }
    }
    const elements = updateElements(base.elements, new Set(ids), element => moveElement(element, dx, dy));
    const key = action.gesture ?? action.coalesceKey;
    return commit(state, setElements(base, elements), action.now, {
        coalesceKey: key,
        windowMs: action.gesture !== undefined ? Infinity : undefined,
        gesture,
        guides,
    });
}

function resize(state: EditorState, action: Extract<EditorAction, { type: 'resize' }>): EditorState {
    const { base, gesture } = gestureStart(state, action.gesture);
    const element = findElement(base.elements, action.id);
    if (!element || isLocked(base.elements, action.id)) {
        return state;
    }
    let dx = Math.round(action.dx);
    let dy = Math.round(action.dy);
    let guides: Guide[] = [];
    const rect = absoluteBounds(state, base, action.id);
    if ((action.snap ?? state.snap) && rect) {
        ({ dx, dy, guides } = snapResize(rect, action.handle, dx, dy, snapOptions(state, base, new Set([action.id]))));
    }
    if (element.type === 'image' && element.qr) {
        const limited = limitQrDrag(element, action.handle, dx, dy, qrMinSide(element.qr));
        guides = limited.dx === dx && limited.dy === dy ? guides : [];
        ({ dx, dy } = limited);
    }
    const elements = updateElements(base.elements, new Set([action.id]), current =>
        resizeElement(current, action.handle, dx, dy, measureOptions(state, parentOffset(base.elements, action.id).x)),
    );
    return commit(state, setElements(base, elements), action.now, {
        coalesceKey: action.gesture,
        windowMs: action.gesture !== undefined ? Infinity : undefined,
        gesture,
        guides,
    });
}

function moveLineEnd(state: EditorState, action: Extract<EditorAction, { type: 'moveLinePoint' }>): EditorState {
    const { base, gesture } = gestureStart(state, action.gesture);
    const element = findElement(base.elements, action.id);
    if (!element || element.type !== 'line' || isLocked(base.elements, action.id)) {
        return state;
    }
    const elements = updateElements(base.elements, new Set([action.id]), current =>
        current.type === 'line' ? moveLinePoint(current, action.point, action.dx, action.dy) : current,
    );
    return commit(state, setElements(base, elements), action.now, {
        coalesceKey: action.gesture,
        windowMs: action.gesture !== undefined ? Infinity : undefined,
        gesture,
    });
}

function addElement(
    state: EditorState,
    element: LayoutElement,
    select: boolean,
    now: number | undefined,
    layout = state.layout,
): EditorState {
    const used = collectIds(layout.elements);
    const added = assignIds(element, used);
    const next = { ...layout, elements: [...layout.elements, added] };
    return commit(state, next, now, { selection: select ? [added.id!] : state.selection });
}

function reorder(list: readonly LayoutElement[], ids: ReadonlySet<string>, to: OrderTarget): readonly LayoutElement[] {
    const selected = (element: LayoutElement): boolean => element.id !== undefined && ids.has(element.id);
    if (!list.some(selected)) {
        return list;
    }
    let result: LayoutElement[];
    if (to === 'top') {
        result = [...list.filter(e => !selected(e)), ...list.filter(selected)];
    } else if (to === 'bottom') {
        result = [...list.filter(selected), ...list.filter(e => !selected(e))];
    } else {
        result = [...list];
        if (to === 'up') {
            for (let i = result.length - 2; i >= 0; i--) {
                if (selected(result[i]) && !selected(result[i + 1])) {
                    [result[i], result[i + 1]] = [result[i + 1], result[i]];
                }
            }
        } else {
            for (let i = 1; i < result.length; i++) {
                if (selected(result[i]) && !selected(result[i - 1])) {
                    [result[i], result[i - 1]] = [result[i - 1], result[i]];
                }
            }
        }
    }
    return result.every((element, index) => element === list[index]) ? list : result;
}

function duplicate(state: EditorState, ids: readonly string[], now: number | undefined): EditorState {
    const sources = withoutNested(state.layout.elements, ids);
    if (sources.length === 0) {
        return state;
    }
    const used = collectIds(state.layout.elements);
    const copies = new Map<string, LayoutElement>();
    for (const id of sources) {
        const original = findElement(state.layout.elements, id)!;
        copies.set(
            id,
            assignIds(moveElement(structuredClone(original), DUPLICATE_OFFSET, DUPLICATE_OFFSET), used, true),
        );
    }
    const elements = mapChildLists(state.layout.elements, list => {
        if (!list.some(element => element.id !== undefined && copies.has(element.id))) {
            return list;
        }
        return list.flatMap(element => {
            const copy = element.id !== undefined ? copies.get(element.id) : undefined;
            return copy ? [element, copy] : [element];
        });
    });
    return commit(state, setElements(state.layout, elements), now, {
        selection: [...copies.values()].map(copy => copy.id!),
    });
}

function groupElements(state: EditorState, ids: readonly string[], now: number | undefined): EditorState {
    const chosen = withoutNested(state.layout.elements, ids);
    if (chosen.length < 2) {
        return state;
    }
    const parents = chosen.map(id => {
        const path = findPath(state.layout.elements, id)!;
        return path.length > 1 ? path[path.length - 2].id : undefined;
    });
    if (parents.some(parent => parent !== parents[0])) {
        return state;
    }
    const set = new Set(chosen);
    const used = collectIds(state.layout.elements);
    let groupId = '';
    const elements = mapChildLists(state.layout.elements, list => {
        const members = list.filter(element => element.id !== undefined && set.has(element.id));
        if (members.length !== chosen.length) {
            return list;
        }
        const originX = members[0]?.id !== undefined ? parentOffset(state.layout.elements, members[0].id).x : 0;
        const rect = unionRects(members.map(member => elementBounds(member, measureOptions(state, originX)))) ?? {
            x: 0,
            y: 0,
            w: 0,
            h: 0,
        };
        groupId = uniqueId('group', used);
        const group: GroupElement = {
            type: 'group',
            id: groupId,
            x: rect.x,
            y: rect.y,
            elements: members.map(member => moveElement(member, -rect.x, -rect.y)),
        };
        const topIndex = Math.max(...members.map(member => list.indexOf(member)));
        const result: LayoutElement[] = [];
        list.forEach((element, index) => {
            if (!members.includes(element)) {
                result.push(element);
            }
            if (index === topIndex) {
                result.push(group);
            }
        });
        return result;
    });
    return commit(state, setElements(state.layout, elements), now, { selection: [groupId] });
}

function mergeVisibility(outer: Condition | undefined, inner: Condition | undefined): Condition | undefined {
    if (!outer) {
        return inner;
    }
    return inner ? { all: [outer, inner] } : outer;
}

function ungroupElements(state: EditorState, ids: readonly string[], now: number | undefined): EditorState {
    const groups = new Set(
        editable(state.layout.elements, ids).filter(id => findElement(state.layout.elements, id)?.type === 'group'),
    );
    if (groups.size === 0) {
        return state;
    }
    const released: string[] = [];
    const elements = mapChildLists(state.layout.elements, list => {
        if (!list.some(element => element.type === 'group' && element.id !== undefined && groups.has(element.id))) {
            return list;
        }
        return list.flatMap(element => {
            if (element.type !== 'group' || element.id === undefined || !groups.has(element.id)) {
                return [element];
            }
            return element.elements.map(child => {
                let moved = moveElement(child, element.x, element.y);
                const visibleIf = mergeVisibility(element.visibleIf, child.visibleIf);
                if (visibleIf) {
                    moved = { ...moved, visibleIf };
                }
                released.push(moved.id!);
                return moved;
            });
        });
    });
    return commit(state, setElements(state.layout, elements), now, { selection: released });
}

function select(state: EditorState, action: Extract<EditorAction, { type: 'select' }>): EditorState {
    const existing = collectIds(state.layout.elements);
    const ids = [...new Set(action.ids)].filter(id => existing.has(id));
    let selection: string[];
    if (action.mode === 'add') {
        selection = [...state.selection, ...ids.filter(id => !state.selection.includes(id))];
    } else if (action.mode === 'toggle') {
        selection = [
            ...state.selection.filter(id => !ids.includes(id)),
            ...ids.filter(id => !state.selection.includes(id)),
        ];
    } else {
        selection = ids;
    }
    return { ...state, selection };
}

function setTestValue(
    state: EditorState,
    key: string,
    value: ioBrokerLikeValue | undefined,
    now: number | undefined,
): EditorState {
    const current = state.layout.testValues ?? {};
    if (value === undefined ? !(key in current) : current[key] === value) {
        return state;
    }
    const testValues = { ...current };
    if (value === undefined) {
        delete testValues[key];
    } else {
        testValues[key] = value;
    }
    const layout: Layout = { ...state.layout, testValues };
    if (Object.keys(testValues).length === 0) {
        delete layout.testValues;
    }
    return commit(state, layout, now, { coalesceKey: `testValue:${key}` });
}

function updateLayout(state: EditorState, patch: LayoutPatch, now: number | undefined): EditorState {
    const next: Record<string, unknown> = { ...state.layout };
    let changed = false;
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) {
            if (key in next) {
                delete next[key];
                changed = true;
            }
        } else if (next[key] !== value) {
            next[key] = value;
            changed = true;
        }
    }
    if (!changed) {
        return state;
    }
    const layout = next as unknown as Layout;
    const committed = commit(state, layout, now, { coalesceKey: `layout:${Object.keys(patch).sort().join(',')}` });
    return { ...committed, labelSize: sizeOf(layout, state.labelSize) };
}

const CENTER_ROUNDS = 3;

function centerHorizontally(state: EditorState, ids: readonly string[], now: number | undefined): EditorState {
    const chosen = editable(state.layout.elements, ids);
    if (chosen.length === 0) {
        return state;
    }
    const middle = Math.floor((state.measureValues?.width ?? state.labelSize.w) / 2);
    let layout = state.layout;
    for (const id of chosen) {
        for (let round = 0; round < CENTER_ROUNDS; round++) {
            const element = findElement(layout.elements, id);
            const rect = absoluteElementBounds(state, layout, id);
            if (!element || !rect) {
                break;
            }
            const dx =
                (element.type === 'text' || element.type === 'value') && element.align === 'center'
                    ? middle - (element.x + parentOffset(layout.elements, id).x)
                    : middle - (rect.x + Math.floor(rect.w / 2));
            if (dx === 0) {
                break;
            }
            layout = setElements(
                layout,
                updateElements(layout.elements, new Set([id]), current => moveElement(current, dx, 0)),
            );
        }
    }
    return layout === state.layout ? state : commit(state, layout, now);
}

/**
 * Reducer of the layout editor. Layout changes are recorded for undo; view, zoom, selection and value mode are not
 * and never change `dirty`. Locked elements (or children of locked groups) are not moved, resized, deleted or
 * ungrouped.
 *
 * @param state current state
 * @param action action
 * @returns new state (the same object when nothing changed)
 */
export function editorReducer(state: EditorState, action: EditorAction): EditorState {
    const now = action.now;
    switch (action.type) {
        case 'load': {
            const fresh = createEditorState(action.layout, {
                zoom: state.zoom,
                view: state.view,
                valueMode: state.valueMode,
                grid: state.grid,
                snap: state.snap,
                labelSize: state.labelSize,
                fonts: state.fonts,
                version: action.version,
            });
            return state.measureValues ? { ...fresh, measureValues: state.measureValues } : fresh;
        }
        case 'updateLayout':
            return updateLayout(state, action.patch, now);
        case 'add':
            return addElement(state, action.element, action.select !== false, now);
        case 'addTile': {
            const tile = createTile(action.kind, {
                width: state.labelSize.w,
                height: state.labelSize.h,
                font: action.font,
                palette: action.palette,
            });
            const placed = moveElement(tile, (action.x ?? tile.x) - tile.x, (action.y ?? tile.y) - tile.y);
            const params = state.layout.params ?? [];
            const missing = tileParams(action.kind).filter(param => !params.some(known => known.key === param.key));
            const layout = missing.length > 0 ? { ...state.layout, params: [...params, ...missing] } : state.layout;
            return addElement(state, placed, true, now, layout);
        }
        case 'update': {
            const ids = targetIds(state, action.ids);
            const elements = updateElements(state.layout.elements, new Set(ids), element =>
                applyPatch(element, action.patch),
            );
            const key = action.coalesceKey ?? `update:${ids.join(',')}:${Object.keys(action.patch).sort().join(',')}`;
            return commit(state, setElements(state.layout, elements), now, { coalesceKey: key });
        }
        case 'move':
            return move(state, action);
        case 'resize':
            return resize(state, action);
        case 'moveLinePoint':
            return moveLineEnd(state, action);
        case 'endGesture':
            return state.gesture === undefined && state.guides.length === 0 && state.history.lastKey === undefined
                ? state
                : { ...state, gesture: undefined, guides: [], history: breakCoalescing(state.history) };
        case 'delete': {
            const ids = editable(state.layout.elements, targetIds(state, action.ids));
            if (ids.length === 0) {
                return state;
            }
            const layout = setElements(state.layout, removeElements(state.layout.elements, new Set(ids)));
            return commit(state, layout, now, { selection: keepSelection(layout, state.selection) });
        }
        case 'duplicate':
            return duplicate(state, targetIds(state, action.ids), now);
        case 'order': {
            const ids = new Set(targetIds(state, action.ids));
            const elements = mapChildLists(state.layout.elements, list => reorder(list, ids, action.to));
            return commit(state, setElements(state.layout, elements), now);
        }
        case 'lock': {
            const ids = new Set(targetIds(state, action.ids));
            const elements = updateElements(state.layout.elements, ids, element =>
                applyPatch(element, { locked: action.locked ? true : undefined }),
            );
            return commit(state, setElements(state.layout, elements), now);
        }
        case 'group':
            return groupElements(state, targetIds(state, action.ids), now);
        case 'ungroup':
            return ungroupElements(state, targetIds(state, action.ids), now);
        case 'select':
            return select(state, action);
        case 'selectAll':
            return { ...state, selection: state.layout.elements.map(element => element.id!).filter(Boolean) };
        case 'setZoom': {
            const zoom = clampZoom(action.zoom);
            return zoom === state.zoom ? state : { ...state, zoom };
        }
        case 'setView':
            return action.view === state.view ? state : { ...state, view: action.view };
        case 'toggleView':
            return { ...state, view: state.view === 'embedded' ? 'fullscreen' : 'embedded' };
        case 'setValueMode':
            return action.mode === state.valueMode ? state : { ...state, valueMode: action.mode };
        case 'setTestValue':
            return setTestValue(state, action.key, action.value, now);
        case 'setGrid':
            return { ...state, grid: Math.max(0, Math.round(action.grid)) };
        case 'setSnap':
            return { ...state, snap: action.snap };
        case 'setLabelSize':
            return { ...state, labelSize: sizeOf(state.layout, { w: action.size.w, h: action.size.h }) };
        case 'setFonts':
            return { ...state, fonts: action.fonts };
        case 'setMeasureValues':
            return { ...state, measureValues: action.values };
        case 'centerHorizontally':
            return centerHorizontally(state, targetIds(state, action.ids), now);
        case 'markSaved':
            return {
                ...state,
                savedLayout: state.layout,
                dirty: false,
                savedVersion: action.version ?? state.savedVersion,
            };
        case 'undo':
        case 'redo': {
            const step =
                action.type === 'undo'
                    ? undoHistory(state.history, state.layout)
                    : redoHistory(state.history, state.layout);
            if (!step) {
                return state;
            }
            return {
                ...state,
                layout: step.value,
                history: step.history,
                dirty: step.value !== state.savedLayout,
                selection: keepSelection(step.value, state.selection),
                gesture: undefined,
                guides: [],
            };
        }
    }
}

/**
 * Why "Send to the tag" is grey: not saved or no target tag. Empty while the button works or is busy.
 *
 * @param t translate function of the UI
 * @param input state of the editor
 * @param input.dirty unsaved changes
 * @param input.hasTag a target tag is chosen
 * @returns the reason or an empty string
 */
export function sendBlockedReason(t: (key: string) => string, input: { dirty: boolean; hasTag: boolean }): string {
    return input.dirty ? t('Save first') : !input.hasTag ? t('Choose a target tag first') : '';
}

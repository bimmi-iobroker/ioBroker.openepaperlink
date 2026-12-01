import type { EditorAction, EditorView } from './editor-state';

/** Key event fields used by the editor (compatible with `KeyboardEvent`). */
export interface KeyInput {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
}

/** Situation of the editor when the key is pressed. */
export interface KeyContext {
    /** A dialog (object browser, confirmation) is open; the editor leaves all keys to it. */
    dialogOpen: boolean;
    /** Number of selected elements. */
    selectionCount: number;
    view: EditorView;
    /** Focus is in a text input; the editor leaves all keys to it. */
    inTextField?: boolean;
}

/** Arrow step in pixels. */
export const NUDGE_STEP = 1;
/** Arrow step with Shift in pixels. */
export const NUDGE_STEP_LARGE = 8;
/** Merge key of arrow moves, so repeated presses become one undo step. */
export const NUDGE_COALESCE_KEY = 'nudge';

const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
};

/**
 * Maps a key press to an editor action. The caller calls `preventDefault()` when an action is returned. Arrows move
 * without snapping; Escape clears the selection, or leaves full screen when nothing is selected.
 *
 * @param input pressed key with modifiers
 * @param context dialog, selection, view, text focus
 * @returns action or undefined when the editor does not handle the key
 */
export function keyToAction(input: KeyInput, context: KeyContext): EditorAction | undefined {
    if (context.dialogOpen || context.inTextField) {
        return undefined;
    }
    const command = input.ctrlKey === true || input.metaKey === true;
    const shift = input.shiftKey === true;
    const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    const selected = context.selectionCount > 0;
    if (command && !input.altKey) {
        switch (key) {
            case 'z':
                return shift ? { type: 'redo' } : { type: 'undo' };
            case 'y':
                return shift ? undefined : { type: 'redo' };
            case 'd':
                return selected && !shift ? { type: 'duplicate' } : undefined;
            case 'g':
                if (shift) {
                    return selected ? { type: 'ungroup' } : undefined;
                }
                return context.selectionCount > 1 ? { type: 'group' } : undefined;
            case 'a':
                return shift ? undefined : { type: 'selectAll' };
            default:
                return undefined;
        }
    }
    if (command || input.altKey) {
        return undefined;
    }
    if (key === 'Delete' || key === 'Backspace') {
        return selected ? { type: 'delete' } : undefined;
    }
    const arrow = ARROWS[key];
    if (arrow) {
        if (!selected) {
            return undefined;
        }
        const step = shift ? NUDGE_STEP_LARGE : NUDGE_STEP;
        return { type: 'move', dx: arrow[0] * step, dy: arrow[1] * step, snap: false, coalesceKey: NUDGE_COALESCE_KEY };
    }
    if (key === 'Escape') {
        if (selected) {
            return { type: 'select', ids: [] };
        }
        return context.view === 'fullscreen' ? { type: 'setView', view: 'embedded' } : undefined;
    }
    return undefined;
}

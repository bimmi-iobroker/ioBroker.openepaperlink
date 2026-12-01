/** Undo and redo stacks of snapshots. */
export interface History<T> {
    readonly past: readonly T[];
    readonly future: readonly T[];
    /** Key of the last recorded change; a following change with the same key inside the time span is merged. */
    readonly lastKey?: string;
    /** Time of the last recorded change in milliseconds. */
    readonly lastTime?: number;
}

/** Options of a recorded change. */
export interface RecordOptions {
    /** Changes with the same key in a row (drag, typing in one field) become one undo step. */
    coalesceKey?: string;
    /** Time of the change in milliseconds (default `Date.now()`). */
    now?: number;
    /** Largest pause between merged changes in milliseconds (default `COALESCE_WINDOW_MS`). */
    windowMs?: number;
    /** Largest number of undo steps (default `HISTORY_LIMIT`). */
    limit?: number;
}

/** Largest number of undo steps. */
export const HISTORY_LIMIT = 100;

/** Largest pause between two changes that are merged into one undo step. */
export const COALESCE_WINDOW_MS = 1000;

/**
 * Empty history.
 *
 * @returns history without steps
 */
export function createHistory<T>(): History<T> {
    return { past: [], future: [] };
}

/**
 * Records a change. `before` is the snapshot before the change; it becomes the undo target unless the change is
 * merged with the previous one. Every recorded change clears the redo list.
 *
 * @param history current history
 * @param before snapshot before the change
 * @param options key, time and limits
 * @returns new history
 */
export function recordChange<T>(history: History<T>, before: T, options: RecordOptions = {}): History<T> {
    const now = options.now ?? Date.now();
    const windowMs = options.windowMs ?? COALESCE_WINDOW_MS;
    const key = options.coalesceKey;
    const merge =
        key !== undefined &&
        history.lastKey === key &&
        history.lastTime !== undefined &&
        now - history.lastTime <= windowMs &&
        history.past.length > 0;
    if (merge) {
        return { past: history.past, future: [], lastKey: key, lastTime: now };
    }
    const limit = Math.max(1, options.limit ?? HISTORY_LIMIT);
    const past = [...history.past, before];
    return {
        past: past.length > limit ? past.slice(past.length - limit) : past,
        future: [],
        lastKey: key,
        lastTime: now,
    };
}

/**
 * Ends merging: the next change becomes its own step even with the same key.
 *
 * @param history current history
 * @returns history without merge key
 */
export function breakCoalescing<T>(history: History<T>): History<T> {
    return history.lastKey === undefined ? history : { past: history.past, future: history.future };
}

/**
 * True when there is a step to undo.
 *
 * @param history history
 * @returns undo possible
 */
export function canUndo<T>(history: History<T>): boolean {
    return history.past.length > 0;
}

/**
 * True when there is a step to redo.
 *
 * @param history history
 * @returns redo possible
 */
export function canRedo<T>(history: History<T>): boolean {
    return history.future.length > 0;
}

/**
 * Goes one step back.
 *
 * @param history current history
 * @param current current snapshot (moves to the redo list)
 * @returns new history and the restored snapshot, or undefined when there is nothing to undo
 */
export function undoHistory<T>(history: History<T>, current: T): { history: History<T>; value: T } | undefined {
    if (history.past.length === 0) {
        return undefined;
    }
    const value = history.past[history.past.length - 1];
    return { history: { past: history.past.slice(0, -1), future: [current, ...history.future] }, value };
}

/**
 * Goes one step forward again.
 *
 * @param history current history
 * @param current current snapshot (moves to the undo list)
 * @returns new history and the restored snapshot, or undefined when there is nothing to redo
 */
export function redoHistory<T>(history: History<T>, current: T): { history: History<T>; value: T } | undefined {
    if (history.future.length === 0) {
        return undefined;
    }
    const [value, ...future] = history.future;
    return { history: { past: [...history.past, current], future }, value };
}

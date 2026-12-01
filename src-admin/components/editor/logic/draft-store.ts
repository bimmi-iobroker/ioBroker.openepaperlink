import type { EditorState } from './editor-state';

/** Store of editor drafts per adapter instance and layout id; lives as long as the page (module memory). */
export interface DraftStore<T extends { dirty: boolean }> {
    get(instance: string, layoutId: string): T | undefined;
    set(instance: string, layoutId: string, draft: T): void;
    clear(instance: string, layoutId: string): void;
    /** Removes all drafts, or all drafts of one instance. */
    clearAll(instance?: string): void;
    /** True when a draft (of the instance, if given) has unsaved changes. */
    hasUnsaved(instance?: string): boolean;
    /** Layout ids with unsaved changes of an instance. */
    unsavedLayouts(instance: string): string[];
}

/**
 * Creates a draft store. Keys are kept apart per instance, so the same layout id of two instances never mixes.
 *
 * @returns new empty store
 */
export function createDraftStore<T extends { dirty: boolean }>(): DraftStore<T> {
    const drafts = new Map<string, Map<string, T>>();
    return {
        get: (instance, layoutId) => drafts.get(instance)?.get(layoutId),
        set: (instance, layoutId, draft) => {
            let perInstance = drafts.get(instance);
            if (!perInstance) {
                perInstance = new Map();
                drafts.set(instance, perInstance);
            }
            perInstance.set(layoutId, draft);
        },
        clear: (instance, layoutId) => {
            const perInstance = drafts.get(instance);
            perInstance?.delete(layoutId);
            if (perInstance?.size === 0) {
                drafts.delete(instance);
            }
        },
        clearAll: instance => {
            if (instance === undefined) {
                drafts.clear();
            } else {
                drafts.delete(instance);
            }
        },
        hasUnsaved: instance => {
            const lists =
                instance === undefined ? [...drafts.values()] : [drafts.get(instance) ?? new Map<string, T>()];
            return lists.some(perInstance => [...perInstance.values()].some(draft => draft.dirty));
        },
        unsavedLayouts: instance =>
            [...(drafts.get(instance) ?? new Map<string, T>()).entries()]
                .filter(([, draft]) => draft.dirty)
                .map(([layoutId]) => layoutId),
    };
}

/** Draft store of the layout editor, shared by all editor components of the page. */
export const editorDrafts: DraftStore<EditorState> = createDraftStore<EditorState>();

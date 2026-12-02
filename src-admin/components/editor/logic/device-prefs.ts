/** Minimal storage interface (the browser `localStorage`). */
export interface PrefStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

const PREFIX = 'openepaperlink.editor.';

function storage(given?: PrefStorage): PrefStorage | undefined {
    if (given) {
        return given;
    }
    try {
        return (globalThis as { localStorage?: PrefStorage }).localStorage;
    } catch {
        return undefined;
    }
}

/**
 * Reads a setting of this device (browser), stored as JSON; a missing or unreadable value gives the fallback.
 *
 * @param key setting
 * @param fallback value when nothing is stored
 * @param store storage (default `localStorage`)
 * @returns stored value or fallback
 */
export function readPref<T>(key: string, fallback: T, store?: PrefStorage): T {
    try {
        const text = storage(store)?.getItem(PREFIX + key);
        return text === null || text === undefined ? fallback : (JSON.parse(text) as T);
    } catch {
        return fallback;
    }
}

/**
 * Stores a setting of this device (browser) as JSON; errors (private mode, full storage) are ignored.
 *
 * @param key setting
 * @param value value
 * @param store storage (default `localStorage`)
 */
export function writePref(key: string, value: unknown, store?: PrefStorage): void {
    try {
        storage(store)?.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
        return;
    }
}

/**
 * Key of the import notes a user has hidden for one layout of one instance.
 *
 * @param instance instance key
 * @param layoutId layout id
 * @returns setting key
 */
export function hiddenNotesKey(instance: string, layoutId: string): string {
    return `hiddenNotes.${instance}.${layoutId}`;
}

/** Setting key of the centre cross. */
export const CENTER_CROSS_KEY = 'centerCross';

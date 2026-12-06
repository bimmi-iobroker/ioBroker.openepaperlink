import { toIdPart } from '../objects/object-defs';

/** Access point of the instance settings, with the key used in the object ids. */
export interface ApEntry {
    host: string;
    key: string;
}

/** Access points of the instance settings and the notes for the log. */
export interface ApEntries {
    entries: ApEntry[];
    notes: string[];
}

/**
 * Access points of the instance settings (`native.aps`): rows without address are skipped, the key comes from the row
 * or else from the address and is made a valid id part (a given key that changes gives a note), a key used twice gets
 * `_2`.
 *
 * @param raw - rows of `native.aps`
 */
export function parseApEntries(raw: unknown): ApEntries {
    const rows = Array.isArray(raw) ? (raw as (Partial<ApEntry> | null)[]) : [];
    const used = new Set<string>();
    const entries: ApEntry[] = [];
    const notes: string[] = [];
    for (const row of rows) {
        const host = String(row?.host ?? '').trim();
        if (!host) {
            continue;
        }
        const given = String(row?.key ?? '');
        let key = toIdPart(given || host);
        if (given && key !== given) {
            notes.push(`AP key "${given}" is used as "${key}"`);
        }
        while (used.has(key)) {
            key = `${key}_2`;
        }
        used.add(key);
        entries.push({ host, key });
    }
    return { entries, notes };
}

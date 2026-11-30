import type { GhostApEntry } from '../../../src/lib/ui/ui-types';

export interface RemoveGhostsRequest {
    objects: string[];
    apEntries: { mac: string; ap: string }[];
    confirm: true;
}

/**
 * Selection key of an AP entry.
 *
 * @param entry the AP entry
 * @returns key from MAC and AP
 */
export function entryKey(entry: Pick<GhostApEntry, 'mac' | 'ap'>): string {
    return `${entry.mac}@${entry.ap}`;
}

/**
 * Message for `removeGhosts`.
 *
 * @param objects selected object MACs
 * @param entryKeys selected AP entry keys
 * @param entries all listed AP entries
 * @returns the confirmed request
 */
export function buildRemoveRequest(
    objects: Set<string>,
    entryKeys: Set<string>,
    entries: GhostApEntry[],
): RemoveGhostsRequest {
    return {
        objects: [...objects],
        apEntries: entries.filter(entry => entryKeys.has(entryKey(entry))).map(({ mac, ap }) => ({ mac, ap })),
        confirm: true,
    };
}

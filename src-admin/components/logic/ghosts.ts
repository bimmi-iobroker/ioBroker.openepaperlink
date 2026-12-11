import type { GhostApEntry, GhostObject } from '../../../src/lib/ui/ui-types';

export interface RemoveGhostsRequest {
    objects: string[];
    apEntries: { mac: string; ap: string }[];
    confirm: true;
    deleteCustom?: true;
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
 * @param deleteCustom delete data points with settings of other adapters as well
 * @returns the confirmed request
 */
export function buildRemoveRequest(
    objects: Set<string>,
    entryKeys: Set<string>,
    entries: GhostApEntry[],
    deleteCustom = false,
): RemoveGhostsRequest {
    return {
        objects: [...objects],
        apEntries: entries.filter(entry => entryKeys.has(entryKey(entry))).map(({ mac, ap }) => ({ mac, ap })),
        confirm: true,
        ...(deleteCustom ? { deleteCustom: true as const } : {}),
    };
}

/**
 * Data points with settings of other adapters (`common.custom`) of the selected ghost objects.
 *
 * @param objects listed ghost objects
 * @param selected selected object MACs
 * @returns ids relative to the namespace
 */
export function customStatesOf(objects: GhostObject[], selected: Set<string>): string[] {
    return objects.filter(object => selected.has(object.mac)).flatMap(object => object.customStates ?? []);
}

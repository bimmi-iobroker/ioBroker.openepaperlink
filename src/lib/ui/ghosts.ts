import { HW_TYPE_AP_DISPLAY } from '../ap/types';
import type { GhostApEntry, GhostObject } from './ui-types';

export interface GhostInput {
    nowMs: number;
    ghostDays: number;
    /** MACs that at least one AP knows */
    knownMacs: Set<string>;
    objects: GhostObject[];
    entries: { mac: string; ap: string; alias: string; lastseen: number; hwType: number }[];
}

/**
 * Finds ghosts (3.3): tag objects that no AP knows any more and AP entries without a check-in within the grace
 * period (or without any check-in).
 *
 * @param input - objects, AP entries and the grace period
 */
export function findGhosts(input: GhostInput): { objects: GhostObject[]; apEntries: GhostApEntry[] } {
    const limit = input.nowMs - Math.max(1, input.ghostDays) * 86_400_000;
    const objects = input.objects.filter(
        object => !input.knownMacs.has(object.mac) && (object.lastSeen === null || object.lastSeen < limit),
    );
    const stale = (lastseen: number): boolean => !lastseen || lastseen * 1000 < limit;
    const freshMacs = new Set(input.entries.filter(entry => !stale(entry.lastseen)).map(entry => entry.mac));
    const apEntries = input.entries
        .filter(entry => entry.hwType !== HW_TYPE_AP_DISPLAY)
        .filter(entry => stale(entry.lastseen) && !freshMacs.has(entry.mac))
        .map(entry => ({
            mac: entry.mac,
            ap: entry.ap,
            alias: entry.alias,
            lastSeen: entry.lastseen ? entry.lastseen * 1000 : null,
        }));
    return { objects, apEntries };
}

import type { TagView } from '../../../src/lib/ui/ui-types';
import { resolveText } from './format';

export type TagStatus = 'waiting' | 'shown' | 'error' | 'layoutMissing' | 'apContent' | 'offline' | 'ghost';
export type StateFilter = 'all' | 'offline' | 'lowBat' | 'waiting' | 'error' | 'ghost';
export type SortKey = 'alias' | 'room' | 'lastSeen' | 'battery';

export interface TagFilter {
    search: string;
    room: string;
    ap: string;
    state: StateFilter;
}

export interface RoomOption {
    id: string;
    name: string;
}

export const NO_ROOM = '#none';

export const DEFAULT_FILTER: TagFilter = { search: '', room: '', ap: '', state: 'all' };

export const STATUS_LABELS: Record<TagStatus, string> = {
    waiting: 'Waiting',
    shown: 'Shown',
    error: 'Error',
    layoutMissing: 'Layout missing',
    apContent: 'AP content',
    offline: 'Offline',
    ghost: 'Ghost',
};

export const STATE_FILTER_LABELS: Record<StateFilter, string> = {
    all: 'All',
    offline: 'Offline',
    lowBat: 'Battery low',
    waiting: 'Waiting',
    error: 'Error',
    ghost: 'Ghost',
};

export const SORT_LABELS: Record<SortKey, string> = {
    alias: 'Alias',
    room: 'Room',
    lastSeen: 'Last seen',
    battery: 'Battery',
};

/**
 * Status chips of a tag in a fixed order.
 *
 * @param tag the tag
 * @returns the states that apply
 */
export function tagStatus(tag: TagView): TagStatus[] {
    const result: TagStatus[] = [];
    if (tag.contentState === 'waiting' || tag.pending > 0) {
        result.push('waiting');
    }
    if (tag.contentState === 'shown') {
        result.push('shown');
    }
    if (tag.contentState === 'error') {
        result.push('error');
    }
    if (tag.layoutMissing) {
        result.push('layoutMissing');
    }
    if (!tag.adapterContent && tag.knownAt.length > 0 && !tag.ghost) {
        result.push('apContent');
    }
    if (!tag.available) {
        result.push('offline');
    }
    if (tag.ghost) {
        result.push('ghost');
    }
    return result;
}

/**
 * Translated room name of a tag.
 *
 * @param tag the tag
 * @param lang UI language
 * @returns room name or an empty string
 */
export function roomName(tag: TagView, lang: string): string {
    return tag.room ? resolveText(tag.room.name, lang) : '';
}

function matchesState(tag: TagView, state: StateFilter): boolean {
    switch (state) {
        case 'offline':
            return !tag.available;
        case 'lowBat':
            return tag.lowBat;
        case 'waiting':
            return tagStatus(tag).includes('waiting');
        case 'error':
            return tag.contentState === 'error' || !!tag.layoutMissing;
        case 'ghost':
            return tag.ghost;
        default:
            return true;
    }
}

/**
 * Checks a tag against the filter bar.
 *
 * @param tag the tag
 * @param filter search text, room, AP and state
 * @param lang UI language for room names
 * @returns true if the tag is shown
 */
export function matchesFilter(tag: TagView, filter: TagFilter, lang: string): boolean {
    const search = filter.search.trim().toLowerCase();
    if (search) {
        const haystack = [tag.alias, tag.mac, roomName(tag, lang)].join('\n').toLowerCase();
        if (!haystack.includes(search)) {
            return false;
        }
    }
    if (filter.room) {
        const id = tag.room ? tag.room.id : NO_ROOM;
        if (id !== filter.room) {
            return false;
        }
    }
    if (filter.ap && tag.linkAp !== filter.ap && tag.drawingAp !== filter.ap) {
        return false;
    }
    return matchesState(tag, filter.state);
}

function compareText(a: string, b: string): number {
    return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

function compareNullable(a: number | null, b: number | null, direction: 1 | -1): number {
    if (a === null && b === null) {
        return 0;
    }
    if (a === null) {
        return 1;
    }
    if (b === null) {
        return -1;
    }
    return (a - b) * direction;
}

/**
 * Sorts tags without changing the input.
 *
 * @param tags tags to sort
 * @param key sort key
 * @param lang UI language for room names
 * @returns a new sorted array
 */
export function sortTags(tags: TagView[], key: SortKey, lang: string): TagView[] {
    const byAlias = (a: TagView, b: TagView): number => compareText(a.alias, b.alias) || compareText(a.mac, b.mac);
    const compare = (a: TagView, b: TagView): number => {
        switch (key) {
            case 'room': {
                const ra = roomName(a, lang);
                const rb = roomName(b, lang);
                if (ra && !rb) {
                    return -1;
                }
                if (!ra && rb) {
                    return 1;
                }
                return compareText(ra, rb);
            }
            case 'lastSeen':
                return compareNullable(a.lastSeen, b.lastSeen, -1);
            case 'battery':
                return compareNullable(a.batteryPercent, b.batteryPercent, 1);
            default:
                return 0;
        }
    };
    return [...tags].sort((a, b) => compare(a, b) || byAlias(a, b));
}

/**
 * Filters and sorts tags for the list.
 *
 * @param tags all tags
 * @param filter filter bar values
 * @param sort sort key
 * @param lang UI language
 * @returns the visible tags in order
 */
export function filterTags(tags: TagView[], filter: TagFilter, sort: SortKey, lang: string): TagView[] {
    return sortTags(
        tags.filter(tag => matchesFilter(tag, filter, lang)),
        sort,
        lang,
    );
}

/**
 * Rooms used by the tags.
 *
 * @param tags all tags
 * @param lang UI language
 * @returns every room once, sorted by name
 */
export function roomOptions(tags: TagView[], lang: string): RoomOption[] {
    const rooms = new Map<string, string>();
    for (const tag of tags) {
        if (tag.room && !rooms.has(tag.room.id)) {
            rooms.set(tag.room.id, resolveText(tag.room.name, lang));
        }
    }
    return [...rooms.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => compareText(a.name, b.name));
}

/**
 * Second line of the tag card: room, and the MAC when the first line shows the alias.
 *
 * @param tag tag
 * @param room room name or the text for "no room"
 * @returns the line
 */
export function tagSubtitle(tag: TagView, room: string): string {
    return tag.alias ? `${room} | ${tag.mac}` : room;
}

import type { SilentTag } from './tag-silence';

/**
 * Time in the texts of the AP and tag monitoring.
 *
 * @param ms - time in ms since epoch
 */
export function timeText(ms: number): string {
    return new Date(ms)
        .toISOString()
        .replace('T', ' ')
        .replace(/\.\d+Z$/, ' UTC');
}

/**
 * Warning and notification text of a silent tag.
 *
 * @param found - the silent tag
 * @param _alias - alias of the tag, empty without one
 */
export function tagSilenceText(found: SilentTag, _alias: string): string {
    return `Tag ${found.mac}: no check-in since ${timeText(found.lastCheckin * 1000)}, expected at ${timeText(found.expected * 1000)}`;
}

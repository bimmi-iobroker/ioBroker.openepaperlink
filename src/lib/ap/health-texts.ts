import type { SilentTag } from './tag-silence';

const MIN_EXPECTED_GAP_SEC = 60;

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/**
 * Time in the texts of the AP and tag monitoring: local time of the adapter host as in the ioBroker log
 * (`2026-12-04 15:39:19`).
 *
 * @param ms - time in ms since epoch
 */
export function timeText(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Duration in whole minutes (`5 min`).
 *
 * @param ms - duration in ms
 */
export function minutesText(ms: number): string {
    return `${Math.round(ms / 60_000)} min`;
}

/**
 * Warning and notification text of an AP whose watched tags all stay silent.
 *
 * @param apKey - key of the AP in the instance settings
 * @param watched - number of tags watched at the AP
 * @param lastCheckinMs - last check-in of a watched tag, undefined when unknown
 * @param limitMs - limit after the expected check-in
 * @param _nowMs - current time
 */
export function apSilenceText(
    apKey: string,
    watched: number,
    lastCheckinMs: number | undefined,
    limitMs: number,
    _nowMs: number,
): string {
    const last = lastCheckinMs !== undefined ? timeText(lastCheckinMs) : '?';
    return `AP ${apKey}: none of the ${watched} tags watched here checked in again, last check-in at ${last}, limit ${minutesText(limitMs)} after the expected check-in`;
}

/**
 * Name of a tag in the texts: `"<alias>" (<mac>)`, only the MAC without alias.
 *
 * @param mac - tag MAC
 * @param alias - alias of the tag, empty without one
 */
export function tagLabel(mac: string, alias: string): string {
    return alias ? `"${alias}" (${mac})` : mac;
}

/**
 * Warning and notification text of a silent tag; the expected time only when the AP gave a trusted one at least 1 min
 * after the last check-in.
 *
 * @param found - the silent tag
 * @param alias - alias of the tag, empty without one
 * @param _nowMs - current time
 */
export function tagSilenceText(found: SilentTag, alias: string, _nowMs = Date.now()): string {
    const expected =
        found.trusted && found.expected - found.lastCheckin >= MIN_EXPECTED_GAP_SEC
            ? `, expected at ${timeText(found.expected * 1000)}`
            : '';
    return `Tag ${tagLabel(found.mac, alias)}: no check-in since ${timeText(found.lastCheckin * 1000)}${expected}`;
}

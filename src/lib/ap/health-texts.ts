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
 * Short time for monitoring lines: `15:39` on the day of `nowMs`, otherwise `2026-12-03 23:05` (local time).
 *
 * @param ms - time in ms since epoch
 * @param nowMs - current time
 */
export function shortTimeText(ms: number, nowMs: number): string {
    const d = new Date(ms);
    const now = new Date(nowMs);
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay =
        d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return sameDay ? time : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

/**
 * Warning and notification text of an AP whose watched tags all stay silent (`AP "kitchen": no tag checked in since
 * 15:39 (10 watched)`).
 *
 * @param apKey - key of the AP in the instance settings
 * @param watched - number of tags watched at the AP
 * @param lastCheckinMs - last check-in of a watched tag, undefined when unknown
 * @param nowMs - current time
 */
export function apSilenceText(
    apKey: string,
    watched: number,
    lastCheckinMs: number | undefined,
    nowMs: number,
): string {
    const last = lastCheckinMs !== undefined ? shortTimeText(lastCheckinMs, nowMs) : '?';
    return `AP "${apKey}": no tag checked in since ${last} (${watched} watched)`;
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
 * Expected check-in of a silent tag in ms, only when the AP gave a trusted one at least 1 min after the last check-in.
 *
 * @param found - the silent tag
 */
export function expectedOf(found: SilentTag): number | undefined {
    return found.trusted && found.expected - found.lastCheckin >= MIN_EXPECTED_GAP_SEC
        ? found.expected * 1000
        : undefined;
}

/**
 * Warning and notification text of a silent tag; the expected time only when the AP gave a trusted one at least 1 min
 * after the last check-in.
 *
 * @param found - the silent tag
 * @param alias - alias of the tag, empty without one
 * @param nowMs - current time
 */
export function tagSilenceText(found: SilentTag, alias: string, nowMs = Date.now()): string {
    const expectedMs = expectedOf(found);
    const expected = expectedMs !== undefined ? `, expected ${shortTimeText(expectedMs, nowMs)}` : '';
    return `Tag ${tagLabel(found.mac, alias)}: no check-in since ${shortTimeText(found.lastCheckin * 1000, nowMs)}${expected}`;
}

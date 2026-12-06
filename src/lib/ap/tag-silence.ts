import { expectedCheckin, VALID_AP_TIME_SEC, type Checkin, type TagCheckins } from './ap-health';

/** Smallest grace after the expected check-in of a single tag (s): far above the largest gap measured (687 s). */
export const TAG_GRACE_SEC = 60 * 60;
/** Largest grace (s): a tag with an expected check-in far ahead is not left unnoticed for longer. */
export const TAG_GRACE_MAX_SEC = 24 * 3600;

/** What the silence check needs to know of one AP. */
export interface ApView {
    /** Connected. */
    online: boolean;
    /** Had its first full sync in this run. */
    synced: boolean;
    /** Current time of the AP in s, `undefined` when unknown or before the time sync. */
    nowSec?: number;
    /** Start of the AP (AP time in s), `undefined` when unknown. */
    bootSec?: number;
    /** The AP has a running silence warning (all its tags are silent). */
    silent: boolean;
}

/** A tag that did not check in long after its expected check-in. */
export interface SilentTag {
    mac: string;
    /** Home AP: the AP with its newest local check-in. */
    apKey: string;
    /** Newest check-in at any AP (AP time in s). */
    lastCheckin: number;
    /** Expected check-in (AP time in s). */
    expected: number;
    /** The expected check-in comes from a trusted `nextcheckin` of the AP. */
    trusted: boolean;
}

function newest(checkins: ReadonlyMap<string, Checkin>): [string, Checkin] | undefined {
    let found: [string, Checkin] | undefined;
    for (const entry of checkins) {
        if (!found || entry[1].lastseen > found[1].lastseen) {
            found = entry;
        }
    }
    return found;
}

function lastOf(tag: TagCheckins): number {
    let last = 0;
    for (const checkin of [...tag.local.values(), ...tag.latest.values()]) {
        last = Math.max(last, checkin.lastseen);
    }
    return last;
}

/**
 * Tags that did not check in for longer than the grace after their expected check-in: the larger of 60 min and the
 * gap between their last check-in and the expected one, at most 24 h. Reported only while every AP is offline or
 * online with its first full sync, the home AP is online, synced and without a silence warning, and another tag
 * checked in at the home AP after the deadline (otherwise it is a case of the AP silence).
 *
 * @param tags - check-ins of all tags (`CheckinTracker.checkins`)
 * @param aps - state of every AP
 */
export function silentTags(tags: Iterable<TagCheckins>, aps: ReadonlyMap<string, ApView>): SilentTag[] {
    for (const ap of aps.values()) {
        if (ap.online && !ap.synced) {
            return [];
        }
    }
    const all = [...tags];
    const found: SilentTag[] = [];
    for (const tag of all) {
        const home = newest(tag.local) ?? newest(tag.latest);
        if (!home) {
            continue;
        }
        const [apKey, checkin] = home;
        const ap = aps.get(apKey);
        if (!ap?.online || !ap.synced || ap.silent || ap.nowSec === undefined || ap.nowSec < VALID_AP_TIME_SEC) {
            continue;
        }
        if (checkin.lastseen < VALID_AP_TIME_SEC || lastOf(tag) > checkin.lastseen) {
            continue;
        }
        const { expected, trusted } = expectedCheckin(checkin, ap.bootSec);
        const gap = trusted ? expected - checkin.lastseen : 0;
        const deadline = expected + Math.min(Math.max(TAG_GRACE_SEC, gap), TAG_GRACE_MAX_SEC);
        if (ap.nowSec <= deadline) {
            continue;
        }
        const othersCheckIn = all.some(
            other => other.mac !== tag.mac && (other.local.get(apKey)?.lastseen ?? 0) > deadline,
        );
        if (othersCheckIn) {
            found.push({ mac: tag.mac, apKey, lastCheckin: checkin.lastseen, expected, trusted });
        }
    }
    return found;
}

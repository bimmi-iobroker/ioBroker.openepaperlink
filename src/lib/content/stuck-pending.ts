export const STUCK_TOLERANCE_MS = 60_000;
export const MAX_RETRIGGERS_PER_DAY = 3;

export interface StuckObservation {
    /** pending at the drawing AP */
    drawingPending: number;
    /** last check-in of the tag (unix seconds, the same at both APs) */
    lastseen: number;
}

export type StuckDecision = 'none' | 'retrigger' | 'clear' | 'limit';

/** Window in which a fetch message counts for an image announced at about the same time (two WebSockets). */
const FETCH_ORDER_WINDOW_MS = 5_000;

interface WatchState {
    since?: number;
    inFlight: boolean;
    fetchedAt?: number;
    linkCompletedAt?: number;
    day: string;
    retriggers: number;
    limitReported: boolean;
}

/**
 * Detects a transfer that hangs at the drawing AP. Two causes: the UDP notification to the AP the tag talks to was
 * lost (no fetch message `prepareExternalDataAvail GET` from the connecting AP), or the "xfer complete" report of the
 * connecting AP did not reach the drawing AP (the tag is up to date, only the queue entry remains). The first case
 * counts as stuck when the drawing AP still reports pending after a check-in that happened after the start, plus a
 * tolerance; it needs a re-trigger. The second case counts after the tolerance following the report of the
 * connecting AP; a `clear` is enough. At most one action per check-in (the watch restarts with every action) and at
 * most three per tag and day. A fetch without "xfer complete" expires after a check-in plus tolerance.
 */
export class StuckPendingWatcher {
    private readonly tags = new Map<string, WatchState>();

    /**
     * @param toleranceMs - time after the check-in before the tag counts as stuck
     * @param maxPerDay - actions per tag and day
     */
    public constructor(
        private readonly toleranceMs = STUCK_TOLERANCE_MS,
        private readonly maxPerDay = MAX_RETRIGGERS_PER_DAY,
    ) {}

    /**
     * The drawing AP prepared a new image for the tag (`new image: /current/<MAC>_...`).
     *
     * @param mac - tag MAC
     * @param now - time in ms
     */
    public onNewImage(mac: string, now: number): void {
        const state = this.state(mac, now);
        state.since = now;
        state.linkCompletedAt = undefined;
        if (!(
            state.inFlight &&
            state.fetchedAt !== undefined &&
            Math.abs(now - state.fetchedAt) < FETCH_ORDER_WINDOW_MS
        )) {
            state.inFlight = false;
            state.fetchedAt = undefined;
        }
    }

    /**
     * The connecting AP fetched the image from the drawing AP; the notification arrived.
     *
     * @param mac - tag MAC
     * @param now - time in ms
     */
    public onFetched(mac: string, now: number): void {
        const state = this.state(mac, now);
        state.inFlight = true;
        state.fetchedAt = now;
    }

    /**
     * "xfer complete" was reported; a remaining pending at the drawing AP is watched from now on.
     *
     * @param mac - tag MAC
     * @param now - time in ms
     * @param fromLink - reported by the connecting AP (the drawing AP may not have got the report)
     */
    public onTransferComplete(mac: string, now: number, fromLink: boolean): void {
        const state = this.state(mac, now);
        state.inFlight = false;
        state.fetchedAt = undefined;
        state.since = now;
        if (fromLink) {
            state.linkCompletedAt = now;
        }
    }

    /**
     * The AP reported a failed transfer ("xfer timeout").
     *
     * @param mac - tag MAC
     * @param now - time in ms
     */
    public onTransferTimeout(mac: string, now: number): void {
        const state = this.state(mac, now);
        state.inFlight = false;
        state.fetchedAt = undefined;
        state.since = now;
    }

    /**
     * A WebSocket connection was re-established: fetch messages may have been missed, so every watch starts again.
     *
     * @param now - time in ms
     */
    public onReconnect(now: number): void {
        for (const state of this.tags.values()) {
            state.since = now;
            state.inFlight = false;
            state.fetchedAt = undefined;
            state.linkCompletedAt = undefined;
        }
    }

    /**
     * True while the connecting AP holds the image and the tag has not fetched it yet.
     *
     * @param mac - tag MAC
     */
    public inFlight(mac: string): boolean {
        return this.tags.get(mac)?.inFlight === true;
    }

    /**
     * Number of actions today.
     *
     * @param mac - tag MAC
     * @param now - time in ms
     */
    public retriggersToday(mac: string, now: number): number {
        return this.state(mac, now).retriggers;
    }

    /**
     * Forgets a tag (removed, or no drawing AP besides the connecting AP any more).
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        this.tags.delete(mac);
    }

    /**
     * Decides for one tag whose drawing AP differs from the connecting AP. `retrigger` (send again) and `clear`
     * (only drop the leftover entry) are counted at once; `limit` is returned once per day when the limit is reached.
     *
     * @param mac - tag MAC
     * @param observation - pending at the drawing AP and last check-in
     * @param now - time in ms
     */
    public evaluate(mac: string, observation: StuckObservation, now: number): StuckDecision {
        const state = this.state(mac, now);
        if (observation.drawingPending <= 0) {
            state.since = undefined;
            state.inFlight = false;
            state.fetchedAt = undefined;
            state.linkCompletedAt = undefined;
            return 'none';
        }
        const checkIn = observation.lastseen * 1000;
        if (state.inFlight) {
            const fetchedAt = state.fetchedAt ?? now;
            if (!(checkIn > fetchedAt) || now < checkIn + this.toleranceMs) {
                return 'none';
            }
            state.inFlight = false;
            state.fetchedAt = undefined;
            state.since = fetchedAt;
        }
        if (state.since === undefined) {
            state.since = now;
            return 'none';
        }
        let decision: StuckDecision;
        if (state.linkCompletedAt !== undefined && state.linkCompletedAt >= state.since) {
            if (now < state.linkCompletedAt + this.toleranceMs) {
                return 'none';
            }
            decision = 'clear';
        } else {
            if (!(checkIn > state.since) || now < checkIn + this.toleranceMs) {
                return 'none';
            }
            decision = 'retrigger';
        }
        if (state.retriggers >= this.maxPerDay) {
            if (state.limitReported) {
                return 'none';
            }
            state.limitReported = true;
            return 'limit';
        }
        state.retriggers++;
        state.since = now;
        state.linkCompletedAt = undefined;
        return decision;
    }

    /**
     * True when the daily limit is reached for the tag.
     *
     * @param mac - tag MAC
     * @param now - time in ms
     */
    public limitReached(mac: string, now: number): boolean {
        return this.state(mac, now).retriggers >= this.maxPerDay;
    }

    private state(mac: string, now: number): WatchState {
        const day = dayKey(now);
        let state = this.tags.get(mac);
        if (!state) {
            state = { inFlight: false, day, retriggers: 0, limitReported: false };
            this.tags.set(mac, state);
        }
        if (state.day !== day) {
            state.day = day;
            state.retriggers = 0;
            state.limitReported = false;
        }
        return state;
    }
}

function dayKey(time: number): string {
    const date = new Date(time);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * Parses AP log lines that matter for transfers: `new image: /current/<MAC>_...`, `prepareExternalDataAvail GET
 * ...mac=<MAC>...`, `<MAC> reports xfer complete`, `Updating <MAC>`, `new image is the same ...`.
 *
 * @param text - `logMsg` text
 */
export function parseTransferLog(
    text: string,
): { kind: 'newImage' | 'fetched' | 'complete' | 'updating'; mac: string } | { kind: 'sameImage' } | undefined {
    let match = /^new image: \/current\/([0-9A-F]{16})_/.exec(text);
    if (match) {
        return { kind: 'newImage', mac: match[1] };
    }
    match = /^prepareExternalDataAvail GET \S*[?&]mac=([0-9A-F]{16})/.exec(text);
    if (match) {
        return { kind: 'fetched', mac: match[1] };
    }
    match = /^([0-9A-F]{16}) reports xfer complete/.exec(text);
    if (match) {
        return { kind: 'complete', mac: match[1] };
    }
    match = /^Updating ([0-9A-F]{16})/.exec(text);
    if (match) {
        return { kind: 'updating', mac: match[1] };
    }
    if (text.startsWith('new image is the same as current image')) {
        return { kind: 'sameImage' };
    }
    return undefined;
}

/**
 * Parses AP error lines: `Not found: /temp/<MAC>_<n>.jpg` (uploaded image already deleted) and "low on memory".
 *
 * @param text - `errMsg` text
 */
export function parseTransferError(
    text: string,
): { kind: 'notFound'; mac: string; file: string } | { kind: 'lowMemory' } | undefined {
    const match = /^Not found: (\/temp\/([0-9A-F]{16})_\S*)/.exec(text);
    if (match) {
        return { kind: 'notFound', mac: match[2], file: match[1] };
    }
    if (/low on memory/i.test(text)) {
        return { kind: 'lowMemory' };
    }
    return undefined;
}

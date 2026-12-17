import type { MergedTag } from '../tags/tag-registry';
import type { Clock } from '../trigger/clock';
import { ledHash } from './led-pattern';

/** An image waits at most this long for an open LED command. */
export const LED_HOLD_MS = 120_000;
/** Time after a completed LED command in which the same report of another AP still belongs to it. */
const REPORT_WINDOW_MS = 30_000;
/** Time to wait for the tag message that tells whether the LED command or an image was completed. */
const DECIDE_MS = 10_000;
/** Time after a check-in without any report until an LED command counts as lost. */
const LOST_AFTER_MS = 60_000;

/** What the LED commands need from the adapter. */
export interface LedQueueHost {
    log: Pick<ioBroker.Logger, 'debug' | 'info' | 'warn'>;
    tag(mac: string): MergedTag | undefined;
    /** Sends a pattern over an AP (`/led_flash`). */
    flash(apKey: string, mac: string, hex: string): Promise<void>;
    /** True when the AP answered the failed request, so the tag will not get the pattern. */
    refused(error: unknown): boolean;
    /** An image of the adapter for this tag is being sent, waits or was not fetched yet. */
    imageBusy(mac: string): boolean;
    /** No LED command holds back images of this tag any more. */
    released(mac: string): Promise<void>;
    /** A report that first looked like the LED command belongs to an image. */
    imageCompleted(mac: string, apKey: string): Promise<void>;
    /** The tag took the pattern. */
    taken(mac: string, hex: string): void;
}

/** Answer to an LED command. */
export interface LedAnswer {
    [key: string]: unknown;
    ok: boolean;
    ap?: string;
    /** The pattern waits for an open transfer and is sent afterwards. */
    waiting?: boolean;
    error?: string;
}

interface OpenLed {
    hex: string;
    ap: string;
    sentAt: number;
    hashBefore: string | undefined;
    undecided: boolean;
    timer: unknown;
}

/**
 * LED commands of the tags, strictly one after the other with the images: the AP reports "xfer complete" for both alike,
 * and a drawing AP that is not the linked one drops its oldest waiting image when an LED command completes. So a pattern
 * is sent only while nothing is pending, images wait for it (at most {@link LED_HOLD_MS}), and the next report belongs to
 * it. At most one pattern waits per tag, the newest wins.
 */
export class LedQueue {
    private readonly open = new Map<string, OpenLed>();
    private readonly waiting = new Map<string, string>();
    private readonly done = new Map<string, { at: number; reported: Set<string> }>();
    private stopped = false;

    /**
     * @param host - adapter
     * @param clock - time source and timers
     */
    public constructor(
        private readonly host: LedQueueHost,
        private readonly clock: Clock,
    ) {}

    /** Stops every timer. */
    public stop(): void {
        this.stopped = true;
        for (const mac of [...this.open.keys()]) {
            this.forget(mac);
        }
        this.waiting.clear();
    }

    /**
     * Forgets a removed tag.
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        this.clock.clearTimeout(this.open.get(mac)?.timer);
        this.open.delete(mac);
        this.waiting.delete(mac);
        this.done.delete(mac);
    }

    /**
     * Sends a pattern, or keeps it until the open transfer of the tag is done.
     *
     * @param mac - tag MAC
     * @param hex - pattern as hex text
     */
    public async request(mac: string, hex: string): Promise<LedAnswer> {
        const tag = this.host.tag(mac);
        if (!tag || tag.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        if (!tag.linkAp) {
            return { ok: false, error: 'the LED needs a locally connected tag' };
        }
        this.waiting.set(mac, hex);
        return (await this.pump(mac)) ?? { ok: true, ap: tag.linkAp, waiting: true };
    }

    /**
     * `wait` while an image has to wait for the LED command, `pass` when the LED command is still open but may be
     * overtaken.
     *
     * @param mac - tag MAC
     */
    public holds(mac: string): 'wait' | 'pass' | undefined {
        const open = this.open.get(mac);
        if (!open) {
            return undefined;
        }
        return this.overtaken(open) ? 'pass' : 'wait';
    }

    /**
     * True while a pattern waits or was not taken by the tag yet.
     *
     * @param mac - tag MAC
     */
    public busy(mac: string): boolean {
        return this.open.has(mac) || this.waiting.has(mac);
    }

    /**
     * Assigns a reported transfer: `led` (nothing else may react to it), `image`, or `later` when only the next tag
     * message tells; the host then gets `imageCompleted` if it was an image.
     *
     * @param mac - tag MAC
     * @param apKey - AP that reported
     * @param hash - `hash` of the tag at this AP after the transfer, when it is known already (full read)
     */
    public complete(mac: string, apKey: string, hash?: string): 'led' | 'image' | 'later' {
        const open = this.open.get(mac);
        if (!open) {
            const done = this.done.get(mac);
            if (
                done &&
                !done.reported.has(apKey) &&
                (hash !== undefined || this.clock.now() - done.at < REPORT_WINDOW_MS)
            ) {
                done.reported.add(apKey);
                return 'led';
            }
            return 'image';
        }
        if (!this.overtaken(open)) {
            this.finish(mac, open, apKey, true);
            return 'led';
        }
        if (apKey !== open.ap) {
            return 'later';
        }
        if (hash !== undefined) {
            if (!matches(hash, open.hex)) {
                return 'image';
            }
            this.finish(mac, open, apKey, true);
            return 'led';
        }
        if (!open.undecided) {
            open.undecided = true;
            this.clock.clearTimeout(open.timer);
            open.timer = this.clock.setTimeout(() => {
                if (this.open.get(mac) === open && open.undecided) {
                    this.finish(mac, open, apKey, true);
                }
            }, DECIDE_MS);
        }
        return 'later';
    }

    /**
     * Message of a tag: settles an open LED command and sends a waiting one.
     *
     * @param mac - tag MAC
     * @param apKey - AP that reported
     */
    public async onTag(mac: string, apKey: string): Promise<void> {
        const open = this.open.get(mac);
        const record = this.host.tag(mac)?.entries.get(apKey);
        if (open && record && apKey === open.ap) {
            const taken = matches(record.hash, open.hex);
            const now = this.clock.now();
            if (open.undecided) {
                open.undecided = false;
                this.clock.clearTimeout(open.timer);
                if (taken) {
                    this.finish(mac, open, apKey, true);
                } else {
                    await this.host.imageCompleted(mac, apKey);
                }
            } else if (taken && !matches(open.hashBefore, open.hex)) {
                this.finish(mac, open, undefined, true);
            } else if (
                (record.pending ?? 0) === 0 &&
                record.lastseen * 1000 > open.sentAt &&
                now >= record.lastseen * 1000 + LOST_AFTER_MS
            ) {
                this.host.log.debug(`Tag ${mac}: LED command without a report, no longer waited for`);
                this.finish(mac, open, undefined, false);
            }
        }
        await this.pump(mac);
    }

    /** Called every minute: sends waiting patterns whose transfer ended without a tag message. */
    public async tick(): Promise<void> {
        for (const [mac, open] of [...this.open]) {
            await this.onTag(mac, open.ap);
        }
        for (const mac of [...this.waiting.keys()]) {
            await this.pump(mac);
        }
    }

    private overtaken(open: OpenLed): boolean {
        return this.clock.now() - open.sentAt >= LED_HOLD_MS;
    }

    private async pump(mac: string): Promise<LedAnswer | undefined> {
        const hex = this.waiting.get(mac);
        const tag = this.host.tag(mac);
        const ap = tag?.linkAp;
        if (
            this.stopped ||
            hex === undefined ||
            !tag ||
            !ap ||
            this.open.has(mac) ||
            this.host.imageBusy(mac) ||
            [...tag.entries.values()].some(record => (record.pending ?? 0) > 0)
        ) {
            return undefined;
        }
        const open: OpenLed = {
            hex,
            ap,
            sentAt: this.clock.now(),
            hashBefore: tag.entries.get(ap)?.hash,
            undecided: false,
            timer: undefined,
        };
        this.waiting.delete(mac);
        this.done.delete(mac);
        this.open.set(mac, open);
        open.timer = this.clock.setTimeout(() => this.host.released(mac), LED_HOLD_MS);
        try {
            await this.host.flash(ap, mac, hex);
            this.host.log.debug(`Tag ${mac}: LED pattern ${hex} given to AP ${ap}`);
            return { ok: true, ap };
        } catch (error) {
            if (this.host.refused(error) && this.open.get(mac) === open) {
                this.clock.clearTimeout(open.timer);
                this.open.delete(mac);
                await this.host.released(mac);
            }
            return { ok: false, ap, error: (error as Error).message };
        }
    }

    private finish(mac: string, open: OpenLed, apKey: string | undefined, taken: boolean): void {
        this.clock.clearTimeout(open.timer);
        this.open.delete(mac);
        this.done.set(mac, { at: this.clock.now(), reported: new Set(apKey ? [apKey] : []) });
        if (taken) {
            this.host.taken(mac, open.hex);
        }
        void this.host
            .released(mac)
            .catch((error: Error) => this.host.log.warn(`Tag ${mac}: after the LED command: ${error.message}`));
    }
}

function matches(hash: string | undefined, hex: string): boolean {
    return !!hash && hash.toLowerCase().startsWith(ledHash(hex));
}

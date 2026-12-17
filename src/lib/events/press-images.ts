import type { HeldPress, RenderAnswer } from '../content/content-service';
import { MAX_TIMER_MS, type Clock } from '../trigger/clock';
import type { TagPress } from './button-events';

/** Wait after the start before a missing image is caught up, so that the APs have reported their tags. */
export const START_DELAY_MS = 60_000;
/** Wait after a failed image before it is tried again. */
export const RETRY_MS = 30 * 60_000;
/** A failing image is tried again this often; afterwards it waits for the next press, send or start of the adapter. */
export const MAX_RETRIES = 8;

/** What the images after a press need from the adapter (own state ids are relative to the namespace). */
export interface PressImageHost {
    log: Pick<ioBroker.Logger, 'info' | 'debug' | 'warn'>;
    getState(id: string): Promise<ioBroker.StateValue | undefined>;
    /** Writes an own state with `ack`. */
    setState(id: string, value: ioBroker.StateValue): Promise<void>;
    /** Values of `tags.*.events.imageDue` by MAC. */
    dueImages(): Promise<Record<string, ioBroker.StateValue>>;
    /** Renders and sends the assigned layout with the origin "press". */
    send(mac: string): Promise<RenderAnswer>;
    /** Tells the trigger scheduler that the layout was drawn with the states of `readAt` or later. */
    drawn(mac: string, readAt: number, unchanged: boolean): Promise<void>;
    /** End of the quiet time of the tag, `undefined` outside of it. */
    quietUntil(mac: string): Promise<number | undefined>;
    /** Images after a press may be sent for this tag (send guard, development mode). */
    allowed(mac: string): boolean;
}

interface Held {
    handle: unknown;
    at: number;
    quiet: boolean;
}

/**
 * New image after a button press. It ignores minimum interval and quiet time; an image that may not be sent now (AP sleep
 * time, limit of images after a press) is remembered in `events.imageDue` and caught up, also after a restart and in
 * every trigger mode.
 */
export class PressImages {
    private readonly held = new Map<string, Held>();
    /** The last image of the tag after a press has to respect the quiet time, also when it is held back once more. */
    private readonly afterQuiet = new Map<string, boolean>();
    private readonly failures = new Map<string, number>();
    private stopped = false;

    /**
     * @param host - adapter
     * @param clock - time source and timers
     */
    public constructor(
        private readonly host: PressImageHost,
        private readonly clock: Clock,
    ) {}

    /** Plans the images still missing from the last run. The quiet time counts for them. */
    public async start(): Promise<void> {
        for (const [mac, due] of Object.entries(await this.host.dueImages())) {
            if (due === true) {
                this.plan(mac, this.clock.now() + START_DELAY_MS, true);
            }
        }
    }

    /** Stops every timer; the missing images stay remembered. */
    public stop(): void {
        this.stopped = true;
        for (const mac of [...this.held.keys()]) {
            this.forget(mac);
        }
    }

    /**
     * Forgets a removed tag.
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        const entry = this.held.get(mac);
        if (entry) {
            this.clock.clearTimeout(entry.handle);
            this.held.delete(mac);
        }
    }

    /**
     * Draws the layout again after a press. A press found too late is nothing anybody waits for, so the quiet time
     * counts then.
     *
     * @param press - press
     */
    public async onPress(press: TagPress): Promise<void> {
        if (press.kind === 'button') {
            this.failures.delete(press.mac);
            await this.draw(press.mac, press.late);
        }
    }

    /**
     * Remembers an image that may not be sent now and plans the catch-up.
     *
     * @param mac - tag MAC
     * @param held - earliest time and reason
     */
    public async hold(mac: string, held: HeldPress): Promise<void> {
        if (this.stopped) {
            return;
        }
        this.plan(mac, held.at, held.quiet || this.afterQuiet.get(mac) === true);
        this.host.log.debug(
            `Tag ${mac}: image after a press held back (${held.why}) until ${new Date(held.at).toLocaleString()}`,
        );
        await this.host.setState(`tags.${mac}.events.imageDue`, true);
    }

    /**
     * A content went to the AP or the tag shows the present one: no image is missing.
     *
     * @param mac - tag MAC
     */
    public async done(mac: string): Promise<void> {
        const planned = this.held.has(mac);
        this.forget(mac);
        this.afterQuiet.delete(mac);
        this.failures.delete(mac);
        if (planned || (await this.host.getState(`tags.${mac}.events.imageDue`)) === true) {
            await this.host.setState(`tags.${mac}.events.imageDue`, false);
        }
    }

    private plan(mac: string, at: number, quiet: boolean): void {
        this.forget(mac);
        const entry: Held = { handle: undefined, at, quiet };
        const run = async (): Promise<void> => {
            if (this.held.get(mac) !== entry || this.stopped) {
                return;
            }
            if (this.clock.now() < at) {
                entry.handle = this.clock.setTimeout(run, Math.min(at - this.clock.now(), MAX_TIMER_MS));
                return;
            }
            try {
                await this.draw(mac, quiet);
            } catch (error) {
                this.host.log.warn(`Tag ${mac}: image after a press failed: ${(error as Error).message}`);
                await this.retry(mac).catch(() => undefined);
            }
        };
        entry.handle = this.clock.setTimeout(run, Math.min(Math.max(0, at - this.clock.now()), MAX_TIMER_MS));
        this.held.set(mac, entry);
    }

    private async retry(mac: string): Promise<void> {
        const failures = (this.failures.get(mac) ?? 0) + 1;
        this.failures.set(mac, failures);
        if (failures <= MAX_RETRIES) {
            await this.hold(mac, { at: this.clock.now() + RETRY_MS, why: 'sending failed', quiet: true });
        } else {
            this.forget(mac);
            this.host.log.info(`Tag ${mac}: image after a press failed ${failures} times, not tried again`);
        }
    }

    private async draw(mac: string, quiet: boolean): Promise<void> {
        if (!this.host.allowed(mac)) {
            return;
        }
        const source = await this.host.getState(`tags.${mac}.content.source`);
        if (source !== 'layout' || !(await this.host.getState(`tags.${mac}.content.layout`))) {
            await this.done(mac);
            return;
        }
        this.afterQuiet.set(mac, quiet);
        const quietUntil = quiet ? await this.host.quietUntil(mac) : undefined;
        if (quietUntil !== undefined) {
            await this.hold(mac, { at: quietUntil, why: 'quiet time of the tag', quiet: true });
            return;
        }
        const readAt = this.clock.now();
        const answer = await this.host.send(mac);
        this.host.log.debug(
            `Tag ${mac}: image after a press: ${answer.ok ? (answer.skipped ?? (answer.queued ? 'queued' : 'sent')) : `failed (${answer.error})`}`,
        );
        if (!answer.ok) {
            await this.retry(mac);
            return;
        }
        const unchanged = answer.skipped === 'unchanged';
        if (answer.skipped !== undefined && !unchanged) {
            return;
        }
        if (!answer.queued) {
            await this.done(mac);
        }
        await this.host.drawn(mac, readAt, unchanged);
    }
}

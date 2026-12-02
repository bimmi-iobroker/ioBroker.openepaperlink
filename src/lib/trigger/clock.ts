import { runtimeTimers } from '../timers';

/** Time source and timers of the trigger scheduler. */
export interface Clock {
    now: () => number;
    setTimeout: (callback: () => unknown, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
}

/** Longest delay a Node.js timer accepts. */
export const MAX_TIMER_MS = 2_147_483_647;

/** Clock of the running system (`Date.now`, Node.js timers), the default outside an adapter instance. */
export const systemClock: Clock = {
    now: () => Date.now(),
    setTimeout: (callback, ms) =>
        runtimeTimers.setTimeout(() => void callback(), Math.min(Math.max(0, ms), MAX_TIMER_MS)),
    clearTimeout: handle => runtimeTimers.clearTimeout(handle),
};

interface ManualTimer {
    id: number;
    due: number;
    callback: () => unknown;
}

/**
 * Clock for tests: time moves only with `advance`, timers run in time order and asynchronous callbacks are awaited.
 */
export class ManualClock implements Clock {
    private time: number;
    private nextId = 1;
    private timers: ManualTimer[] = [];

    /**
     * @param start - start time in ms
     */
    public constructor(start = Date.UTC(2026, 11, 1, 12, 0, 0)) {
        this.time = start;
    }

    /** Current time in ms. */
    public now(): number {
        return this.time;
    }

    /**
     * Starts a timer.
     *
     * @param callback - called when the time is reached
     * @param ms - delay in ms
     */
    public setTimeout = (callback: () => unknown, ms: number): unknown => {
        const id = this.nextId++;
        this.timers.push({ id, due: this.time + Math.max(0, ms), callback });
        return id;
    };

    /**
     * Cancels a timer.
     *
     * @param handle - value returned by `setTimeout`
     */
    public clearTimeout(handle: unknown): void {
        this.timers = this.timers.filter(timer => timer.id !== handle);
    }

    /** Number of waiting timers. */
    public pending(): number {
        return this.timers.length;
    }

    /** Time of the next timer, if any. */
    public nextDue(): number | undefined {
        return this.timers.length > 0 ? Math.min(...this.timers.map(timer => timer.due)) : undefined;
    }

    /**
     * Moves the time forward and runs every timer that falls due on the way, in time order.
     *
     * @param ms - time span in ms
     */
    public async advance(ms: number): Promise<void> {
        const target = this.time + ms;
        for (;;) {
            const due = this.timers.filter(timer => timer.due <= target).sort((a, b) => a.due - b.due || a.id - b.id);
            if (due.length === 0) {
                break;
            }
            const timer = due[0];
            this.timers = this.timers.filter(other => other.id !== timer.id);
            this.time = Math.max(this.time, timer.due);
            await timer.callback();
            await flush();
        }
        this.time = target;
        await flush();
    }

    /**
     * Moves the time to an absolute point (see `advance`).
     *
     * @param time - time in ms
     */
    public advanceTo(time: number): Promise<void> {
        return this.advance(Math.max(0, time - this.time));
    }
}

async function flush(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

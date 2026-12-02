/** Timer functions used by the library modules. The adapter passes its own timers, which end with the instance. */
export interface Timers {
    setTimeout: (callback: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
    setInterval: (callback: () => void, ms: number) => unknown;
    clearInterval: (handle: unknown) => void;
    delay: (ms: number) => Promise<void>;
}

/** Host with the timer methods of an ioBroker adapter instance. */
export interface AdapterTimerHost {
    setTimeout: (callback: () => void, ms: number) => ioBroker.Timeout | undefined;
    clearTimeout: (handle: ioBroker.Timeout | undefined) => void;
    setInterval: (callback: () => void, ms: number) => ioBroker.Interval | undefined;
    clearInterval: (handle: ioBroker.Interval | undefined) => void;
    delay: (ms: number) => Promise<void>;
}

/**
 * Timers of an adapter instance (`this.setTimeout` and the others), cleared by the adapter on unload.
 *
 * @param adapter - adapter instance
 */
export function adapterTimers(adapter: AdapterTimerHost): Timers {
    return {
        setTimeout: (callback, ms) => adapter.setTimeout(callback, ms),
        clearTimeout: handle => adapter.clearTimeout(handle as ioBroker.Timeout | undefined),
        setInterval: (callback, ms) => adapter.setInterval(callback, ms),
        clearInterval: handle => adapter.clearInterval(handle as ioBroker.Interval | undefined),
        delay: ms => adapter.delay(ms),
    };
}

/** Timers of the Node.js runtime, the default for tests and tools outside an adapter instance. */
export const runtimeTimers: Timers = {
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: handle => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout> | undefined),
    setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
    clearInterval: handle => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval> | undefined),
    delay: ms => new Promise(resolve => globalThis.setTimeout(resolve, ms)),
};

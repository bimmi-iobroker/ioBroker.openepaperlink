import { runtimeTimers, type Timers } from '../src/lib/timers';

const TURN_MS = 10;

interface TurnTimer {
    handle?: NodeJS.Timeout;
}

function afterTurns(callback: () => void, ms: number): TurnTimer {
    const timer: TurnTimer = {};
    let left = Math.max(1, Math.ceil(ms / TURN_MS));
    const next = (): void => {
        timer.handle = setTimeout(
            () => {
                left--;
                if (left > 0) {
                    next();
                } else {
                    callback();
                }
            },
            Math.min(ms, TURN_MS),
        );
    };
    next();
    return timer;
}

/**
 * Timers for tests with a mock AP in the same process. A time is counted in turns of the event loop of 10 ms each, not
 * by the clock: when the process gets little computing time, or the mock AP blocks the loop while it draws, the time
 * stands still too. So a limit never ends before the answers that are already there have been read.
 */
export const turnTimers: Timers = {
    ...runtimeTimers,
    setTimeout: afterTurns,
    clearTimeout: timer => clearTimeout((timer as TurnTimer | undefined)?.handle),
    delay: ms => new Promise(resolve => void afterTurns(resolve, ms)),
};

/**
 * Waits until the condition holds, checked once per turn of the event loop.
 *
 * @param check - condition
 * @param timeoutMs - limit, counted in turns like {@link turnTimers}
 */
export async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
    for (let left = Math.ceil(timeoutMs / TURN_MS); !check(); left--) {
        if (left <= 0) {
            throw new Error('timeout waiting for condition');
        }
        await turnTimers.delay(TURN_MS);
    }
}

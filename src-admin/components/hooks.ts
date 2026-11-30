import { useEffect, useRef, useState } from 'react';
import { useMediaQuery, useTheme } from '@mui/material';

/**
 * True below the `sm` breakpoint (phones).
 *
 * @returns whether dialogs should use the full screen
 */
export function useIsPhone(): boolean {
    const theme = useTheme();
    return useMediaQuery(theme.breakpoints.down('sm'));
}

/**
 * Current time, updated in an interval for relative times.
 *
 * @param intervalMs update interval
 * @returns time in ms since epoch
 */
export function useNow(intervalMs = 30_000): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(timer);
    }, [intervalMs]);
    return now;
}

/**
 * Calls `callback` in a fixed interval while the component is mounted.
 *
 * @param callback function to call
 * @param intervalMs interval in ms
 */
export function useInterval(callback: () => void, intervalMs: number): void {
    useEffect(() => {
        const timer = setInterval(callback, intervalMs);
        return () => clearInterval(timer);
    }, [callback, intervalMs]);
}

/**
 * Ref that always holds the latest value, for callbacks that must not change on every render.
 *
 * @param value current value
 * @returns ref with the latest value
 */
export function useLatest<T>(value: T): { readonly current: T } {
    const ref = useRef(value);
    useEffect(() => {
        ref.current = value;
    });
    return ref;
}

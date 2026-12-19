import { dayNumber } from './battery-forecast';

/** Result of the radio check of a tag. */
export type SignalState = 'ok' | 'weak' | 'unknown';

/** Weak below this daily median (dBm, "weak signal" of the AP web interface). */
export const WEAK_DBM = -85;
/** Ends a weak state from this median of the daily medians (dBm). */
export const GOOD_DBM = -82;
/** Days looked at. */
export const SIGNAL_DAYS = 7;
/** Weak days among them for "weak". */
export const WEAK_DAYS = 3;
/** Check-ins a day needs to count. */
export const MIN_CHECKINS = 12;

/** One day of the recording as the radio check needs it. */
export interface SignalDay {
    day: string;
    /** Check-ins of the day. */
    count: number;
    /** Median RSSI of the day (dBm). */
    rssiMedian?: number;
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Radio check of a tag from its own history (spec monitoring 6.2): "weak" when on at least 3 of the last 7 finished
 * days the daily median is below -85 dBm; a weak state ends when at most 1 of the 7 days is below and the median of
 * the daily medians is at least -82 dBm. Days with fewer than 12 check-ins do not count.
 *
 * @param days - days of the recording
 * @param today - local date of today (not counted, still running)
 * @param previous - state before
 */
export function signalCheck(
    days: SignalDay[],
    today: string,
    previous: SignalState,
): { state: SignalState; median?: number } {
    const todayNumber = dayNumber(today);
    const valid = days.filter(day => {
        const age = todayNumber - dayNumber(day.day);
        return age >= 1 && age <= SIGNAL_DAYS && day.count >= MIN_CHECKINS && day.rssiMedian !== undefined;
    });
    if (valid.length < WEAK_DAYS) {
        return { state: previous === 'weak' ? 'weak' : 'unknown' };
    }
    const medians = valid.map(day => day.rssiMedian as number);
    const overall = median(medians);
    const weakDays = medians.filter(value => value < WEAK_DBM).length;
    if (previous === 'weak') {
        return { state: weakDays <= 1 && overall >= GOOD_DBM ? 'ok' : 'weak', median: overall };
    }
    return { state: weakDays >= WEAK_DAYS ? 'weak' : 'ok', median: overall };
}

import type { BatteryAdvice } from './monitor-texts';

/** How a tag measures its battery (spec monitoring 5.1). */
export type MeasureKind = 'steps' | 'binary' | 'mv' | 'chroma' | 'unknown';

/** Values of the voltage detector of M2 tags with SSD1619 (mV). */
export const STEP_VALUES = [2150, 2250, 2350, 2450, 2550, 2600];
/** Values of M2 tags with UC8151 (mV). */
export const BINARY_VALUES = [2100, 3000];
/** End voltage of the forecast (mV). */
export const END_MV = 2200;
/** Chroma tags: a number only above this voltage (mV); below, the firmware reports the value under load. */
export const CHROMA_MIN_MV = 2650;
/** Days since the start of the recording or the battery change before a number. */
export const MIN_SPAN_DAYS = 28;
/** Day values needed after the cold filter. */
export const MIN_DAYS = 14;
/** Days of the window. */
export const WINDOW_DAYS = 90;
/** The line must fall at least this much in the window (mV). */
export const MIN_DROP_MV = 50;
/** A day colder than the median of the window by more than this does not count (°C). */
export const COLD_DELTA = 5;
/** z of the two-sided 80 % confidence interval. */
const Z80 = 1.2816;
const DAYS_PER_MONTH = 30.44;
const DAY_MS = 86_400_000;

/** One day of the recording as the forecast needs it. */
export interface ForecastDay {
    /** Local date `YYYY-MM-DD`. */
    day: string;
    /** Reported value at the end of the day (mV), undefined without a valid one. */
    mv?: number;
    /** Lowest temperature of the day (°C). */
    tmin?: number;
}

/**
 * Measuring kind from the hardware type and, when it is not known, from the values seen.
 *
 * @param hwType - hardware type of the tag
 * @param observed - voltages seen (mV)
 */
export function measureKind(hwType: number | undefined, observed: number[]): MeasureKind {
    const seen = observed.filter(mv => mv > 0 && mv !== 1337);
    const within = (values: number[]): boolean => seen.length > 0 && seen.every(mv => values.includes(mv));
    if (hwType === 0 || hwType === 1) {
        return seen.length === 0 || within(STEP_VALUES) ? 'steps' : 'unknown';
    }
    if (hwType !== undefined && hwType >= 0x80 && hwType <= 0x82) {
        return 'chroma';
    }
    if (hwType === 0x33 || (hwType !== undefined && hwType >= 0xb0 && hwType <= 0xbf)) {
        return 'mv';
    }
    if (within(BINARY_VALUES)) {
        return 'binary';
    }
    if (within(STEP_VALUES)) {
        return 'steps';
    }
    return 'unknown';
}

/**
 * Days since the epoch of a local date.
 *
 * @param day - `YYYY-MM-DD`
 */
export function dayNumber(day: string): number {
    const [y, m, d] = day.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Result of the Theil-Sen fit. */
export interface TheilSen {
    /** Slope in mV per day (median of the pairwise slopes). */
    slope: number;
    /** Lower and upper bound of the 80 % confidence interval of the slope (Sen 1968, Kendall's S with ties). */
    lower: number;
    upper: number;
    intercept: number;
}

/**
 * Theil-Sen slope with the confidence interval of Sen (1968) from the variance of Kendall's S, corrected for ties in
 * the values (voltage steps repeat).
 *
 * @param points - x (days) and y (mV), x distinct
 */
export function theilSen(points: { x: number; y: number }[]): TheilSen {
    const slopes: number[] = [];
    for (let i = 0; i < points.length; i++) {
        for (let j = i + 1; j < points.length; j++) {
            const dx = points[j].x - points[i].x;
            if (dx !== 0) {
                slopes.push((points[j].y - points[i].y) / dx);
            }
        }
    }
    slopes.sort((a, b) => a - b);
    const n = points.length;
    const total = slopes.length;
    const ties = new Map<number, number>();
    for (const point of points) {
        ties.set(point.y, (ties.get(point.y) ?? 0) + 1);
    }
    let tieSum = 0;
    for (const t of ties.values()) {
        tieSum += t * (t - 1) * (2 * t + 5);
    }
    const variance = (n * (n - 1) * (2 * n + 5) - tieSum) / 18;
    const c = Z80 * Math.sqrt(Math.max(0, variance));
    const rank = (value: number): number => Math.min(total, Math.max(1, Math.round(value)));
    const slope = median(slopes);
    const lower = slopes[rank((total - c) / 2) - 1];
    const upper = slopes[rank((total + c) / 2 + 1) - 1];
    const intercept = median(points.map(point => point.y - slope * point.x));
    return { slope, lower, upper, intercept };
}

function stepLevel(mv: number): BatteryAdvice {
    if (mv >= 2600) {
        return { type: 'level', level: 'full' };
    }
    if (mv >= 2400) {
        return { type: 'level', level: 'last' };
    }
    if (mv > END_MV) {
        return { type: 'level', level: 'weak' };
    }
    return { type: 'level', level: 'empty' };
}

/**
 * Battery forecast of a tag (spec monitoring 5.3): a level text for tags with voltage steps or two states, a number of
 * months with range only for fine values, otherwise "no statement" with the reason.
 *
 * @param kind - measuring kind
 * @param days - days of the recording since the last battery change, oldest first
 * @param today - local date of today
 * @param latestMv - newest reported voltage (mV)
 */
export function batteryForecast(
    kind: MeasureKind,
    days: ForecastDay[],
    today: string,
    latestMv: number | undefined,
): BatteryAdvice {
    if (kind === 'unknown' || latestMv === undefined || latestMv <= 0 || latestMv === 1337) {
        return { type: 'none', reason: 'unknown' };
    }
    if (kind === 'steps') {
        return stepLevel(latestMv);
    }
    if (kind === 'binary') {
        return { type: 'level', level: latestMv >= 3000 ? 'good' : 'low' };
    }
    if (latestMv <= END_MV) {
        return { type: 'level', level: 'empty' };
    }
    if (kind === 'chroma' && latestMv < CHROMA_MIN_MV) {
        return { type: 'level', level: 'border' };
    }
    const todayNumber = dayNumber(today);
    const valued = days.filter((day): day is ForecastDay & { mv: number } => day.mv !== undefined && day.mv > 0);
    if (valued.length === 0 || todayNumber - dayNumber(valued[0].day) < MIN_SPAN_DAYS) {
        return { type: 'none', reason: 'history' };
    }
    const window = valued.filter(day => todayNumber - dayNumber(day.day) < WINDOW_DAYS);
    const temps = window.map(day => day.tmin).filter((t): t is number => t !== undefined);
    const coldLimit = temps.length > 0 ? median(temps) - COLD_DELTA : -Infinity;
    const used = window.filter(day => day.tmin === undefined || day.tmin >= coldLimit);
    if (used.length < MIN_DAYS) {
        return { type: 'none', reason: window.length >= MIN_DAYS ? 'temperature' : 'history' };
    }
    const points = used.map(day => ({ x: dayNumber(day.day), y: day.mv }));
    const fit = theilSen(points);
    const span = points[points.length - 1].x - points[0].x;
    if (!(fit.upper < 0) || -fit.slope * span < MIN_DROP_MV) {
        return { type: 'none', reason: 'flat' };
    }
    const now = fit.intercept + fit.slope * todayNumber;
    const left = Math.max(0, now - END_MV);
    const months = (slope: number): number => left / -slope / DAYS_PER_MONTH;
    return {
        type: 'number',
        months: months(fit.slope),
        minMonths: months(fit.lower),
        maxMonths: months(fit.upper),
        noLoad: kind === 'mv',
    };
}

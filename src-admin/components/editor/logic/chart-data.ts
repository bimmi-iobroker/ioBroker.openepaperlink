import { collectHistoryRequests, type HistoryRequest } from '../../../../packages/render/src/chart';
import type { ChartPoint, Layout } from '../../../../packages/render/src/model';

/** History data of the editor preview, as answered by `getChartData`. */
export interface ChartData {
    now: number;
    series: Record<string, ChartPoint[][]>;
    historyValues: Record<string, number | null>;
    errors: Record<string, string>;
}

/** Refresh interval of the live history data in the editor. */
export const CHART_REFRESH_MS = 60_000;

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const MAX_POINTS = 400;
const DEFAULT_WINDOW_MIN = 60;

/**
 * Key of the history data a layout needs (empty when it needs none); a new key means new data must be fetched.
 *
 * @param layout layout with resolved parameters
 * @returns key text
 */
export function chartDataKey(layout: Layout): string {
    const requests = collectHistoryRequests(layout);
    return requests.length ? JSON.stringify(requests) : '';
}

/**
 * Time of the preview, rounded down to the minute so that the made-up data stays the same between renders.
 *
 * @param time time in ms
 * @returns rounded time
 */
export function previewNow(time: number): number {
    return Math.floor(time / MINUTE_MS) * MINUTE_MS;
}

function hash(text: string): number {
    let value = 2166136261;
    for (let i = 0; i < text.length; i++) {
        value ^= text.charCodeAt(i);
        value = Math.imul(value, 16777619);
    }
    return value >>> 0;
}

function round(value: number): number {
    return Math.round(value * 100) / 100;
}

function numeric(value: unknown): number | undefined {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

interface Wave {
    base: number;
    amplitude: number;
    phase: number;
    cycles: number;
}

function wave(stateId: string, index: number, current: unknown): Wave {
    const seed = hash(`${stateId}|${index}`);
    const known = numeric(current);
    const base = known ?? 20 + (seed % 10);
    return {
        base,
        amplitude: Math.max(1, Math.abs(base) * 0.1),
        phase: ((seed >>> 8) % 628) / 100,
        cycles: 1 + ((seed >>> 4) % 3),
    };
}

function waveAt(w: Wave, ratio: number): number {
    const at = (r: number): number => Math.sin(r * w.cycles * 2 * Math.PI + w.phase);
    return round(w.base + w.amplitude * (at(ratio) - at(1)));
}

function fakeSeries(request: HistoryRequest, values: Record<string, unknown>, now: number): ChartPoint[][] {
    const rangeMs = (request.hours ?? 24) * HOUR_MS;
    const count = Math.max(2, Math.min(MAX_POINTS, request.width ?? 100));
    return request.stateIds.map((stateId, index) => {
        const w = wave(stateId, index, values[stateId]);
        const points: ChartPoint[] = [];
        for (let i = 0; i < count; i++) {
            const ratio = (i + 1) / count;
            points.push({ ts: Math.round(now - rangeMs + ratio * rangeMs) - 1, val: waveAt(w, ratio) });
        }
        return points;
    });
}

/**
 * Made-up history for the test value mode, the same for the same input: every chart series gets a wave that ends at
 * the test value of its state (else a value around 20), every trend from the history gets an old value one step
 * above or below the test value (direction by the state id), or none when the test value is not a number.
 *
 * @param layout layout with resolved parameters
 * @param values test values by state id
 * @param now end of the time range
 * @returns data like `getChartData`
 */
export function fakeChartData(layout: Layout, values: Record<string, unknown>, now: number): ChartData {
    const result: ChartData = { now, series: {}, historyValues: {}, errors: {} };
    for (const request of collectHistoryRequests(layout)) {
        if (request.kind === 'chart') {
            result.series[request.id] = fakeSeries(request, values, now);
        } else {
            const stateId = request.stateIds[0] ?? '';
            const current = numeric(values[stateId]);
            if (current === undefined) {
                result.historyValues[request.id] = null;
            } else {
                const step = Math.max(1, Math.abs(current) * 0.1);
                const rising = hash(`${stateId}|${request.windowMin ?? DEFAULT_WINDOW_MIN}`) % 2 === 0;
                result.historyValues[request.id] = round(rising ? current - step : current + step);
            }
        }
    }
    return result;
}

/**
 * Reads the answer of `getChartData` into the preview data; missing parts become empty.
 *
 * @param answer answer of the adapter
 * @param fallbackNow time used when the answer has none
 * @returns data for the preview
 */
export function chartDataFromAnswer(answer: unknown, fallbackNow: number): ChartData {
    const record = (value: unknown): Record<string, unknown> =>
        value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    const data = record(answer);
    const series: Record<string, ChartPoint[][]> = {};
    for (const [id, list] of Object.entries(record(data.series))) {
        if (Array.isArray(list)) {
            series[id] = list.map(points =>
                Array.isArray(points)
                    ? points
                          .map(point => record(point))
                          .filter(point => typeof point.ts === 'number')
                          .map(point => ({ ts: point.ts as number, val: numeric(point.val) ?? null }))
                    : [],
            );
        }
    }
    const historyValues: Record<string, number | null> = {};
    for (const [id, value] of Object.entries(record(data.historyValues))) {
        historyValues[id] = numeric(value) ?? null;
    }
    const errors: Record<string, string> = {};
    for (const [id, value] of Object.entries(record(data.errors))) {
        errors[id] = String(value);
    }
    if (data.ok === false) {
        errors[''] = typeof data.error === 'string' ? data.error : 'getChartData failed';
    }
    return {
        now: typeof data.now === 'number' ? data.now : fallbackNow,
        series,
        historyValues,
        errors,
    };
}

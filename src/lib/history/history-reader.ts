import { runtimeTimers, type Timers } from '../timers';
import type { HistoryRequest } from '../../../packages/render/src/chart';
import type { ChartPoint } from '../../../packages/render/src/model';
import { isHistoryInstance } from '../ui/layout-api';

const HOUR_MS = 3_600_000;
const MIN_FAILURE_MS = 60_000;
const VALUE_BEFORE_SEARCH_MS = 30 * 24 * HOUR_MS;

/** Adapter functions the history reader uses. */
export interface HistoryHost {
    sendToAsync(instance: string, command: string, message: unknown, options: { timeout: number }): Promise<unknown>;
    getForeignObjectAsync(id: string): Promise<{ common?: Record<string, unknown> } | null | undefined>;
    getForeignStateAsync(id: string): Promise<{ val: unknown } | null | undefined>;
}

/** Tuning of the history reader (tests use smaller values). */
export interface HistoryReaderOptions {
    /** Time to wait for one answer of the history instance; default 20 s. */
    timeoutMs?: number;
    /** Raw values per request when paging for `last`; default 500. */
    pageSize?: number;
    /** Most requests per series when paging for `last`; default 100. */
    maxPages?: number;
    /** Overall time for paging one series of `last`; default 30 s. */
    pagingDeadlineMs?: number;
    /** Clock in ms for remembered failures and the paging deadline; default `Date.now`. */
    now?: () => number;
    /** Timers for the answer timeout; default the Node.js timers. */
    timers?: Timers;
}

interface SeriesResult {
    points: ChartPoint[];
    warning?: string;
}

interface CacheEntry {
    at: number;
    bucketMs: number;
    series: Promise<SeriesResult>;
}

interface FailureEntry {
    until: number;
    message: string;
}

/**
 * Reads curves and old values from a history instance (`history`, `influxdb`, `sql`) with `getHistory`. The instance
 * is the one of the element, otherwise `system.config` `common.defaultHistory`. Charts are cached per instance,
 * state, time range and aggregation for one bucket. Errors (no instance, instance not alive, error answer, timeout)
 * are thrown with a message that names the instance; a failure is remembered per instance and state for one bucket,
 * at least 60 s, and thrown again without asking the instance.
 */
export class HistoryReader {
    private readonly cache = new Map<string, CacheEntry>();
    private readonly failures = new Map<string, FailureEntry>();
    private readonly timeoutMs: number;
    private readonly pageSize: number;
    private readonly maxPages: number;
    private readonly pagingDeadlineMs: number;
    private readonly clock: () => number;
    private readonly timers: Timers;

    /**
     * @param host - adapter functions
     * @param options - timeout and paging
     */
    public constructor(
        private readonly host: HistoryHost,
        options: HistoryReaderOptions = {},
    ) {
        this.timeoutMs = options.timeoutMs ?? 20_000;
        this.pageSize = options.pageSize ?? 500;
        this.maxPages = options.maxPages ?? 100;
        this.pagingDeadlineMs = options.pagingDeadlineMs ?? 30_000;
        this.clock = options.now ?? Date.now;
        this.timers = options.timers ?? runtimeTimers;
    }

    /**
     * Reads the points of all series of a chart for the `hours` up to `now`, at most one per pixel column:
     * `average` and `minmax` from the aggregation of the instance (`count` = width), `last` as raw values paged over
     * the whole range and reduced to the last value per bucket (empty buckets keep the value before, `null` is a gap;
     * the point lies in the middle of its bucket). Paging stops after `maxPages` requests (with a warning) and fails
     * after the paging deadline.
     *
     * @param request - chart request from `collectHistoryRequests`
     * @param now - end of the range in ms
     * @param warn - receives warnings about incomplete data (page limit of `last`)
     * @returns points per series, in the order of `request.stateIds`
     */
    public async readChart(
        request: HistoryRequest,
        now: number,
        warn?: (message: string) => void,
    ): Promise<ChartPoint[][]> {
        if (request.kind !== 'chart' || !(Number(request.hours) > 0) || !request.aggregate) {
            throw new Error(`history request ${request.id} is not a chart with a time range`);
        }
        const instance = await this.instanceOf(request.instance);
        const width = Math.max(1, Math.round(request.width ?? 1));
        const rangeMs = request.hours! * HOUR_MS;
        const bucketMs = rangeMs / width;
        this.dropExpired(now);
        let alive: Promise<void> | undefined;
        const results = await Promise.all(
            request.stateIds.map(stateId => {
                const key = [instance, stateId, request.hours, request.aggregate, width].join('|');
                const cached = this.cache.get(key);
                if (cached && now >= cached.at && now - cached.at < cached.bucketMs) {
                    return cached.series;
                }
                const series = this.remembered(instance, stateId, bucketMs, async () => {
                    alive ??= this.checkAlive(instance);
                    await alive;
                    return this.readSeries(instance, stateId, now - rangeMs, now, request.aggregate!, width);
                });
                this.cache.set(key, { at: now, bucketMs, series });
                series.catch(() => {
                    if (this.cache.get(key)?.series === series) {
                        this.cache.delete(key);
                    }
                });
                return series;
            }),
        );
        for (const result of results) {
            if (result.warning) {
                warn?.(result.warning);
            }
        }
        return results.map(result => result.points);
    }

    /**
     * Reads the last logged value of a state up to `endMs` (raw value, newest entry).
     *
     * @param stateId - state id
     * @param endMs - end of the search (now minus the trend window)
     * @param instance - history instance; default the system default history
     * @returns the value as number, null when there is none or it is not numeric
     */
    public async readValueBefore(stateId: string, endMs: number, instance?: string): Promise<number | null> {
        const name = await this.instanceOf(instance);
        const points = await this.remembered(name, stateId, MIN_FAILURE_MS, async () => {
            await this.checkAlive(name);
            return this.query(name, stateId, {
                start: endMs - VALUE_BEFORE_SEARCH_MS,
                end: endMs,
                aggregate: 'none',
                count: 1,
                returnNewestEntries: true,
            });
        });
        const newest = points
            .filter(point => point.ts <= endMs)
            .sort((a, b) => a.ts - b.ts)
            .pop();
        return newest?.val ?? null;
    }

    /** Forgets all cached charts and remembered failures. */
    public clearCache(): void {
        this.cache.clear();
        this.failures.clear();
    }

    private remembered<T>(instance: string, stateId: string, bucketMs: number, read: () => Promise<T>): Promise<T> {
        const key = `${instance}|${stateId}`;
        const failure = this.failures.get(key);
        if (failure && this.clock() < failure.until) {
            return Promise.reject(new Error(failure.message));
        }
        this.failures.delete(key);
        const result = read();
        result.catch((error: unknown) => {
            this.failures.set(key, {
                until: this.clock() + Math.max(bucketMs, MIN_FAILURE_MS),
                message: error instanceof Error ? error.message : String(error),
            });
        });
        return result;
    }

    private async checkAlive(instance: string): Promise<void> {
        let alive: unknown;
        try {
            alive = (await this.host.getForeignStateAsync(`system.adapter.${instance}.alive`))?.val;
        } catch {
            alive = undefined;
        }
        if (alive !== true) {
            throw new Error(`history instance ${instance} is not running`);
        }
    }

    private dropExpired(now: number): void {
        for (const [key, entry] of this.cache) {
            if (now < entry.at || now - entry.at >= entry.bucketMs) {
                this.cache.delete(key);
            }
        }
    }

    private async instanceOf(instance: string | undefined): Promise<string> {
        let name = instance?.trim();
        if (!name) {
            const config = await this.host.getForeignObjectAsync('system.config');
            const value = config?.common?.defaultHistory;
            name = typeof value === 'string' ? value.trim() : '';
        }
        name = name.replace(/^system\.adapter\./, '');
        if (!name) {
            throw new Error('no history instance: set one on the element or a default history in the system settings');
        }
        if (!isHistoryInstance(name)) {
            throw new Error(`"${name}" is no history instance (history.N, influxdb.N or sql.N)`);
        }
        return name;
    }

    private async readSeries(
        instance: string,
        stateId: string,
        start: number,
        end: number,
        aggregate: NonNullable<HistoryRequest['aggregate']>,
        width: number,
    ): Promise<SeriesResult> {
        if (aggregate !== 'last') {
            const points = await this.query(instance, stateId, {
                start,
                end,
                aggregate,
                count: width,
                ignoreNull: false,
                removeBorderValues: true,
            });
            return {
                points: points.filter(point => point.ts >= start && point.ts <= end).sort((a, b) => a.ts - b.ts),
            };
        }
        const raw: ChartPoint[] = [];
        let pageStart = start;
        let complete = false;
        const deadline = this.clock() + this.pagingDeadlineMs;
        for (let page = 0; page < this.maxPages; page++) {
            const points = await this.query(instance, stateId, {
                start: pageStart,
                end,
                aggregate: 'none',
                count: this.pageSize,
                limit: this.pageSize,
            });
            raw.push(...points);
            const newest = points.reduce((max, point) => Math.max(max, point.ts), -Infinity);
            if (points.length < this.pageSize || !(newest + 1 > pageStart) || newest >= end) {
                complete = true;
                break;
            }
            if (this.clock() >= deadline) {
                throw new Error(
                    `history instance ${instance} did not deliver all raw values within ${this.pagingDeadlineMs / 1000} s (${stateId})`,
                );
            }
            pageStart = newest + 1;
        }
        const points = lastPerBucket(raw, start, end, width);
        return complete
            ? { points }
            : {
                  points,
                  warning: `history instance ${instance}: raw values of ${stateId} cut off after ${this.maxPages} pages of ${this.pageSize}`,
              };
    }

    private async query(instance: string, stateId: string, options: Record<string, unknown>): Promise<ChartPoint[]> {
        let timer: unknown;
        const timeout = new Promise<never>((_, reject) => {
            timer = this.timers.setTimeout(
                () => reject(new Error(`did not answer within ${this.timeoutMs / 1000} s`)),
                this.timeoutMs,
            );
        });
        let answer: unknown;
        try {
            answer = await Promise.race([
                this.host.sendToAsync(instance, 'getHistory', { id: stateId, options }, { timeout: this.timeoutMs }),
                timeout,
            ]);
        } catch (error) {
            throw new Error(`history instance ${instance} ${describeError(error)} (${stateId})`);
        } finally {
            this.timers.clearTimeout(timer);
        }
        if (!answer || typeof answer !== 'object') {
            throw new Error(`history instance ${instance} gave no valid answer for ${stateId}`);
        }
        const { result, error } = answer as { result?: unknown; error?: unknown };
        if (error) {
            const text = typeof error === 'string' ? error : JSON.stringify(error);
            throw new Error(`history instance ${instance} reports for ${stateId}: ${text}`);
        }
        if (!Array.isArray(result)) {
            throw new Error(`history instance ${instance} gave no valid answer for ${stateId}`);
        }
        const points: ChartPoint[] = [];
        for (const entry of result as unknown[]) {
            const point = toPoint(entry);
            if (point) {
                points.push(point);
            }
        }
        return points;
    }
}

function describeError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    return message.startsWith('did not answer') ? message : `failed: ${message}`;
}

function toPoint(entry: unknown): ChartPoint | undefined {
    if (!entry || typeof entry !== 'object') {
        return undefined;
    }
    const { ts, val } = entry as { ts?: unknown; val?: unknown };
    const time = typeof ts === 'number' ? ts : typeof ts === 'string' ? Date.parse(ts) : Number.NaN;
    if (!Number.isFinite(time)) {
        return undefined;
    }
    return { ts: time, val: toNumber(val) };
}

function toNumber(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'boolean') {
        return value ? 1 : 0;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }
    return null;
}

function lastPerBucket(raw: ChartPoint[], start: number, end: number, width: number): ChartPoint[] {
    const bucketMs = (end - start) / width;
    const buckets = new Array<ChartPoint | undefined>(width).fill(undefined);
    const ordered = raw
        .map((point, index) => ({ point, index }))
        .filter(entry => entry.point.ts >= start && entry.point.ts <= end)
        .sort((a, b) => a.point.ts - b.point.ts || a.index - b.index);
    for (const { point } of ordered) {
        const index = Math.min(width - 1, Math.floor((point.ts - start) / bucketMs));
        buckets[index] = point;
    }
    const result: ChartPoint[] = [];
    let carried: number | null | undefined;
    for (let index = 0; index < width; index++) {
        const point = buckets[index];
        if (point) {
            carried = point.val;
        }
        if (carried !== undefined) {
            result.push({ ts: start + (index + 0.5) * bucketMs, val: carried });
        }
    }
    return result;
}

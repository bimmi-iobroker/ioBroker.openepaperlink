import type { FirmwareElement } from './compiler';
import { formatValue } from './format';
import type { ChartElement, ChartPoint, Layout, LayoutElement, TextElement } from './model';
import { secretStateIds } from './qr';

const HOUR_MS = 3_600_000;
const DEFAULT_WINDOW_MIN = 60;
const AXIS_MARGIN = 0.05;

/** History data one element of a layout needs: the curve of a `chart` or the old value of a `trend` (`history`). */
export interface HistoryRequest {
    /** Element id; the data goes to the compiler under this id (`series`, `historyValues`). */
    id: string;
    kind: 'chart' | 'trend';
    /** State ids: one per chart series, one for a trend. */
    stateIds: string[];
    /** Chart: time range in hours up to now. */
    hours?: number;
    /** Chart: aggregation per pixel column. */
    aggregate?: ChartElement['aggregate'];
    /** Chart: width in pixels, the number of points at most. */
    width?: number;
    /** Trend: the value before this many minutes is compared. */
    windowMin?: number;
    /** History instance of the element; default the system default history. */
    instance?: string;
}

/** Drawing of a chart: firmware lines (grid first) and the texts (axis labels or "no data"). */
export interface ChartDrawing {
    lines: FirmwareElement[];
    texts: TextElement[];
    /** Problems shown as yellow traffic light. */
    warnings: string[];
}

type ColorValue = number | string;
type Segment = [number, number, number, number];

function walk(elements: LayoutElement[], visit: (element: LayoutElement) => void): void {
    for (const element of elements) {
        visit(element);
        if (element.type === 'group') {
            walk(element.elements, visit);
        }
    }
}

/**
 * Lists the history data a layout needs: every `chart` and every `trend` with mode `history` that has an `id`, also
 * inside groups. Elements without id are left out (the compiler marks them yellow), and so is the state of a password.
 *
 * @param layout - layout
 */
export function collectHistoryRequests(layout: Layout): HistoryRequest[] {
    const result: HistoryRequest[] = [];
    const secret = secretStateIds(layout.elements);
    walk(layout.elements, element => {
        if (!element.id) {
            return;
        }
        let request: HistoryRequest | undefined;
        if (element.type === 'chart') {
            request = {
                id: element.id,
                kind: 'chart',
                stateIds: element.series.map(series => series.source.state),
                hours: element.hours,
                aggregate: element.aggregate,
                width: Math.max(1, Math.round(element.w)),
            };
        } else if (element.type === 'trend' && element.mode === 'history') {
            request = {
                id: element.id,
                kind: 'trend',
                stateIds: [element.source.state],
                windowMin: element.windowMin ?? DEFAULT_WINDOW_MIN,
            };
        }
        if (request && !request.stateIds.some(id => secret.includes(id))) {
            if ('instance' in element && element.instance) {
                request.instance = element.instance;
            }
            result.push(request);
        }
    });
    return result;
}

/**
 * Shortest bucket of all charts of a layout in milliseconds (`hours * 3600000 / width`), the redraw interval of the
 * curves; 0 when the layout has no chart.
 *
 * @param layout - layout
 */
export function chartBucketMs(layout: Layout): number {
    let result = 0;
    walk(layout.elements, element => {
        if (element.type === 'chart' && element.hours > 0) {
            const bucket = (element.hours * HOUR_MS) / Math.max(1, Math.round(element.w));
            result = result === 0 ? bucket : Math.min(result, bucket);
        }
    });
    return result;
}

interface Column {
    first: number;
    last: number;
    top: number;
    bottom: number;
}

function appendSegment(out: Segment[], segment: Segment): void {
    const previous = out[out.length - 1];
    const [x1, y1, x2, y2] = segment;
    if (previous && previous[2] === x1 && previous[3] === y1) {
        const horizontal = previous[1] === previous[3] && y1 === y2;
        const vertical = previous[0] === previous[2] && x1 === x2;
        const sameDirection = horizontal
            ? Math.sign(previous[2] - previous[0]) === Math.sign(x2 - x1)
            : Math.sign(previous[3] - previous[1]) === Math.sign(y2 - y1);
        if ((horizontal || vertical) && sameDirection) {
            previous[2] = x2;
            previous[3] = y2;
            return;
        }
    }
    out.push([x1, y1, x2, y2]);
}

function seriesSegments(
    points: ChartPoint[],
    column: (ts: number) => number | undefined,
    pixelY: (value: number) => number,
    left: number,
    step: boolean,
): Segment[] {
    const ordered = points
        .filter(point => Number.isFinite(point.ts))
        .map((point, index) => ({ point, index }))
        .sort((a, b) => a.point.ts - b.point.ts || a.index - b.index)
        .map(entry => entry.point);
    const columns: (Column | null)[] = [];
    const indices: number[] = [];
    for (const point of ordered) {
        const index = column(point.ts);
        if (index === undefined) {
            continue;
        }
        const value = typeof point.val === 'number' && Number.isFinite(point.val) ? point.val : null;
        const lastIndex = indices[indices.length - 1];
        const current = lastIndex === index ? columns[columns.length - 1] : undefined;
        if (value === null) {
            columns.push(null);
            indices.push(index);
            continue;
        }
        const y = pixelY(value);
        if (current) {
            current.last = y;
            current.top = Math.min(current.top, y);
            current.bottom = Math.max(current.bottom, y);
        } else {
            columns.push({ first: y, last: y, top: y, bottom: y });
            indices.push(index);
        }
    }
    const out: Segment[] = [];
    let previous: { x: number; column: Column; joined: boolean } | undefined;
    const closeLone = (): void => {
        if (previous && !previous.joined && previous.column.top === previous.column.bottom) {
            appendSegment(out, [previous.x, previous.column.first, previous.x, previous.column.first]);
        }
    };
    columns.forEach((entry, i) => {
        if (!entry) {
            closeLone();
            previous = undefined;
            return;
        }
        const x = left + indices[i];
        let joined = false;
        if (previous) {
            const from = previous.column.last;
            if (step) {
                appendSegment(out, [previous.x, from, x, from]);
                if (from !== entry.first) {
                    appendSegment(out, [x, from, x, entry.first]);
                }
            } else {
                appendSegment(out, [previous.x, from, x, entry.first]);
            }
            previous.joined = true;
            joined = true;
        }
        if (entry.top !== entry.bottom) {
            appendSegment(out, [x, entry.top, x, entry.bottom]);
        }
        previous = { x, column: entry, joined };
    });
    closeLone();
    return out;
}

function widen(segments: Segment[], width: number, color: ColorValue): FirmwareElement[] {
    const result: FirmwareElement[] = [];
    const first = -Math.floor((width - 1) / 2);
    for (const [x1, y1, x2, y2] of segments) {
        const horizontal = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
        for (let i = 0; i < width; i++) {
            const offset = first + i;
            const ox = horizontal ? 0 : offset;
            const oy = horizontal ? offset : 0;
            result.push({ line: [x1 + ox, y1 + oy, x2 + ox, y2 + oy, color] });
        }
    }
    return result;
}

function axisBounds(element: ChartElement, values: number[]): [number, number] | undefined {
    if (values.length === 0 && (element.min === undefined || element.max === undefined)) {
        return undefined;
    }
    let low = values.length > 0 ? Math.min(...values) : 0;
    let high = values.length > 0 ? Math.max(...values) : 1;
    const margin = high > low ? (high - low) * AXIS_MARGIN : Math.abs(low) * AXIS_MARGIN || 1;
    low -= margin;
    high += margin;
    if (typeof element.min === 'number' && Number.isFinite(element.min)) {
        low = element.min;
    }
    if (typeof element.max === 'number' && Number.isFinite(element.max)) {
        high = element.max;
    }
    if (!(high > low)) {
        high = low + 1;
    }
    return [low, high];
}

/**
 * Draws a chart from its history points as firmware lines: the grid (`grid.lines` evenly spaced horizontal lines
 * inside the box), then each series as a polyline with at most one point per pixel column (several values in one
 * column become a vertical span from the smallest to the largest, `step` runs horizontally first, then vertically;
 * a point with `val` null breaks the line, a lone point is a dot), width n as n parallel lines, then the axis labels
 * (top and bottom left, formatted with `labels.decimals`). The time range ends at `now`, or without it just after
 * the newest point. Without data only the grid and "no data" (with `labels`) are drawn.
 *
 * @param element - chart element (coordinates already rounded or not)
 * @param series - points per series, undefined when no data was read
 * @param now - end of the time range in ms
 * @param color - maps a colour name to the firmware colour value
 */
export function drawChart(
    element: ChartElement,
    series: ChartPoint[][] | undefined,
    now: number | undefined,
    color: (value: string | undefined, fallback?: string) => ColorValue,
): ChartDrawing {
    const left = Math.round(element.x);
    const top = Math.round(element.y);
    const width = Math.max(1, Math.round(element.w));
    const height = Math.max(1, Math.round(element.h));
    const bottom = top + height - 1;
    const lines: FirmwareElement[] = [];
    const texts: TextElement[] = [];
    const warnings: string[] = [];

    const gridLines = Math.max(0, Math.min(height, Math.floor(element.grid?.lines ?? 0)));
    if (gridLines > 0) {
        const gridColor = color(element.grid?.color);
        for (let i = 1; i <= gridLines; i++) {
            const y = top + Math.round((i * (height - 1)) / (gridLines + 1));
            lines.push({ line: [left, y, left + width - 1, y, gridColor] });
        }
    }

    const rangeMs = element.hours * HOUR_MS;
    const bucketMs = rangeMs / width;
    const all = (series ?? []).flat();
    const newest = all.reduce((max, point) => (Number.isFinite(point.ts) ? Math.max(max, point.ts) : max), -Infinity);
    const end = now ?? (Number.isFinite(newest) ? newest + 1 : 0);
    const start = end - rangeMs;
    const column = (ts: number): number | undefined => {
        if (ts < start || ts > end) {
            return undefined;
        }
        return Math.min(width - 1, Math.floor((ts - start) / bucketMs));
    };
    const values = all
        .filter(point => column(point.ts) !== undefined && typeof point.val === 'number' && Number.isFinite(point.val))
        .map(point => point.val as number);

    const noData = (reason: string): ChartDrawing => {
        warnings.push(reason);
        if (element.labels) {
            texts.push({
                type: 'text',
                x: left + Math.floor(width / 2),
                y: top + Math.round((height - element.labels.size) / 2),
                text: 'no data',
                font: element.labels.font,
                size: element.labels.size,
                color: element.labels.color,
                align: 'center',
            });
        }
        return { lines, texts, warnings };
    };
    if (!series) {
        return noData('no history data');
    }
    const bounds = axisBounds(element, values);
    if (values.length === 0 || !bounds) {
        return noData(`no data in the last ${element.hours} h`);
    }
    const [low, high] = bounds;
    const pixelY = (value: number): number => {
        const ratio = Math.min(1, Math.max(0, (value - low) / (high - low)));
        return Math.round(bottom - ratio * (height - 1));
    };
    element.series.forEach((definition, index) => {
        const points = series[index] ?? [];
        const segments = seriesSegments(points, column, pixelY, left, definition.style === 'step');
        if (segments.length === 0) {
            warnings.push(`series ${index + 1} has no data`);
            return;
        }
        const lineWidth = Math.max(1, Math.min(3, Math.round(definition.width ?? 1)));
        lines.push(...widen(segments, lineWidth, color(definition.color)));
    });
    if (element.labels) {
        const span = high - low;
        const decimals = element.labels.decimals ?? (span >= 10 ? 0 : span >= 1 ? 1 : 2);
        const label = (value: number, y: number): TextElement => ({
            type: 'text',
            x: left + 1,
            y,
            text: formatValue(value, { decimals }),
            font: element.labels!.font,
            size: element.labels!.size,
            color: element.labels!.color,
        });
        texts.push(label(high, top), label(low, top + height - element.labels.size));
    }
    return { lines, texts, warnings };
}

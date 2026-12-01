import type { Raster } from './raster';

/** Drawing target: a raster plus the palette index and the text flag used by the next calls. */
export class Painter {
    public color = 0;
    public text = false;

    /**
     * @param raster - raster to draw into
     */
    public constructor(public readonly raster: Raster) {}

    /**
     * Sets one pixel, ignoring pixels outside the raster.
     *
     * @param x - column
     * @param y - row
     */
    public pixel(x: number, y: number): void {
        const { width, height } = this.raster;
        if (x < 0 || y < 0 || x >= width || y >= height) {
            return;
        }
        const i = y * width + x;
        this.raster.indices[i] = this.color;
        if (this.text) {
            this.raster.textMask[i] = 1;
        }
    }

    /**
     * Horizontal run of `length` pixels starting at `x`.
     *
     * @param x - first column
     * @param y - row
     * @param length - number of pixels
     */
    public hline(x: number, y: number, length: number): void {
        const { width, height } = this.raster;
        if (y < 0 || y >= height || length < 1) {
            return;
        }
        const from = Math.max(0, x);
        const to = Math.min(width, x + length);
        if (to <= from) {
            return;
        }
        this.raster.indices.fill(this.color, y * width + from, y * width + to);
        if (this.text) {
            this.raster.textMask.fill(1, y * width + from, y * width + to);
        }
    }

    /**
     * Vertical run of `length` pixels starting at `y`.
     *
     * @param x - column
     * @param y - first row
     * @param length - number of pixels
     */
    public vline(x: number, y: number, length: number): void {
        for (let i = 0; i < length; i++) {
            this.pixel(x, y + i);
        }
    }

    /**
     * Filled rectangle.
     *
     * @param x - left
     * @param y - top
     * @param w - width
     * @param h - height
     */
    public fillRect(x: number, y: number, w: number, h: number): void {
        for (let row = 0; row < h; row++) {
            this.hline(x, y + row, w);
        }
    }

    /**
     * One pixel wide rectangle outline inside the given area.
     *
     * @param x - left
     * @param y - top
     * @param w - width
     * @param h - height
     */
    public strokeRect(x: number, y: number, w: number, h: number): void {
        this.hline(x, y, w);
        this.hline(x, y + h - 1, w);
        this.vline(x, y + 1, h - 2);
        this.vline(x + w - 1, y + 1, h - 2);
    }

    /**
     * One pixel line including both end points (Bresenham, stepping along the longer axis from the lower end,
     * error term starting at half the long distance).
     *
     * @param x1 - start column
     * @param y1 - start row
     * @param x2 - end column
     * @param y2 - end row
     */
    public line(x1: number, y1: number, x2: number, y2: number): void {
        const steep = Math.abs(y2 - y1) > Math.abs(x2 - x1);
        let [a0, b0, a1, b1] = steep ? [y1, x1, y2, x2] : [x1, y1, x2, y2];
        if (a0 > a1) {
            [a0, a1] = [a1, a0];
            [b0, b1] = [b1, b0];
        }
        const longSpan = a1 - a0;
        const shortSpan = Math.abs(b1 - b0);
        const step = b0 < b1 ? 1 : -1;
        let error = longSpan >> 1;
        let b = b0;
        for (let a = a0; a <= a1; a++) {
            if (steep) {
                this.pixel(b, a);
            } else {
                this.pixel(a, b);
            }
            error -= shortSpan;
            if (error < 0) {
                b += step;
                error += longSpan;
            }
        }
    }

    /**
     * Filled triangle: corners sorted by row (stable), each row spans between the edges with x interpolated in
     * integers and truncated towards zero; the middle row belongs to the lower half unless the bottom is flat.
     *
     * @param coords - x1, y1, x2, y2, x3, y3
     */
    public fillTriangle(coords: number[]): void {
        const corners: [number, number][] = [
            [coords[0], coords[1]],
            [coords[2], coords[3]],
            [coords[4], coords[5]],
        ];
        const [p0, p1, p2] = stableSortByRow(corners);
        if (p0[1] === p2[1]) {
            const left = Math.min(p0[0], p1[0], p2[0]);
            const right = Math.max(p0[0], p1[0], p2[0]);
            this.hline(left, p0[1], right - left + 1);
            return;
        }
        const lastUpper = p1[1] === p2[1] ? p1[1] : p1[1] - 1;
        let y = p0[1];
        for (; y <= lastUpper; y++) {
            this.span(edgeAt(p0, p1, y), edgeAt(p0, p2, y), y);
        }
        for (; y <= p2[1]; y++) {
            this.span(edgeAt(p1, p2, y), edgeAt(p0, p2, y), y);
        }
    }

    /**
     * Filled circle with the midpoint rule of the AP (decision term starting at minus half the radius).
     *
     * @param cx - centre column
     * @param cy - centre row
     * @param radius - radius in pixels
     */
    public fillCircle(cx: number, cy: number, radius: number): void {
        for (const [row, half] of filledCircleRows(radius)) {
            this.hline(cx - half, cy + row, 2 * half + 1);
            if (row !== 0) {
                this.hline(cx - half, cy - row, 2 * half + 1);
            }
        }
    }

    /**
     * One pixel circle outline as drawn by the AP.
     *
     * @param cx - centre column
     * @param cy - centre row
     * @param radius - radius in pixels
     */
    public strokeCircle(cx: number, cy: number, radius: number): void {
        for (const [dx, dy] of circleOutline(radius)) {
            this.pixel(cx + dx, cy + dy);
        }
    }

    /**
     * Filled rectangle with rounded corners.
     *
     * @param x - left
     * @param y - top
     * @param w - width
     * @param h - height
     * @param radius - corner radius
     */
    public fillRoundRect(x: number, y: number, w: number, h: number, radius: number): void {
        this.fillRect(x, y + radius, w, h - 2 * radius);
        const inner = w - 2 * radius;
        const top = y + radius;
        const bottom = y + h - radius - 1;
        for (const [offset, half] of cornerRows(radius)) {
            this.hline(x + radius - half, bottom + offset, 2 * half + inner);
            this.hline(x + radius - half, top - offset, 2 * half + inner);
        }
    }

    /**
     * One pixel outline of a rectangle with rounded corners.
     *
     * @param x - left
     * @param y - top
     * @param w - width
     * @param h - height
     * @param radius - corner radius
     */
    public strokeRoundRect(x: number, y: number, w: number, h: number, radius: number): void {
        this.hline(x + radius, y, w - 2 * radius);
        this.hline(x + radius, y + h - 1, w - 2 * radius);
        this.vline(x, y + radius, h - 2 * radius);
        this.vline(x + w - 1, y + radius, h - 2 * radius);
        if (radius <= 0) {
            return;
        }
        const left = x + radius;
        const right = x + w - radius - 1;
        const top = y + radius;
        const bottom = y + h - radius - 1;
        for (const [t, row] of cornerOutline(radius)) {
            this.pixel(left - t, top - row);
            this.pixel(left - row, top - t);
            this.pixel(right + row, top - t);
            this.pixel(right + t, top - row);
            this.pixel(right + t, bottom + row);
            this.pixel(right + row, bottom + t);
            this.pixel(left - row, bottom + t);
            this.pixel(left - t, bottom + row);
        }
    }

    private span(a: number, b: number, y: number): void {
        const left = Math.min(a, b);
        this.hline(left, y, Math.max(a, b) - left + 1);
    }
}

function stableSortByRow(points: [number, number][]): [number, number][] {
    return points
        .map((point, order) => ({ point, order }))
        .sort((a, b) => a.point[1] - b.point[1] || a.order - b.order)
        .map(entry => entry.point);
}

function edgeAt(from: [number, number], to: [number, number], y: number): number {
    return from[0] + Math.trunc(((to[0] - from[0]) * (y - from[1])) / (to[1] - from[1]));
}

function filledCircleRows(radius: number): [number, number][] {
    const rows = new Map<number, number>();
    const widen = (row: number, half: number): void => {
        rows.set(row, Math.max(rows.get(row) ?? -1, half));
    };
    let r = radius;
    let x = 0;
    let decision = -(radius >> 1);
    widen(0, r);
    while (x < r) {
        if (decision >= 0) {
            widen(r, x);
            decision -= 2 * r - 2;
            r--;
        }
        decision += 2 * x + 3;
        x++;
        widen(x, r);
    }
    return [...rows.entries()];
}

function cornerRows(radius: number): [number, number][] {
    const rows: [number, number][] = [];
    let r = radius;
    let row = 0;
    let decision = 1 - radius;
    let stepY = -2 * radius;
    let stepX = 1;
    while (row < r) {
        if (decision >= 0) {
            rows.push([r, row]);
            r--;
            stepY += 2;
            decision += stepY;
        }
        row++;
        stepX += 2;
        decision += stepX;
        rows.push([row, r]);
    }
    return rows;
}

function circleOutline(radius: number): [number, number][] {
    const points: [number, number][] = [];
    if (radius <= 0) {
        return points;
    }
    let r = radius;
    let decision = 1 - r;
    let stepY = -2 * r;
    let stepX = 1;
    let start = -1;
    let end = 0;
    let first = true;
    const run = (from: number, to: number, mirrorFrom: number, mirrorTo: number): void => {
        for (let t = from; t <= to; t++) {
            points.push([t, r], [t, -r], [r, t], [-r, t]);
        }
        for (let t = mirrorFrom; t <= mirrorTo; t++) {
            points.push([t, r], [t, -r], [r, t], [-r, t]);
        }
    };
    do {
        while (decision < 0) {
            end++;
            stepX += 2;
            decision += stepX;
        }
        stepY += 2;
        decision += stepY;
        if (end - start > 1) {
            if (first) {
                const length = 2 * (end - start) - 1;
                for (let t = -end; t < -end + length; t++) {
                    points.push([t, r], [t, -r], [r, t], [-r, t]);
                }
                first = false;
            } else {
                run(start + 1, end, -end, -start - 1);
            }
        } else {
            start++;
            points.push([-end, r], [-end, -r], [start, -r], [start, r]);
            points.push([r, start], [r, -end], [-r, -end], [-r, start]);
        }
        start = end;
    } while (end < --r);
    return points;
}

function cornerOutline(radius: number): [number, number][] {
    const points: [number, number][] = [];
    let row = radius;
    let decision = 1 - row;
    let stepY = -2 * row;
    let stepX = 1;
    let start = 0;
    let end = 0;
    do {
        while (decision < 0) {
            end++;
            stepX += 2;
            decision += stepX;
        }
        stepY += 2;
        decision += stepY;
        for (let t = start + 1; t <= end; t++) {
            points.push([t, row]);
        }
        start = end;
    } while (end < row--);
    return points;
}

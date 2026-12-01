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
     * One pixel line including both end points. The axis with the larger distance is walked pixel by pixel,
     * starting at the end point with the lower coordinate on that axis (on equal distances the x axis); after k
     * steps the other coordinate has moved by k * short / long rounded to the nearest integer, halves rounded
     * back towards the start point.
     *
     * @param x1 - start column
     * @param y1 - start row
     * @param x2 - end column
     * @param y2 - end row
     */
    public line(x1: number, y1: number, x2: number, y2: number): void {
        const alongRows = Math.abs(y2 - y1) > Math.abs(x2 - x1);
        const toMajor = (x: number, y: number): [number, number] => (alongRows ? [y, x] : [x, y]);
        const ends = [toMajor(x1, y1), toMajor(x2, y2)];
        const [origin, target] = ends[0][0] > ends[1][0] ? [ends[1], ends[0]] : ends;
        const longDistance = target[0] - origin[0];
        const shortDistance = Math.abs(target[1] - origin[1]);
        const direction = target[1] < origin[1] ? -1 : 1;
        for (let k = 0; k <= longDistance; k++) {
            const shift = roundedRatio(k * shortDistance, longDistance);
            const major = origin[0] + k;
            const minor = origin[1] + direction * shift;
            if (alongRows) {
                this.pixel(minor, major);
            } else {
                this.pixel(major, minor);
            }
        }
    }

    /**
     * Filled triangle. Every row from the topmost to the lowest corner spans between the edge joining these two
     * corners and the edge through the middle corner on that row (the middle corner itself on its own row); x
     * positions on an edge are interpolated in integers and truncated towards zero. A triangle on a single row
     * covers all of its corners.
     *
     * @param coords - x1, y1, x2, y2, x3, y3
     */
    public fillTriangle(coords: number[]): void {
        const corners: [number, number][] = [
            [coords[0], coords[1]],
            [coords[2], coords[3]],
            [coords[4], coords[5]],
        ];
        const [highest, middle, lowest] = [...corners].sort((a, b) => a[1] - b[1]);
        if (highest[1] === lowest[1]) {
            const xs = corners.map(corner => corner[0]);
            this.span(Math.min(...xs), Math.max(...xs), highest[1]);
            return;
        }
        for (let y = highest[1]; y <= lowest[1]; y++) {
            const longEdge = edgeAt(highest, lowest, y);
            let shortEdge = middle[0];
            if (y < middle[1]) {
                shortEdge = edgeAt(highest, middle, y);
            } else if (y > middle[1]) {
                shortEdge = edgeAt(middle, lowest, y);
            }
            this.span(longEdge, shortEdge, y);
        }
    }

    /**
     * Filled circle as drawn by the AP: a pixel at offset (dx, dy) from the centre is set when
     * dx^2 + dy^2 - max(|dx|, |dy|) <= radius^2 - ceil(radius / 2); radius 0 is the centre pixel alone.
     *
     * @param cx - centre column
     * @param cy - centre row
     * @param radius - radius in pixels
     */
    public fillCircle(cx: number, cy: number, radius: number): void {
        if (radius < 0) {
            return;
        }
        const limit = radius === 0 ? 0 : radius * radius - Math.ceil(radius / 2);
        for (let dy = 0; dy <= radius; dy++) {
            const half = radius === 0 ? 0 : widestHalf(dy, limit);
            this.hline(cx - half, cy + dy, 2 * half + 1);
            if (dy !== 0) {
                this.hline(cx - half, cy - dy, 2 * half + 1);
            }
        }
    }

    /**
     * One pixel circle outline as drawn by the AP: for every column offset c the row offset r with
     * r(r - 1) < radius^2 - c^2 <= r(r + 1), as long as r(2r + 1) >= radius^2, mirrored into all eight octants.
     *
     * @param cx - centre column
     * @param cy - centre row
     * @param radius - radius in pixels
     */
    public strokeCircle(cx: number, cy: number, radius: number): void {
        const squared = radius * radius;
        for (const [c, r] of arcPoints(radius, 0, row => row * (2 * row + 1) >= squared)) {
            for (const [dx, dy] of [
                [c, r],
                [r, c],
            ]) {
                this.pixel(cx + dx, cy + dy);
                this.pixel(cx - dx, cy + dy);
                this.pixel(cx + dx, cy - dy);
                this.pixel(cx - dx, cy - dy);
            }
        }
    }

    /**
     * Filled rectangle with rounded corners. Rows inside the straight part cover the full width; a row that lies
     * `offset` rows beyond it is indented by the radius minus the corner half width, where the half width is the
     * largest h with h^2 + offset^2 - max(h, offset) < radius^2.
     *
     * @param x - left
     * @param y - top
     * @param w - width
     * @param h - height
     * @param radius - corner radius
     */
    public fillRoundRect(x: number, y: number, w: number, h: number, radius: number): void {
        this.fillRect(x, y + radius, w, h - 2 * radius);
        const limit = radius * radius - 1;
        const firstStraight = y + radius;
        const lastStraight = y + h - radius - 1;
        for (let offset = 1; offset <= radius; offset++) {
            const indent = radius - widestHalf(offset, limit);
            this.hline(x + indent, lastStraight + offset, w - 2 * indent);
            this.hline(x + indent, firstStraight - offset, w - 2 * indent);
        }
    }

    /**
     * One pixel outline of a rectangle with rounded corners. Each corner uses the columns c >= 1 with their row r
     * from r(r - 1) < radius^2 - c^2 <= r(r + 1), as long as (r + 1)(2r + 1) >= radius^2, in both orientations.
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
        const squared = radius * radius;
        for (const [c, r] of arcPoints(radius, 1, row => (row + 1) * (2 * row + 1) >= squared)) {
            for (const [dx, dy] of [
                [c, r],
                [r, c],
            ]) {
                this.pixel(left - dx, top - dy);
                this.pixel(right + dx, top - dy);
                this.pixel(left - dx, bottom + dy);
                this.pixel(right + dx, bottom + dy);
            }
        }
    }

    private span(a: number, b: number, y: number): void {
        const left = Math.min(a, b);
        this.hline(left, y, Math.max(a, b) - left + 1);
    }
}

function roundedRatio(numerator: number, denominator: number): number {
    if (denominator === 0) {
        return 0;
    }
    return Math.floor((2 * numerator + denominator - 1) / (2 * denominator));
}

function edgeAt(from: [number, number], to: [number, number], y: number): number {
    return from[0] + Math.trunc(((to[0] - from[0]) * (y - from[1])) / (to[1] - from[1]));
}

function squareCost(a: number, b: number): number {
    return a * a + b * b - Math.max(a, b);
}

function widestHalf(row: number, limit: number): number {
    let half = Math.floor(Math.sqrt(Math.max(0, limit - row * row + row))) + 1;
    while (half >= 0 && squareCost(half, row) > limit) {
        half--;
    }
    return half;
}

function bandRow(remaining: number): number {
    let row = Math.max(1, Math.round(Math.sqrt(remaining)));
    while (row * (row + 1) < remaining) {
        row++;
    }
    while (row > 1 && (row - 1) * row >= remaining) {
        row--;
    }
    return row;
}

function arcPoints(radius: number, firstColumn: number, keepsRow: (row: number) => boolean): [number, number][] {
    const points: [number, number][] = [];
    for (let column = firstColumn; column < radius; column++) {
        const row = bandRow(radius * radius - column * column);
        if (!keepsRow(row)) {
            break;
        }
        points.push([column, row]);
    }
    return points;
}

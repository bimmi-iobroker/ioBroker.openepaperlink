/*! @license
 * Text engine translated to TypeScript from TinyTTF (commit 6437932), the TrueType library of the OpenEPaperLink
 * access point firmware from version 2.96 on (the same code is inside the firmware from 2.95 on).
 *
 * MIT License
 *
 * Copyright (c) 2017 garretlab
 * Copyright (c) 2018 k-omura
 * Copyright (c) 2023-2026 Nic Limper, Skip Hansen, Larry Bank (bitbank2) and contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import type { Painter } from './shapes';

// The library computes in 32 bit floats; every step is rounded with fround so that edges land on the same pixels.
const f = Math.fround;

const ON_CURVE = 1;
const X_SHORT = 2;
const Y_SHORT = 4;
const REPEAT = 8;
const X_SAME = 16;
const Y_SAME = 32;

const ARG_WORDS = 0x0001;
const ARGS_ARE_XY = 0x0002;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_XY_SCALE = 0x0040;
const HAS_2X2 = 0x0080;
const USE_MY_METRICS = 0x0200;

interface GlyphPoint {
    flag: number;
    x: number;
    y: number;
}

interface Point {
    x: number;
    y: number;
}

interface GlyphState {
    numberOfContours: number;
    xMin: number;
    yMin: number;
    xMax: number;
    yMax: number;
    endPts: number[];
    numberOfPoints: number;
    points: GlyphPoint[];
}

const int16 = (value: number): number => (value << 16) >> 16;

/**
 * A TrueType font read and drawn the way the AP firmware does from 2.95 on (TinyTTF): own table reader, outlines in
 * 32 bit floats, curves split by their length, scanline fill at the pixel centre with the non-zero rule, advance and
 * space from `hmtx` with `numberOfHMetrics`, no kerning, no hinting.
 */
export class TinyTtfFace {
    private readonly view: DataView;
    private readonly tables = new Map<string, number>();
    private readonly unitsPerEm: number;
    private readonly ascender: number;
    private readonly numberOfHMetrics: number;
    private readonly longLoca: boolean;
    private cmap4 = 0;
    private segX2 = 0;
    private characterSize = 0;
    private startX = 0;
    private endX = 0;
    private endY = 0;
    private charCode = 0;
    private pos = 0;
    private dx = 0;
    private dy = 0;
    private counterContours = 0;
    private counterPoints = 0;
    private glyph: GlyphState = {
        numberOfContours: 0,
        xMin: 0,
        yMin: 0,
        xMax: 0,
        yMax: 0,
        endPts: [],
        numberOfPoints: 0,
        points: [],
    };
    private points: Point[] = [];
    private beginPoints: number[] = [];
    private endPoints: number[] = [];

    /**
     * @param data - TrueType file
     */
    public constructor(private readonly data: Uint8Array) {
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const numTables = this.view.getUint16(4);
        for (let i = 0; i < numTables; i++) {
            const record = 12 + i * 16;
            const tag = String.fromCharCode(data[record], data[record + 1], data[record + 2], data[record + 3]);
            this.tables.set(tag, this.view.getUint32(record + 8));
        }
        const cmap = this.table('cmap');
        const subtables = this.view.getUint16(cmap + 2);
        for (let i = 0; i < subtables; i++) {
            const record = cmap + 4 + i * 8;
            if (this.view.getUint16(record) === 3 && this.view.getUint16(record + 2) === 1) {
                this.cmap4 = cmap + this.view.getUint32(record + 4);
                break;
            }
        }
        if (this.cmap4 === 0) {
            throw new Error('font has no character map (3,1)');
        }
        this.segX2 = this.view.getUint16(this.cmap4 + 6);
        const head = this.table('head');
        this.unitsPerEm = this.view.getUint16(head + 18);
        this.longLoca = this.view.getInt16(head + 50) === 1;
        const hhea = this.tables.get('hhea');
        this.ascender = hhea !== undefined ? this.view.getInt16(hhea + 4) : this.view.getInt16(head + 42);
        this.numberOfHMetrics = hhea !== undefined ? this.view.getUint16(hhea + 34) : 0;
    }

    /**
     * Width of a text in pixels as `getStringWidth` computes it (for centre and right alignment).
     *
     * @param text - text
     * @param size - font size in pixels
     */
    public stringWidth(text: string, size: number): number {
        this.characterSize = size;
        let width = 0;
        for (const char of text) {
            const code = char.codePointAt(0)!;
            width +=
                code === 0x20 || code === 0x3000
                    ? this.spaceAdvance(code)
                    : this.horizontalMetric(this.codeToGlyphId(code)).advance;
        }
        return width & 0xffff;
    }

    /**
     * Draws a text like the firmware (`drawString` with a TrueType font): start moved left by half the width (centre)
     * or the width (right), text boundary from the start to the raster edges, glyphs filled at their integer pen
     * position, wrap to the start one size lower when an advance passes the right edge, a line feed starts the next
     * line. Pixels left of the start are dropped; a start left of 0 drops the whole text, as on the AP.
     *
     * @param painter - target with colour already set
     * @param x - x as given in the element
     * @param y - top line (`hhea.ascent`)
     * @param text - text
     * @param align - 0 left, 1 centre, 2 right
     * @param size - font size in pixels
     */
    public draw(painter: Painter, x: number, y: number, text: string, align: number, size: number): void {
        if (size <= 0) {
            return;
        }
        let start = x;
        if (align === 1) {
            start -= Math.trunc(this.stringWidth(text, size) / 2);
        } else if (align === 2) {
            start -= this.stringWidth(text, size);
        }
        start = int16(start);
        this.characterSize = size;
        this.startX = start & 0xffff;
        this.endX = painter.raster.width;
        this.endY = painter.raster.height;
        this.textDraw(painter, start, y, text);
    }

    private table(tag: string): number {
        const offset = this.tables.get(tag);
        if (offset === undefined) {
            throw new Error(`font has no ${tag} table`);
        }
        return offset;
    }

    private u8(): number {
        const value = this.pos < this.data.length ? this.data[this.pos] : 0;
        this.pos++;
        return value;
    }

    private u16(): number {
        return (this.u8() << 8) | this.u8();
    }

    private s16(): number {
        return int16(this.u16());
    }

    private codeToGlyphId(code: number): number {
        const ends = this.cmap4 + 14;
        const starts = ends + this.segX2 + 2;
        const deltas = starts + this.segX2;
        const ranges = deltas + this.segX2;
        const glyphArray = ranges + this.segX2;
        for (let i = 0; i < this.segX2 / 2; i++) {
            if (code > this.view.getUint16(ends + 2 * i)) {
                continue;
            }
            const first = this.view.getUint16(starts + 2 * i);
            if (code < first) {
                continue;
            }
            const delta = this.view.getInt16(deltas + 2 * i);
            const range = this.view.getUint16(ranges + 2 * i);
            if (range === 0) {
                return (delta + code + 65536) % 65536;
            }
            const offset = ((range / 2 + i + code - first - this.segX2 / 2) * 2) & 0xffff;
            return glyphArray + offset + 2 <= this.data.length ? this.view.getUint16(glyphArray + offset) : 0;
        }
        return 0;
    }

    private horizontalMetric(glyph: number): { advance: number; lsb: number } {
        const hmtx = this.table('hmtx');
        let advance: number;
        let lsb: number;
        if (this.numberOfHMetrics > 0 && glyph >= this.numberOfHMetrics) {
            advance = this.view.getUint16(hmtx + (this.numberOfHMetrics - 1) * 4);
            const at = hmtx + this.numberOfHMetrics * 4 + (glyph - this.numberOfHMetrics) * 2;
            lsb = at + 2 <= this.data.length ? this.view.getInt16(at) : 0;
        } else {
            advance = this.view.getUint16(hmtx + glyph * 4);
            lsb = this.view.getInt16(hmtx + glyph * 4 + 2);
        }
        return {
            advance: Math.trunc((advance * this.characterSize) / this.unitsPerEm) & 0xffff,
            lsb: int16(Math.trunc((lsb * this.characterSize) / this.unitsPerEm)),
        };
    }

    private spaceAdvance(code: number): number {
        const glyph = this.codeToGlyphId(code);
        return glyph === 0 ? Math.floor(this.characterSize / 4) : this.horizontalMetric(glyph).advance;
    }

    private glyphOffset(index: number): number {
        const loca = this.table('loca');
        const offset = this.longLoca
            ? this.view.getUint32(loca + index * 4)
            : this.view.getUint16(loca + index * 2) * 2;
        return offset + this.table('glyf');
    }

    private readCoordinates(axis: 'x' | 'y', firstPoint: number): void {
        const glyph = this.glyph;
        const shortFlag = axis === 'x' ? X_SHORT : Y_SHORT;
        const sameFlag = axis === 'x' ? X_SAME : Y_SAME;
        let value = 0;
        for (let i = firstPoint; i < glyph.numberOfPoints; i++) {
            const point = glyph.points[i] ?? (glyph.points[i] = { flag: 0, x: 0, y: 0 });
            if (point.flag & shortFlag) {
                value = point.flag & sameFlag ? int16(value + this.u8()) : int16(value - this.u8());
            } else if (!(point.flag & sameFlag)) {
                value = int16(value + this.u16());
            }
            if (axis === 'x') {
                point.x = int16(value + this.dx);
            } else {
                point.y = int16(value + this.dy);
            }
        }
    }

    private readSimpleGlyph(add: boolean): void {
        const glyph = this.glyph;
        if (glyph.numberOfContours <= 0) {
            return;
        }
        if (!add) {
            this.counterContours = 0;
            this.counterPoints = 0;
        }
        for (let i = this.counterContours; i < glyph.numberOfContours; i++) {
            glyph.endPts[i] = (this.counterPoints + this.u16()) & 0xffff;
        }
        const instructions = this.u16();
        this.pos += instructions;
        for (let i = this.counterContours; i < glyph.numberOfContours; i++) {
            if (glyph.endPts[i] > glyph.numberOfPoints) {
                glyph.numberOfPoints = glyph.endPts[i];
            }
        }
        glyph.numberOfPoints++;
        for (let i = this.counterPoints; i < glyph.numberOfPoints; i++) {
            const flag = this.u8();
            glyph.points[i] = { flag, x: 0, y: 0 };
            if (flag & REPEAT) {
                let count = this.u8();
                while (count-- > 0) {
                    glyph.points[++i] = { flag, x: 0, y: 0 };
                }
            }
        }
        this.readCoordinates('x', this.counterPoints);
        this.readCoordinates('y', this.counterPoints);
        this.counterContours = glyph.numberOfContours;
        this.counterPoints = glyph.numberOfPoints;
    }

    private readCompoundGlyph(): void {
        const glyph = this.glyph;
        glyph.numberOfContours = 0;
        let first = true;
        let flags: number;
        do {
            flags = this.u16();
            const component = this.u16();
            let arg1: number;
            let arg2: number;
            if (flags & ARG_WORDS) {
                arg1 = this.s16();
                arg2 = this.s16();
            } else if (flags & ARGS_ARE_XY) {
                arg1 = (this.u8() << 24) >> 24;
                arg2 = (this.u8() << 24) >> 24;
            } else {
                arg1 = this.u8();
                arg2 = this.u8();
            }
            if (flags & HAS_SCALE) {
                this.pos += 2;
            } else if (flags & HAS_XY_SCALE) {
                this.pos += 4;
            } else if (flags & HAS_2X2) {
                this.pos += 8;
            }
            if (flags & ARGS_ARE_XY) {
                this.dx = arg1;
                this.dy = arg2;
            }
            if (flags & USE_MY_METRICS) {
                this.charCode = component;
            }
            const back = this.pos;
            const offset = this.glyphOffset(component);
            this.pos = offset;
            glyph.numberOfContours += this.s16();
            this.pos = offset + 10;
            this.readSimpleGlyph(!first);
            this.pos = back;
            first = false;
            this.dx = 0;
            this.dy = 0;
        } while (flags & MORE_COMPONENTS);
    }

    private readGlyph(index: number): void {
        this.pos = this.glyphOffset(index);
        const glyph = this.glyph;
        glyph.numberOfContours = this.s16();
        glyph.numberOfPoints = 0;
        glyph.xMin = this.s16();
        glyph.yMin = this.s16();
        glyph.xMax = this.s16();
        glyph.yMax = this.s16();
        glyph.endPts = [];
        glyph.points = [];
        this.dx = 0;
        this.dy = 0;
        if (glyph.numberOfContours >= 0) {
            this.readSimpleGlyph(false);
        } else {
            this.readCompoundGlyph();
        }
    }

    private addLine(x0: number, y0: number, x1: number, y1: number): void {
        if (this.points.length === 0) {
            this.points.push({ x: x0, y: y0 });
            this.beginPoints.push(0);
        }
        this.points.push({ x: x1, y: y1 });
    }

    private generateOutline(penX: number, penY: number, size: number): void {
        this.points = [];
        this.beginPoints = [];
        this.endPoints = [];
        const glyph = this.glyph;
        const unitsPerEm = this.unitsPerEm;
        const ascender = this.ascender;
        const toX = (x: number): number => f(f(f(x * size) / unitsPerEm) + penX);
        const toY = (y: number): number => f(f(f(f(ascender - y) * size) / unitsPerEm) + penY);
        const scale = f(size / unitsPerEm);
        let j = 0;
        for (let contour = 0; contour < glyph.numberOfContours; contour++) {
            const first = j;
            const last = glyph.endPts[contour];
            let rotate = 0;
            while (first + rotate <= last && !(glyph.points[first + rotate].flag & ON_CURVE)) {
                rotate++;
            }
            if (j + rotate <= last) {
                for (let r = 0; r < rotate; r++) {
                    const moved = glyph.points[first];
                    for (let k = first; k < last; k++) {
                        glyph.points[k] = glyph.points[k + 1];
                    }
                    glyph.points[last] = moved;
                }
            }
            let p0: Point = { x: glyph.points[j].x, y: glyph.points[j].y };
            while (j <= last) {
                let next = j === last ? first : j + 1;
                const p1: Point = { x: glyph.points[next].x, y: glyph.points[next].y };
                if (glyph.points[next].flag & ON_CURVE) {
                    this.addLine(toX(p0.x), toY(p0.y), toX(p1.x), toY(p1.y));
                    p0 = p1;
                    j += 1;
                    continue;
                }
                next = next === last ? first : next + 1;
                let p2: Point;
                if (glyph.points[next].flag & ON_CURVE) {
                    p2 = { x: glyph.points[next].x, y: glyph.points[next].y };
                    j += 2;
                } else {
                    p2 = { x: f(f(p1.x + glyph.points[next].x) / 2), y: f(f(p1.y + glyph.points[next].y) / 2) };
                    j += 1;
                }
                const near = f(Math.hypot(f(p1.x - p0.x), f(p1.y - p0.y)));
                const far = f(Math.hypot(f(p2.x - p1.x), f(p2.y - p1.y)));
                const length = f(f(near + far) * scale);
                const steps = Math.max(1, Math.min(Math.ceil(f(Math.sqrt(f(length / f(1.6))))), 24));
                let x0 = p0.x;
                let y0 = p0.y;
                for (let step = 1; step <= steps; step++) {
                    const t = f(step / steps);
                    const u = f(1 - t);
                    const a = f(u * u);
                    const b = f(f(2 * t) * u);
                    const c = f(t * t);
                    const x1 = f(f(c * p2.x) + f(f(b * p1.x) + f(a * p0.x)));
                    const y1 = f(f(c * p2.y) + f(f(b * p1.y) + f(a * p0.y)));
                    this.addLine(toX(x0), toY(y0), toX(x1), toY(y1));
                    x0 = x1;
                    y0 = y1;
                }
                p0 = p2;
            }
            this.endPoints.push(this.points.length - 1);
            this.beginPoints.push(this.points.length);
        }
    }

    private fillGlyph(painter: Painter, penX: number, penY: number, size: number): void {
        const count = this.points.length;
        if (count === 0) {
            return;
        }
        const glyph = this.glyph;
        const scale = f(size / this.unitsPerEm);
        const boxXStart = Math.floor(f(f(glyph.xMin * scale) + penX));
        const boxXEnd = Math.ceil(f(f(glyph.xMax * scale) + penX));
        const boxYStart = Math.floor(f(f((this.ascender - glyph.yMax) * scale) + penY));
        const boxYEnd = Math.ceil(f(f((this.ascender - glyph.yMin) * scale) + penY));
        if (![boxXStart, boxXEnd, boxYStart, boxYEnd].every(Number.isFinite)) {
            return;
        }
        const xStart = Math.max(boxXStart, this.startX, 0);
        const xEnd = Math.min(boxXEnd, this.endX);
        const yStart = Math.max(boxYStart, 0);
        const yEnd = Math.min(boxYEnd, this.endY);
        for (let y = yStart; y < yEnd; y++) {
            const centreY = f(y + 0.5);
            const crossings: { x: number; dir: number }[] = [];
            let begin = 0;
            let end = 0;
            let total = 0;
            for (let i = 0; i < count; i++) {
                const p1 = this.points[i];
                let other: number;
                if (end < this.endPoints.length && i === this.endPoints[end]) {
                    other = this.beginPoints[begin];
                    end++;
                    begin++;
                } else {
                    other = i + 1;
                }
                if (other >= count) {
                    continue;
                }
                const p2 = this.points[other];
                let dir: number;
                if (p1.y <= centreY && p2.y > centreY) {
                    dir = 1;
                } else if (p1.y > centreY && p2.y <= centreY) {
                    dir = -1;
                } else {
                    continue;
                }
                const x = f(p1.x + f(f(f(p2.x - p1.x) * f(centreY - p1.y)) / f(p2.y - p1.y)));
                crossings.push({ x, dir });
                total += dir;
            }
            if (crossings.length === 0) {
                continue;
            }
            crossings.sort((a, b) => a.x - b.x);
            let passed = 0;
            let k = 0;
            for (let x = xStart; x < xEnd; x++) {
                while (k < crossings.length && crossings[k].x <= f(x + 0.5)) {
                    passed += crossings[k].dir;
                    k++;
                }
                if (total - passed !== 0) {
                    painter.pixel(x, y);
                }
            }
        }
    }

    private textDraw(painter: Painter, x0: number, y0: number, text: string): void {
        let x = x0;
        let y = y0;
        const codes = [...text].map(char => char.codePointAt(0)!);
        for (let index = 0; index < codes.length; index++) {
            const code = codes[index];
            if (code === 0x20 || code === 0x3000) {
                x = int16(x + this.spaceAdvance(code));
                continue;
            }
            this.charCode = this.codeToGlyphId(code);
            this.readGlyph(this.charCode);
            const metric = this.horizontalMetric(this.charCode);
            if (index > 0 && metric.advance + x > this.endX) {
                x = this.startX;
                y += this.characterSize;
                if (y > this.endY) {
                    break;
                }
            }
            if (code === 0x0a) {
                x = this.startX;
                y += this.characterSize;
                if (y > this.endY) {
                    break;
                }
                continue;
            }
            if (this.glyph.numberOfContours >= 0) {
                this.generateOutline(x, y, this.characterSize);
                this.fillGlyph(painter, x, y, this.characterSize);
            }
            x = int16(x + metric.advance);
        }
    }
}

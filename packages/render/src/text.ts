import type { GlyphOutline, RenderFont } from './font';
import { drawPixelText } from './pixel-text';
import type { Painter } from './shapes';

/** Tuning of the glyph rasteriser, fixed by measurement against AP previews. */
export interface GlyphRasterOptions {
    /** Straight segments per quadratic curve. */
    curveSegments: number;
    /** Horizontal sample position inside a pixel (0 = left edge, 0.5 = centre). */
    sampleX: number;
    /** Vertical sample position inside a pixel (0 = top edge, 0.5 = centre). */
    sampleY: number;
    /** Rounding of the base line `y + ascent * size / unitsPerEm`. */
    baseline: 'exact' | 'round' | 'floor';
    /** Clip each glyph to its bounding box rounded to whole pixels. */
    clipToBox: boolean;
    /** Rounding of the outline vertices after scaling to pixels. */
    vertices: 'exact' | 'trunc' | 'round';
    /**
     * Dropout control in rows and columns: a run between two edges with non-zero winding that contains no sample
     * point sets the pixel in its middle, so thin strokes never break.
     */
    dropout?: boolean;
}

/** Values that reproduce the AP previews pixel by pixel (measured in stage 3). */
export const GLYPH_RASTER: GlyphRasterOptions = {
    curveSegments: 9,
    sampleX: 0,
    sampleY: 0,
    baseline: 'exact',
    clipToBox: true,
    vertices: 'trunc',
};

/**
 * Sharp text for the image way: sampling at the pixel centre, base line rounded, outline vertices not rounded,
 * dropout control in rows and columns. Advance, space and wrapping stay those of the AP.
 */
export const GLYPH_RASTER_SHARP: GlyphRasterOptions = {
    curveSegments: 9,
    sampleX: 0.5,
    sampleY: 0.5,
    baseline: 'round',
    clipToBox: false,
    vertices: 'exact',
    dropout: true,
};

interface Edge {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}

/**
 * Draws a TrueType text like the AP: start at `x` (after alignment), top line `y` = `hhea.ascent`, integer advance
 * per glyph, space and ideographic space a quarter of the size, no kerning, pixels left of the start or outside the
 * raster dropped, wrap to the start one line (`size`) lower when a glyph advance passes the right edge, nothing after
 * a line feed. A pixel font (`font.pixelFont`) is stamped instead (`drawPixelText`).
 *
 * @param painter - target with colour already set
 * @param font - render font
 * @param x - x as given in the element
 * @param y - top line
 * @param text - text
 * @param align - 0 left, 1 centre, 2 right
 * @param size - font size in pixels
 * @param options - rasteriser tuning
 */
export function drawText(
    painter: Painter,
    font: RenderFont,
    x: number,
    y: number,
    text: string,
    align: number,
    size: number,
    options: GlyphRasterOptions = GLYPH_RASTER,
): void {
    if (size <= 0) {
        return;
    }
    if (font.pixelFont) {
        drawPixelText(painter, font.pixelFont, x, y, text, align, size);
        return;
    }
    const metrics = font.metrics;
    const chars = [...text].map(char => char.codePointAt(0)!);
    const start = align === 1 || align === 2 ? x - alignOffset(font, chars, size, align) : x;
    const { width, height } = painter.raster;
    let penX = start;
    let penY = y;
    const outlines = new Map<number, GlyphOutline>();
    for (let index = 0; index < chars.length; index++) {
        const code = chars[index];
        if (code === 0x20 || code === 0x3000) {
            penX += Math.floor(size / 4);
            continue;
        }
        const glyph = metrics.glyphIndex(code);
        const advance = Math.floor((metrics.advance(glyph) * size) / metrics.unitsPerEm);
        if (index > 0 && penX + advance > width) {
            penX = start;
            penY += size;
            if (penY > height) {
                return;
            }
        }
        if (code === 0x0a) {
            return;
        }
        let outline = outlines.get(glyph);
        if (!outline) {
            outline = font.outline(glyph);
            outlines.set(glyph, outline);
        }
        fillGlyph(painter, outline, penX, penY, size, metrics.ascender, metrics.unitsPerEm, start, options);
        penX += advance;
    }
}

function alignOffset(font: RenderFont, chars: number[], size: number, align: number): number {
    let width = 0;
    for (const code of chars) {
        if (code === 0x20 || code === 0x3000) {
            width += Math.floor(size / 4);
        } else {
            const glyph = font.metrics.glyphIndex(code);
            width += Math.floor((font.metrics.advance(glyph) * size) / font.metrics.unitsPerEm);
        }
    }
    width &= 0xffff;
    return align === 1 ? Math.floor(width / 2) : width;
}

function fillGlyph(
    painter: Painter,
    outline: GlyphOutline,
    originX: number,
    top: number,
    size: number,
    ascender: number,
    unitsPerEm: number,
    leftLimit: number,
    options: GlyphRasterOptions,
): void {
    if (outline.contours.length === 0) {
        return;
    }
    const scale = size / unitsPerEm;
    const baselineExact = top + ascender * scale;
    const baseline =
        options.baseline === 'round'
            ? Math.round(baselineExact)
            : options.baseline === 'floor'
              ? Math.floor(baselineExact)
              : baselineExact;
    const edges: Edge[] = [];
    const dropout = options.dropout === true;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const snap =
        options.vertices === 'trunc'
            ? Math.trunc
            : options.vertices === 'round'
              ? roundHalfAway
              : (v: number): number => v;
    const toX = (fx: number): number => snap(originX + fx * scale);
    const toY = (fy: number): number => snap(baseline - fy * scale);
    for (const contour of outline.contours) {
        for (const p of contour) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
        }
        flattenContour(contour, options.curveSegments, (ax, ay, bx, by) => {
            const y0 = toY(ay);
            const y1 = toY(by);
            const x0 = toX(ax);
            const x1 = toX(bx);
            if (y0 !== y1 || (dropout && x0 !== x1)) {
                edges.push({ x0, y0, x1, y1 });
            }
        });
    }
    if (edges.length === 0) {
        return;
    }
    const { width, height } = painter.raster;
    let rowFrom: number;
    let rowTo: number;
    let colFrom: number;
    let colTo: number;
    if (options.clipToBox) {
        rowFrom = roundHalfAway(baseline - maxY * scale);
        rowTo = roundHalfAway(baseline - minY * scale) - 1;
        colFrom = originX + roundHalfAway(minX * scale);
        colTo = originX + roundHalfAway(maxX * scale) - 1;
    } else {
        rowFrom = Math.floor(baseline - maxY * scale) - 1;
        rowTo = Math.ceil(baseline - minY * scale) + 1;
        colFrom = Math.floor(originX + minX * scale) - 1;
        colTo = Math.ceil(originX + maxX * scale) + 1;
    }
    rowFrom = Math.max(rowFrom, 0);
    rowTo = Math.min(rowTo, height - 1);
    colFrom = Math.max(colFrom, leftLimit, 0);
    colTo = Math.min(colTo, width - 1);
    if (colFrom > colTo) {
        return;
    }
    const crossings: { x: number; winding: number }[] = [];
    for (let row = rowFrom; row <= rowTo; row++) {
        const sy = row + options.sampleY;
        crossings.length = 0;
        for (const edge of edges) {
            const down = edge.y1 > edge.y0;
            const low = down ? edge.y0 : edge.y1;
            const high = down ? edge.y1 : edge.y0;
            if (sy < low || sy >= high) {
                continue;
            }
            const t = (sy - edge.y0) / (edge.y1 - edge.y0);
            crossings.push({ x: edge.x0 + t * (edge.x1 - edge.x0), winding: down ? 1 : -1 });
        }
        if (crossings.length < 2) {
            continue;
        }
        crossings.sort((a, b) => a.x - b.x);
        let winding = 0;
        for (let i = 0; i < crossings.length - 1; i++) {
            winding += crossings[i].winding;
            if (winding === 0) {
                continue;
            }
            const from = crossings[i].x;
            const to = crossings[i + 1].x;
            const first = Math.ceil(from - options.sampleX);
            const last = Math.ceil(to - options.sampleX) - 1;
            if (last >= first) {
                const left = Math.max(colFrom, first);
                const right = Math.min(colTo, last);
                if (right >= left) {
                    painter.hline(left, row, right - left + 1);
                }
            } else if (dropout) {
                const col = Math.floor((from + to) / 2);
                if (col >= colFrom && col <= colTo) {
                    painter.pixel(col, row);
                }
            }
        }
    }
    if (dropout) {
        fillColumnDropouts(painter, edges, colFrom, colTo, rowFrom, rowTo, options.sampleY, options.sampleX);
    }
}

function fillColumnDropouts(
    painter: Painter,
    edges: Edge[],
    colFrom: number,
    colTo: number,
    rowFrom: number,
    rowTo: number,
    sampleY: number,
    sampleX: number,
): void {
    const crossings: { y: number; winding: number }[] = [];
    for (let col = colFrom; col <= colTo; col++) {
        const sx = col + sampleX;
        crossings.length = 0;
        for (const edge of edges) {
            const right = edge.x1 > edge.x0;
            const low = right ? edge.x0 : edge.x1;
            const high = right ? edge.x1 : edge.x0;
            if (sx < low || sx >= high) {
                continue;
            }
            const t = (sx - edge.x0) / (edge.x1 - edge.x0);
            crossings.push({ y: edge.y0 + t * (edge.y1 - edge.y0), winding: right ? 1 : -1 });
        }
        if (crossings.length < 2) {
            continue;
        }
        crossings.sort((a, b) => a.y - b.y);
        let winding = 0;
        for (let i = 0; i < crossings.length - 1; i++) {
            winding += crossings[i].winding;
            if (winding === 0) {
                continue;
            }
            const from = crossings[i].y;
            const to = crossings[i + 1].y;
            if (Math.ceil(to - sampleY) - 1 >= Math.ceil(from - sampleY)) {
                continue;
            }
            const row = Math.floor((from + to) / 2);
            if (row >= rowFrom && row <= rowTo) {
                painter.pixel(col, row);
            }
        }
    }
}

/**
 * Straight segments `[x0, y0, x1, y1]` of a glyph outline in font units (y up), quadratic curves split into
 * `segments` pieces like the rasteriser does.
 *
 * @param outline - glyph outline
 * @param segments - pieces per quadratic curve
 */
export function outlineSegments(
    outline: GlyphOutline,
    segments: number = GLYPH_RASTER.curveSegments,
): [number, number, number, number][] {
    const result: [number, number, number, number][] = [];
    for (const contour of outline.contours) {
        flattenContour(contour, segments, (ax, ay, bx, by) => result.push([ax, ay, bx, by]));
    }
    return result;
}

function roundHalfAway(value: number): number {
    return value < 0 ? -Math.round(-value) : Math.round(value);
}

function flattenContour(
    contour: { x: number; y: number; onCurve: boolean }[],
    segments: number,
    emit: (ax: number, ay: number, bx: number, by: number) => void,
): void {
    const count = contour.length;
    if (count < 2) {
        return;
    }
    let startIndex = contour.findIndex(p => p.onCurve);
    let start: { x: number; y: number };
    if (startIndex < 0) {
        start = { x: (contour[0].x + contour[count - 1].x) / 2, y: (contour[0].y + contour[count - 1].y) / 2 };
        startIndex = count - 1;
    } else {
        start = contour[startIndex];
    }
    let current = start;
    let control: { x: number; y: number } | undefined;
    for (let step = 1; step <= count; step++) {
        const point = contour[(startIndex + step) % count];
        if (point.onCurve) {
            if (control) {
                curve(current, control, point, segments, emit);
                control = undefined;
            } else {
                emit(current.x, current.y, point.x, point.y);
            }
            current = point;
        } else if (control) {
            const mid = { x: (control.x + point.x) / 2, y: (control.y + point.y) / 2 };
            curve(current, control, mid, segments, emit);
            current = mid;
            control = point;
        } else {
            control = point;
        }
    }
    if (control) {
        curve(current, control, start, segments, emit);
    } else if (current !== start) {
        emit(current.x, current.y, start.x, start.y);
    }
}

function curve(
    from: { x: number; y: number },
    control: { x: number; y: number },
    to: { x: number; y: number },
    segments: number,
    emit: (ax: number, ay: number, bx: number, by: number) => void,
): void {
    let px = from.x;
    let py = from.y;
    for (let i = 1; i <= segments; i++) {
        const t = i / segments;
        const u = 1 - t;
        const x = u * u * from.x + 2 * t * u * control.x + t * t * to.x;
        const y = u * u * from.y + 2 * t * u * control.y + t * t * to.y;
        emit(px, py, x, y);
        px = x;
        py = y;
    }
}

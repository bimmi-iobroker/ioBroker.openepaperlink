import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SHARP_TEXT_BELOW_BY_FONT, type FirmwareElement } from './compiler';
import { loadFont, type RenderFont } from './font';
import { decodePng, encodePng } from './node/png';
import { compareImages, createRaster, rasterToRgb } from './raster';
import { renderFirmwareElements } from './render';
import { Painter } from './shapes';
import { BW, RENDER_FIXTURES, REPO, signikaFont } from './support.test';
import { drawText, GLYPH_RASTER, GLYPH_RASTER_SHARP, outlineSegments, type GlyphRasterOptions } from './text';

const UPDATE = process.env.UPDATE_RENDER_FIXTURES === '1';
const SIZES = [10, 11, 12, 13];
const BARLOW_CANDIDATES = [
    path.join(REPO, 'fonts', 'barlow', 'Barlow-SemiBold.ttf'),
    path.join(REPO, 'docs', 'intern', 'etappe4', 'hinting-out', 'Barlow-SemiBold.ttf'),
    path.join(REPO, 'fonts', 'barlow', 'Barlow-Regular.ttf'),
];

function fontFrom(file: string): RenderFont {
    return loadFont(path.basename(file), fs.readFileSync(file));
}

type Segment = [number, number, number, number];
type Span = [number, number];

interface Stroke {
    left: number;
    right: number;
    bottom: number;
    top: number;
}

function spans(segments: Segment[], at: number, along: 'x' | 'y'): Span[] {
    const hits: { v: number; w: number }[] = [];
    for (const [x0, y0, x1, y1] of segments) {
        const [a0, a1, b0, b1] = along === 'x' ? [y0, y1, x0, x1] : [x0, x1, y0, y1];
        if (a0 === a1 || at < Math.min(a0, a1) || at >= Math.max(a0, a1)) {
            continue;
        }
        hits.push({ v: b0 + ((at - a0) / (a1 - a0)) * (b1 - b0), w: a1 > a0 ? 1 : -1 });
    }
    hits.sort((p, q) => p.v - q.v);
    const result: Span[] = [];
    let winding = 0;
    for (let i = 0; i < hits.length - 1; i++) {
        winding += hits[i].w;
        if (winding !== 0) {
            result.push([hits[i].v, hits[i + 1].v]);
        }
    }
    return result;
}

function merged(list: Span[]): Span[] {
    const result: Span[] = [];
    for (const span of list) {
        const last = result[result.length - 1];
        if (last && span[0] <= last[1]) {
            last[1] = Math.max(last[1], span[1]);
        } else {
            result.push([span[0], span[1]]);
        }
    }
    return result;
}

function glyphSegments(font: RenderFont, char: string): { segments: Segment[]; box: Stroke } {
    const segments = outlineSegments(font.outline(font.metrics.glyphIndex(char.codePointAt(0)!)));
    const xs = segments.flatMap(s => [s[0], s[2]]);
    const ys = segments.flatMap(s => [s[1], s[3]]);
    return {
        segments,
        box: { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) },
    };
}

function verticalStem(font: RenderFont, char: string, height: number, index: number): Stroke {
    const { segments, box } = glyphSegments(font, char);
    const y = box.bottom + height * (box.top - box.bottom);
    const [left, right] = merged(spans(segments, y, 'x'))[index];
    const vertical = merged(spans(segments, (left + right) / 2, 'y')).find(([a, b]) => a <= y && y <= b)!;
    return { left, right, bottom: vertical[0], top: vertical[1] };
}

function horizontalBar(font: RenderFont, char: string, across: number, index: number): Stroke {
    const { segments, box } = glyphSegments(font, char);
    const x = box.left + across * (box.right - box.left);
    const [bottom, top] = merged(spans(segments, x, 'y'))[index];
    const horizontal = merged(spans(segments, (bottom + top) / 2, 'x')).find(([a, b]) => a <= x && x <= b)!;
    return { left: horizontal[0], right: horizontal[1], bottom, top };
}

interface Probe {
    char: string;
    stroke: (font: RenderFont) => Stroke;
    vertical: boolean;
}

const PROBES: Probe[] = [
    { char: 'l', stroke: f => verticalStem(f, 'l', 0.5, 0), vertical: true },
    { char: 'I', stroke: f => verticalStem(f, 'I', 0.5, 0), vertical: true },
    { char: '1', stroke: f => verticalStem(f, '1', 0.3, 0), vertical: true },
    { char: 'n', stroke: f => verticalStem(f, 'n', 0.3, 0), vertical: true },
    { char: 'n', stroke: f => verticalStem(f, 'n', 0.3, 1), vertical: true },
    { char: 'm', stroke: f => verticalStem(f, 'm', 0.3, 1), vertical: true },
    { char: 'm', stroke: f => verticalStem(f, 'm', 0.3, 2), vertical: true },
    { char: 'H', stroke: f => verticalStem(f, 'H', 0.25, 0), vertical: true },
    { char: 'H', stroke: f => verticalStem(f, 'H', 0.25, 1), vertical: true },
    { char: '-', stroke: f => horizontalBar(f, '-', 0.5, 0), vertical: false },
    { char: '=', stroke: f => horizontalBar(f, '=', 0.5, 0), vertical: false },
    { char: '=', stroke: f => horizontalBar(f, '=', 0.5, 1), vertical: false },
    { char: 'e', stroke: f => horizontalBar(f, 'e', 0.5, 1), vertical: false },
    { char: 'T', stroke: f => horizontalBar(f, 'T', 0.15, 0), vertical: false },
];

/**
 * Lines (rows of a stem, columns of a bar) inside the stroke without any set pixel within the stroke; `tinyttf` draws
 * with the text engine of firmware 2.95 and later instead of `drawText`.
 */
function gaps(
    font: RenderFont,
    probe: Probe,
    size: number,
    options: GlyphRasterOptions | 'tinyttf',
    originX = 4,
    top = 4,
): number[] {
    const width = originX + 40;
    const height = top + 40;
    const raster = createRaster(width, height, [
        [255, 255, 255],
        [0, 0, 0],
    ]);
    const painter = new Painter(raster);
    painter.color = 1;
    if (options === 'tinyttf') {
        font.tinyttf!().draw(painter, originX, top, probe.char, 0, size);
    } else {
        drawText(painter, font, originX, top, probe.char, 0, size, options);
    }
    const scale = size / font.metrics.unitsPerEm;
    const exact = top + font.metrics.ascender * scale;
    const baseline = options !== 'tinyttf' && options.baseline === 'round' ? Math.round(exact) : exact;
    const stroke = probe.stroke(font);
    const left = originX + stroke.left * scale;
    const right = originX + stroke.right * scale;
    const upper = baseline - stroke.top * scale;
    const lower = baseline - stroke.bottom * scale;
    const set = (x: number, y: number): boolean => raster.indices[y * width + x] === 1;
    const missing: number[] = [];
    if (probe.vertical) {
        for (let row = Math.ceil(upper + 0.5); row + 0.5 < lower - 1; row++) {
            let hit = false;
            for (let col = Math.floor(left); col <= Math.ceil(right) - 1; col++) {
                hit ||= set(col, row);
            }
            if (!hit) {
                missing.push(row);
            }
        }
    } else {
        for (let col = Math.ceil(left + 0.5); col + 0.5 < right - 1; col++) {
            let hit = false;
            for (let row = Math.floor(upper); row <= Math.ceil(lower) - 1; row++) {
                hit ||= set(col, row);
            }
            if (!hit) {
                missing.push(col);
            }
        }
    }
    return missing;
}

describe('Sharp text for the image way (gap probe)', () => {
    const barlowFile = BARLOW_CANDIDATES.find(file => fs.existsSync(file))!;
    const fonts: RenderFont[] = [signikaFont(), fontFrom(barlowFile)];

    it('keeps every row of vertical stems and every column of horizontal strokes at 10 to 13 px', () => {
        const failures: string[] = [];
        for (const font of fonts) {
            for (const size of SIZES) {
                for (const probe of PROBES) {
                    const missing = gaps(font, probe, size, GLYPH_RASTER_SHARP);
                    if (missing.length > 0) {
                        failures.push(`${font.name} ${size}px "${probe.char}": ${missing.join(',')}`);
                    }
                }
            }
        }
        expect(failures).to.deep.equal([]);
    });

    it('measures something: the AP raster loses pixels of these strokes at one of the sizes at least', () => {
        let lost = 0;
        for (const font of fonts) {
            for (const size of SIZES) {
                for (const probe of PROBES) {
                    lost += gaps(font, probe, size, GLYPH_RASTER).length;
                }
            }
        }
        expect(lost).to.be.greaterThan(0);
    });

    it('keeps advance, space and wrapping of the AP', () => {
        const font = signikaFont();
        const size = 24;
        const draw = (parts: [number, number, string][], width: number): string[] => {
            const raster = createRaster(width, 60, [
                [255, 255, 255],
                [0, 0, 0],
            ]);
            const painter = new Painter(raster);
            painter.color = 1;
            for (const [x, y, text] of parts) {
                drawText(painter, font, x, y, text, 0, size, GLYPH_RASTER_SHARP);
            }
            const rows: string[] = [];
            for (let y = 0; y < 60; y++) {
                rows.push(Array.from(raster.indices.subarray(y * width, (y + 1) * width)).join(''));
            }
            return rows;
        };
        const glyph = font.metrics.glyphIndex(0x49);
        const advance = Math.floor((font.metrics.advance(glyph) * size) / font.metrics.unitsPerEm);
        expect(draw([[4, 4, 'I I']], 80)).to.deep.equal(
            draw(
                [
                    [4, 4, 'I'],
                    [4 + advance + size / 4, 4, 'I'],
                ],
                80,
            ),
        );
        const width = 4 + advance * 2 + 2;
        expect(draw([[4, 4, 'III']], width)).to.deep.equal(
            draw(
                [
                    [4, 4, 'II'],
                    [4, 4 + size, 'I'],
                ],
                width,
            ),
        );
    });

    it('text-sharp reference image (frozen PNG, pixel exact)', () => {
        const regular = fontFrom(path.join(REPO, 'fonts', 'barlow', 'Barlow-Regular.ttf'));
        const sample = 'Living room 21,5 °C humidity 48 % aemns 0123456789 -=T';
        const elements: FirmwareElement[] = [];
        let y = 2;
        for (const font of ['Signika-SB.ttf', 'Barlow-Regular.ttf']) {
            for (const size of SIZES) {
                elements.push({ text: [2, y, sample, font, 1, 0, size] });
                y += size + 4;
            }
        }
        const raster = renderFirmwareElements(elements, {
            width: 384,
            height: y,
            palette: BW,
            renderFonts: { 'Signika-SB.ttf': signikaFont(), 'Barlow-Regular.ttf': regular },
            glyphRaster: GLYPH_RASTER_SHARP,
        });
        const file = path.join(RENDER_FIXTURES, 'text-sharp.png');
        const rgb = rasterToRgb(raster);
        if (UPDATE) {
            fs.writeFileSync(file, encodePng({ width: raster.width, height: raster.height, rgb }));
        }
        const result = compareImages(
            { width: raster.width, height: raster.height, rgb },
            decodePng(fs.readFileSync(file)),
        );
        expect(result.differing, `text-sharp: ${result.differing} pixels differ`).to.equal(0);
        const ap = renderFirmwareElements(elements, {
            width: 384,
            height: y,
            palette: BW,
            renderFonts: { 'Signika-SB.ttf': signikaFont(), 'Barlow-Regular.ttf': regular },
        });
        expect(
            compareImages({ width: 384, height: y, rgb }, { width: 384, height: y, rgb: rasterToRgb(ap) }).differing,
        ).to.be.greaterThan(0);
    });
});

describe('Small text rule per font at the raster of the tinyttf engine (gap probe)', () => {
    const files: Record<string, () => RenderFont> = {
        'Barlow-SemiBold.ttf': () => fontFrom(path.join(REPO, 'fonts', 'barlow', 'Barlow-SemiBold.ttf')),
        'Barlow-Regular.ttf': () => fontFrom(path.join(REPO, 'fonts', 'barlow', 'Barlow-Regular.ttf')),
        'Signika-SB.ttf': () => signikaFont(),
    };
    const positions: [number, number][] = [
        [4, 4],
        [151, 37],
        [333, 120],
    ];
    const lost = (font: RenderFont, size: number, at: [number, number]): string[] =>
        PROBES.flatMap(probe => {
            const missing = gaps(font, probe, size, 'tinyttf', at[0], at[1]);
            return missing.length > 0 ? [`${size}px "${probe.char}" at ${at.join(',')}`] : [];
        });

    for (const [name, below] of Object.entries(SHARP_TEXT_BELOW_BY_FONT)) {
        it(`${name}: no gap at ${below} px, gaps at ${below - 1} px`, () => {
            const font = files[name]();
            expect(positions.flatMap(at => lost(font, below, at))).to.deep.equal([]);
            expect(lost(font, below - 1, positions[0]).length).to.be.greaterThan(0);
        });
    }
});

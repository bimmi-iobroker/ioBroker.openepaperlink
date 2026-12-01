import { parse, type Font } from 'opentype.js';
import { readFontMetrics, type FontMetrics } from './ttf';

/** Point of a glyph outline in font units, y up. */
export interface OutlinePoint {
    x: number;
    y: number;
    onCurve: boolean;
}

/** Glyph outline in font units: closed contours of on- and off-curve points. */
export interface GlyphOutline {
    contours: OutlinePoint[][];
}

/** A TrueType font prepared for rendering: AP-like metrics plus the glyph outlines. */
export interface RenderFont {
    name: string;
    metrics: FontMetrics;
    outline(glyph: number): GlyphOutline;
}

/**
 * Loads a TrueType font for the renderer. Metrics come from the own reader with the AP rules, the outlines
 * (including composite glyphs) from opentype.js.
 *
 * @param name - font file name as used in layouts, e.g. `Signika-SB.ttf`
 * @param data - TrueType file
 */
export function loadFont(name: string, data: Uint8Array): RenderFont {
    const metrics = readFontMetrics(data);
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    const font: Font = parse(buffer, { lowMemory: true });
    const glyphCount = font.numGlyphs;
    return {
        name,
        metrics,
        outline: (index: number): GlyphOutline => {
            if (index < 0 || index >= glyphCount) {
                return { contours: [] };
            }
            const glyph = font.glyphs.get(index);
            if (!glyph.path) {
                return { contours: [] };
            }
            const contours: OutlinePoint[][] = [];
            let current: OutlinePoint[] = [];
            for (const point of glyph.points ?? []) {
                current.push({ x: point.x, y: point.y, onCurve: point.onCurve });
                if (point.lastPointOfContour) {
                    contours.push(current);
                    current = [];
                }
            }
            return { contours };
        },
    };
}

import { parse, type Font } from 'opentype.js';
import { isPixelFontData, parsePixelFont, pixelRenderFont, type PixelFont } from './pixel-font';
import { TinyTtfFace } from './tinyttf';
import { readFontMetrics, type FontMetrics } from './ttf';
import { isVlwFontName, parseVlw, vlwRenderFont, type VlwFont } from './vlw';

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
    /** Set for a pixel font: its glyphs are stamped instead of filled from outlines. */
    pixelFont?: PixelFont;
    /** Set for a VLW font: its glyphs are stamped like TFT_eSPI does. */
    vlwFont?: VlwFont;
    /** The TrueType file read by the text engine of the AP from firmware 2.95 on; only for TrueType fonts. */
    tinyttf?: () => TinyTtfFace;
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
    let face: TinyTtfFace | undefined;
    return {
        name,
        metrics,
        tinyttf: () => (face ??= new TinyTtfFace(data)),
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

/**
 * Loads a TrueType font, an uncompressed pixel font (`OEPF`) or, for a name ending in `.vlw`, an unpacked VLW font.
 *
 * @param name - font name as used in layouts
 * @param data - file content
 */
export function loadAnyFont(name: string, data: Uint8Array): RenderFont {
    if (isVlwFontName(name)) {
        return vlwRenderFont(name, parseVlw(data));
    }
    if (isPixelFontData(data)) {
        return pixelRenderFont(parsePixelFont(data));
    }
    return name.includes('.') ? loadFont(name, data) : vlwRenderFont(name, parseVlw(data));
}

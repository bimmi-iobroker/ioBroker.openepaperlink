import type { GlyphOutline, RenderFont } from './font';
import type { LayoutElement } from './model';
import type { FontMetrics } from './ttf';

/** One glyph of a pixel font size: position of its bitmap rows relative to the pen on the base line. */
export interface PixelGlyph {
    width: number;
    height: number;
    /** Columns from the pen position to the first column. */
    left: number;
    /** Rows from the base line up to the first row. */
    top: number;
    advance: number;
    /** Byte offset of the first row in `PixelStrike.data`. */
    offset: number;
}

/** All glyphs of one size. */
export interface PixelStrike {
    size: number;
    ascent: number;
    descent: number;
    glyphs: Map<number, PixelGlyph>;
    /** Rows of all glyphs, each row padded to whole bytes, most significant bit first. */
    data: Uint8Array;
}

/** A parsed pixel font (`OEPF` version 1). */
export interface PixelFont {
    name: string;
    strikes: PixelStrike[];
}

/** Pixel font part of `FontMetrics`: the size picked for a text size and the TrueType font below the smallest size. */
export interface PixelMetrics {
    /** The largest size not above `size`, undefined below the smallest size. */
    strike(size: number): PixelStrike | undefined;
    /** Smallest size in pixels. */
    minSize: number;
    /** TrueType file used below the smallest size, e.g. `Barlow-SemiBold.ttf`. */
    fallback: string;
}

const PIXEL_SIZES = [...Array.from({ length: 31 }, (_, i) => 10 + i), 41, 45, 46, 52, 60, 64, 80];

/** The pixel fonts shipped with the adapter and their sizes in pixels (as in `fonts/barlow-pixel`). */
export const PIXEL_FONTS: Readonly<Record<string, readonly number[]>> = {
    'BarlowPixel-SemiBold': PIXEL_SIZES,
    'BarlowPixel-Regular': PIXEL_SIZES,
    'BarlowPixel-SemiBoldStrong': PIXEL_SIZES.filter(size => size >= 16),
};

const MAGIC = [0x4f, 0x45, 0x50, 0x46];
const HEADER = 4 + 1 + 32;

/**
 * True when the bytes are an uncompressed pixel font (`OEPF`).
 *
 * @param data - file content
 */
export function isPixelFontData(data: Uint8Array): boolean {
    return data.length > HEADER && MAGIC.every((byte, index) => data[index] === byte);
}

/**
 * Parses an uncompressed pixel font (`OEPF` version 1, written by `scripts/build-pixel-font.py`). The SHA-256 in the
 * header is not checked here; the adapter checks it when it reads the shipped file.
 *
 * @param data - uncompressed file content
 */
export function parsePixelFont(data: Uint8Array): PixelFont {
    if (!isPixelFontData(data) || data[4] !== 1) {
        throw new Error('not a pixel font of version 1');
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = HEADER;
    const nameLength = data[pos++];
    const name = new TextDecoder().decode(data.subarray(pos, pos + nameLength));
    pos += nameLength;
    const count = data[pos++];
    const strikes: PixelStrike[] = [];
    for (let s = 0; s < count; s++) {
        const size = data[pos];
        const ascent = data[pos + 1];
        const descent = data[pos + 2];
        const glyphCount = view.getUint16(pos + 3, true);
        const bytes = view.getUint32(pos + 5, true);
        pos += 9;
        const glyphs = new Map<number, PixelGlyph>();
        let offset = 0;
        for (let g = 0; g < glyphCount; g++) {
            const width = data[pos + 2];
            const height = data[pos + 3];
            glyphs.set(view.getUint16(pos, true), {
                width,
                height,
                left: view.getInt8(pos + 4),
                top: view.getInt8(pos + 5),
                advance: data[pos + 6],
                offset,
            });
            offset += height * Math.ceil(width / 8);
            pos += 7;
        }
        if (offset !== bytes || pos + bytes > data.length) {
            throw new Error(`pixel font ${name}: size ${size} px is damaged`);
        }
        strikes.push({ size, ascent, descent, glyphs, data: data.subarray(pos, pos + bytes) });
        pos += bytes;
    }
    strikes.sort((a, b) => a.size - b.size);
    return { name, strikes };
}

/**
 * The largest size of a pixel font that is not above `size`, undefined below the smallest size.
 *
 * @param font - pixel font
 * @param size - text size in pixels
 */
export function pixelStrike(font: PixelFont, size: number): PixelStrike | undefined {
    let found: PixelStrike | undefined;
    for (const strike of font.strikes) {
        if (strike.size <= size) {
            found = strike;
        }
    }
    return found;
}

/**
 * TrueType file that stands in for a pixel font below its smallest size: `BarlowPixel-SemiBold` and
 * `BarlowPixel-SemiBoldStrong` give `Barlow-SemiBold.ttf`.
 *
 * @param name - pixel font name
 */
export function pixelFallbackName(name: string): string {
    return `${name.replace(/Pixel(?=-)/, '').replace(/Strong$/, '')}.ttf`;
}

/**
 * True when a layout font name means a pixel font (`<Family>Pixel-<Cut>`, no file extension).
 *
 * @param name - font name of a layout element
 */
export function isPixelFontName(name: string): boolean {
    return /^[A-Za-z0-9]+Pixel-[A-Za-z0-9]+$/.test(name);
}

/**
 * Advance of a character in a pixel font size: space and ideographic space use the space glyph, a character without
 * glyph advances by 0.
 *
 * @param strike - pixel font size
 * @param code - code point
 */
export function pixelAdvance(strike: PixelStrike, code: number): number {
    const glyph = strike.glyphs.get(code === 0x3000 ? 0x20 : code);
    return glyph ? glyph.advance : 0;
}

/**
 * Wraps a pixel font into `FontMetrics` (for width, wrapping and checks of the compiler) and `RenderFont` (for
 * drawing). Text width, bearing and size choice go through `metrics.pixel`.
 *
 * @param font - parsed pixel font
 */
export function pixelRenderFont(font: PixelFont): RenderFont {
    const pixel: PixelMetrics = {
        strike: size => pixelStrike(font, size),
        minSize: font.strikes[0]?.size ?? 0,
        fallback: pixelFallbackName(font.name),
    };
    const metrics: FontMetrics = {
        unitsPerEm: 1,
        ascender: 1,
        glyphIndex: code => code,
        advance: () => 0,
        leftSideBearing: () => 0,
        pixel,
    };
    const empty: GlyphOutline = { contours: [] };
    return { name: font.name, metrics, outline: () => empty, pixelFont: font };
}

/**
 * Keeps only the given sizes of an uncompressed pixel font (for the editor, which loads only the sizes a layout uses).
 * The header hash is left as zeros because the result is not a shipped file.
 *
 * @param data - uncompressed pixel font
 * @param sizes - sizes in pixels to keep
 */
export function subsetPixelFontData(data: Uint8Array, sizes: number[]): Uint8Array {
    const font = parsePixelFont(data);
    const keep = font.strikes.filter(strike => sizes.includes(strike.size));
    const name = new TextEncoder().encode(font.name);
    const parts: number[] = [...MAGIC, 1, ...new Array<number>(32).fill(0), name.length, ...name, keep.length];
    const chunks: Uint8Array[] = [];
    for (const strike of keep) {
        const head = new Uint8Array(9 + strike.glyphs.size * 7);
        const view = new DataView(head.buffer);
        head[0] = strike.size;
        head[1] = strike.ascent;
        head[2] = strike.descent;
        view.setUint16(3, strike.glyphs.size, true);
        view.setUint32(5, strike.data.length, true);
        let pos = 9;
        for (const [code, glyph] of [...strike.glyphs].sort((a, b) => a[0] - b[0])) {
            view.setUint16(pos, code, true);
            head[pos + 2] = glyph.width;
            head[pos + 3] = glyph.height;
            view.setInt8(pos + 4, glyph.left);
            view.setInt8(pos + 5, glyph.top);
            head[pos + 6] = glyph.advance;
            pos += 7;
        }
        chunks.push(head, strike.data);
    }
    const total = parts.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Uint8Array(total);
    out.set(parts, 0);
    let at = parts.length;
    for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
    }
    return out;
}

/**
 * Text sizes per pixel font used by layout elements (text, value, chart labels, also inside groups), sorted.
 *
 * @param elements - layout elements
 */
export function pixelFontSizes(elements: LayoutElement[]): Record<string, number[]> {
    const found: Record<string, Set<number>> = {};
    const add = (font: string, size: number): void => {
        if (isPixelFontName(font) && Number.isFinite(size)) {
            (found[font] ??= new Set()).add(size);
        }
    };
    const walk = (list: LayoutElement[]): void => {
        for (const element of list) {
            if (element.type === 'group') {
                walk(element.elements);
            } else if (element.type === 'text' || element.type === 'value') {
                add(element.font, element.size);
            } else if (element.type === 'chart' && element.labels) {
                add(element.labels.font, element.labels.size);
            }
        }
    };
    walk(elements);
    return Object.fromEntries(Object.entries(found).map(([font, sizes]) => [font, [...sizes].sort((a, b) => a - b)]));
}

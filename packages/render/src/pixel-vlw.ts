import type { PixelFont, PixelStrike } from './pixel-font';
import { pixelStrike } from './pixel-font';
import type { RenderFont } from './font';
import { parseVlw, vlwRenderFont } from './vlw';

/** Largest pixel font size that goes the JSON way as a VLW file (the AP holds every font file of a draw unpacked). */
export const PIXEL_VLW_MAX_SIZE = 40;

/** Largest sum of unpacked pixel VLW files one layout may use on the JSON way. */
export const PIXEL_VLW_MAX_BYTES = 1024 * 1024;

/**
 * Short cut code and file version of each pixel font for the VLW file names. The version goes up whenever the content
 * of a generated file changes, so that a new file never meets an older one of the same name on an AP.
 */
export const PIXEL_VLW_CUTS: Readonly<Record<string, { code: string; version: string }>> = {
    'BarlowPixel-SemiBold': { code: 'SB', version: '1' },
    'BarlowPixel-Regular': { code: 'R', version: '1' },
    'BarlowPixel-SemiBoldStrong': { code: 'SBS', version: '1' },
};

const FILE_NAME = /^BarlowPx([1-9a-z])-(SB|R|SBS)-([1-9][0-9])\.vlw\.gz$/;

/**
 * Name of the VLW file of a pixel font size as used in the JSON template (no extension), e.g. `BarlowPx1-SB-16`;
 * undefined for fonts without a cut code or sizes above `PIXEL_VLW_MAX_SIZE`.
 *
 * @param font - pixel font name, e.g. `BarlowPixel-SemiBold`
 * @param size - size of the pixel font in pixels (a size it has)
 */
export function pixelVlwName(font: string, size: number): string | undefined {
    const cut = PIXEL_VLW_CUTS[font];
    if (!cut || !Number.isInteger(size) || size < 10 || size > PIXEL_VLW_MAX_SIZE) {
        return undefined;
    }
    return `BarlowPx${cut.version}-${cut.code}-${size}`;
}

/**
 * File name of the packed VLW file on the AP (`/fonts/<name>`), e.g. `BarlowPx1-SB-16.vlw.gz`.
 *
 * @param font - pixel font name
 * @param size - size in pixels
 */
export function pixelVlwFileName(font: string, size: number): string | undefined {
    const name = pixelVlwName(font, size);
    return name ? `${name}.vlw.gz` : undefined;
}

/** Parts of a pixel VLW file name. */
export interface PixelVlwFileInfo {
    font: string;
    size: number;
    version: string;
    /** The version is the one this adapter builds. */
    current: boolean;
}

/**
 * Splits a file name like `BarlowPx1-SB-16.vlw.gz` into pixel font, size and version; undefined for other names.
 *
 * @param fileName - file name without folder
 */
export function parsePixelVlwFileName(fileName: string): PixelVlwFileInfo | undefined {
    const match = FILE_NAME.exec(fileName);
    if (!match) {
        return undefined;
    }
    const font = Object.keys(PIXEL_VLW_CUTS).find(name => PIXEL_VLW_CUTS[name].code === match[2]);
    const size = Number(match[3]);
    if (!font || size > PIXEL_VLW_MAX_SIZE) {
        return undefined;
    }
    return { font, size, version: match[1], current: PIXEL_VLW_CUTS[font].version === match[1] };
}

/**
 * Builds the VLW file of one pixel font size (TFT_eSPI format, big endian): alpha only 0 or 255, every glyph widened
 * with empty columns to the left up to the pen and to the right up to its advance (so the AP's `textWidth` equals the
 * sum of the advances unless a glyph overhangs), empty glyphs with width = advance and height 0, header
 * `ascent = ceil(7 * space / 2)` and `descent = 0` with every `dY` moved by the same amount, so that the AP's space
 * `(ascent + descent) * 2 / 7` equals the space of the pixel font and every glyph keeps its place. Glyphs above U+0020
 * up to U+FFFF, sorted by code point. The result is the same on every host.
 *
 * @param strike - one size of a pixel font
 */
export function buildPixelVlw(strike: PixelStrike): Uint8Array {
    const space = strike.glyphs.get(0x20)?.advance ?? Math.max(1, Math.round(strike.size / 5));
    const ascent = Math.ceil((7 * space) / 2);
    const shift = ascent - strike.ascent;
    const codes = [...strike.glyphs.keys()].filter(code => code > 0x20 && code <= 0xffff).sort((a, b) => a - b);
    const records: number[][] = [];
    const bitmaps: Uint8Array[] = [];
    let bitmapBytes = 0;
    for (const code of codes) {
        const glyph = strike.glyphs.get(code)!;
        const filled = glyph.height > 0 && glyph.width > 0;
        const low = filled ? Math.min(glyph.left, 0) : 0;
        const high = filled ? Math.max(glyph.left + glyph.width, glyph.advance) : glyph.advance;
        const width = high - low;
        const height = filled ? glyph.height : 0;
        const bitmap = new Uint8Array(width * height);
        const stride = Math.ceil(glyph.width / 8);
        for (let row = 0; row < height; row++) {
            const base = glyph.offset + row * stride;
            for (let col = 0; col < glyph.width; col++) {
                if (strike.data[base + (col >> 3)] & (0x80 >> (col & 7))) {
                    bitmap[row * width + col + glyph.left - low] = 255;
                }
            }
        }
        records.push([code, height, width, glyph.advance, (filled ? glyph.top : 0) + shift, low, 0]);
        bitmaps.push(bitmap);
        bitmapBytes += bitmap.length;
    }
    const out = new Uint8Array(24 + records.length * 28 + bitmapBytes);
    const view = new DataView(out.buffer);
    [records.length, 11, strike.size, 0, ascent, 0].forEach((value, index) => view.setInt32(index * 4, value));
    records.forEach((record, index) =>
        record.forEach((value, field) => view.setInt32(24 + index * 28 + field * 4, value)),
    );
    let at = 24 + records.length * 28;
    for (const bitmap of bitmaps) {
        out.set(bitmap, at);
        at += bitmap.length;
    }
    return out;
}

const vlwFonts = new WeakMap<PixelStrike, RenderFont>();

/**
 * Render font of the VLW file of a pixel font size (built once per size and kept), named like the file in the JSON
 * template plus `.vlw`; undefined when the font has no VLW name or no such size.
 *
 * @param font - parsed pixel font
 * @param size - size of the pixel font in pixels
 */
export function pixelVlwRenderFont(font: PixelFont, size: number): RenderFont | undefined {
    const name = pixelVlwName(font.name, size);
    const strike = pixelStrike(font, size);
    if (!name || !strike || strike.size !== size) {
        return undefined;
    }
    let result = vlwFonts.get(strike);
    if (!result) {
        result = vlwRenderFont(`${name}.vlw`, parseVlw(buildPixelVlw(strike)));
        vlwFonts.set(strike, result);
    }
    return result;
}

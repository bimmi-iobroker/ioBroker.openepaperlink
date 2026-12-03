import type { GlyphOutline, RenderFont } from './font';
import type { FontMetrics } from './ttf';
import type { Painter } from './shapes';

/** One glyph of a VLW (smooth) font: metrics and the alpha bitmap row by row. */
export interface VlwGlyph {
    code: number;
    height: number;
    width: number;
    advance: number;
    dY: number;
    dX: number;
    bitmap: Uint8Array;
}

/** A VLW font as TFT_eSPI 2.5.43 loads it. */
export interface VlwFont {
    ascent: number;
    descent: number;
    /** Lowest glyph bottom below the base line, as TFT_eSPI measures it; with `ascent` the line advance. */
    maxDescent: number;
    /** `(ascent + descent) * 2 / 7`, integer. */
    spaceWidth: number;
    glyphs: Map<number, VlwGlyph>;
    /** Every glyph pixel is either 0 or 255: the AP draws it without mixing colours. */
    oneBit: boolean;
    /** Size of the unpacked file in bytes (what the AP holds in memory while drawing a `.vlw.gz`). */
    bytes?: number;
}

/** Result of checking VLW bytes, e.g. an own one-bit file before it goes to an AP. */
export interface VlwCheck {
    ok: boolean;
    glyphs: number;
    ascent: number;
    descent: number;
    oneBit: boolean;
    /** Code points of glyphs with alpha values other than 0 and 255. */
    partialGlyphs: number[];
    /** Code points stored more than once; like TFT_eSPI the first glyph counts, the file stays usable. */
    duplicateCodes: number[];
    problems: string[];
}

const HEADER = 24;
const RECORD = 28;

/**
 * Tells whether a font name is a VLW font (`.vlw`).
 *
 * @param name - font name as used in layouts
 */
export function isVlwFontName(name: string): boolean {
    return name.toLowerCase().endsWith('.vlw');
}

/**
 * Checks VLW bytes: header, glyph table and bitmaps complete, codes stored twice (reported, the first one counts), and
 * whether all glyph pixels are 0 or 255. Compressed files (`.vlw.gz`) have to be unpacked first.
 *
 * @param data - VLW file content
 */
export function checkVlw(data: Uint8Array): VlwCheck {
    const problems: string[] = [];
    const result: VlwCheck = {
        ok: false,
        glyphs: 0,
        ascent: 0,
        descent: 0,
        oneBit: false,
        partialGlyphs: [],
        duplicateCodes: [],
        problems,
    };
    if (data.length < HEADER) {
        problems.push('shorter than the 24 byte header');
        return result;
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const count = view.getInt32(0);
    result.ascent = view.getInt32(16) & 0xffff;
    result.descent = view.getInt32(20) & 0xffff;
    if (count <= 0 || count > 0xffff || HEADER + count * RECORD > data.length) {
        problems.push(`glyph count ${count} does not fit the file`);
        return result;
    }
    result.glyphs = count;
    let bitmap = HEADER + count * RECORD;
    const seen = new Set<number>();
    let oneBit = true;
    for (let i = 0; i < count; i++) {
        const record = HEADER + i * RECORD;
        const code = view.getInt32(record) & 0xffff;
        const size = (view.getInt32(record + 4) & 0xff) * (view.getInt32(record + 8) & 0xff);
        if (seen.has(code) && !result.duplicateCodes.includes(code)) {
            result.duplicateCodes.push(code);
        }
        seen.add(code);
        if (bitmap + size > data.length) {
            problems.push(`bitmap of glyph ${i} ends after the file`);
            return result;
        }
        let partial = false;
        for (let p = bitmap; p < bitmap + size; p++) {
            if (data[p] !== 0 && data[p] !== 255) {
                partial = true;
                break;
            }
        }
        if (partial) {
            oneBit = false;
            result.partialGlyphs.push(code);
        }
        bitmap += size;
    }
    result.oneBit = oneBit;
    result.ok = problems.length === 0;
    return result;
}

/**
 * Reads a VLW font like TFT_eSPI 2.5.43 (`loadFont`): header with ascent and descent, per glyph code (16 bit), height,
 * width and advance (8 bit), `dY` (16 bit) and `dX` (8 bit, signed), then the alpha bitmaps in glyph order.
 *
 * @param data - VLW file content (unpacked)
 * @throws {Error} when the file is incomplete
 */
export function parseVlw(data: Uint8Array): VlwFont {
    const check = checkVlw(data);
    if (!check.ok) {
        throw new Error(`not a usable VLW font: ${check.problems.join('; ')}`);
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const glyphs = new Map<number, VlwGlyph>();
    let bitmap = HEADER + check.glyphs * RECORD;
    let maxDescent = check.descent;
    for (let i = 0; i < check.glyphs; i++) {
        const record = HEADER + i * RECORD;
        const code = view.getInt32(record) & 0xffff;
        const height = view.getInt32(record + 4) & 0xff;
        const width = view.getInt32(record + 8) & 0xff;
        const glyph: VlwGlyph = {
            code,
            height,
            width,
            advance: view.getInt32(record + 12) & 0xff,
            dY: (view.getInt32(record + 16) << 16) >> 16,
            dX: (view.getInt32(record + 20) << 24) >> 24,
            bitmap: data.subarray(bitmap, bitmap + width * height),
        };
        if (!glyphs.has(code)) {
            glyphs.set(code, glyph);
        }
        const printable = (code > 0x20 && code < 0xa0 && code !== 0x7f) || code > 0xff;
        if (printable && height - glyph.dY > maxDescent) {
            maxDescent = height - glyph.dY;
        }
        bitmap += width * height;
    }
    return {
        ascent: check.ascent,
        descent: check.descent,
        maxDescent,
        spaceWidth: Math.trunc(((check.ascent + check.descent) * 2) / 7),
        glyphs,
        oneBit: check.oneBit,
        bytes: data.length,
    };
}

/**
 * Width of a text as TFT_eSPI computes it for alignment (`textWidth`): space `spaceWidth`, a missing character
 * `spaceWidth + 1`, a first glyph with negative `dX` adds `-dX`, every glyph its advance except the last one, which
 * counts `dX + width`.
 *
 * @param font - VLW font
 * @param text - text
 */
export function vlwTextWidth(font: VlwFont, text: string): number {
    const chars = [...text];
    let width = 0;
    chars.forEach((char, index) => {
        const code = char.codePointAt(0)!;
        if (code === 0x20) {
            width += font.spaceWidth;
            return;
        }
        const glyph = font.glyphs.get(code);
        if (!glyph) {
            width += font.spaceWidth + 1;
            return;
        }
        if (width === 0 && glyph.dX < 0) {
            width -= glyph.dX;
        }
        width += index < chars.length - 1 ? glyph.advance : glyph.dX + glyph.width;
    });
    return (width << 16) >> 16;
}

/**
 * Characters of a text the VLW font has no glyph for (the AP draws a box instead); space is never missing.
 *
 * @param font - VLW font
 * @param text - text
 */
export function vlwMissingChars(font: VlwFont, text: string): string[] {
    const missing: string[] = [];
    for (const char of text) {
        const code = char.codePointAt(0)!;
        if (code !== 0x20 && code !== 0x0a && !font.glyphs.has(code) && !missing.includes(char)) {
            missing.push(char);
        }
    }
    return missing;
}

/**
 * Draws a text with a VLW font like TFT_eSPI 2.5.43 (`drawString` with datum TL, TC or TR, no wrap): start moved
 * left by the width (`vlwTextWidth`, halved and cut for centre), glyph top at `y + ascent - dY` and left at
 * `x + dX`, a glyph drawn while the cursor is exactly 0 first moves the cursor by `-dX`, a missing character as a
 * box `spaceWidth` x `ascent`. Alpha 255 sets the colour; other alpha values (anti-aliased fonts) are set from 128 on,
 * the AP mixes and dithers them.
 *
 * @param painter - target with colour already set
 * @param font - VLW font
 * @param x - x as given in the element
 * @param y - top line
 * @param text - text
 * @param align - 0 left, 1 centre, 2 right
 */
export function drawVlwText(painter: Painter, font: VlwFont, x: number, y: number, text: string, align: number): void {
    const width = vlwTextWidth(font, text) & 0xffff;
    let cursorX = align === 1 ? x - Math.trunc(width / 2) : align === 2 ? x - width : x;
    let cursorY = y;
    for (const char of text) {
        const code = char.codePointAt(0)!;
        if (code === 0x20) {
            cursorX += font.spaceWidth;
            continue;
        }
        if (code === 0x0a) {
            cursorX = 0;
            cursorY += font.ascent + font.maxDescent;
            continue;
        }
        const glyph = font.glyphs.get(code);
        if (!glyph) {
            const top = cursorY;
            for (let i = 0; i < font.spaceWidth; i++) {
                painter.pixel(cursorX + i, top);
                painter.pixel(cursorX + i, top + font.ascent - 1);
            }
            for (let j = 0; j < font.ascent; j++) {
                painter.pixel(cursorX, top + j);
                painter.pixel(cursorX + font.spaceWidth - 1, top + j);
            }
            cursorX += font.spaceWidth + 1;
            continue;
        }
        if (cursorX === 0) {
            cursorX -= glyph.dX;
        }
        const top = (cursorY + font.ascent - glyph.dY) | 0;
        const left = (cursorX + glyph.dX) | 0;
        for (let row = 0; row < glyph.height; row++) {
            for (let col = 0; col < glyph.width; col++) {
                if (glyph.bitmap[row * glyph.width + col] >= 128) {
                    painter.pixel(left + col, top + row);
                }
            }
        }
        cursorX += glyph.advance;
    }
}

/**
 * Render font for a VLW font: metrics with the `vlw` field (width by `vlwTextWidth`), no outlines.
 *
 * @param name - font name as used in layouts, e.g. `calibrib16.vlw`
 * @param font - parsed VLW font
 */
export function vlwRenderFont(name: string, font: VlwFont): RenderFont {
    const metrics: FontMetrics = {
        unitsPerEm: 1,
        ascender: font.ascent,
        glyphIndex: code => code,
        advance: () => 0,
        leftSideBearing: () => 0,
        vlw: font,
    };
    const empty: GlyphOutline = { contours: [] };
    return { name, metrics, outline: () => empty, vlwFont: font };
}

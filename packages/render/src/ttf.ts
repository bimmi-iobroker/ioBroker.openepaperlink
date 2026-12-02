import { pixelAdvance, type PixelMetrics } from './pixel-font';

export interface FontMetrics {
    unitsPerEm: number;
    ascender: number;
    glyphIndex(codePoint: number): number;
    advance(glyph: number): number;
    leftSideBearing(glyph: number): number;
    /**
     * Composite glyphs the AP firmware cannot read: a component that is itself composite, or a component with a scale
     * (`readCompoundGlyph` reads every component as a simple glyph and skips no scale values). Drawing such a glyph
     * at the AP corrupts its memory and restarts it (measured 01.12.2026).
     */
    unsafeComposites?: number;
    /** Set for a pixel font: width, bearing and size choice come from its sizes instead of the fields above. */
    pixel?: PixelMetrics;
}

/**
 * Minimal TrueType reader with the same rules as the AP firmware: `hhea.ascent` as top line, advance widths
 * read from `hmtx` at `glyph * 4` regardless of `numberOfHMetrics`, character map (3,1) format 4 only.
 *
 * @param data - TrueType file
 */
export function readFontMetrics(data: Uint8Array): FontMetrics {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const tables = new Map<string, { offset: number; length: number }>();
    const numTables = view.getUint16(4);
    for (let i = 0; i < numTables; i++) {
        const record = 12 + i * 16;
        const tag = String.fromCharCode(data[record], data[record + 1], data[record + 2], data[record + 3]);
        tables.set(tag, { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) });
    }
    const head = tables.get('head');
    const hmtx = tables.get('hmtx');
    const cmap = tables.get('cmap');
    if (!head || !hmtx || !cmap) {
        throw new Error('not a usable TrueType font (head, hmtx or cmap missing)');
    }
    const unitsPerEm = view.getUint16(head.offset + 18);
    const hhea = tables.get('hhea');
    const ascender = hhea ? view.getInt16(hhea.offset + 4) : view.getInt16(head.offset + 42);
    const lookup = readCmap4(view, cmap.offset);
    const read16 = (pos: number, signed: boolean): number =>
        pos + 2 <= data.byteLength ? (signed ? view.getInt16(pos) : view.getUint16(pos)) : 0;
    return {
        unitsPerEm,
        ascender,
        glyphIndex: lookup,
        advance: glyph => read16(hmtx.offset + glyph * 4, false),
        leftSideBearing: glyph => read16(hmtx.offset + glyph * 4 + 2, true),
        unsafeComposites: countUnsafeComposites(view, tables, head.offset),
    };
}

const ARG_WORDS = 0x0001;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_XY_SCALE = 0x0040;
const HAS_2X2 = 0x0080;

function countUnsafeComposites(
    view: DataView,
    tables: Map<string, { offset: number; length: number }>,
    headOffset: number,
): number {
    const loca = tables.get('loca');
    const glyf = tables.get('glyf');
    const maxp = tables.get('maxp');
    if (!loca || !glyf || !maxp) {
        return 0;
    }
    const longOffsets = view.getInt16(headOffset + 50) === 1;
    const numGlyphs = view.getUint16(maxp.offset + 4);
    const glyphStart = (index: number): number | undefined => {
        if (index < 0 || index >= numGlyphs) {
            return undefined;
        }
        const at = longOffsets ? view.getUint32(loca.offset + index * 4) : view.getUint16(loca.offset + index * 2) * 2;
        const next = longOffsets
            ? view.getUint32(loca.offset + (index + 1) * 4)
            : view.getUint16(loca.offset + (index + 1) * 2) * 2;
        return next > at ? glyf.offset + at : undefined;
    };
    let unsafe = 0;
    for (let index = 0; index < numGlyphs; index++) {
        const start = glyphStart(index);
        if (start === undefined || view.getInt16(start) >= 0) {
            continue;
        }
        let pos = start + 10;
        let bad = false;
        let flags: number;
        do {
            flags = view.getUint16(pos);
            const component = view.getUint16(pos + 2);
            pos += 4 + (flags & ARG_WORDS ? 4 : 2);
            if (flags & HAS_SCALE) {
                pos += 2;
                bad = true;
            } else if (flags & HAS_XY_SCALE) {
                pos += 4;
                bad = true;
            } else if (flags & HAS_2X2) {
                pos += 8;
                bad = true;
            }
            const componentStart = glyphStart(component);
            if (componentStart !== undefined && view.getInt16(componentStart) < 0) {
                bad = true;
            }
        } while (flags & MORE_COMPONENTS && pos + 4 <= glyf.offset + glyf.length);
        if (bad) {
            unsafe++;
        }
    }
    return unsafe;
}

function readCmap4(view: DataView, cmapOffset: number): (codePoint: number) => number {
    const count = view.getUint16(cmapOffset + 2);
    let subtable = -1;
    for (let i = 0; i < count; i++) {
        const record = cmapOffset + 4 + i * 8;
        if (view.getUint16(record) === 3 && view.getUint16(record + 2) === 1) {
            const offset = cmapOffset + view.getUint32(record + 4);
            if (view.getUint16(offset) === 4) {
                subtable = offset;
                break;
            }
        }
    }
    if (subtable < 0) {
        throw new Error('font has no character map (3,1) in format 4');
    }
    const segX2 = view.getUint16(subtable + 6);
    const endCodes = subtable + 14;
    const startCodes = endCodes + segX2 + 2;
    const idDeltas = startCodes + segX2;
    const idRangeOffsets = idDeltas + segX2;
    return (codePoint: number): number => {
        if (codePoint > 0xffff) {
            return 1;
        }
        for (let i = 0; i < segX2; i += 2) {
            if (codePoint > view.getUint16(endCodes + i)) {
                continue;
            }
            const start = view.getUint16(startCodes + i);
            if (codePoint < start) {
                continue;
            }
            const delta = view.getInt16(idDeltas + i);
            const rangeOffset = view.getUint16(idRangeOffsets + i);
            if (rangeOffset === 0) {
                return (codePoint + delta) & 0xffff;
            }
            return view.getUint16(idRangeOffsets + i + rangeOffset + (codePoint - start) * 2);
        }
        return 0;
    };
}

/**
 * Width of a text in pixels as the AP computes it: space and ideographic space are size/4, every other character
 * advances by `floor(advanceWidth * size / unitsPerEm)`, no kerning. For a pixel font the sum of the advances of the
 * picked size (space: the space glyph).
 *
 * @param font - font metrics
 * @param text - text
 * @param size - font size in pixels
 */
export function textWidth(font: FontMetrics, text: string, size: number): number {
    const strike = font.pixel?.strike(size);
    if (strike) {
        let sum = 0;
        for (const char of text) {
            sum += pixelAdvance(strike, char.codePointAt(0)!);
        }
        return sum;
    }
    let width = 0;
    for (const char of text) {
        const code = char.codePointAt(0)!;
        if (code === 0x20 || code === 0x3000) {
            width += Math.floor(size / 4);
            continue;
        }
        width += Math.floor((font.advance(font.glyphIndex(code)) * size) / font.unitsPerEm);
    }
    return width;
}

/**
 * Left side bearing in pixels of the first visible character (negative values are cut off by the AP).
 *
 * @param font - font metrics
 * @param text - text
 * @param size - font size in pixels
 */
export function firstBearing(font: FontMetrics, text: string, size: number): number {
    const strike = font.pixel?.strike(size);
    for (const char of text) {
        const code = char.codePointAt(0)!;
        if (code === 0x20 || code === 0x3000) {
            return 0;
        }
        if (strike) {
            const glyph = strike.glyphs.get(code);
            return glyph && glyph.height > 0 ? glyph.left : 0;
        }
        return Math.trunc((font.leftSideBearing(font.glyphIndex(code)) * size) / font.unitsPerEm);
    }
    return 0;
}

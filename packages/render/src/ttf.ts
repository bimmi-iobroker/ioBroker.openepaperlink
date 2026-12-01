export interface FontMetrics {
    unitsPerEm: number;
    ascender: number;
    glyphIndex(codePoint: number): number;
    advance(glyph: number): number;
    leftSideBearing(glyph: number): number;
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
    };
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
 * advances by `floor(advanceWidth * size / unitsPerEm)`, no kerning.
 *
 * @param font - font metrics
 * @param text - text
 * @param size - font size in pixels
 */
export function textWidth(font: FontMetrics, text: string, size: number): number {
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
    for (const char of text) {
        const code = char.codePointAt(0)!;
        if (code === 0x20 || code === 0x3000) {
            return 0;
        }
        return Math.trunc((font.leftSideBearing(font.glyphIndex(code)) * size) / font.unitsPerEm);
    }
    return 0;
}

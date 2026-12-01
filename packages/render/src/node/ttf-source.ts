/** One glyph of a TrueType source font: horizontal metrics and the raw `glyf` record. */
export interface SourceGlyph {
    index: number;
    advance: number;
    lsb: number;
    glyf: Uint8Array;
}

/** Read access to a TrueType font as source for a subset. */
export interface TrueTypeSource {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    lineGap: number;
    numGlyphs: number;
    glyphIndex(codePoint: number): number;
    glyph(index: number): SourceGlyph;
}

interface TableRecord {
    offset: number;
    length: number;
}

/**
 * Reads a TrueType font (`glyf` outlines) as source for a subset: `head`, `hhea`, `maxp`, `hmtx`, `loca`, `glyf` and
 * the character map, preferring format 12 (full Unicode, e.g. Material Design Icons above U+FFFF) over format 4.
 *
 * @param data - TrueType file
 */
export function readTrueTypeSource(data: Uint8Array): TrueTypeSource {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const tables = new Map<string, TableRecord>();
    const numTables = view.getUint16(4);
    for (let i = 0; i < numTables; i++) {
        const record = 12 + i * 16;
        const tag = String.fromCharCode(data[record], data[record + 1], data[record + 2], data[record + 3]);
        tables.set(tag, { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) });
    }
    const required = (tag: string): TableRecord => {
        const table = tables.get(tag);
        if (!table) {
            throw new Error(`source font has no ${tag} table`);
        }
        return table;
    };
    const head = required('head');
    const hhea = required('hhea');
    const maxp = required('maxp');
    const hmtx = required('hmtx');
    const loca = required('loca');
    const glyf = required('glyf');
    const cmap = required('cmap');
    const unitsPerEm = view.getUint16(head.offset + 18);
    const longLoca = view.getInt16(head.offset + 50) === 1;
    const numGlyphs = view.getUint16(maxp.offset + 4);
    const numberOfHMetrics = view.getUint16(hhea.offset + 34);
    const glyphOffset = (index: number): number =>
        longLoca ? view.getUint32(loca.offset + index * 4) : view.getUint16(loca.offset + index * 2) * 2;
    const lookup = readBestCmap(view, cmap.offset);
    return {
        unitsPerEm,
        ascender: view.getInt16(hhea.offset + 4),
        descender: view.getInt16(hhea.offset + 6),
        lineGap: view.getInt16(hhea.offset + 8),
        numGlyphs,
        glyphIndex: lookup,
        glyph: (index: number): SourceGlyph => {
            if (!Number.isInteger(index) || index < 0 || index >= numGlyphs) {
                throw new Error(`glyph ${index} out of range`);
            }
            const metric = Math.min(index, numberOfHMetrics - 1);
            const advance = view.getUint16(hmtx.offset + metric * 4);
            const lsb =
                index < numberOfHMetrics
                    ? view.getInt16(hmtx.offset + index * 4 + 2)
                    : view.getInt16(hmtx.offset + numberOfHMetrics * 4 + (index - numberOfHMetrics) * 2);
            const start = glyf.offset + glyphOffset(index);
            const end = glyf.offset + glyphOffset(index + 1);
            return { index, advance, lsb, glyf: data.slice(start, end) };
        },
    };
}

function readBestCmap(view: DataView, cmapOffset: number): (codePoint: number) => number {
    const count = view.getUint16(cmapOffset + 2);
    const subtables: { platform: number; encoding: number; offset: number; format: number }[] = [];
    for (let i = 0; i < count; i++) {
        const record = cmapOffset + 4 + i * 8;
        const offset = cmapOffset + view.getUint32(record + 4);
        subtables.push({
            platform: view.getUint16(record),
            encoding: view.getUint16(record + 2),
            offset,
            format: view.getUint16(offset),
        });
    }
    const full = subtables.find(
        table => table.format === 12 && (table.platform === 3 ? table.encoding === 10 : table.platform === 0),
    );
    if (full) {
        return readFormat12(view, full.offset);
    }
    const basic = subtables.find(
        table => table.format === 4 && (table.platform === 3 ? table.encoding === 1 : table.platform === 0),
    );
    if (basic) {
        return readFormat4(view, basic.offset);
    }
    throw new Error('source font has no Unicode character map in format 12 or 4');
}

function readFormat12(view: DataView, offset: number): (codePoint: number) => number {
    const groups = view.getUint32(offset + 12);
    return (codePoint: number): number => {
        let low = 0;
        let high = groups - 1;
        while (low <= high) {
            const middle = (low + high) >> 1;
            const group = offset + 16 + middle * 12;
            const start = view.getUint32(group);
            const end = view.getUint32(group + 4);
            if (codePoint < start) {
                high = middle - 1;
            } else if (codePoint > end) {
                low = middle + 1;
            } else {
                return view.getUint32(group + 8) + (codePoint - start);
            }
        }
        return 0;
    };
}

function readFormat4(view: DataView, offset: number): (codePoint: number) => number {
    const segX2 = view.getUint16(offset + 6);
    const endCodes = offset + 14;
    const startCodes = endCodes + segX2 + 2;
    const idDeltas = startCodes + segX2;
    const idRangeOffsets = idDeltas + segX2;
    return (codePoint: number): number => {
        if (codePoint > 0xffff) {
            return 0;
        }
        for (let i = 0; i < segX2; i += 2) {
            if (codePoint > view.getUint16(endCodes + i)) {
                continue;
            }
            const start = view.getUint16(startCodes + i);
            if (codePoint < start) {
                return 0;
            }
            const delta = view.getInt16(idDeltas + i);
            const rangeOffset = view.getUint16(idRangeOffsets + i);
            if (rangeOffset === 0) {
                return (codePoint + delta) & 0xffff;
            }
            const glyph = view.getUint16(idRangeOffsets + i + rangeOffset + (codePoint - start) * 2);
            return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
        }
        return 0;
    };
}

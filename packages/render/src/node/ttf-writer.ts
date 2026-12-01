/** One glyph of a subset: target code point, horizontal metrics and the raw `glyf` record of a simple glyph. */
export interface SubsetGlyph {
    code: number;
    advance: number;
    lsb: number;
    glyf: Uint8Array;
}

/** Input of `buildSubsetFont`. */
export interface SubsetFontOptions {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    lineGap?: number;
    familyName: string;
    version?: string;
    copyright?: string;
    license?: string;
    licenseUrl?: string;
    timestamp?: Date;
    glyphs: SubsetGlyph[];
}

const DEFAULT_TIMESTAMP = new Date(Date.UTC(2026, 11, 1));
const SECONDS_1904_TO_1970 = 2_082_844_800;
const CHECKSUM_MAGIC = 0xb1b0afba;

interface GlyphInfo {
    contours: number;
    points: number;
    instructions: number;
    xMin: number;
    yMin: number;
    xMax: number;
    yMax: number;
}

/**
 * Builds a TrueType font from simple glyphs with the rules of the OpenEPaperLink access point: character map
 * (3,1) format 4 only, `numberOfHMetrics` = `numGlyphs`, `glyf`/`loca` outlines, `maxp` 1.0, `post` 3.0. Glyph 0 is
 * an empty `.notdef`, the given glyphs follow in their order. The output only depends on the input (fixed
 * timestamps), so building twice gives the same bytes.
 *
 * @param options - metrics, names and glyphs
 */
export function buildSubsetFont(options: SubsetFontOptions): Buffer {
    const notdef: SubsetGlyph = {
        code: -1,
        advance: Math.round(options.unitsPerEm / 2),
        lsb: 0,
        glyf: new Uint8Array(),
    };
    validateCodes(options.glyphs);
    const glyphs = [notdef, ...options.glyphs];
    const infos = glyphs.map((glyph, index) => glyphInfo(glyph.glyf, index));
    const glyfParts: Buffer[] = [];
    const offsets: number[] = [];
    let position = 0;
    for (const glyph of glyphs) {
        offsets.push(position);
        const padded = pad(Buffer.from(glyph.glyf));
        glyfParts.push(padded);
        position += padded.length;
    }
    offsets.push(position);
    const outlined = infos.filter(info => info.contours > 0);
    const bounds = {
        xMin: Math.min(0, ...outlined.map(info => info.xMin)),
        yMin: Math.min(0, ...outlined.map(info => info.yMin)),
        xMax: Math.max(0, ...outlined.map(info => info.xMax)),
        yMax: Math.max(0, ...outlined.map(info => info.yMax)),
    };
    const tables: [string, Buffer][] = [
        ['OS/2', buildOs2(options, glyphs, bounds)],
        ['cmap', buildCmap(options.glyphs)],
        ['glyf', Buffer.concat(glyfParts)],
        ['head', buildHead(options, bounds)],
        ['hhea', buildHhea(options, glyphs, infos)],
        ['hmtx', buildHmtx(glyphs)],
        ['loca', buildLoca(offsets)],
        ['maxp', buildMaxp(glyphs.length, infos)],
        ['name', buildName(options)],
        ['post', buildPost(options.unitsPerEm)],
    ];
    return assemble(tables);
}

function validateCodes(glyphs: SubsetGlyph[]): void {
    const seen = new Set<number>();
    for (const glyph of glyphs) {
        if (!Number.isInteger(glyph.code) || glyph.code < 0 || glyph.code >= 0xffff) {
            throw new Error(`code point ${glyph.code.toString(16)} not below U+FFFF (character map format 4)`);
        }
        if (seen.has(glyph.code)) {
            throw new Error(`code point ${glyph.code.toString(16)} used twice`);
        }
        seen.add(glyph.code);
    }
}

function glyphInfo(glyf: Uint8Array, index: number): GlyphInfo {
    if (glyf.length === 0) {
        return { contours: 0, points: 0, instructions: 0, xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
    }
    if (glyf.length < 10) {
        throw new Error(`glyph ${index}: glyf record too short`);
    }
    const view = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength);
    const contours = view.getInt16(0);
    if (contours < 0) {
        throw new Error(`glyph ${index}: composite glyphs are not supported`);
    }
    const points = contours > 0 ? view.getUint16(10 + (contours - 1) * 2) + 1 : 0;
    const instructions = view.getUint16(10 + contours * 2);
    return {
        contours,
        points,
        instructions,
        xMin: view.getInt16(2),
        yMin: view.getInt16(4),
        xMax: view.getInt16(6),
        yMax: view.getInt16(8),
    };
}

function pad(data: Buffer): Buffer {
    const rest = data.length % 4;
    return rest === 0 ? data : Buffer.concat([data, Buffer.alloc(4 - rest)]);
}

function checksum(data: Buffer): number {
    const padded = pad(data);
    let sum = 0;
    for (let i = 0; i < padded.length; i += 4) {
        sum = (sum + padded.readUInt32BE(i)) >>> 0;
    }
    return sum;
}

function writeLongDateTime(target: Buffer, offset: number, date: Date): void {
    const seconds = Math.floor(date.getTime() / 1000) + SECONDS_1904_TO_1970;
    target.writeUInt32BE(Math.floor(seconds / 0x1_0000_0000), offset);
    target.writeUInt32BE(seconds % 0x1_0000_0000, offset + 4);
}

function versionNumber(version: string): number {
    const [major, minor = '0'] = version.split('.');
    return ((Number(major) & 0xffff) << 16) + Math.round(Number(`0.${minor}`) * 0x10000);
}

function buildHead(options: SubsetFontOptions, bounds: Record<'xMin' | 'yMin' | 'xMax' | 'yMax', number>): Buffer {
    const table = Buffer.alloc(54);
    const timestamp = options.timestamp ?? DEFAULT_TIMESTAMP;
    table.writeUInt32BE(0x00010000, 0);
    table.writeUInt32BE(versionNumber(options.version ?? '1.000') >>> 0, 4);
    table.writeUInt32BE(0, 8);
    table.writeUInt32BE(0x5f0f3cf5, 12);
    table.writeUInt16BE(0x000b, 16);
    table.writeUInt16BE(options.unitsPerEm, 18);
    writeLongDateTime(table, 20, timestamp);
    writeLongDateTime(table, 28, timestamp);
    table.writeInt16BE(bounds.xMin, 36);
    table.writeInt16BE(bounds.yMin, 38);
    table.writeInt16BE(bounds.xMax, 40);
    table.writeInt16BE(bounds.yMax, 42);
    table.writeUInt16BE(0, 44);
    table.writeUInt16BE(8, 46);
    table.writeInt16BE(2, 48);
    table.writeInt16BE(1, 50);
    table.writeInt16BE(0, 52);
    return table;
}

function buildHhea(options: SubsetFontOptions, glyphs: SubsetGlyph[], infos: GlyphInfo[]): Buffer {
    const table = Buffer.alloc(36);
    const outlined = glyphs
        .map((glyph, index) => ({ glyph, info: infos[index] }))
        .filter(entry => entry.info.contours > 0);
    const extents = outlined.map(({ glyph, info }) => glyph.lsb + info.xMax - info.xMin);
    table.writeUInt32BE(0x00010000, 0);
    table.writeInt16BE(options.ascender, 4);
    table.writeInt16BE(options.descender, 6);
    table.writeInt16BE(options.lineGap ?? 0, 8);
    table.writeUInt16BE(Math.max(0, ...glyphs.map(glyph => glyph.advance)), 10);
    table.writeInt16BE(outlined.length ? Math.min(...outlined.map(({ glyph }) => glyph.lsb)) : 0, 12);
    table.writeInt16BE(
        outlined.length ? Math.min(...outlined.map(({ glyph }, i) => glyph.advance - extents[i])) : 0,
        14,
    );
    table.writeInt16BE(outlined.length ? Math.max(...extents) : 0, 16);
    table.writeInt16BE(1, 18);
    table.writeInt16BE(0, 20);
    table.writeInt16BE(0, 22);
    table.writeInt16BE(0, 32);
    table.writeUInt16BE(glyphs.length, 34);
    return table;
}

function buildHmtx(glyphs: SubsetGlyph[]): Buffer {
    const table = Buffer.alloc(glyphs.length * 4);
    glyphs.forEach((glyph, index) => {
        table.writeUInt16BE(glyph.advance, index * 4);
        table.writeInt16BE(glyph.lsb, index * 4 + 2);
    });
    return table;
}

function buildLoca(offsets: number[]): Buffer {
    const table = Buffer.alloc(offsets.length * 4);
    offsets.forEach((offset, index) => table.writeUInt32BE(offset, index * 4));
    return table;
}

function buildMaxp(numGlyphs: number, infos: GlyphInfo[]): Buffer {
    const table = Buffer.alloc(32);
    table.writeUInt32BE(0x00010000, 0);
    table.writeUInt16BE(numGlyphs, 4);
    table.writeUInt16BE(Math.max(0, ...infos.map(info => info.points)), 6);
    table.writeUInt16BE(Math.max(0, ...infos.map(info => info.contours)), 8);
    table.writeUInt16BE(2, 14);
    table.writeUInt16BE(Math.max(0, ...infos.map(info => info.instructions)), 26);
    return table;
}

function buildCmap(glyphs: SubsetGlyph[]): Buffer {
    const entries = glyphs
        .map((glyph, index) => ({ code: glyph.code, glyph: index + 1 }))
        .sort((a, b) => a.code - b.code);
    const segments: { start: number; end: number; delta: number }[] = [];
    for (const entry of entries) {
        const last = segments[segments.length - 1];
        const delta = (entry.glyph - entry.code) & 0xffff;
        if (last && last.end + 1 === entry.code && last.delta === delta) {
            last.end = entry.code;
        } else {
            segments.push({ start: entry.code, end: entry.code, delta });
        }
    }
    segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
    const segCount = segments.length;
    const entrySelector = Math.floor(Math.log2(segCount));
    const searchRange = 2 * 2 ** entrySelector;
    const length = 16 + segCount * 8;
    const subtable = Buffer.alloc(length);
    subtable.writeUInt16BE(4, 0);
    subtable.writeUInt16BE(length, 2);
    subtable.writeUInt16BE(0, 4);
    subtable.writeUInt16BE(segCount * 2, 6);
    subtable.writeUInt16BE(searchRange, 8);
    subtable.writeUInt16BE(entrySelector, 10);
    subtable.writeUInt16BE(segCount * 2 - searchRange, 12);
    const endCodes = 14;
    const startCodes = endCodes + segCount * 2 + 2;
    const deltas = startCodes + segCount * 2;
    segments.forEach((segment, i) => {
        subtable.writeUInt16BE(segment.end, endCodes + i * 2);
        subtable.writeUInt16BE(segment.start, startCodes + i * 2);
        subtable.writeUInt16BE(segment.delta, deltas + i * 2);
    });
    const header = Buffer.alloc(12);
    header.writeUInt16BE(0, 0);
    header.writeUInt16BE(1, 2);
    header.writeUInt16BE(3, 4);
    header.writeUInt16BE(1, 6);
    header.writeUInt32BE(12, 8);
    return Buffer.concat([header, subtable]);
}

function buildOs2(
    options: SubsetFontOptions,
    glyphs: SubsetGlyph[],
    bounds: Record<'xMin' | 'yMin' | 'xMax' | 'yMax', number>,
): Buffer {
    const table = Buffer.alloc(96);
    const upem = options.unitsPerEm;
    const widths = glyphs.map(glyph => glyph.advance).filter(advance => advance > 0);
    const codes = options.glyphs.map(glyph => glyph.code);
    const usesPrivateArea = codes.some(code => code >= 0xe000 && code <= 0xf8ff);
    const usesBasicLatin = codes.some(code => code < 0x80);
    table.writeUInt16BE(4, 0);
    table.writeInt16BE(
        widths.length ? Math.round(widths.reduce((sum, width) => sum + width, 0) / widths.length) : 0,
        2,
    );
    table.writeUInt16BE(400, 4);
    table.writeUInt16BE(5, 6);
    table.writeUInt16BE(0, 8);
    table.writeInt16BE(Math.round(upem * 0.65), 10);
    table.writeInt16BE(Math.round(upem * 0.6), 12);
    table.writeInt16BE(0, 14);
    table.writeInt16BE(Math.round(upem * 0.075), 16);
    table.writeInt16BE(Math.round(upem * 0.65), 18);
    table.writeInt16BE(Math.round(upem * 0.6), 20);
    table.writeInt16BE(0, 22);
    table.writeInt16BE(Math.round(upem * 0.35), 24);
    table.writeInt16BE(Math.round(upem * 0.05), 26);
    table.writeInt16BE(Math.round(upem * 0.26), 28);
    table.writeUInt32BE(usesBasicLatin ? 1 : 0, 42);
    table.writeUInt32BE(usesPrivateArea ? 1 << 28 : 0, 46);
    table.write('NONE', 58, 'latin1');
    table.writeUInt16BE(0x0040, 62);
    table.writeUInt16BE(codes.length ? Math.min(...codes) : 0, 64);
    table.writeUInt16BE(codes.length ? Math.max(...codes) : 0, 66);
    table.writeInt16BE(options.ascender, 68);
    table.writeInt16BE(options.descender, 70);
    table.writeInt16BE(options.lineGap ?? 0, 72);
    table.writeUInt16BE(Math.max(options.ascender, bounds.yMax, 0), 74);
    table.writeUInt16BE(Math.max(-options.descender, -bounds.yMin, 0), 76);
    table.writeUInt32BE(1, 78);
    table.writeUInt32BE(0, 82);
    table.writeUInt16BE(0, 90);
    table.writeUInt16BE(0x20, 92);
    return table;
}

function postScriptName(familyName: string): string {
    const cleaned = familyName.replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, '');
    return `${cleaned.slice(0, 54)}-Regular`;
}

function buildName(options: SubsetFontOptions): Buffer {
    const version = options.version ?? '1.000';
    const records: [number, string][] = [];
    if (options.copyright) {
        records.push([0, options.copyright]);
    }
    records.push(
        [1, options.familyName],
        [2, 'Regular'],
        [3, `${version};${postScriptName(options.familyName)}`],
        [4, options.familyName],
        [5, `Version ${version}`],
        [6, postScriptName(options.familyName)],
    );
    if (options.license) {
        records.push([13, options.license]);
    }
    if (options.licenseUrl) {
        records.push([14, options.licenseUrl]);
    }
    const strings = records.map(([, value]) => Buffer.from(value, 'utf16le').swap16());
    const header = Buffer.alloc(6 + records.length * 12);
    header.writeUInt16BE(0, 0);
    header.writeUInt16BE(records.length, 2);
    header.writeUInt16BE(header.length, 4);
    let offset = 0;
    records.forEach(([nameId], i) => {
        const record = 6 + i * 12;
        header.writeUInt16BE(3, record);
        header.writeUInt16BE(1, record + 2);
        header.writeUInt16BE(0x0409, record + 4);
        header.writeUInt16BE(nameId, record + 6);
        header.writeUInt16BE(strings[i].length, record + 8);
        header.writeUInt16BE(offset, record + 10);
        offset += strings[i].length;
    });
    return Buffer.concat([header, ...strings]);
}

function buildPost(unitsPerEm: number): Buffer {
    const table = Buffer.alloc(32);
    table.writeUInt32BE(0x00030000, 0);
    table.writeInt16BE(-Math.round(unitsPerEm * 0.1), 8);
    table.writeInt16BE(Math.round(unitsPerEm * 0.05), 10);
    return table;
}

function assemble(tables: [string, Buffer][]): Buffer {
    const sorted = [...tables].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const numTables = sorted.length;
    const entrySelector = Math.floor(Math.log2(numTables));
    const searchRange = 16 * 2 ** entrySelector;
    const header = Buffer.alloc(12 + numTables * 16);
    header.writeUInt32BE(0x00010000, 0);
    header.writeUInt16BE(numTables, 4);
    header.writeUInt16BE(searchRange, 6);
    header.writeUInt16BE(entrySelector, 8);
    header.writeUInt16BE(numTables * 16 - searchRange, 10);
    const bodies: Buffer[] = [];
    let offset = header.length;
    let headOffset = -1;
    sorted.forEach(([tag, data], i) => {
        const record = 12 + i * 16;
        header.write(tag, record, 'latin1');
        header.writeUInt32BE(checksum(data), record + 4);
        header.writeUInt32BE(offset, record + 8);
        header.writeUInt32BE(data.length, record + 12);
        if (tag === 'head') {
            headOffset = offset;
        }
        const padded = pad(data);
        bodies.push(padded);
        offset += padded.length;
    });
    const font = Buffer.concat([header, ...bodies]);
    font.writeUInt32BE((CHECKSUM_MAGIC - checksum(font)) >>> 0, headOffset + 8);
    return font;
}

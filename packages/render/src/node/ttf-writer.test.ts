import { createHash } from 'node:crypto';
import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadFont } from '../font';
import { readFontMetrics } from '../ttf';
import { mdiCodes, readCatalogFile } from '../../../../src/lib/library/symbol-catalog';
import { buildSubsetFont, type SubsetGlyph } from './ttf-writer';
import { readTrueTypeSource } from './ttf-source';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const MDI_TTF = path.join(ROOT, 'node_modules', '@mdi', 'font', 'fonts', 'materialdesignicons-webfont.ttf');
const MDI_CODES = { home: 0xf02dc, 'weather-sunny': 0xf0599, battery: 0xf0079, 'trending-up': 0xf0535 };

function squareGlyph(size: number): Uint8Array {
    const bytes = Buffer.alloc(10 + 2 + 2 + 4 + 16);
    bytes.writeInt16BE(1, 0);
    bytes.writeInt16BE(0, 2);
    bytes.writeInt16BE(0, 4);
    bytes.writeInt16BE(size, 6);
    bytes.writeInt16BE(size, 8);
    bytes.writeUInt16BE(3, 10);
    bytes.writeUInt16BE(0, 12);
    bytes.fill(0x01, 14, 18);
    [0, size, 0, -size, 0, 0, size, 0].forEach((delta, i) => bytes.writeInt16BE(delta, 18 + i * 2));
    return new Uint8Array(bytes);
}

interface Directory {
    tags: string[];
    tables: Map<string, { checksum: number; offset: number; length: number }>;
}

function directory(font: Uint8Array): Directory {
    const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
    const tables = new Map<string, { checksum: number; offset: number; length: number }>();
    const tags: string[] = [];
    for (let i = 0; i < view.getUint16(4); i++) {
        const record = 12 + i * 16;
        const tag = String.fromCharCode(...font.subarray(record, record + 4));
        tags.push(tag);
        tables.set(tag, {
            checksum: view.getUint32(record + 4),
            offset: view.getUint32(record + 8),
            length: view.getUint32(record + 12),
        });
    }
    return { tags, tables };
}

function checksum(bytes: Uint8Array): number {
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    const view = new DataView(padded.buffer);
    let sum = 0;
    for (let i = 0; i < padded.length; i += 4) {
        sum = (sum + view.getUint32(i)) >>> 0;
    }
    return sum;
}

function cmapSubtables(font: Uint8Array): [number, number, number][] {
    const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
    const cmap = directory(font).tables.get('cmap')!.offset;
    const result: [number, number, number][] = [];
    for (let i = 0; i < view.getUint16(cmap + 2); i++) {
        const record = cmap + 4 + i * 8;
        result.push([
            view.getUint16(record),
            view.getUint16(record + 2),
            view.getUint16(cmap + view.getUint32(record + 4)),
        ]);
    }
    return result;
}

function hheaAndMaxp(font: Uint8Array): { numberOfHMetrics: number; numGlyphs: number; maxpVersion: number } {
    const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
    const { tables } = directory(font);
    return {
        numberOfHMetrics: view.getUint16(tables.get('hhea')!.offset + 34),
        numGlyphs: view.getUint16(tables.get('maxp')!.offset + 4),
        maxpVersion: view.getUint32(tables.get('maxp')!.offset),
    };
}

describe('TrueType subset writer', () => {
    const base = { unitsPerEm: 1000, ascender: 800, descender: -200, familyName: 'Test Subset' };

    it('writes all required tables in tag order with a valid character map (3,1) format 4', () => {
        const font = buildSubsetFont({
            ...base,
            glyphs: [{ code: 0xe000, advance: 600, lsb: 0, glyf: squareGlyph(500) }],
        });
        const { tags } = directory(font);
        expect(tags).to.deep.equal(['OS/2', 'cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post']);
        expect(cmapSubtables(font)).to.deep.equal([[3, 1, 4]]);
        expect(hheaAndMaxp(font)).to.deep.equal({ numberOfHMetrics: 2, numGlyphs: 2, maxpVersion: 0x00010000 });
    });

    it('has correct table checksums and checkSumAdjustment', () => {
        const font = buildSubsetFont({
            ...base,
            glyphs: [
                { code: 0xe000, advance: 600, lsb: 0, glyf: squareGlyph(500) },
                { code: 0xe001, advance: 700, lsb: 0, glyf: squareGlyph(650) },
            ],
        });
        const { tables } = directory(font);
        for (const [tag, table] of tables) {
            const bytes = new Uint8Array(font.subarray(table.offset, table.offset + table.length));
            if (tag === 'head') {
                bytes.fill(0, 8, 12);
            }
            expect(checksum(bytes), tag).to.equal(table.checksum);
        }
        expect(checksum(font)).to.equal(0xb1b0afba);
    });

    it('is readable with the AP-like reader and opentype.js', () => {
        const font = buildSubsetFont({
            ...base,
            glyphs: [
                { code: 0xe000, advance: 600, lsb: 0, glyf: squareGlyph(500) },
                { code: 0xe005, advance: 700, lsb: 0, glyf: squareGlyph(650) },
            ],
        });
        const metrics = readFontMetrics(font);
        expect(metrics.unitsPerEm).to.equal(1000);
        expect(metrics.ascender).to.equal(800);
        expect(metrics.glyphIndex(0xe000)).to.equal(1);
        expect(metrics.glyphIndex(0xe005)).to.equal(2);
        expect(metrics.glyphIndex(0xe001)).to.equal(0);
        expect(metrics.glyphIndex(0x41)).to.equal(0);
        expect(metrics.advance(2)).to.equal(700);
        const rendered = loadFont('test.ttf', font);
        expect(rendered.outline(2).contours[0]).to.deep.equal([
            { x: 0, y: 0, onCurve: true },
            { x: 650, y: 0, onCurve: true },
            { x: 650, y: 650, onCurve: true },
            { x: 0, y: 650, onCurve: true },
        ]);
        expect(rendered.outline(0).contours).to.deep.equal([]);
    });

    it('builds the same bytes twice', () => {
        const options = { ...base, glyphs: [{ code: 0xe000, advance: 600, lsb: 0, glyf: squareGlyph(500) }] };
        expect(Buffer.from(buildSubsetFont(options)).equals(Buffer.from(buildSubsetFont(options)))).to.equal(true);
    });

    it('rejects composite glyphs, duplicate code points and code points above U+FFFF', () => {
        const composite = squareGlyph(500);
        composite[0] = 0xff;
        composite[1] = 0xff;
        const glyph = (code: number, glyf = squareGlyph(500)): SubsetGlyph => ({ code, advance: 600, lsb: 0, glyf });
        expect(() => buildSubsetFont({ ...base, glyphs: [glyph(0xe000, composite)] })).to.throw(/composite/);
        expect(() => buildSubsetFont({ ...base, glyphs: [glyph(0xe000), glyph(0xe000)] })).to.throw(/twice/);
        expect(() => buildSubsetFont({ ...base, glyphs: [glyph(0xf0001)] })).to.throw(/U\+FFFF/);
    });

    it('accepts empty glyphs', () => {
        const font = buildSubsetFont({
            ...base,
            glyphs: [{ code: 0xe000, advance: 250, lsb: 0, glyf: new Uint8Array(0) }],
        });
        expect(readFontMetrics(font).advance(1)).to.equal(250);
        expect(loadFont('empty.ttf', font).outline(1).contours).to.deep.equal([]);
    });

    for (const [file, count] of [
        ['oepl-mdi.ttf', 158],
        ['oepl-mdi-2.ttf', 16],
        ['oepl-mdi-3.ttf', 746],
    ] as const) {
        it(`ships fonts/mdi/${file} with a glyph for every name of the catalogue`, () => {
            const font = new Uint8Array(fs.readFileSync(path.join(ROOT, 'fonts', 'mdi', file)));
            const metrics = readFontMetrics(font);
            const codes = Object.values(mdiCodes(readCatalogFile(ROOT))[file]);
            expect(codes.length).to.equal(count);
            for (const code of codes) {
                expect(code).to.be.within(0xe000, 0xf8ff);
                expect(metrics.glyphIndex(code)).to.be.greaterThan(0);
            }
            const { numberOfHMetrics, numGlyphs } = hheaAndMaxp(font);
            expect(numberOfHMetrics).to.equal(numGlyphs);
            expect(numGlyphs).to.equal(codes.length + 1);
            expect(cmapSubtables(font)).to.deep.equal([[3, 1, 4]]);
        });
    }

    it('keeps oepl-mdi.ttf as shipped up to 0.6.1 (the APs hold this file)', () => {
        const font = fs.readFileSync(path.join(ROOT, 'fonts', 'mdi', 'oepl-mdi.ttf'));
        expect(createHash('md5').update(font).digest('hex')).to.equal('04f3e3e1a0955cdb5a0a9f1633c004af');
    });

    it('keeps oepl-mdi-2.ttf as shipped since 0.7.0', () => {
        const font = fs.readFileSync(path.join(ROOT, 'fonts', 'mdi', 'oepl-mdi-2.ttf'));
        expect(createHash('md5').update(font).digest('hex')).to.equal('80b22595be61cfe7e46ce23652422233');
    });

    describe('from Material Design Icons', () => {
        const data = new Uint8Array(fs.readFileSync(MDI_TTF));
        const source = readTrueTypeSource(data);
        const names = Object.keys(MDI_CODES) as (keyof typeof MDI_CODES)[];
        const indices = names.map(name => source.glyphIndex(MDI_CODES[name]));
        const subset = buildSubsetFont({
            unitsPerEm: source.unitsPerEm,
            ascender: source.ascender,
            descender: source.descender,
            familyName: 'OEPL MDI Subset',
            glyphs: indices.map((index, i) => {
                const glyph = source.glyph(index);
                return { code: 0xe000 + i, advance: glyph.advance, lsb: glyph.lsb, glyf: glyph.glyf };
            }),
        });

        it('reads the source through its format 12 character map', () => {
            expect(source.unitsPerEm).to.equal(512);
            expect(indices.every(index => index > 0)).to.equal(true);
        });

        it('maps the symbols into the private use area with the advance of the source', () => {
            const metrics = readFontMetrics(subset);
            names.forEach((_, i) => {
                const glyph = metrics.glyphIndex(0xe000 + i);
                expect(glyph).to.equal(i + 1);
                expect(metrics.advance(glyph)).to.equal(source.glyph(indices[i]).advance);
                expect(metrics.leftSideBearing(glyph)).to.equal(source.glyph(indices[i]).lsb);
            });
            expect(metrics.glyphIndex(0xe000 + names.length)).to.equal(0);
            const { numberOfHMetrics, numGlyphs } = hheaAndMaxp(subset);
            expect(numberOfHMetrics).to.equal(numGlyphs);
            expect(numGlyphs).to.equal(names.length + 1);
            expect(cmapSubtables(subset)).to.deep.equal([[3, 1, 4]]);
        });

        it('keeps the outlines of the source', () => {
            const original = loadFont('mdi.ttf', data);
            const copy = loadFont('oepl-mdi.ttf', subset);
            indices.forEach((index, i) => {
                const expected = original.outline(index);
                expect(expected.contours.length).to.be.greaterThan(0);
                expect(copy.outline(i + 1)).to.deep.equal(expected);
            });
        });
    });
});

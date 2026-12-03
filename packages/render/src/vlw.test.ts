import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import { compileLayout, type CompileResult, type FirmwareElement } from './compiler';
import { loadAnyFont, type RenderFont } from './font';
import type { Layout, TextElement } from './model';
import { decodePng } from './node/png';
import { MAX_VLW_BYTES, unpackVlwFile } from './node/vlw-file';
import { compareImages, createRaster, rasterToRgb } from './raster';
import { renderFirmwareElements } from './render';
import { renderWithSetup } from './setup';
import { Painter } from './shapes';
import { BW, RENDER_FIXTURES, REPO } from './support.test';
import { checkVlw, drawVlwText, parseVlw, vlwMissingChars, vlwRenderFont, vlwTextWidth } from './vlw';

const PROBE = path.join(REPO, 'test', 'fixtures', 'fonts', 'barlow-pixel-probe', 'BarlowPx-SB-16.vlw.gz');

interface TestGlyph {
    code: number;
    width: number;
    height: number;
    advance: number;
    dY: number;
    dX: number;
    alpha?: number;
}

/** Writes a small VLW file: each glyph a filled block of `alpha` (default 255). */
function vlwBytes(ascent: number, descent: number, glyphs: TestGlyph[]): Uint8Array {
    const bitmaps = glyphs.reduce((sum, glyph) => sum + glyph.width * glyph.height, 0);
    const data = new Uint8Array(24 + glyphs.length * 28 + bitmaps);
    const view = new DataView(data.buffer);
    view.setInt32(0, glyphs.length);
    view.setInt32(4, 11);
    view.setInt32(8, ascent + descent);
    view.setInt32(16, ascent);
    view.setInt32(20, descent);
    let bitmap = 24 + glyphs.length * 28;
    glyphs.forEach((glyph, index) => {
        const record = 24 + index * 28;
        view.setInt32(record, glyph.code);
        view.setInt32(record + 4, glyph.height);
        view.setInt32(record + 8, glyph.width);
        view.setInt32(record + 12, glyph.advance);
        view.setInt32(record + 16, glyph.dY);
        view.setInt32(record + 20, glyph.dX);
        data.fill(glyph.alpha ?? 255, bitmap, bitmap + glyph.width * glyph.height);
        bitmap += glyph.width * glyph.height;
    });
    return data;
}

const BLOCKS: TestGlyph[] = [
    { code: 0x41, width: 4, height: 6, advance: 6, dY: 6, dX: 1 },
    { code: 0x42, width: 3, height: 6, advance: 5, dY: 6, dX: -1 },
];

function rowsOf(raster: { width: number; height: number; indices: Uint8Array }): string[] {
    const rows: string[] = [];
    for (let y = 0; y < raster.height; y++) {
        rows.push(Array.from(raster.indices.subarray(y * raster.width, (y + 1) * raster.width)).join(''));
    }
    return rows;
}

describe('VLW fonts read from the AP (TFT_eSPI 2.5.43)', () => {
    it('checks own one-bit files and finds anti-aliased glyphs and broken files', () => {
        const probe = checkVlw(unpackVlwFile(fs.readFileSync(PROBE)));
        expect(probe.ok).to.equal(true);
        expect(probe.oneBit).to.equal(true);
        expect(probe.glyphs).to.be.greaterThan(200);
        const smooth = checkVlw(
            vlwBytes(8, 2, [...BLOCKS, { code: 0x43, width: 2, height: 2, advance: 3, dY: 2, dX: 0, alpha: 128 }]),
        );
        expect(smooth.oneBit).to.equal(false);
        expect(smooth.partialGlyphs).to.deep.equal([0x43]);
        const broken = checkVlw(vlwBytes(8, 2, BLOCKS).subarray(0, 60));
        expect(broken.ok).to.equal(false);
        expect(() => parseVlw(vlwBytes(8, 2, BLOCKS).subarray(0, 60))).to.throw(/not a usable VLW font/);
    });

    it('unpacks .vlw.gz and leaves plain files as they are, refuses oversized archives', () => {
        const plain = vlwBytes(8, 2, BLOCKS);
        expect(Array.from(unpackVlwFile(gzipSync(plain)))).to.deep.equal(Array.from(plain));
        expect(unpackVlwFile(plain)).to.equal(plain);
        expect(() => unpackVlwFile(gzipSync(new Uint8Array(MAX_VLW_BYTES + 1)))).to.throw();
    });

    it('keeps a file with a code stored twice usable and takes the first glyph, as TFT_eSPI does', () => {
        const data = vlwBytes(8, 2, [...BLOCKS, { ...BLOCKS[0], width: 1 }]);
        expect(checkVlw(data)).to.include({ ok: true });
        expect(checkVlw(data).duplicateCodes).to.deep.equal([0x41]);
        expect(parseVlw(data).glyphs.get(0x41)!.width).to.equal(4);
    });

    it('measures like textWidth: last glyph dX + width, first negative dX, missing character space + 1', () => {
        const font = parseVlw(vlwBytes(8, 2, BLOCKS));
        expect(font.spaceWidth).to.equal(2);
        expect(vlwTextWidth(font, 'AA')).to.equal(6 + 1 + 4);
        expect(vlwTextWidth(font, 'BA')).to.equal(1 + 5 + 1 + 4);
        expect(vlwTextWidth(font, 'A A')).to.equal(6 + 2 + 5);
        expect(vlwTextWidth(font, 'AZ')).to.equal(6 + 3);
        expect(vlwMissingChars(font, 'A Zµ Z')).to.deep.equal(['Z', 'µ']);
    });

    it('draws glyphs at y + ascent - dY, moves a glyph at cursor 0 by -dX and boxes missing characters', () => {
        const font = parseVlw(vlwBytes(8, 2, BLOCKS));
        const raster = createRaster(20, 12, [
            [255, 255, 255],
            [0, 0, 0],
        ]);
        const painter = new Painter(raster);
        painter.color = 1;
        drawVlwText(painter, font, 0, 1, 'BZ', 0);
        expect(rowsOf(raster)).to.deep.equal([
            '00000000000000000000',
            '00000011000000000000',
            '00000011000000000000',
            '11100011000000000000',
            '11100011000000000000',
            '11100011000000000000',
            '11100011000000000000',
            '11100011000000000000',
            '11100011000000000000',
            '00000000000000000000',
            '00000000000000000000',
            '00000000000000000000',
        ]);
    });

    it('aligns centre and right by the width', () => {
        const font = parseVlw(vlwBytes(8, 2, BLOCKS));
        const draw = (x: number, align: number): string[] => {
            const raster = createRaster(30, 10, [
                [255, 255, 255],
                [0, 0, 0],
            ]);
            const painter = new Painter(raster);
            painter.color = 1;
            drawVlwText(painter, font, x, 0, 'AA', align);
            return rowsOf(raster);
        };
        expect(draw(20, 2)).to.deep.equal(draw(9, 0));
        expect(draw(20, 1)).to.deep.equal(draw(15, 0));
    });

    it('matches a real AP preview of a one-bit VLW font, whole area', () => {
        const layout = JSON.parse(
            fs.readFileSync(path.join(RENDER_FIXTURES, 'ap301-vlw-probe.json'), 'utf8'),
        ) as FirmwareElement[];
        const font = loadAnyFont('BarlowPx-SB-16.vlw', unpackVlwFile(fs.readFileSync(PROBE)));
        const raster = renderFirmwareElements(layout, {
            width: 384,
            height: 168,
            palette: BW,
            renderFonts: { 'BarlowPx-SB-16.vlw': font },
            textEngine: 'tinyttf',
        });
        const expected = decodePng(fs.readFileSync(path.join(RENDER_FIXTURES, 'ap301-vlw-probe.png')));
        const result = compareImages({ width: 384, height: 168, rgb: rasterToRgb(raster) }, expected);
        expect(result.differing, `${result.differing} pixels differ`).to.equal(0);
    });

    describe('in the compiler', () => {
        const element = (value: string, extra: Partial<TextElement> = {}): TextElement => ({
            type: 'text',
            id: 't',
            x: 100,
            y: 4,
            text: value,
            font: 'block.vlw',
            size: 10,
            color: 'black',
            ...extra,
        });
        const compile = (
            value: string,
            glyphs: TestGlyph[] | undefined,
            extra: Partial<TextElement> = {},
        ): CompileResult => {
            const renderFonts: Record<string, RenderFont> = glyphs
                ? { 'block.vlw': vlwRenderFont('block.vlw', parseVlw(vlwBytes(8, 2, glyphs))) }
                : {};
            return renderWithSetup(
                { version: 1, elements: [element(value, extra)] } as Layout,
                { width: 200, height: 20, palette: BW, onAll: { 'block.vlw': 'vlw' } },
                { renderFonts },
            ).compile;
        };

        it('is green for a one-bit file with all characters', () => {
            const result = compile('AB A', BLOCKS);
            expect(result.level).to.equal('green');
            expect(result.path).to.equal('json');
            expect(result.json).to.contain('"block"');
        });

        it('is yellow for anti-aliased files, missing characters and files it could not read', () => {
            const smooth = BLOCKS.map(glyph => ({ ...glyph, alpha: 200 }));
            expect(compile('AB', smooth).reports[0].reasons).to.deep.equal([
                'VLW font block.vlw is anti-aliased, the AP dithers the edges',
            ]);
            expect(compile('AµB', BLOCKS).reports[0].reasons).to.deep.equal([
                'VLW font block.vlw has no glyph for µ, the AP draws a box',
            ]);
            expect(compile('AB', undefined).reports[0].reasons).to.deep.equal([
                'VLW font block.vlw could not be read from the drawing AP, the preview shows no text',
            ]);
            expect(compile('AB', undefined).level).to.equal('yellow');
        });

        it('shortens and aligns by the width of the file', () => {
            const result = compile('ABABAB', BLOCKS, { maxWidth: 20, align: 'right' });
            expect(result.reports[0].reasons).to.include('text shortened to fit');
            const shown = JSON.parse(result.json)[0].text[2] as string;
            expect(vlwTextWidth(parseVlw(vlwBytes(8, 2, BLOCKS)), shown)).to.be.at.most(20);
        });

        it('keeps the JSON way when a VLW symbol stands next to small TrueType text', () => {
            const result = compileLayout(
                {
                    version: 1,
                    elements: [
                        { type: 'symbol', id: 's', x: 4, y: 4, font: 'block.vlw', symbol: 'A', code: 0x41, size: 10 },
                        { ...element('x'), font: 'small.ttf', size: 6 },
                    ],
                } as Layout,
                {
                    width: 200,
                    height: 20,
                    palette: BW,
                    textEngine: 'tinyttf',
                    fonts: {
                        'block.vlw': vlwRenderFont('block.vlw', parseVlw(vlwBytes(8, 2, BLOCKS))).metrics,
                        'small.ttf': loadAnyFont(
                            'small.ttf',
                            fs.readFileSync(path.join(REPO, 'fonts', 'barlow', 'Barlow-SemiBold.ttf')),
                        ).metrics,
                    },
                },
            );
            expect(result.path).to.equal('json');
        });

        it('keeps the red light when the font is missing on an AP', () => {
            const result = compileLayout({ version: 1, elements: [element('AB')] } as Layout, {
                width: 200,
                height: 20,
                palette: BW,
                fonts: {},
            });
            expect(result.level).to.equal('red');
        });
    });
});

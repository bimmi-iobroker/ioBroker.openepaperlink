import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { compileLayout, textLines, type CompileContext } from './compiler';
import { loadFont, type RenderFont } from './font';
import type { Layout, TextElement } from './model';
import { decodePng } from './node/png';
import { compareImages, createRaster, rasterToRgb } from './raster';
import { renderFirmwareElements } from './render';
import { renderWithSetup } from './setup';
import { Painter } from './shapes';
import { BW, RENDER_FIXTURES, REPO, signikaFont } from './support.test';
import { GLYPH_RASTER_SHARP } from './text';
import { metricsForEngine, readFontMetrics, spaceAdvance, textWidth } from './ttf';

const SEMIBOLD = path.join(REPO, 'fonts', 'barlow', 'Barlow-SemiBold.ttf');
const REGULAR = path.join(REPO, 'fonts', 'barlow', 'Barlow-Regular.ttf');

function font(file: string): RenderFont {
    return loadFont(path.basename(file), fs.readFileSync(file));
}

function ink(raster: { indices: Uint8Array }): number {
    return raster.indices.reduce((sum, value) => sum + (value ? 1 : 0), 0);
}

function rowsOf(raster: { width: number; height: number; indices: Uint8Array }): string[] {
    const rows: string[] = [];
    for (let y = 0; y < raster.height; y++) {
        rows.push(Array.from(raster.indices.subarray(y * raster.width, (y + 1) * raster.width)).join(''));
    }
    return rows;
}

function text(
    x: number,
    size: number,
    value: string,
    align?: 'center' | 'right',
    fontName = 'Barlow-SemiBold.ttf',
): TextElement {
    return { type: 'text', id: 't', x, y: 4, text: value, font: fontName, size, color: 'black', align };
}

describe('Text engine of firmware 2.95 and later (TinyTTF)', () => {
    for (const [fixture, file] of [
        ['ap301-barlow-semibold', SEMIBOLD],
        ['ap301-barlow-regular', REGULAR],
    ] as const) {
        it(`matches the AP preview of firmware 3.01 for ${fixture}, whole area, and differs with the classic engine`, () => {
            const loaded = font(file);
            const elements = JSON.parse(fs.readFileSync(path.join(RENDER_FIXTURES, `${fixture}.json`), 'utf8'));
            const expected = decodePng(fs.readFileSync(path.join(RENDER_FIXTURES, `${fixture}.png`)));
            const differing = (textEngine?: 'tinyttf'): number =>
                compareImages(
                    {
                        width: 384,
                        height: 168,
                        rgb: rasterToRgb(
                            renderFirmwareElements(elements, {
                                width: 384,
                                height: 168,
                                palette: BW,
                                renderFonts: { [loaded.name]: loaded },
                                textEngine,
                            }),
                        ),
                    },
                    expected,
                ).differing;
            expect(differing('tinyttf')).to.equal(0);
            expect(differing()).to.be.greaterThan(100);
        });
    }

    it('advances a space by the space glyph (Barlow: 3 px at 16 px) instead of a quarter of the size', () => {
        const metrics = readFontMetrics(fs.readFileSync(SEMIBOLD));
        const engine = metricsForEngine(metrics, 'tinyttf');
        expect([13, 16, 20, 24].map(size => spaceAdvance(engine, 0x20, size))).to.deep.equal([2, 3, 4, 4]);
        expect([13, 16, 20, 24].map(size => spaceAdvance(metrics, 0x20, size))).to.deep.equal([3, 4, 5, 6]);
        expect(textWidth(metrics, 'a b', 16) - textWidth(engine, 'a b', 16)).to.equal(1);
    });

    it('measures like the AP library for every shipped font and size', () => {
        for (const loaded of [font(SEMIBOLD), font(REGULAR), signikaFont()]) {
            const face = loaded.tinyttf!();
            const engine = metricsForEngine(loaded.metrics, 'tinyttf');
            for (let size = 8; size <= 40; size++) {
                for (const sample of ['Grüße 21,5 °C', 'µg 48 % ÄÖ', 'Öl 7 % ü', 'a　b']) {
                    expect(textWidth(engine, sample, size), `${loaded.name} ${size} ${sample}`).to.equal(
                        face.stringWidth(sample, size),
                    );
                }
            }
        }
    });

    it('stays within the raster for huge sizes and a broken unitsPerEm', () => {
        const data = new Uint8Array(fs.readFileSync(SEMIBOLD));
        const raster = createRaster(64, 32, Object.values(BW));
        const started = Date.now();
        const painter = new Painter(raster);
        painter.color = 1;
        font(SEMIBOLD).tinyttf!().draw(painter, 0, 0, 'W', 0, 60000);
        expect(Date.now() - started).to.be.below(2000);
        const broken = data.slice();
        const view = new DataView(broken.buffer);
        const tables = view.getUint16(4);
        for (let i = 0; i < tables; i++) {
            const entry = 12 + i * 16;
            if (String.fromCharCode(...broken.subarray(entry, entry + 4)) === 'head') {
                view.setUint16(view.getUint32(entry + 8) + 18, 0);
            }
        }
        const empty = createRaster(64, 32, Object.values(BW));
        const emptyPainter = new Painter(empty);
        emptyPainter.color = 1;
        loadFont('broken.ttf', broken).tinyttf!().draw(emptyPainter, 0, 0, 'W', 0, 16);
        expect(ink(empty)).to.equal(0);
    });

    it('lets glyphs past numberOfHMetrics share the last advance', () => {
        const data = new Uint8Array(fs.readFileSync(SEMIBOLD));
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const numTables = view.getUint16(4);
        let hhea = 0;
        for (let i = 0; i < numTables; i++) {
            const record = 12 + i * 16;
            if (String.fromCharCode(...data.subarray(record, record + 4)) === 'hhea') {
                hhea = view.getUint32(record + 8);
            }
        }
        const metrics = readFontMetrics(data);
        const a = metrics.glyphIndex(0x61);
        view.setUint16(hhea + 34, a + 1);
        const patched = readFontMetrics(data);
        const engine = metricsForEngine(patched, 'tinyttf');
        const z = patched.glyphIndex(0x7a);
        expect(z).to.be.greaterThan(a);
        expect(engine.advance(z)).to.equal(patched.advance(a));
        expect(patched.advance(z)).to.equal(metrics.advance(z));
        const face = loadFont('patched.ttf', data).tinyttf!();
        expect(textWidth(engine, 'za z', 20)).to.equal(face.stringWidth('za z', 20));
    });

    it('drops a text whose start after alignment lies left of 0, as the AP does', () => {
        const loaded = font(SEMIBOLD);
        const raster = createRaster(60, 30, [
            [255, 255, 255],
            [0, 0, 0],
        ]);
        const painter = new Painter(raster);
        painter.color = 1;
        loaded.tinyttf!().draw(painter, 20, 4, 'Wide text', 2, 16);
        expect(ink(raster)).to.equal(0);
        loaded.tinyttf!().draw(painter, 0, 4, 'Wide text', 0, 16);
        expect(ink(raster)).to.be.greaterThan(0);
    });

    it('draws the JSON way with the engine of the drawing AP and the image way sharp with its space', () => {
        const loaded = font(SEMIBOLD);
        const elements = [{ text: [4, 4, 'I I', 'Barlow-SemiBold.ttf', 1, 0, 16] }];
        const json = renderFirmwareElements(elements, {
            width: 80,
            height: 30,
            palette: BW,
            renderFonts: { 'Barlow-SemiBold.ttf': loaded },
            textEngine: 'tinyttf',
        });
        const classic = renderFirmwareElements(elements, {
            width: 80,
            height: 30,
            palette: BW,
            renderFonts: { 'Barlow-SemiBold.ttf': loaded },
        });
        expect(rowsOf(json)).to.not.deep.equal(rowsOf(classic));
        const sharp = (parts: [number, string][]): string[] =>
            rowsOf(
                renderFirmwareElements(
                    parts.map(([x, value]) => ({ text: [x, 4, value, 'Barlow-SemiBold.ttf', 1, 0, 16] })),
                    {
                        width: 80,
                        height: 30,
                        palette: BW,
                        renderFonts: { 'Barlow-SemiBold.ttf': loaded },
                        textEngine: 'tinyttf',
                        glyphRaster: GLYPH_RASTER_SHARP,
                    },
                ),
            );
        const advance = Math.floor((loaded.metrics.advance(loaded.metrics.glyphIndex(0x49)) * 16) / 1000);
        expect(sharp([[4, 'I I']])).to.deep.equal(
            sharp([
                [4, 'I'],
                [4 + advance + 3, 'I'],
            ]),
        );
    });

    it('aligns, shortens and wraps in the compiler by the width of the engine', () => {
        const metrics = readFontMetrics(fs.readFileSync(SEMIBOLD));
        const engine = metricsForEngine(metrics, 'tinyttf');
        const centred = text(100, 16, 'a b c d', 'center');
        const [classicLine] = textLines(centred, 'a b c d', metrics, 296);
        const [engineLine] = textLines(centred, 'a b c d', engine, 296);
        expect(classicLine.width! - engineLine.width!).to.equal(3);
        expect(engineLine.start).to.equal(100 - Math.floor(engineLine.width! / 2));
        const fits = engineLine.width!;
        const narrow: TextElement = { ...text(0, 16, 'a b c d'), maxWidth: fits };
        expect(textLines(narrow, 'a b c d', engine, 296)[0].shortened).to.equal(false);
        expect(textLines(narrow, 'a b c d', metrics, 296)[0].shortened).to.equal(true);
    });

    describe('small text rule', () => {
        const fonts = (): CompileContext['fonts'] => ({
            'Barlow-SemiBold.ttf': readFontMetrics(fs.readFileSync(SEMIBOLD)),
            'Barlow-Regular.ttf': readFontMetrics(fs.readFileSync(REGULAR)),
            'Other.ttf': readFontMetrics(fs.readFileSync(SEMIBOLD)),
        });
        const reason = (
            element: TextElement,
            extra: Partial<CompileContext> = {},
            layout: Partial<Layout> = {},
        ): string =>
            compileLayout({ version: 1, elements: [element], ...layout } as Layout, {
                width: 296,
                height: 128,
                palette: BW,
                fonts: fonts(),
                ...extra,
            }).pathReason;

        it('uses the measured size per font with the tinyttf engine', () => {
            expect(reason(text(4, 10, 'x'), { textEngine: 'tinyttf' })).to.equal('json');
            expect(reason(text(4, 8, 'x'), { textEngine: 'tinyttf' })).to.equal('sharp');
            expect(reason(text(4, 14, 'x', undefined, 'Barlow-Regular.ttf'), { textEngine: 'tinyttf' })).to.equal(
                'sharp',
            );
            expect(reason(text(4, 15, 'x', undefined, 'Barlow-Regular.ttf'), { textEngine: 'tinyttf' })).to.equal(
                'json',
            );
        });

        it('uses the instance value for other fonts and for the classic engine', () => {
            expect(reason(text(4, 13, 'x', undefined, 'Other.ttf'), { textEngine: 'tinyttf' })).to.equal('sharp');
            expect(reason(text(4, 10, 'x'))).to.equal('sharp');
            expect(reason(text(4, 10, 'x'), { sharpTextBelowPx: 9 })).to.equal('json');
        });

        it('is off with 0 and with preferJson', () => {
            expect(reason(text(4, 8, 'x'), { textEngine: 'tinyttf', sharpTextBelowPx: 0 })).to.equal('json');
            expect(reason(text(4, 8, 'x'), { textEngine: 'tinyttf' }, { preferJson: true })).to.equal('json');
        });
    });

    it('passes notes of the setup to the compile result', () => {
        const loaded = font(SEMIBOLD);
        const result = renderWithSetup(
            { version: 1, elements: [text(4, 16, 'x')] } as Layout,
            {
                width: 100,
                height: 40,
                palette: BW,
                onAll: { 'Barlow-SemiBold.ttf': 'ttf' },
                textEngine: 'tinyttf',
                notes: ['firmware of the drawing AP unknown, text set as from 2.95'],
            },
            { renderFonts: { 'Barlow-SemiBold.ttf': loaded } },
        );
        expect(result.compile.notes).to.deep.equal(['firmware of the drawing AP unknown, text set as from 2.95']);
        expect(ink(result.raster)).to.be.greaterThan(0);
    });
});

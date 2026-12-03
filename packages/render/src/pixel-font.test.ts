import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { inflateSync } from 'node:zlib';
import { compileLayout } from './compiler';
import { loadAnyFont, loadFont, type RenderFont } from './font';
import type { Layout, TextElement } from './model';
import { decodePng, encodePng } from './node/png';
import {
    PIXEL_FONTS,
    isPixelFontName,
    parsePixelFont,
    pixelFallbackName,
    pixelFontSizes,
    pixelRenderFont,
    pixelStrike,
    subsetPixelFontData,
    type PixelFont,
    type PixelGlyph,
    type PixelStrike,
} from './pixel-font';
import { rasterToRgb } from './raster';
import { renderFirmwareElements, renderLayout } from './render';
import { BW, BWR, REPO } from './support.test';
import { textWidth } from './ttf';

const UPDATE = process.env.UPDATE_RENDER_FIXTURES === '1';
const CUTS = ['SemiBold', 'Regular', 'SemiBoldStrong'] as const;
type Cut = (typeof CUTS)[number];
const ALL_SIZES = [...Array.from({ length: 31 }, (_, i) => 10 + i), 41, 45, 46, 52, 60, 64, 80];
const MIN_SIZE: Record<Cut, number> = { SemiBold: 10, Regular: 10, SemiBoldStrong: 16 };
const SOURCE: Record<Cut, string> = { SemiBold: 'semibold', Regular: 'regular', SemiBoldStrong: 'semibold' };

function sizesOf(cut: Cut): number[] {
    return ALL_SIZES.filter(size => size >= MIN_SIZE[cut]);
}
const REFERENCE_TEXT = 'Hamburg 48 46 0123456789 °C 23,5 % µg/m³ äöüß ÄÖÜ €';
const FIXTURES = path.join(REPO, 'test', 'fixtures', 'pixelfont');

const CORE = [
    ...Array.from({ length: 0x7f - 0x21 }, (_, i) => 0x21 + i),
    ...Array.from({ length: 0x100 - 0xa1 }, (_, i) => 0xa1 + i).filter(code => code !== 0xad),
    0x20ac,
    0x2030,
    0x2026,
    0x201e,
    0x201c,
    0x201d,
    0x201a,
    0x2018,
    0x2019,
    0x2013,
    0x2014,
    0x2022,
    0x2212,
    0x2122,
];

/** Symbols too fine for small sizes: their shape stays recognisable, but counters or parts merge. */
const FINE_SYMBOLS = '©®ªº‰§¦±¼½¾';
const SHAPE_EXCEPTIONS: Record<Cut, Record<string, number>> = {
    SemiBold: Object.fromEntries([...FINE_SYMBOLS].map(char => [char, 24])),
    Regular: { ...Object.fromEntries([...FINE_SYMBOLS].map(char => [char, 24])), '@': 16 },
    SemiBoldStrong: Object.fromEntries([...FINE_SYMBOLS].map(char => [char, 24])),
};

/**
 * Exceptions outside the core characters, each with its reason: where these lose or merge a stroke, it is accepted.
 */
const OTHER_EXCEPTIONS: { reason: string; applies: (code: number, size: number) => boolean }[] = [
    {
        reason: 'Vietnamese letters with two stacked marks or a hook: not enough rows above the letter',
        applies: code => code >= 0x1e00 && code <= 0x1eff,
    },
    {
        reason: 'fine symbols: fractions, superscripts, ligatures, omega, schwa and spacing or combining marks',
        applies: code => [...'⅛⅜⅝⅞⁶⁸⁹″℮\u03a9\u2126ĳﬁœƏəʒǿ˚˝\u030a\u030b'].some(char => char.codePointAt(0) === code),
    },
    {
        reason: 'accented Latin Extended letters up to 12 px: the mark merges with the letter',
        applies: (code, size) => size <= 12 && code >= 0x100 && code <= 0x24f,
    },
];

/** Stem widths (H, l, n, m, i) and bar width (H) per size: the autohinter values, see spec 3.8. */
const STEMS: Record<Cut, [number, number, number][]> = {
    SemiBoldStrong: [],
    SemiBold: [
        [10, 1, 1],
        [13, 2, 1],
        [19, 2, 2],
        [22, 3, 2],
        [28, 3, 3],
        [30, 4, 3],
        [38, 4, 4],
        [39, 5, 4],
        [52, 6, 5],
        [60, 7, 6],
        [80, 9, 8],
    ],
    Regular: [
        [10, 1, 1],
        [22, 2, 1],
        [29, 2, 2],
        [36, 3, 2],
        [45, 3, 3],
        [52, 4, 3],
        [60, 4, 4],
        [64, 5, 4],
        [80, 6, 5],
    ],
};

STEMS.SemiBoldStrong = STEMS.SemiBold.map(([from, stem, bar]) => [from, stem, bar + 1]);

const fonts = new Map<Cut, PixelFont>();

function rawFont(cut: Cut): Uint8Array {
    return new Uint8Array(
        inflateSync(fs.readFileSync(path.join(REPO, 'fonts', 'barlow-pixel', `BarlowPixel-${cut}.bin`))),
    );
}

function pixelFont(cut: Cut): PixelFont {
    let font = fonts.get(cut);
    if (!font) {
        font = parsePixelFont(rawFont(cut));
        fonts.set(cut, font);
    }
    return font;
}

function strikeOf(cut: Cut, size: number): PixelStrike {
    const strike = pixelStrike(pixelFont(cut), size);
    expect(strike?.size, `${cut} ${size} px`).to.equal(size);
    return strike!;
}

function bitmap(strike: PixelStrike, glyph: PixelGlyph): number[][] {
    const stride = Math.ceil(glyph.width / 8);
    const out: number[][] = [];
    for (let row = 0; row < glyph.height; row++) {
        const line: number[] = [];
        for (let col = 0; col < glyph.width; col++) {
            line.push(strike.data[glyph.offset + row * stride + (col >> 3)] & (0x80 >> (col & 7)) ? 1 : 0);
        }
        out.push(line);
    }
    return out;
}

function glyphRows(strike: PixelStrike, char: string): number[][] {
    const glyph = strike.glyphs.get(char.codePointAt(0)!);
    expect(glyph, `${char} at ${strike.size} px`).to.not.equal(undefined);
    return bitmap(strike, glyph!);
}

function runs(line: number[]): number[] {
    const out: number[] = [];
    let length = 0;
    for (const value of [...line, 0]) {
        if (value) {
            length++;
        } else if (length) {
            out.push(length);
            length = 0;
        }
    }
    return out;
}

const FOUR: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];
const EIGHT: [number, number][] = [...FOUR, [1, 1], [1, -1], [-1, 1], [-1, -1]];

function areas(cells: Set<string>, steps: [number, number][]): number {
    const left = new Set(cells);
    let count = 0;
    for (const start of cells) {
        if (!left.has(start)) {
            continue;
        }
        count++;
        left.delete(start);
        const stack = [start];
        while (stack.length > 0) {
            const [x, y] = stack.pop()!.split(',').map(Number);
            for (const [dx, dy] of steps) {
                const key = `${x + dx},${y + dy}`;
                if (left.has(key)) {
                    left.delete(key);
                    stack.push(key);
                }
            }
        }
    }
    return count;
}

function topology(rows: number[][]): { holes4: number; holes8: number; parts8: number; parts4: number } {
    const ink = new Set<string>();
    const free = new Set<string>();
    const height = rows.length;
    const width = height ? rows[0].length : 0;
    for (let y = -1; y <= height; y++) {
        for (let x = -1; x <= width; x++) {
            (rows[y]?.[x] ? ink : free).add(`${x},${y}`);
        }
    }
    if (ink.size === 0) {
        return { holes4: 0, holes8: 0, parts8: 0, parts4: 0 };
    }
    return {
        holes4: areas(free, FOUR) - 1,
        holes8: areas(free, EIGHT) - 1,
        parts8: areas(ink, EIGHT),
        parts4: areas(ink, FOUR),
    };
}

function sameShape(rows: number[][], reference: [number, number]): boolean {
    const t = topology(rows);
    const [holes, parts] = reference;
    if (t.holes4 === holes && t.parts8 === parts) {
        return true;
    }
    return t.holes8 === holes && t.parts8 <= parts && parts <= t.parts4;
}

function referenceShapes(cut: Cut): Record<string, [number, number]> {
    return JSON.parse(
        fs.readFileSync(path.join(REPO, 'scripts', 'pixelfont', `reference-${SOURCE[cut]}.json`), 'utf8'),
    ) as Record<string, [number, number]>;
}

function textElement(font: string, size: number, text: string, extra: Partial<TextElement> = {}): TextElement {
    return { type: 'text', id: 't', x: 2, y: 2, text, font, size, color: 'black', ...extra };
}

function layoutOf(...elements: TextElement[]): Layout {
    return { id: 'pixel', schema: 1, size: { w: 296, h: 128 }, elements };
}

function barlowTtf(cut: Cut): RenderFont {
    const file = `Barlow-${cut}.ttf`;
    return loadFont(file, fs.readFileSync(path.join(REPO, 'fonts', 'barlow', file)));
}

function renderContext(cut: Cut): Parameters<typeof renderLayout>[1] {
    const pixel = pixelRenderFont(pixelFont(cut));
    const ttf = barlowTtf(cut);
    return {
        width: 296,
        height: 128,
        palette: BWR,
        fonts: { [pixel.name]: pixel.metrics, [ttf.name]: ttf.metrics },
        renderFonts: { [pixel.name]: pixel, [ttf.name]: ttf },
    };
}

describe('pixel font', () => {
    describe('file and reader', () => {
        for (const cut of CUTS) {
            it(`${cut}: has all ${sizesOf(cut).length} sizes and the Barlow characters`, () => {
                const font = pixelFont(cut);
                expect(font.name).to.equal(`BarlowPixel-${cut}`);
                expect(font.strikes.map(strike => strike.size)).to.deep.equal(sizesOf(cut));
                for (const strike of font.strikes) {
                    expect(strike.glyphs.size, `${strike.size} px`).to.be.at.least(520);
                    for (const char of 'AZaz09äöüßÄÖÜ°µ²³€') {
                        expect(strike.glyphs.has(char.codePointAt(0)!), `${char} at ${strike.size} px`).to.equal(true);
                    }
                    expect(strike.ascent, `${strike.size} px`).to.equal(strike.size);
                }
            });

            it(`${cut}: the size list of the editor matches the file`, () => {
                expect(PIXEL_FONTS[`BarlowPixel-${cut}`]).to.deep.equal(sizesOf(cut));
            });

            it(`${cut}: no empty character (except space and no-break space)`, () => {
                for (const strike of pixelFont(cut).strikes) {
                    const empty = [...strike.glyphs]
                        .filter(([code, glyph]) => code !== 0x20 && code !== 0xa0 && glyph.height === 0)
                        .map(([code]) => code.toString(16));
                    expect(empty, `${strike.size} px`).to.deep.equal([]);
                }
            });
        }

        it('picks the largest size not above the text size, none below 10 px', () => {
            const font = pixelFont('SemiBold');
            expect(pixelStrike(font, 13)?.size).to.equal(13);
            expect(pixelStrike(font, 44)?.size).to.equal(41);
            expect(pixelStrike(font, 100)?.size).to.equal(80);
            expect(pixelStrike(font, 9)).to.equal(undefined);
        });

        it('keeps only the requested sizes in a subset that loads again', () => {
            const subset = subsetPixelFontData(rawFont('Regular'), [13, 16]);
            const font = loadAnyFont('BarlowPixel-Regular', subset);
            expect(font.pixelFont?.strikes.map(strike => strike.size)).to.deep.equal([13, 16]);
            expect(subset.length).to.be.below(20000);
            const full = strikeOf('Regular', 16);
            const part = pixelStrike(font.pixelFont!, 16)!;
            expect(Buffer.from(part.data).equals(Buffer.from(full.data))).to.equal(true);
        });

        it('names: pixel font names and their TrueType fallback', () => {
            expect(isPixelFontName('BarlowPixel-SemiBold')).to.equal(true);
            expect(isPixelFontName('Barlow-SemiBold.ttf')).to.equal(false);
            expect(isPixelFontName('calibrib16')).to.equal(false);
            expect(pixelFallbackName('BarlowPixel-Regular')).to.equal('Barlow-Regular.ttf');
            expect(pixelFallbackName('BarlowPixel-SemiBoldStrong')).to.equal('Barlow-SemiBold.ttf');
            expect(isPixelFontName('BarlowPixel-SemiBoldStrong')).to.equal(true);
        });

        it('lists the sizes per pixel font of a layout, also in groups and chart labels', () => {
            const sizes = pixelFontSizes([
                textElement('BarlowPixel-SemiBold', 16, 'a'),
                {
                    type: 'group',
                    id: 'g',
                    x: 0,
                    y: 0,
                    elements: [
                        textElement('BarlowPixel-SemiBold', 13, 'b'),
                        textElement('Barlow-SemiBold.ttf', 20, 'c'),
                    ],
                } as unknown as TextElement,
            ]);
            expect(sizes).to.deep.equal({ 'BarlowPixel-SemiBold': [13, 16] });
        });
    });

    describe('stroke widths', () => {
        for (const cut of CUTS) {
            it(`${cut}: stems of H, l, n, m, i and the bar of H as in the table, 0 and 8 by the rule for rounds`, () => {
                const problems: string[] = [];
                for (const size of sizesOf(cut)) {
                    const [, stem, bar] = STEMS[cut].filter(([from]) => from <= size).pop()!;
                    const strike = strikeOf(cut, size);
                    const H = glyphRows(strike, 'H');
                    const l = glyphRows(strike, 'l');
                    const n = glyphRows(strike, 'n');
                    const m = glyphRows(strike, 'm');
                    const i = glyphRows(strike, 'i');
                    const stems = [
                        ...runs(H[Math.floor(H.length * 0.8)]),
                        ...runs(l[Math.floor(l.length / 2)]),
                        ...runs(n[n.length - 2]),
                        ...runs(m[m.length - 2]),
                        ...runs(i[i.length - 2]),
                    ];
                    if (stems.some(width => width !== stem) || runs(m[m.length - 2]).length !== 3) {
                        problems.push(`${size} px stems ${stems.join('/')}, expected ${stem}`);
                    }
                    const bars = runs(H.map(row => row[Math.floor(row.length / 2)]));
                    if (bars.length !== 1 || bars[0] !== bar) {
                        problems.push(`${size} px bar ${bars.join('/')}, expected ${bar}`);
                    }
                    const extra = cut === 'SemiBoldStrong' ? 1 : 0;
                    for (const char of '08') {
                        const rows = glyphRows(strike, char);
                        const sides = runs(rows[Math.floor(rows.length / (char === '8' ? 4 : 2))]);
                        const crown = runs(rows.map(row => row[Math.floor(row.length / 2)]));
                        const ends = [crown[0], crown[crown.length - 1]];
                        const crownOk =
                            ends.every(width => width >= bar - extra && width <= Math.max(stem, bar) + extra) &&
                            crown.slice(1, -1).every(width => width >= 1 && width <= stem + 1 + extra);
                        const sidesOk = sides.every(width => width >= stem && width <= stem + extra);
                        if (sides.length !== 2 || !sidesOk || !crownOk) {
                            problems.push(`${size} px ${char} sides ${sides.join('/')} crown ${crown.join('/')}`);
                        }
                    }
                }
                expect(problems).to.deep.equal([]);
            });
        }
    });

    describe('shapes', () => {
        for (const cut of CUTS) {
            it(`${cut}: no stroke lost, broken or merged (core characters, holes and parts as at 200 px)`, () => {
                const reference = referenceShapes(cut);
                const problems: string[] = [];
                for (const size of sizesOf(cut)) {
                    const strike = strikeOf(cut, size);
                    for (const code of CORE) {
                        const char = String.fromCodePoint(code);
                        const glyph = strike.glyphs.get(code);
                        const expected = reference[code.toString(16).toUpperCase().padStart(4, '0')];
                        if (!glyph || !expected || (SHAPE_EXCEPTIONS[cut][char] ?? 0) >= size) {
                            continue;
                        }
                        if (!sameShape(bitmap(strike, glyph), expected)) {
                            problems.push(`${size} px ${char} (U+${code.toString(16)})`);
                        }
                    }
                }
                expect(problems).to.deep.equal([]);
            });

            it(`${cut}: all other characters as at 200 px, apart from the listed exceptions`, () => {
                const reference = referenceShapes(cut);
                const core = new Set(CORE);
                const problems: string[] = [];
                for (const size of sizesOf(cut)) {
                    const strike = strikeOf(cut, size);
                    for (const [code, glyph] of strike.glyphs) {
                        const expected = reference[code.toString(16).toUpperCase().padStart(4, '0')];
                        if (core.has(code) || !expected || OTHER_EXCEPTIONS.some(e => e.applies(code, size))) {
                            continue;
                        }
                        if (!sameShape(bitmap(strike, glyph), expected)) {
                            problems.push(`${size} px ${String.fromCodePoint(code)} (U+${code.toString(16)})`);
                        }
                    }
                }
                expect(problems).to.deep.equal([]);
            });

            it(`${cut}: diaeresis dots stay two separate dots`, () => {
                const problems: string[] = [];
                for (const size of sizesOf(cut)) {
                    const strike = strikeOf(cut, size);
                    for (const [char, base] of [
                        ['ä', 'a'],
                        ['ö', 'o'],
                        ['ü', 'u'],
                        ['Ä', 'A'],
                        ['Ö', 'O'],
                        ['Ü', 'U'],
                        ['ë', 'e'],
                        ['ï', 'ı'],
                        ['ÿ', 'y'],
                    ]) {
                        const glyph = strike.glyphs.get(char.codePointAt(0)!)!;
                        const baseTop = strike.glyphs.get(base.codePointAt(0)!)!.top;
                        const rows = bitmap(strike, glyph).slice(0, Math.max(0, glyph.top - baseTop));
                        const dots = new Set<string>();
                        rows.forEach((row, y) => row.forEach((v, x) => v && dots.add(`${x},${y}`)));
                        if (areas(dots, EIGHT) !== 2) {
                            problems.push(`${size} px ${char}`);
                        }
                    }
                }
                expect(problems).to.deep.equal([]);
            });
        }
    });

    describe('typesetting and drawing', () => {
        it('width: sum of the advances, space from the space glyph (0.2 em)', () => {
            const font = pixelRenderFont(pixelFont('SemiBold'));
            const strike = strikeOf('SemiBold', 16);
            const advance = (char: string): number => strike.glyphs.get(char.codePointAt(0)!)!.advance;
            expect(textWidth(font.metrics, 'Ab c', 16)).to.equal(advance('A') + advance('b') + 3 + advance('c'));
            expect(strike.glyphs.get(0x20)!.advance).to.equal(3);
            expect(strikeOf('SemiBold', 24).glyphs.get(0x20)!.advance).to.equal(5);
        });

        it('goes the image way, green with the hint, and draws only text and background colours', () => {
            const context = renderContext('SemiBold');
            const result = renderLayout(layoutOf(textElement('BarlowPixel-SemiBold', 16, REFERENCE_TEXT)), context);
            expect(result.compile.path).to.equal('image');
            expect(result.compile.pathReason).to.equal('pixel');
            expect(result.compile.level).to.equal('green');
            expect(result.compile.reports[0].reasons).to.include('pixel font: drawn as image');
            const used = new Set(result.raster.indices);
            expect([...used].sort()).to.deep.equal([0, 1]);
        });

        it('draws "48" different from "46" at 13 px (stage 4 case)', () => {
            const context = renderContext('SemiBold');
            const a = renderLayout(layoutOf(textElement('BarlowPixel-SemiBold', 13, '48')), context).raster;
            const b = renderLayout(layoutOf(textElement('BarlowPixel-SemiBold', 13, '46')), context).raster;
            expect(Buffer.from(a.indices).equals(Buffer.from(b.indices))).to.equal(false);
            const four = renderLayout(layoutOf(textElement('BarlowPixel-SemiBold', 13, '4')), context).raster;
            const eight = strikeOf('SemiBold', 13).glyphs.get(0x38)!;
            const six = strikeOf('SemiBold', 13).glyphs.get(0x36)!;
            expect(bitmap(strikeOf('SemiBold', 13), eight)).to.not.deep.equal(bitmap(strikeOf('SemiBold', 13), six));
            expect(four.indices.some(index => index === 1)).to.equal(true);
        });

        it('keeps the base line of the TrueType font: base line at y + size', () => {
            const context = renderContext('SemiBold');
            const raster = renderLayout(
                layoutOf(textElement('BarlowPixel-SemiBold', 20, 'H', { y: 10 })),
                context,
            ).raster;
            let bottom = -1;
            raster.indices.forEach((value, index) => {
                if (value === 1) {
                    bottom = Math.max(bottom, Math.floor(index / raster.width));
                }
            });
            expect(bottom).to.equal(10 + 20 - 1);
        });

        it('aligns centre and right on whole pixels', () => {
            const context = renderContext('Regular');
            const width = textWidth(context.renderFonts['BarlowPixel-Regular'].metrics, 'Küche', 16);
            const columnsOf = (align: 'left' | 'center' | 'right'): number[] => {
                const raster = renderLayout(
                    layoutOf(textElement('BarlowPixel-Regular', 16, 'Küche', { x: 100, align })),
                    context,
                ).raster;
                const cols = new Set<number>();
                raster.indices.forEach((value, index) => value === 1 && cols.add(index % raster.width));
                return [...cols].sort((a, b) => a - b);
            };
            const left = columnsOf('left');
            expect(columnsOf('right').map(col => col + width)).to.deep.equal(left);
            expect(columnsOf('center').map(col => col + Math.floor(width / 2))).to.deep.equal(left);
        });

        it('a size between pixel sizes uses the smaller one with a hint, below 10 px TrueType (yellow)', () => {
            const context = renderContext('SemiBold');
            const between = compileLayout(layoutOf(textElement('BarlowPixel-SemiBold', 44, 'x')), context);
            expect(between.reports[0].reasons).to.include(
                'pixel font BarlowPixel-SemiBold has no 44 px, drawn in 41 px',
            );
            const small = compileLayout(layoutOf(textElement('BarlowPixel-SemiBold', 8, 'x')), context);
            expect(small.reports[0].level).to.equal('yellow');
            expect(small.reports[0].reasons[0]).to.contain('drawn as TrueType Barlow-SemiBold.ttf');
            expect(JSON.stringify(small.draw)).to.contain('Barlow-SemiBold.ttf');
        });

        it('the strong cut has thicker horizontal strokes than SemiBold from 16 px', () => {
            for (const size of sizesOf('SemiBoldStrong')) {
                const ink = (cut: Cut): number =>
                    [...strikeOf(cut, size).glyphs.values()].reduce((sum, glyph) => {
                        return sum + bitmap(strikeOf(cut, size), glyph).flat().filter(Boolean).length;
                    }, 0);
                expect(ink('SemiBoldStrong'), `${size} px`).to.be.above(ink('SemiBold'));
            }
        });

        it('TrueType texts next to a pixel text are drawn sharp (image way)', () => {
            const context = renderContext('SemiBold');
            const result = renderLayout(
                layoutOf(
                    textElement('BarlowPixel-SemiBold', 16, 'a'),
                    textElement('Barlow-SemiBold.ttf', 30, 'b', { y: 40 }),
                ),
                context,
            );
            expect(result.compile.pathReason).to.equal('pixel');
        });
    });

    describe('reference images', () => {
        for (const cut of CUTS) {
            for (const size of sizesOf(cut)) {
                it(`${cut} ${size} px`, () => {
                    const font = pixelRenderFont(pixelFont(cut));
                    const width = textWidth(font.metrics, REFERENCE_TEXT, size) + 4;
                    const raster = renderFirmwareElements(
                        [{ text: [2, 2, REFERENCE_TEXT, font.name, 'black', 0, size] }],
                        {
                            width,
                            height: Math.ceil(size * 1.3) + 4,
                            palette: BW,
                            renderFonts: { [font.name]: font },
                        },
                    );
                    const file = path.join(FIXTURES, `${cut.toLowerCase()}-${size}.png`);
                    const actual = { width: raster.width, height: raster.height, rgb: rasterToRgb(raster) };
                    const png = encodePng(actual);
                    if (UPDATE) {
                        fs.mkdirSync(FIXTURES, { recursive: true });
                        fs.writeFileSync(file, png);
                    }
                    const expected = decodePng(fs.readFileSync(file));
                    expect([actual.width, actual.height]).to.deep.equal([expected.width, expected.height]);
                    expect(Buffer.from(actual.rgb).equals(Buffer.from(expected.rgb))).to.equal(true);
                });
            }
        }
    });
});

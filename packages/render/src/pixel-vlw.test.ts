import { expect } from 'chai';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { inflateSync } from 'node:zlib';
import { loadFont, type RenderFont } from './font';
import type { ChartElement, Layout, TextElement } from './model';
import { parsePixelFont, pixelAdvance, pixelRenderFont, type PixelFont, type PixelStrike } from './pixel-font';
import { drawPixelText } from './pixel-text';
import {
    PIXEL_VLW_CUTS,
    PIXEL_VLW_MAX_SIZE,
    buildPixelVlw,
    parsePixelVlwFileName,
    pixelVlwFileName,
    pixelVlwName,
    pixelVlwRenderFont,
} from './pixel-vlw';
import { createRaster, type Raster } from './raster';
import { renderWithSetup, type RenderSetup } from './setup';
import { Painter } from './shapes';
import { BW, BWR, REPO } from './support.test';
import { checkVlw, drawVlwText, parseVlw, vlwTextWidth } from './vlw';

const UPDATE = process.env.UPDATE_PIXEL_VLW_LIST === '1';
const LIST_FILE = path.join(REPO, 'scripts', 'pixelfont', 'vlw-sha256.json');
const CUTS = Object.keys(PIXEL_VLW_CUTS);
const fonts = new Map<string, PixelFont>();

function pixelFont(name: string): PixelFont {
    let font = fonts.get(name);
    if (!font) {
        font = parsePixelFont(
            new Uint8Array(inflateSync(fs.readFileSync(path.join(REPO, 'fonts', 'barlow-pixel', `${name}.bin`)))),
        );
        fonts.set(name, font);
    }
    return font;
}

function jsonStrikes(name: string): PixelStrike[] {
    return pixelFont(name).strikes.filter(strike => strike.size <= PIXEL_VLW_MAX_SIZE);
}

function hasOverhang(strike: PixelStrike, text: string): boolean {
    const chars = [...text].filter(char => char !== ' ');
    const first = strike.glyphs.get(chars[0].codePointAt(0)!);
    const last = strike.glyphs.get(chars[chars.length - 1].codePointAt(0)!);
    return (
        (!!first && first.height > 0 && first.left < 0) ||
        (!!last && last.height > 0 && last.left + last.width > last.advance)
    );
}

function pixels(draw: (painter: Painter) => void): Set<number> {
    const raster = createRaster(384, 168, [
        [255, 255, 255],
        [0, 0, 0],
    ]);
    const painter = new Painter(raster);
    painter.color = 1;
    draw(painter);
    const set = new Set<number>();
    raster.indices.forEach((value, index) => {
        if (value === 1) {
            set.add(index);
        }
    });
    return set;
}

function difference(a: Set<number>, b: Set<number>): number {
    let count = 0;
    for (const p of a) {
        if (!b.has(p)) {
            count++;
        }
    }
    for (const p of b) {
        if (!a.has(p)) {
            count++;
        }
    }
    return count;
}

const TEXTS = ['Grüße 21,5 °C', 'µg 48 % ÄÖ', 'Öl 7 % ü', 'a b', 'Wärme 100 %', 'x ', 'jö 5 °', 'Mai ï', 'x ď'];

describe('Pixel fonts as VLW files for the JSON way', () => {
    it('names every file within 24 characters and reads the names back', () => {
        for (const font of CUTS) {
            for (const strike of jsonStrikes(font)) {
                const file = pixelVlwFileName(font, strike.size)!;
                expect(file.length, file).to.be.at.most(24);
                expect(`/fonts/${file}`.length).to.be.at.most(32);
                expect(parsePixelVlwFileName(file)).to.deep.equal({
                    font,
                    size: strike.size,
                    version: PIXEL_VLW_CUTS[font].version,
                    current: true,
                });
            }
        }
        expect(pixelVlwName('BarlowPixel-SemiBold', 41)).to.equal(undefined);
        expect(pixelVlwName('BarlowPixel-SemiBold', 9)).to.equal(undefined);
        expect(pixelVlwName('Other-Font', 16)).to.equal(undefined);
        expect(pixelVlwName('BarlowPixel-Regular', 16)).to.equal('BarlowPx1-R-16');
        expect(parsePixelVlwFileName('BarlowPx0-SB-16.vlw.gz')).to.equal(undefined);
        expect(parsePixelVlwFileName('BarlowPx1-SB-41.vlw.gz')).to.equal(undefined);
        expect(parsePixelVlwFileName('BarlowPx1-SB-16.vlw')).to.equal(undefined);
        expect(parsePixelVlwFileName('BarlowPx2-SB-16.vlw.gz')?.current).to.equal(false);
        expect(pixelVlwRenderFont(pixelFont('BarlowPixel-SemiBoldStrong'), 13)).to.equal(undefined);
    });

    it('builds valid one-bit files whose space, glyph places and widths match the pixel font', () => {
        for (const font of CUTS) {
            for (const strike of jsonStrikes(font)) {
                const data = buildPixelVlw(strike);
                const check = checkVlw(data);
                const label = `${font} ${strike.size}`;
                expect(check.ok, label).to.equal(true);
                expect(check.oneBit, label).to.equal(true);
                expect(check.duplicateCodes, label).to.deep.equal([]);
                const vlw = parseVlw(data);
                expect(vlw.spaceWidth, label).to.equal(strike.glyphs.get(0x20)!.advance);
                for (const [code, glyph] of strike.glyphs) {
                    if (code <= 0x20 || glyph.height === 0) {
                        continue;
                    }
                    const out = vlw.glyphs.get(code)!;
                    expect(vlw.ascent - out.dY, `${label} U+${code.toString(16)}`).to.equal(strike.ascent - glyph.top);
                    expect(out.advance).to.equal(glyph.advance);
                }
                for (const text of TEXTS.filter(entry => !hasOverhang(strike, entry))) {
                    let sum = 0;
                    for (const char of text) {
                        sum += pixelAdvance(strike, char.codePointAt(0)!);
                    }
                    expect(vlwTextWidth(vlw, text), `${label} ${text}`).to.equal(sum);
                }
            }
        }
    });

    it('draws like the image way for texts without overhang at the text ends, left, centre and right', () => {
        for (const font of CUTS) {
            const pixel = pixelFont(font);
            for (const strike of jsonStrikes(font)) {
                const vlw = pixelVlwRenderFont(pixel, strike.size)!.vlwFont!;
                for (const text of TEXTS) {
                    for (const [x, align] of [
                        [2, 0],
                        [0, 0],
                        [192, 1],
                        [193, 1],
                        [382, 2],
                    ]) {
                        const image = pixels(painter => drawPixelText(painter, pixel, x, 20, text, align, strike.size));
                        const json = pixels(painter => drawVlwText(painter, vlw, x, 20, text, align));
                        const label = `${font} ${strike.size} "${text}" at ${x}/${align}`;
                        if (hasOverhang(strike, text)) {
                            expect(json.size, label).to.be.greaterThan(0);
                        } else {
                            expect(difference(image, json), label).to.equal(0);
                        }
                    }
                }
            }
        }
    });

    it('keeps the content of every file as listed (raise the version of a cut when it changes)', () => {
        const actual: Record<string, string> = {};
        for (const font of CUTS) {
            for (const strike of jsonStrikes(font)) {
                actual[pixelVlwName(font, strike.size)!] = createHash('sha256')
                    .update(buildPixelVlw(strike))
                    .digest('hex');
            }
        }
        if (UPDATE) {
            const before = fs.existsSync(LIST_FILE)
                ? (JSON.parse(fs.readFileSync(LIST_FILE, 'utf8')) as Record<string, string>)
                : {};
            const merged = { ...before, ...actual };
            const sorted = Object.fromEntries(
                Object.keys(merged)
                    .sort()
                    .map(key => [key, merged[key]]),
            );
            fs.writeFileSync(LIST_FILE, `${JSON.stringify(sorted, null, 4)}\n`);
        }
        const listed = JSON.parse(fs.readFileSync(LIST_FILE, 'utf8')) as Record<string, string>;
        for (const [name, sha] of Object.entries(actual)) {
            expect(listed[name], name).to.equal(sha);
        }
        expect(Object.keys(actual)).to.have.length(87);
    });
});

function text(font: string, size: number, value: string, extra: Partial<TextElement> = {}): TextElement {
    return { type: 'text', id: `t${size}${value}`, x: 2, y: 2, text: value, font, size, color: 'black', ...extra };
}

function layoutOf(...elements: (TextElement | ChartElement)[]): Layout {
    return { id: 'pixel-json', schema: 1, size: { w: 384, h: 168 }, elements };
}

function renderFontsOf(...cuts: string[]): Record<string, RenderFont> {
    const result: Record<string, RenderFont> = {};
    for (const cut of cuts) {
        const font = pixelRenderFont(pixelFont(cut));
        result[font.name] = font;
    }
    for (const file of ['Barlow-SemiBold.ttf', 'Barlow-Regular.ttf']) {
        result[file] = loadFont(file, fs.readFileSync(path.join(REPO, 'fonts', 'barlow', file)));
    }
    return result;
}

function setupWith(available: string[], extra: Partial<RenderSetup> = {}): RenderSetup {
    return {
        width: 384,
        height: 168,
        palette: BW,
        onAll: { 'Barlow-SemiBold.ttf': 'ttf' },
        textEngine: 'tinyttf',
        pixelJson: { available },
        ...extra,
    };
}

function black(raster: Raster): Set<number> {
    const set = new Set<number>();
    raster.indices.forEach((value, index) => {
        if (raster.colors[value][0] === 0) {
            set.add(index);
        }
    });
    return set;
}

describe('Pixel fonts on the JSON way (compiler)', () => {
    const fonts = renderFontsOf('BarlowPixel-SemiBold', 'BarlowPixel-Regular', 'BarlowPixel-SemiBoldStrong');
    const all = CUTS.flatMap(font => jsonStrikes(font).map(strike => pixelVlwName(font, strike.size)!));

    it('sends pixel texts as text elements with the VLW file name when every file is available', () => {
        const layout = layoutOf(
            text('BarlowPixel-SemiBold', 16, 'Grüße 21,5 °C'),
            text('BarlowPixel-Regular', 24, 'µg 48 %', { x: 192, y: 40, align: 'center' }),
            text('BarlowPixel-SemiBold', 13, 'Öl 7 % ü', { x: 382, y: 80, align: 'right' }),
        );
        const result = renderWithSetup(layout, setupWith(all), { renderFonts: fonts }).compile;
        expect(result.path).to.equal('json');
        expect(result.pathReason).to.equal('json');
        expect(result.level).to.equal('green');
        const texts = result.draw.filter(item => Array.isArray(item.text)).map(item => item.text);
        expect(texts.map(item => item[3])).to.deep.equal(['BarlowPx1-SB-16', 'BarlowPx1-R-24', 'BarlowPx1-SB-13']);
        expect(texts.map(item => item[5])).to.deep.equal([0, 1, 2]);
        expect(result.pixelFiles).to.deep.equal([
            'BarlowPx1-R-24.vlw.gz',
            'BarlowPx1-SB-13.vlw.gz',
            'BarlowPx1-SB-16.vlw.gz',
        ]);
        expect(result.reports.flatMap(report => report.reasons)).to.include(
            'pixel font: JSON way (BarlowPx1-SB-16.vlw.gz)',
        );
        expect(Object.keys(result.draw[0])).to.deep.equal(['text']);
    });

    it('draws the JSON way like the image way for texts without overhang', () => {
        const layout = layoutOf(
            text('BarlowPixel-SemiBold', 16, 'Grüße 21,5 °C'),
            text('BarlowPixel-Regular', 24, 'µg 48 % ÄÖ', { x: 192, y: 40, align: 'center' }),
            text('BarlowPixel-SemiBold', 13, 'Wärme 100 %', { x: 382, y: 80, align: 'right' }),
            text('BarlowPixel-Regular', 13, 'a b', { x: 193, y: 120, align: 'center' }),
        );
        const json = renderWithSetup(layout, setupWith(all), { renderFonts: fonts });
        const image = renderWithSetup(layout, setupWith([]), { renderFonts: fonts });
        expect(json.compile.path).to.equal('json');
        expect(image.compile.pathReason).to.equal('pixel');
        expect(difference(black(json.raster), black(image.raster))).to.equal(0);
    });

    it('goes the image way for the whole layout when one pixel text has no file, naming the file and AP', () => {
        const layout = layoutOf(
            text('BarlowPixel-SemiBold', 16, 'a b'),
            text('BarlowPixel-SemiBold', 24, 'c', { y: 40 }),
        );
        const setup = setupWith(['BarlowPx1-SB-16'], {
            pixelJson: {
                available: ['BarlowPx1-SB-16'],
                reasons: { 'BarlowPx1-SB-24': 'BarlowPx1-SB-24.vlw.gz missing on AP ap2' },
                missing: { 'BarlowPx1-SB-24.vlw.gz': ['ap2'] },
            },
        });
        const result = renderWithSetup(layout, setup, { renderFonts: fonts }).compile;
        expect(result.path).to.equal('image');
        expect(result.pathReason).to.equal('pixel');
        expect(result.level).to.equal('green');
        expect(result.pixelFiles).to.equal(undefined);
        const reasons = result.reports.flatMap(report => report.reasons);
        expect(reasons).to.include('pixel font: drawn as image, another pixel font text cannot go the JSON way');
        expect(reasons).to.include('pixel font: drawn as image, BarlowPx1-SB-24.vlw.gz missing on AP ap2');
        expect(JSON.stringify(result.draw)).not.to.contain('BarlowPx1');
    });

    it('goes the image way above 40 px, for a missing glyph, a blocked firmware and over 1 MB', () => {
        const reasonOf = (layout: Layout, setup = setupWith(all)): string[] => {
            const result = renderWithSetup(layout, setup, { renderFonts: fonts }).compile;
            expect(result.path).to.equal('image');
            return result.reports.flatMap(report => report.reasons);
        };
        expect(reasonOf(layoutOf(text('BarlowPixel-SemiBold', 41, 'a')))).to.include(
            'pixel font: drawn as image, JSON way only up to 40 px',
        );
        expect(reasonOf(layoutOf(text('BarlowPixel-SemiBold', 16, 'a\u3000b')))).to.include(
            'pixel font: drawn as image, no glyph for \u3000',
        );
        expect(
            reasonOf(
                layoutOf(text('BarlowPixel-SemiBold', 16, 'a')),
                setupWith(all, { pixelJson: { available: all, blocked: 'firmware of AP ap1 unknown or below 3.01' } }),
            ),
        ).to.include('pixel font: drawn as image, firmware of AP ap1 unknown or below 3.01');
        const big = layoutOf(
            text('BarlowPixel-SemiBold', 40, 'a'),
            text('BarlowPixel-Regular', 40, 'a', { y: 50 }),
            text('BarlowPixel-SemiBoldStrong', 40, 'a', { y: 100 }),
            text('BarlowPixel-SemiBold', 39, 'a', { y: 140 }),
        );
        expect(reasonOf(big)).to.include(
            'pixel font: drawn as image, pixel fonts of the layout need more than 1 MB on the AP',
        );
    });

    it('takes the next smaller file between sizes, TrueType below the smallest size and labels of a chart', () => {
        const strongSmall = renderWithSetup(layoutOf(text('BarlowPixel-SemiBoldStrong', 13, 'a')), setupWith(all), {
            renderFonts: fonts,
        }).compile;
        expect(strongSmall.path).to.equal('json');
        expect(JSON.stringify(strongSmall.draw)).to.contain('Barlow-SemiBold.ttf');
        const hour = 3_600_000;
        const chart: ChartElement = {
            type: 'chart',
            id: 'c',
            x: 40,
            y: 20,
            w: 300,
            h: 120,
            series: [{ source: { state: 's.a' } }],
            hours: 4,
            aggregate: 'average',
            min: 0,
            max: 10,
            labels: { font: 'BarlowPixel-Regular', size: 13, color: 'black' },
        };
        const withChart = renderWithSetup(layoutOf(chart), setupWith(all), {
            renderFonts: fonts,
            series: { c: [[1, 5, 9, 3].map((val, index) => ({ ts: index * hour + hour / 2, val }))] },
            now: 4 * hour,
        }).compile;
        expect(withChart.draw.some(item => Array.isArray(item.text))).to.equal(true);
        expect(withChart.path).to.equal('json');
        expect(JSON.stringify(withChart.draw)).to.contain('BarlowPx1-R-13');
        const between = renderWithSetup(layoutOf(text('BarlowPixel-SemiBold', 16.5, 'a')), setupWith(all), {
            renderFonts: fonts,
        }).compile;
        expect(JSON.stringify(between.draw)).to.contain('BarlowPx1-SB-16');
    });

    it('adds 0.1 s render time per distinct pixel file', () => {
        const one = renderWithSetup(
            layoutOf(text('BarlowPixel-SemiBold', 16, 'a'), text('BarlowPixel-SemiBold', 16, 'b', { y: 40 })),
            setupWith(all),
            { renderFonts: fonts },
        ).compile;
        const two = renderWithSetup(
            layoutOf(text('BarlowPixel-SemiBold', 16, 'a'), text('BarlowPixel-SemiBold', 24, 'b', { y: 40 })),
            setupWith(all),
            { renderFonts: fonts },
        ).compile;
        expect(Math.round((two.renderEstimate - one.renderEstimate) * 10) / 10).to.equal(0.1);
    });

    it('stays on the image way without pixelJson and stamps pixel texts when the image is forced', () => {
        const plain = renderWithSetup(
            layoutOf(text('BarlowPixel-SemiBold', 16, 'a')),
            { ...setupWith(all), pixelJson: undefined },
            {
                renderFonts: fonts,
            },
        ).compile;
        expect(plain.pathReason).to.equal('pixel');
        const forced = renderWithSetup(
            layoutOf(text('BarlowPixel-SemiBold', 16, 'a'), text('Barlow-SemiBold.ttf', 20, 'b', { y: 40 })),
            { ...setupWith(all), palette: BWR },
            { renderFonts: fonts, forceImage: true },
        ).compile;
        expect(forced.pathReason).to.equal('forced');
        expect(forced.pixelFiles).to.equal(undefined);
        expect(JSON.stringify(forced.draw)).not.to.contain('BarlowPx1');
    });
});

import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Rgb } from './colors';
import type { FirmwareElement } from './compiler';
import type { ChartPoint, Layout } from './model';
import { decodePng, encodePng } from './node/png';
import { compareImages, rasterToRgb, type Raster } from './raster';
import { renderFirmwareElements, renderLayout } from './render';
import { BW, BWR, BWR_GREY, BWRY, BWY, draw, RENDER_FIXTURES, SEVEN, signikaFont } from './support.test';

const FONT = 'Signika-SB.ttf';
const UPDATE = process.env.UPDATE_RENDER_FIXTURES === '1';

function expectReference(name: string, raster: Raster): void {
    const file = path.join(RENDER_FIXTURES, `${name}.png`);
    const rgb = rasterToRgb(raster);
    if (UPDATE) {
        fs.writeFileSync(file, encodePng({ width: raster.width, height: raster.height, rgb }));
    }
    const expected = decodePng(fs.readFileSync(file));
    const result = compareImages({ width: raster.width, height: raster.height, rgb }, expected);
    expect(result.differing, `${name}: ${result.differing} pixels differ`).to.equal(0);
}

function loadLayout(name: string): Layout {
    return JSON.parse(fs.readFileSync(path.join(RENDER_FIXTURES, `${name}.json`), 'utf8')) as Layout;
}

function renderReference(name: string, width: number, height: number, palette: Record<string, Rgb>): Raster {
    const font = signikaFont();
    const result = renderLayout(loadLayout(name), {
        width,
        height,
        palette,
        fonts: { [FONT]: font.metrics },
        renderFonts: { [FONT]: font },
        sharpTextBelowPx: 0,
    });
    expect(result.compile.ok).to.equal(true);
    expect(result.compile.path).to.equal('json');
    expect(JSON.stringify(result.compile.draw)).to.equal(result.compile.json);
    return result.raster;
}

function text(
    x: number,
    y: number,
    value: string,
    color: number | string,
    align: number,
    size: number,
): FirmwareElement {
    return { text: [x, y, value, FONT, color, align, size] };
}

function swatchElements(): FirmwareElement[] {
    const colors: (number | string)[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, '#ff8000', '#808080', '#3366cc'];
    const elements: FirmwareElement[] = [{ box: [0, 0, 140, 48, 4] }];
    colors.forEach((color, i) => {
        elements.push({ box: [2 + (i % 7) * 20, 2 + Math.floor(i / 7) * 16, 18, 14, color, 1, 1] });
    });
    elements.push(text(2, 34, 'Mix 12', 2, 0, 13), { circle: [110, 40, 6, 3, 9, 1] });
    return elements;
}

const HOUR = 3_600_000;
const CHART_NOW = 24 * HOUR;

function chartSeries(count: number, phase: number, gapFrom = -1, gapTo = -1): ChartPoint[] {
    const points: ChartPoint[] = [];
    for (let i = 0; i < count; i++) {
        const ts = CHART_NOW - 24 * HOUR + ((i + 0.5) * 24 * HOUR) / count;
        const val = i >= gapFrom && i < gapTo ? null : 18 + 4 * Math.sin(i / 9 + phase) + ((i * 7) % 5) / 4;
        points.push({ ts, val: val === null ? null : Math.round(val * 100) / 100 });
    }
    return points;
}

function chartLayout(labels: boolean): Layout {
    const label = labels ? { font: FONT, size: 16 } : undefined;
    return {
        schema: 1,
        elements: [
            {
                type: 'chart',
                id: 'day',
                x: 4,
                y: 4,
                w: 288,
                h: 64,
                hours: 24,
                aggregate: 'average',
                grid: { lines: 3, color: 'black' },
                labels: label,
                series: [
                    { source: { state: 'test.0.a' } },
                    { source: { state: 'test.0.b' }, color: 'red', style: 'step' },
                ],
            },
            {
                type: 'chart',
                id: 'span',
                x: 4,
                y: 74,
                w: 140,
                h: 50,
                hours: 24,
                aggregate: 'minmax',
                min: 10,
                max: 26,
                labels: label ? { ...label, decimals: 1, color: 'red' } : undefined,
                series: [{ source: { state: 'test.0.a' }, width: 2 }],
            },
            {
                type: 'chart',
                id: 'empty',
                x: 150,
                y: 74,
                w: 142,
                h: 50,
                hours: 6,
                aggregate: 'last',
                grid: { lines: 1 },
                labels: label,
                series: [{ source: { state: 'test.0.c' } }],
            },
        ],
    };
}

function chartSeriesData(): Record<string, ChartPoint[][]> {
    const minmax = chartSeries(140, 0, 60, 70).flatMap(point =>
        point.val === null
            ? [point]
            : [
                  { ts: point.ts - 1000, val: point.val - 1.5 },
                  { ts: point.ts + 1000, val: point.val + 1.5 },
              ],
    );
    return {
        day: [chartSeries(144, 0, 50, 56), chartSeries(48, 2)],
        span: [minmax],
        empty: [[]],
    };
}

function renderChart(labels: boolean, forceImage = false): ReturnType<typeof renderLayout> {
    const font = signikaFont();
    return renderLayout(chartLayout(labels), {
        width: 296,
        height: 128,
        palette: BWR,
        fonts: { [FONT]: font.metrics },
        renderFonts: { [FONT]: font },
        sharpTextBelowPx: 0,
        series: chartSeriesData(),
        now: CHART_NOW,
        forceImage,
    });
}

describe('Renderer reference images (frozen PNG, pixel exact)', () => {
    it('chart: lines, steps, spans, gaps, grid and labels (JSON way equals image way)', () => {
        const result = renderChart(true);
        expect(result.compile.path).to.equal('json');
        expect(result.compile.elements).to.be.within(400, 1200);
        expect(result.compile.reports.map(report => report.level)).to.deep.equal(['green', 'green', 'yellow']);
        expect(JSON.stringify(result.compile.draw)).to.equal(result.compile.json);
        const fromJson = renderFirmwareElements(JSON.parse(result.compile.json) as FirmwareElement[], {
            width: 296,
            height: 128,
            palette: BWR,
            renderFonts: { [FONT]: signikaFont() },
        });
        const compared = compareImages(
            { width: 296, height: 128, rgb: rasterToRgb(fromJson) },
            { width: 296, height: 128, rgb: rasterToRgb(result.raster) },
        );
        expect(compared.differing).to.equal(0);
        expectReference('chart-296x128', result.raster);

        const lines = renderChart(false);
        const image = renderChart(false, true);
        expect(image.compile.path).to.equal('image');
        const imageCompared = compareImages(
            { width: 296, height: 128, rgb: rasterToRgb(image.raster) },
            { width: 296, height: 128, rgb: rasterToRgb(lines.raster) },
        );
        expect(imageCompared.differing).to.equal(0);
    });

    it('ref-384x168 (BWR)', () => {
        expectReference('ref-384x168', renderReference('ref-384x168', 384, 168, BWR));
    });

    it('ref-296x128 (BWR)', () => {
        expectReference('ref-296x128', renderReference('ref-296x128', 296, 128, BWR));
    });

    it('ref-296x128 (BWRY)', () => {
        expectReference('ref-296x128-bwry', renderReference('ref-296x128', 296, 128, BWRY));
    });

    it('shapes: boxes with borders', () => {
        const elements: FirmwareElement[] = [];
        for (let i = 0; i < 5; i++) {
            elements.push({ box: [4 + i * 24, 4, 20, 16, i % 3] });
            elements.push({ box: [4 + i * 24, 26, 20, 16, 0, (i % 2) + 1, i + 1] });
        }
        expectReference('shapes-boxes', draw(elements, 128, 48, BWR));
    });

    it('shapes: rounded boxes', () => {
        const elements: FirmwareElement[] = [];
        for (let i = 0; i < 6; i++) {
            elements.push({ rbox: [4 + i * 30, 4, 26, 20, i * 2, 1] });
            elements.push({ rbox: [4 + i * 30, 30, 26, 22, i * 2 + 1, 2, 1, (i % 4) + 1] });
        }
        expectReference('shapes-rboxes', draw(elements, 184, 56, BWR));
    });

    it('shapes: lines in all directions', () => {
        const elements: FirmwareElement[] = [];
        for (let i = 0; i < 32; i++) {
            const angle = (i * Math.PI) / 16;
            const x = Math.round(40 + 36 * Math.cos(angle));
            const y = Math.round(40 + 36 * Math.sin(angle));
            elements.push({ line: i % 2 === 0 ? [40, 40, x, y, 1] : [x, y, 40, 40, 2] });
        }
        expectReference('shapes-lines', draw(elements, 81, 81, BWR));
    });

    it('shapes: triangles', () => {
        const elements: FirmwareElement[] = [
            { triangle: [4, 40, 30, 4, 56, 40, 1] },
            { triangle: [60, 4, 100, 10, 70, 44, 2] },
            { triangle: [104, 4, 140, 4, 122, 44, 1] },
            { triangle: [144, 44, 150, 2, 180, 30, 2] },
            { triangle: [184, 20, 220, 20, 200, 20, 1] },
            { triangle: [184, 40, 230, 24, 186, 44, 1] },
        ];
        expectReference('shapes-triangles', draw(elements, 232, 48, BWR));
    });

    it('shapes: circles with borders', () => {
        const elements: FirmwareElement[] = [];
        let x = 2;
        for (let r = 0; r <= 14; r += 2) {
            elements.push({ circle: [x + r, 16, r, 1] });
            elements.push({ circle: [x + r, 50, r, 2, 1, Math.min(r, (r % 4) + 1)] });
            x += 2 * r + 4;
        }
        expectReference('shapes-circles', draw(elements, x, 68, BWR));
    });

    it('shapes: polygon, ellipse, dashed and wide lines from the layout model', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'polygon',
                    points: [
                        [10, 50],
                        [40, 6],
                        [70, 50],
                        [40, 34],
                    ],
                    fill: 'black',
                    border: 'red',
                },
                { type: 'circle', x: 110, y: 28, rx: 30, ry: 16, fill: 'red', border: 'black', borderWidth: 2 },
                { type: 'line', x1: 150, y1: 6, x2: 230, y2: 50, color: 'black', width: 3 },
                { type: 'line', x1: 150, y1: 54, x2: 230, y2: 54, color: 'red', dash: [5, 3] },
                { type: 'box', x: 236, y: 6, w: 40, h: 44, border: 'black', borderWidth: 2, radius: 6 },
            ],
        };
        const result = renderLayout(layout, {
            width: 280,
            height: 60,
            palette: BWR,
            fonts: {},
            renderFonts: {},
        });
        expectReference('shapes-layout', result.raster);
    });

    it('text: sizes', () => {
        const elements: FirmwareElement[] = [];
        let y = 0;
        for (const size of [10, 13, 16, 20, 26, 34, 48]) {
            elements.push(text(2, y, `Hamburg 0123 ${size}`, 1, 0, size));
            y += size + 2;
        }
        expectReference('text-sizes', draw(elements, 300, y, BW));
    });

    it('text: alignment', () => {
        const elements: FirmwareElement[] = [
            { line: [100, 0, 100, 80, 2] },
            text(100, 2, 'left 1,5', 1, 0, 22),
            text(100, 28, 'centre 2,5', 1, 1, 22),
            text(100, 54, 'right 3,5', 1, 2, 22),
        ];
        expectReference('text-align', draw(elements, 200, 80, BWR));
    });

    it('text: left cut and wrap at the right edge', () => {
        const elements: FirmwareElement[] = [text(30, 2, 'ƒĩī ƒ', 1, 0, 30), text(8, 40, 'Wrap at the edge', 2, 0, 20)];
        expectReference('text-clip-wrap', draw(elements, 120, 90, BWR));
    });

    it('text: special characters', () => {
        const elements: FirmwareElement[] = [
            text(2, 2, 'ÄÖÜ äöü ß € 21,5 °C', 1, 0, 22),
            text(2, 30, 'a　b \u{1F600} ½', 1, 0, 22),
        ];
        expectReference('text-special', draw(elements, 220, 58, BW));
    });

    it('text: colours on coloured ground', () => {
        const elements: FirmwareElement[] = [
            { box: [0, 0, 200, 28, 1] },
            text(4, 3, 'White on black', 0, 0, 20),
            { box: [0, 28, 200, 28, 2] },
            text(4, 31, 'Black on red', 1, 0, 20),
            text(4, 58, 'Red on white', 2, 0, 20),
        ];
        expectReference('text-colors', draw(elements, 200, 84, BWR));
    });

    const palettes: [string, Record<string, Rgb>, number | undefined][] = [
        ['palette-bw', BW, undefined],
        ['palette-bwr', BWR, undefined],
        ['palette-bwy', BWY, undefined],
        ['palette-bwry', BWRY, undefined],
        ['palette-bwr-grey', BWR_GREY, undefined],
        ['palette-seven', SEVEN, undefined],
        ['palette-tft16', BWR, 16],
    ];
    for (const [name, palette, bpp] of palettes) {
        it(`palette image ${name}`, () => {
            expectReference(name, draw(swatchElements(), 140, 48, palette, bpp));
        });
    }
});

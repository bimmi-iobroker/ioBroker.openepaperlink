import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadFont } from '../src/font';
import type { Layout } from '../src/model';
import { encodeJpeg } from '../src/node/jpeg';
import { renderLayout, type RenderContext } from '../src/render';

const RUNS = 25;
const repo = path.join(__dirname, '..', '..', '..');
const font = loadFont(
    'Signika-SB.ttf',
    fs.readFileSync(path.join(repo, 'test', 'fixtures', 'fonts', 'signika', 'Signika-SB.ttf')),
);
const layout = JSON.parse(
    fs.readFileSync(path.join(repo, 'test', 'fixtures', 'render', 'ref-296x128.json'), 'utf8'),
) as Layout;
const context: RenderContext = {
    width: 296,
    height: 128,
    palette: { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] },
    fonts: { 'Signika-SB.ttf': font.metrics },
    renderFonts: { 'Signika-SB.ttf': font },
};

function stats(times: number[]): string {
    const sorted = [...times].sort((a, b) => a - b);
    const median =
        sorted.length % 2
            ? sorted[(sorted.length - 1) / 2]
            : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    return `median ${median.toFixed(2)} ms, min ${sorted[0].toFixed(2)} ms, max ${sorted[sorted.length - 1].toFixed(2)} ms`;
}

const warmup = renderLayout(layout, context);
encodeJpeg(warmup.raster);
const renderTimes: number[] = [];
for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    renderLayout(layout, context);
    renderTimes.push(performance.now() - start);
}
const jpegTimes: number[] = [];
let jpegBytes = 0;
for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    jpegBytes = encodeJpeg(warmup.raster).length;
    jpegTimes.push(performance.now() - start);
}
console.log(`render ref-296x128 (${RUNS} runs after warm-up): ${stats(renderTimes)}`);
console.log(`JPEG q100 4:4:4 (${jpegBytes} bytes): ${stats(jpegTimes)}`);

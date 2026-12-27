import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { compileLayout } from './compiler';
import type { Layout } from './model';
import { readFontMetrics } from './ttf';

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (...parts: string[]): ReturnType<typeof readFontMetrics> =>
    readFontMetrics(new Uint8Array(fs.readFileSync(path.join(ROOT, ...parts))));

describe('Fonts the AP firmware can read', () => {
    it('counts nested or scaled composite glyphs', () => {
        expect(
            read('test', 'fixtures', 'fonts', 'barlow-original', 'Barlow-SemiBold.ttf').unsafeComposites,
        ).to.be.greaterThan(80);
        expect(read('fonts', 'barlow', 'Barlow-SemiBold.ttf').unsafeComposites).to.equal(0);
        expect(read('fonts', 'barlow', 'Barlow-Regular.ttf').unsafeComposites).to.equal(0);
        expect(read('fonts', 'signika', 'Signika-SB.ttf').unsafeComposites).to.equal(0);
        expect(read('fonts', 'weathericons', 'weathericons.ttf').unsafeComposites).to.equal(0);
        expect(read('fonts', 'mdi', 'oepl-mdi.ttf').unsafeComposites).to.equal(0);
        expect(read('fonts', 'mdi', 'oepl-mdi-2.ttf').unsafeComposites).to.equal(0);
        expect(read('fonts', 'mdi', 'oepl-mdi-3.ttf').unsafeComposites).to.equal(0);
    });

    it('never sends text in such a font the JSON way', () => {
        const unsafe = read('test', 'fixtures', 'fonts', 'barlow-original', 'Barlow-SemiBold.ttf');
        const layout: Layout = {
            schema: 1,
            elements: [{ type: 'text', x: 4, y: 4, text: 'SCHÄRFE', font: 'Barlow-SemiBold.ttf', size: 20 }],
        };
        const palette = {
            white: [255, 255, 255] as [number, number, number],
            black: [0, 0, 0] as [number, number, number],
        };
        const result = compileLayout(layout, {
            width: 296,
            height: 128,
            palette,
            fonts: { 'Barlow-SemiBold.ttf': unsafe },
        });
        expect(result.path).to.equal('image');
        expect(result.pathReason).to.equal('red');
        expect(result.reports[0].reasons.join(' ')).to.match(/cannot read/);
        const safe = compileLayout(layout, {
            width: 296,
            height: 128,
            palette,
            fonts: { 'Barlow-SemiBold.ttf': read('fonts', 'barlow', 'Barlow-SemiBold.ttf') },
        });
        expect(safe.path).to.equal('json');
    });

    it('keeps a layout with VLW text out of the sharp image way (VLW cannot be drawn as image)', () => {
        const metrics = read('fonts', 'signika', 'Signika-SB.ttf');
        const palette = {
            white: [255, 255, 255] as [number, number, number],
            black: [0, 0, 0] as [number, number, number],
        };
        const layout: Layout = {
            schema: 1,
            elements: [
                { type: 'text', x: 4, y: 4, text: 'Head', font: 'bahnschrift20.vlw', size: 20 },
                { type: 'text', x: 4, y: 40, text: 'small', font: 'Signika-SB.ttf', size: 11 },
            ],
        };
        const fonts = { 'Signika-SB.ttf': metrics, 'bahnschrift20.vlw': 'vlw' as const };
        expect(compileLayout(layout, { width: 296, height: 128, palette, fonts }).path).to.equal('json');
        const without: Layout = { ...layout, elements: [layout.elements[1]] };
        expect(compileLayout(without, { width: 296, height: 128, palette, fonts }).pathReason).to.equal('sharp');
    });

    it('keeps the direction of the last change when another state causes the send', () => {
        const palette = {
            white: [255, 255, 255] as [number, number, number],
            black: [0, 0, 0] as [number, number, number],
        };
        const layout: Layout = {
            schema: 1,
            elements: [
                {
                    type: 'trend',
                    id: 't',
                    x: 0,
                    y: 0,
                    w: 30,
                    h: 30,
                    source: { state: 'test.0.level' },
                    mode: 'previous',
                    style: 'arrow',
                },
            ],
        };
        const run = (val: number, previous?: Record<string, number | { last: number; before?: number }>): string =>
            compileLayout(layout, {
                width: 64,
                height: 64,
                palette,
                fonts: {},
                states: { 'test.0.level': { val } },
                previous,
            }).json;
        const up = run(5, { t: 3 });
        const down = run(1, { t: 3 });
        const steady = run(3, { t: 3 });
        expect(up).to.not.equal(down);
        expect(run(5, { t: { last: 5, before: 3 } })).to.equal(up);
        expect(run(5, { t: { last: 5 } })).to.equal(steady);
        expect(run(1, { t: { last: 5, before: 3 } })).to.equal(down);
    });
});

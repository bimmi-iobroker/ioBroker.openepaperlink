import { expect } from 'chai';
import { decode } from 'jpeg-js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Layout } from '../model';
import { nearestColorIndex, type Raster } from '../raster';
import { renderLayout } from '../render';
import { BWR, draw, RENDER_FIXTURES, SEVEN, signikaFont } from '../support.test';
import { encodeJpeg } from './jpeg';

function startOfFrame(jpeg: Buffer): { marker: number; components: { id: number; sampling: number }[] } {
    let offset = 2;
    while (offset < jpeg.length) {
        const marker = jpeg.readUInt16BE(offset);
        const length = jpeg.readUInt16BE(offset + 2);
        if (marker >= 0xffc0 && marker <= 0xffcf && marker !== 0xffc4 && marker !== 0xffc8 && marker !== 0xffcc) {
            const count = jpeg[offset + 9];
            const components = [];
            for (let i = 0; i < count; i++) {
                components.push({ id: jpeg[offset + 10 + i * 3], sampling: jpeg[offset + 11 + i * 3] });
            }
            return { marker, components };
        }
        offset += 2 + length;
    }
    throw new Error('no start of frame');
}

function roundTrip(raster: Raster): number {
    const decoded = decode(encodeJpeg(raster), { useTArray: true });
    expect(decoded.width).to.equal(raster.width);
    expect(decoded.height).to.equal(raster.height);
    let differing = 0;
    for (let i = 0; i < raster.indices.length; i++) {
        const rgb: [number, number, number] = [decoded.data[i * 4], decoded.data[i * 4 + 1], decoded.data[i * 4 + 2]];
        if (nearestColorIndex(rgb, raster.colors) !== raster.indices[i]) {
            differing++;
        }
    }
    return differing;
}

describe('JPEG encoding for the image way', () => {
    const font = signikaFont();
    const layout = JSON.parse(fs.readFileSync(path.join(RENDER_FIXTURES, 'ref-384x168.json'), 'utf8')) as Layout;
    const raster = renderLayout(layout, {
        width: 384,
        height: 168,
        palette: BWR,
        fonts: { 'Signika-SB.ttf': font.metrics },
        renderFonts: { 'Signika-SB.ttf': font },
    }).raster;

    it('writes baseline (SOF0) with three components and sampling factor 0x11 each (4:4:4)', () => {
        const frame = startOfFrame(encodeJpeg(raster));
        expect(frame.marker).to.equal(0xffc0);
        expect(frame.components).to.have.length(3);
        expect(frame.components.map(c => c.sampling)).to.deep.equal([0x11, 0x11, 0x11]);
    });

    it('decodes back to exactly the raster when mapped to the nearest palette colour (BWR)', () => {
        expect(roundTrip(raster)).to.equal(0);
    });

    it('decodes back to exactly the raster with seven colours', () => {
        const elements = [0, 1, 2, 3, 8, 9, '#ff8000'].map((color, i) => ({ box: [i * 8, 0, 8, 16, color] }));
        elements.push({ text: [2, 0, 'Abc', 'Signika-SB.ttf', 9, 0, 14] } as never);
        expect(roundTrip(draw(elements, 56, 16, SEVEN))).to.equal(0);
    });
});

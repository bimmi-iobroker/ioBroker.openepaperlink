import { expect } from 'chai';
import { compareImages, createRaster, rasterToRgb, turnRaster, type RgbImageLike } from './raster';

function image(width: number, height: number, dark: [number, number][]): RgbImageLike {
    const rgb = new Uint8Array(width * height * 3).fill(255);
    for (const [x, y] of dark) {
        rgb.fill(0, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
    return { width, height, rgb };
}

describe('Raster helpers', () => {
    it('starts white and converts indices to RGB', () => {
        const raster = createRaster(2, 1, [
            [0, 0, 0],
            [255, 255, 255],
            [255, 0, 0],
        ]);
        expect(Array.from(raster.indices)).to.deep.equal([1, 1]);
        raster.indices[1] = 2;
        expect(Array.from(rasterToRgb(raster))).to.deep.equal([255, 255, 255, 255, 0, 0]);
    });

    it('counts differing pixels and those away from glyph edges', () => {
        const a = image(6, 4, [[1, 1]]);
        const b = image(6, 4, [
            [2, 2],
            [5, 0],
        ]);
        const mask = new Uint8Array(24);
        mask[1 * 6 + 1] = 1;
        expect(compareImages(a, b, mask)).to.deep.equal({
            total: 24,
            differing: 3,
            percent: 12.5,
            outsideGlyphEdges: 1,
        });
        expect(compareImages(a, b).outsideGlyphEdges).to.equal(3);
        expect(compareImages(a, a)).to.deep.equal({ total: 24, differing: 0, percent: 0, outsideGlyphEdges: 0 });
    });

    it('turns a raster a quarter turn clockwise, four turns give the first one', () => {
        const raster = createRaster(2, 3, [
            [0, 0, 0],
            [255, 255, 255],
        ]);
        raster.indices.set([0, 1, 2, 3, 4, 5]);
        raster.textMask.set([1, 0, 0, 0, 0, 0]);
        const turned = turnRaster(raster);
        expect([turned.width, turned.height]).to.deep.equal([3, 2]);
        expect(Array.from(turned.indices)).to.deep.equal([4, 2, 0, 5, 3, 1]);
        expect(Array.from(turned.textMask)).to.deep.equal([0, 0, 1, 0, 0, 0]);
        expect(turnRaster(turnRaster(turnRaster(turned)))).to.deep.equal(raster);
    });

    it('rejects images of different size', () => {
        expect(() => compareImages(image(2, 2, []), image(3, 2, []))).to.throw('sizes differ');
    });
});

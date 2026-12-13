import { expect } from 'chai';
import { accentColor, firmwareColor, type Rgb } from './colors';
import { compileLayout, type FirmwareElement } from './compiler';
import type { Layout } from './model';
import { BW, BWR, BWR_GREY, BWRY, BWY, draw, SEVEN } from './support.test';

const SWATCHES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, '#ff8000', '#808080', 'red', ''] as const;

function swatchIndices(palette: Record<string, Rgb>, bpp?: number): { indices: number[]; colors: Rgb[] } {
    const elements: FirmwareElement[] = SWATCHES.map((color, i) => ({ box: [i, 0, 1, 1, color] }));
    const raster = draw(elements, SWATCHES.length, 1, palette, bpp);
    return { indices: Array.from(raster.indices), colors: raster.colors };
}

function jsonColors(palette: Record<string, Rgb>, colors: string[]): (number | string)[] {
    const layout: Layout = {
        schema: 1,
        elements: colors.map((fill, i) => ({ type: 'box', x: i, y: 0, w: 1, h: 1, fill })),
    };
    const result = compileLayout(layout, { width: 20, height: 4, palette, fonts: {} });
    return result.draw.map(element => element.box[4]);
}

describe('Renderer palettes (raster indices and JSON colours)', () => {
    it('palette BW', () => {
        const { indices, colors } = swatchIndices(BW);
        expect(colors).to.deep.equal([
            [255, 255, 255],
            [0, 0, 0],
        ]);
        expect(indices).to.deep.equal([0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 0, 1, 1]);
        expect(jsonColors(BW, ['white', 'black', '#808080'])).to.deep.equal([0, 1, '#808080']);
    });

    it('palette BWR', () => {
        const { indices } = swatchIndices(BWR);
        expect(indices).to.deep.equal([0, 1, 2, 0, 0, 1, 2, 2, 0, 1, 2, 2, 0, 2, 1]);
        expect(jsonColors(BWR, ['white', 'black', 'red'])).to.deep.equal([0, 1, 2]);
    });

    it('palette BWY (yellow at index 2, JSON colour 3)', () => {
        const { indices } = swatchIndices(BWY);
        expect(indices).to.deep.equal([0, 1, 1, 2, 0, 1, 2, 2, 2, 1, 2, 2, 0, 1, 1]);
        expect(jsonColors(BWY, ['white', 'black', 'yellow'])).to.deep.equal([0, 1, 3]);
    });

    it('palette BWRY', () => {
        const { indices } = swatchIndices(BWRY);
        expect(indices).to.deep.equal([0, 1, 2, 3, 0, 1, 2, 3, 3, 1, 2, 3, 0, 2, 1]);
        expect(jsonColors(BWRY, ['white', 'black', 'red', 'yellow'])).to.deep.equal([0, 1, 2, 3]);
    });

    it('palette BWR grey (grey pixels never become red)', () => {
        const { indices } = swatchIndices(BWR_GREY);
        expect(indices).to.deep.equal([0, 1, 2, 0, 3, 3, 3, 3, 3, 1, 3, 3, 3, 2, 1]);
        expect(jsonColors(BWR_GREY, ['gray', 'red'])).to.deep.equal(['#969696', 2]);
    });

    it('palette seven colours (black first)', () => {
        const { indices, colors } = swatchIndices(SEVEN);
        expect(colors[0]).to.deep.equal([0, 0, 0]);
        expect(indices).to.deep.equal([1, 0, 4, 5, 1, 0, 6, 6, 2, 3, 6, 6, 1, 4, 0]);
        expect(jsonColors(SEVEN, ['white', 'black', 'green', 'blue', 'orange'])).to.deep.equal([0, 1, 8, 9, '#ff8000']);
    });

    it('palette empty colortable falls back to black and white', () => {
        const { indices, colors } = swatchIndices({});
        expect(colors).to.deep.equal([
            [255, 255, 255],
            [0, 0, 0],
        ]);
        expect(indices).to.deep.equal(swatchIndices(BW).indices);
        expect(jsonColors({}, ['white', 'black'])).to.deep.equal([0, 1]);
    });

    it('palette TFT 16 bpp keeps every colour as RGB565', () => {
        const { indices, colors } = swatchIndices(BWR, 16);
        expect(indices.slice(0, 3)).to.deep.equal([0, 1, 2]);
        expect(colors.slice(3)).to.deep.equal([
            [255, 255, 0],
            [189, 190, 189],
            [123, 125, 123],
            [255, 121, 123],
            [132, 130, 0],
            [0, 255, 0],
            [0, 0, 255],
            [255, 125, 0],
            [255, 130, 0],
            [132, 130, 132],
        ]);
        expect(indices).to.deep.equal([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 2, 1]);
        expect(jsonColors(BWR, ['red', '#808080'])).to.deep.equal([2, '#808080']);
    });
});

describe('Colour "accent"', () => {
    function accentBoxes(palette: Record<string, Rgb>, bpp?: number): (number | string)[] {
        const layout: Layout = {
            schema: 1,
            elements: [{ type: 'box', x: 0, y: 0, w: 1, h: 1, fill: 'accent' }],
        };
        const result = compileLayout(layout, { width: 20, height: 20, palette, fonts: {}, bpp });
        expect(result.reports.flatMap(report => report.reasons)).not.to.include.members([
            'colour accent is not in the tag palette (the AP dithers it)',
        ]);
        return result.draw.filter(element => 'box' in element).map(element => element.box[4]);
    }

    it('is red on tags with red, yellow on tags with yellow only, black otherwise', () => {
        expect(accentColor(BWR)).to.equal('red');
        expect(accentColor(BWRY)).to.equal('red');
        expect(accentColor(BWR_GREY)).to.equal('red');
        expect(accentColor(SEVEN)).to.equal('red');
        expect(accentColor(BWY)).to.equal('yellow');
        expect(accentColor(BW)).to.equal('black');
        expect(accentColor({})).to.equal('black');
    });

    it('stays black on 1 bit tags even when the colour table lists red (tag type 58)', () => {
        expect(accentColor(BWR, 1)).to.equal('black');
        expect(accentColor(BWR, 2)).to.equal('red');
        expect(accentColor(BWY, 16)).to.equal('yellow');
    });

    it('resolves to an exact palette colour on the JSON way', () => {
        expect(firmwareColor('accent', BWR)).to.deep.equal({ value: 2, exact: true });
        expect(firmwareColor('Accent', BWY)).to.deep.equal({ value: 3, exact: true });
        expect(firmwareColor('accent', BW)).to.deep.equal({ value: 1, exact: true });
        expect(firmwareColor('accent', BWR, 1)).to.deep.equal({ value: 1, exact: true });
        expect(accentBoxes(BWR)).to.deep.equal([2]);
        expect(accentBoxes(BWY)).to.deep.equal([3]);
        expect(accentBoxes(BW)).to.deep.equal([1]);
        expect(accentBoxes(BWR, 1)).to.deep.equal([1]);
    });

    it('draws the accent pixel in the red, yellow or black palette entry', () => {
        const elements: FirmwareElement[] = [{ box: [0, 0, 1, 1, firmwareColor('accent', BWRY)!.value] }];
        expect(Array.from(draw(elements, 1, 1, BWRY).indices)).to.deep.equal([2]);
        const yellow: FirmwareElement[] = [{ box: [0, 0, 1, 1, firmwareColor('accent', BWY)!.value] }];
        expect(Array.from(draw(yellow, 1, 1, BWY).indices)).to.deep.equal([2]);
    });
});

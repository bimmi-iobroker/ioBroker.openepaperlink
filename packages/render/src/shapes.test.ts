import { expect } from 'chai';
import { draw, matrix } from './support.test';

describe('Renderer shapes (pixel matrices, 0 white, 1 black)', () => {
    it('fills a box', () => {
        expect(matrix(draw([{ box: [1, 1, 6, 4, 1] }], 8, 6))).to.deep.equal([
            '00000000',
            '01111110',
            '01111110',
            '01111110',
            '01111110',
            '00000000',
        ]);
    });

    it('draws the border of a box inside the box', () => {
        expect(matrix(draw([{ box: [0, 0, 9, 7, 0, 1, 2] }], 9, 7))).to.deep.equal([
            '111111111',
            '111111111',
            '110000011',
            '110000011',
            '110000011',
            '111111111',
            '111111111',
        ]);
    });

    it('ignores the border of a box with only six values', () => {
        expect(matrix(draw([{ box: [0, 0, 4, 3, 0, 1] }], 4, 3))).to.deep.equal(['0000', '0000', '0000']);
    });

    it('fills a rounded box', () => {
        expect(matrix(draw([{ rbox: [0, 0, 12, 9, 3, 1] }], 12, 9))).to.deep.equal([
            '001111111100',
            '011111111110',
            '111111111111',
            '111111111111',
            '111111111111',
            '111111111111',
            '111111111111',
            '011111111110',
            '001111111100',
        ]);
    });

    it('draws the border of a rounded box with shrinking radius', () => {
        expect(matrix(draw([{ rbox: [0, 0, 12, 9, 3, 0, 1, 2] }], 12, 9))).to.deep.equal([
            '001111111100',
            '011111111110',
            '110000000011',
            '110000000011',
            '110000000011',
            '110000000011',
            '110000000011',
            '011111111110',
            '001111111100',
        ]);
    });

    it('draws a one pixel line including both end points, independent of the direction', () => {
        const expected = ['110000000', '001110000', '000001100', '000000011', '000000000'];
        expect(matrix(draw([{ line: [0, 0, 8, 3, 1] }], 9, 5))).to.deep.equal(expected);
        expect(matrix(draw([{ line: [8, 3, 0, 0, 1] }], 9, 5))).to.deep.equal(expected);
    });

    it('draws a steep line along the vertical axis', () => {
        expect(matrix(draw([{ line: [0, 0, 3, 8, 1] }], 5, 9))).to.deep.equal([
            '10000',
            '10000',
            '01000',
            '01000',
            '01000',
            '00100',
            '00100',
            '00010',
            '00010',
        ]);
    });

    it('fills a triangle with a flat bottom', () => {
        expect(matrix(draw([{ triangle: [1, 5, 7, 5, 4, 1, 1] }], 9, 7))).to.deep.equal([
            '000000000',
            '000010000',
            '000010000',
            '000111000',
            '001111100',
            '011111110',
            '000000000',
        ]);
    });

    it('fills an arbitrary triangle with truncated edge positions', () => {
        expect(matrix(draw([{ triangle: [0, 0, 8, 2, 3, 6, 1] }], 9, 7))).to.deep.equal([
            '100000000',
            '111110000',
            '011111111',
            '011111110',
            '001111100',
            '001111000',
            '000100000',
        ]);
    });

    it('draws a triangle on one row as a line', () => {
        expect(matrix(draw([{ triangle: [5, 1, 1, 1, 3, 1, 1] }], 7, 3))).to.deep.equal([
            '0000000',
            '0111110',
            '0000000',
        ]);
    });

    it('fills a circle', () => {
        expect(matrix(draw([{ circle: [4, 4, 4, 1] }], 9, 9))).to.deep.equal([
            '000111000',
            '001111100',
            '011111110',
            '111111111',
            '111111111',
            '111111111',
            '011111110',
            '001111100',
            '000111000',
        ]);
    });

    it('draws a one pixel circle outline', () => {
        expect(matrix(draw([{ circle: [4, 4, 3, 0, 1, 1] }], 9, 9))).to.deep.equal([
            '000000000',
            '000111000',
            '001000100',
            '010000010',
            '010000010',
            '010000010',
            '001000100',
            '000111000',
            '000000000',
        ]);
    });

    it('draws a wider circle border as concentric rings with the gaps of the AP', () => {
        expect(matrix(draw([{ circle: [5, 5, 5, 0, 1, 2] }], 11, 11))).to.deep.equal([
            '00011111000',
            '00101110100',
            '01111111110',
            '10110001101',
            '11100000111',
            '11100000111',
            '11100000111',
            '10110001101',
            '01111111110',
            '00101110100',
            '00011111000',
        ]);
    });

    it('clips shapes at the raster edges', () => {
        expect(matrix(draw([{ box: [-2, -2, 4, 4, 1] }, { line: [-3, 3, 9, 3, 1] }], 5, 4))).to.deep.equal([
            '11000',
            '11000',
            '00000',
            '11111',
        ]);
    });

    it('paints later elements over earlier ones', () => {
        expect(matrix(draw([{ box: [0, 0, 5, 3, 1] }, { box: [1, 1, 3, 1, 0] }], 5, 3))).to.deep.equal([
            '11111',
            '10001',
            '11111',
        ]);
    });
});

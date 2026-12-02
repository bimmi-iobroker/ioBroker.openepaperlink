import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import type { TagType } from '../ap/types';
import { crc32, encodePng } from '../../../packages/render/src/node/png';
import { decodePreview, rotateClockwise } from './raw-decoder';

const BWR = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] } as TagType['colortable'];

function planes(width: number, height: number, black: [number, number][], red: [number, number][]): Buffer {
    const bytes = Math.ceil((width * height) / 8);
    const data = Buffer.alloc(bytes * 2);
    const set = (offset: number, [x, y]: [number, number]): void => {
        const i = y * width + x;
        data[offset + (i >> 3)] |= 0x80 >> (i & 7);
    };
    black.forEach(p => set(0, p));
    red.forEach(p => set(bytes, p));
    return data;
}

function zlibFile(payload: Buffer, planeCount: number): Buffer {
    const header = Buffer.from([6, 0, 0, 0, 0, planeCount]);
    const compressed = deflateSync(Buffer.concat([header, payload]));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(compressed.length + 6);
    return Buffer.concat([length, compressed]);
}

function pixel(image: { width: number; rgb: Uint8Array }, x: number, y: number): number[] {
    const i = (y * image.width + x) * 3;
    return [image.rgb[i], image.rgb[i + 1], image.rgb[i + 2]];
}

describe('Preview decoder', () => {
    const type: TagType = { width: 16, height: 8, bpp: 2, rotatebuffer: 0, colortable: BWR, zlib_compression: '27' };

    it('decodes a zlib preview with black and red plane', () => {
        const raw = zlibFile(
            planes(
                16,
                8,
                [
                    [0, 0],
                    [15, 7],
                ],
                [[3, 2]],
            ),
            2,
        );
        const image = decodePreview(raw, { tagType: type, tagFirmware: 41, rotate: 0, invert: false });
        expect([image.width, image.height]).to.deep.equal([16, 8]);
        expect(pixel(image, 0, 0)).to.deep.equal([0, 0, 0]);
        expect(pixel(image, 15, 7)).to.deep.equal([0, 0, 0]);
        expect(pixel(image, 3, 2)).to.deep.equal([255, 0, 0]);
        expect(pixel(image, 1, 0)).to.deep.equal([255, 255, 255]);
    });

    it('reads uncompressed previews for old tag firmware', () => {
        const raw = planes(16, 8, [[2, 1]], []);
        const image = decodePreview(raw, { tagType: type, tagFirmware: 20, rotate: 0, invert: false });
        expect(pixel(image, 2, 1)).to.deep.equal([0, 0, 0]);
    });

    it('swaps black and white when the tag is inverted', () => {
        const raw = zlibFile(planes(16, 8, [[0, 0]], []).subarray(0, 16), 1);
        const image = decodePreview(raw, { tagType: type, tagFirmware: 41, rotate: 0, invert: true });
        expect(pixel(image, 0, 0)).to.deep.equal([255, 255, 255]);
        expect(pixel(image, 1, 0)).to.deep.equal([0, 0, 0]);
    });

    it('uses the raster of rotated buffers and turns the image upright', () => {
        const rotated: TagType = { ...type, rotatebuffer: 3 };
        const raw = zlibFile(planes(8, 16, [[0, 0]], []), 2);
        const image = decodePreview(raw, { tagType: rotated, tagFirmware: 41, rotate: 2, invert: false });
        expect([image.width, image.height]).to.deep.equal([16, 8]);
        expect(pixel(image, 15, 0)).to.deep.equal([0, 0, 0]);
    });

    it('reads packed 4 bpp bit streams', () => {
        const four: TagType = {
            width: 4,
            height: 1,
            bpp: 4,
            colortable: { a: [0, 0, 0], b: [10, 10, 10], c: [20, 20, 20], d: [30, 30, 30] },
        };
        const image = decodePreview(Buffer.from([0x01, 0x23]), {
            tagType: four,
            tagFirmware: 1,
            rotate: 0,
            invert: false,
        });
        expect([0, 1, 2, 3].map(x => pixel(image, x, 0)[0])).to.deep.equal([0, 10, 20, 30]);
    });

    it('hwType 51 (M3 2.9", zlib): decodes a real AP preview like an independent reference decoder', () => {
        const dir = path.join(__dirname, '..', '..', '..', 'test', 'fixtures');
        const tagType = JSON.parse(fs.readFileSync(path.join(dir, 'tagtypes', '33.json'), 'utf8')) as TagType;
        const raw = fs.readFileSync(path.join(dir, 'preview', 'layout-bwr-384x168.raw'));
        const ppm = fs.readFileSync(path.join(dir, 'preview', 'layout-bwr-384x168.ppm'));
        const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 32).toString('latin1'))!;
        const expected = ppm.subarray(header[0].length);
        const image = decodePreview(raw, { tagType, tagFirmware: 41, rotate: 2, invert: false });
        expect([image.width, image.height]).to.deep.equal([Number(header[1]), Number(header[2])]);
        let differing = 0;
        for (let i = 0; i < expected.length; i++) {
            if (expected[i] !== image.rgb[i]) {
                differing++;
            }
        }
        expect(differing).to.equal(0);
    });

    it('prefers zlib over G5 when both apply', () => {
        const both: TagType = { ...type, g5_compression: '29' };
        const raw = zlibFile(planes(16, 8, [[1, 1]], []), 2);
        const image = decodePreview(raw, { tagType: both, tagFirmware: 41, rotate: 0, invert: false });
        expect(pixel(image, 1, 1)).to.deep.equal([0, 0, 0]);
    });

    it('rotates clockwise', () => {
        const image = { width: 2, height: 1, rgb: new Uint8Array([1, 1, 1, 2, 2, 2]) };
        const turned = rotateClockwise(image, 1);
        expect([turned.width, turned.height]).to.deep.equal([1, 2]);
        expect(Array.from(turned.rgb)).to.deep.equal([1, 1, 1, 2, 2, 2]);
        const back = rotateClockwise(image, 2);
        expect(Array.from(back.rgb)).to.deep.equal([2, 2, 2, 1, 1, 1]);
    });
});

describe('PNG encoder', () => {
    it('computes the standard CRC-32', () => {
        expect(crc32(Buffer.from('123456789'))).to.equal(0xcbf43926);
    });

    it('writes a valid PNG with the image rows', () => {
        const png = encodePng({ width: 2, height: 1, rgb: new Uint8Array([255, 0, 0, 0, 0, 0]) });
        expect(png.subarray(1, 4).toString('ascii')).to.equal('PNG');
        expect(png.readUInt32BE(16)).to.equal(2);
        const idatLength = png.readUInt32BE(33);
        const rows = inflateSync(png.subarray(41, 41 + idatLength));
        expect(Array.from(rows)).to.deep.equal([0, 255, 0, 0, 0, 0, 0]);
    });
});

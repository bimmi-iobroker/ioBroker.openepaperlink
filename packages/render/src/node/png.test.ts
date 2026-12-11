import { expect } from 'chai';
import { deflateSync } from 'node:zlib';
import { crc32, decodePng, encodePng } from './png';

function chunk(type: string, body: Buffer): Buffer {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
}

function png(
    width: number,
    height: number,
    colorType: number,
    rows: number[][],
    extra: Buffer[] = [],
    depth = 8,
): Buffer {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = depth;
    ihdr[9] = colorType;
    const raw = Buffer.concat(rows.map(row => Buffer.from([0, ...row])));
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        ...extra,
        chunk('IDAT', deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

describe('PNG decoder', () => {
    it('reads its own RGB files unchanged', () => {
        const rgb = new Uint8Array([255, 0, 0, 0, 0, 255]);
        expect(decodePng(encodePng({ width: 2, height: 1, rgb })).rgb).to.deep.equal(rgb);
    });

    it('blends RGBA over white, so transparent areas stay white', () => {
        const image = decodePng(png(3, 1, 6, [[0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 128]]));
        expect([...image.rgb]).to.deep.equal([255, 255, 255, 0, 0, 0, 255, 127, 127]);
        expect([...image.alpha!]).to.deep.equal([0, 255, 128]);
        expect(decodePng(encodePng({ width: 1, height: 1, rgb: new Uint8Array(3) })).alpha).to.equal(undefined);
    });

    it('reads palette images with transparency', () => {
        const plte = chunk('PLTE', Buffer.from([0, 0, 0, 255, 0, 0, 10, 20, 30]));
        const trns = chunk('tRNS', Buffer.from([255, 255, 0]));
        const image = decodePng(png(3, 1, 3, [[0, 1, 2]], [plte, trns]));
        expect([...image.rgb]).to.deep.equal([0, 0, 0, 255, 0, 0, 255, 255, 255]);
    });

    it('reads grey and grey with alpha', () => {
        expect([...decodePng(png(2, 1, 0, [[0, 200]])).rgb]).to.deep.equal([0, 0, 0, 200, 200, 200]);
        expect([...decodePng(png(2, 1, 4, [[0, 255, 0, 0]])).rgb]).to.deep.equal([0, 0, 0, 255, 255, 255]);
    });

    it('reads palette and grey with 1, 2 and 4 bit', () => {
        const plte = chunk('PLTE', Buffer.from([255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255]));
        expect([...decodePng(png(3, 1, 3, [[0b01100000]], [plte], 1)).rgb]).to.deep.equal([
            255, 255, 255, 0, 0, 0, 0, 0, 0,
        ]);
        expect([...decodePng(png(3, 1, 3, [[0b10110100]], [plte], 2)).rgb]).to.deep.equal([
            255, 0, 0, 0, 0, 255, 0, 0, 0,
        ]);
        expect([...decodePng(png(2, 1, 0, [[0x0f]], [], 4)).rgb]).to.deep.equal([0, 0, 0, 255, 255, 255]);
    });

    it('uses the transparent colour of tRNS for grey and RGB', () => {
        const grey = decodePng(png(2, 1, 0, [[0, 100]], [chunk('tRNS', Buffer.from([0, 0]))]));
        expect([...grey.rgb]).to.deep.equal([255, 255, 255, 100, 100, 100]);
        expect([...grey.alpha!]).to.deep.equal([0, 255]);
        const rgb = decodePng(png(2, 1, 2, [[1, 2, 3, 4, 5, 6]], [chunk('tRNS', Buffer.from([0, 4, 0, 5, 0, 6]))]));
        expect([...rgb.rgb]).to.deep.equal([1, 2, 3, 255, 255, 255]);
    });

    it('refuses other bit depths and interlace with a reason', () => {
        const file = png(1, 1, 2, [[0, 0, 0]]);
        file[24] = 16;
        expect(() => decodePng(file)).to.throw(/8 bit/);
    });

    it('refuses a second header, so a size check on the first one cannot be bypassed', () => {
        const big = Buffer.alloc(13);
        big.writeUInt32BE(20000, 0);
        big.writeUInt32BE(20000, 4);
        big[8] = 8;
        big[9] = 6;
        expect(() => decodePng(png(1, 1, 2, [[0, 0, 0]], [chunk('IHDR', big)]))).to.throw(/IHDR/);
    });

    it('refuses image data larger than the header announces', () => {
        expect(() => decodePng(png(1, 1, 2, [[0, 0, 0, ...new Array<number>(100_000).fill(0)]]))).to.throw();
    });
});

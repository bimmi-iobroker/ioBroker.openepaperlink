import { expect } from 'chai';
import type { TagType } from '../ap/types';
import { decodeG5, longFieldBits } from './g5-decoder';
import { decodePreview, unpackG5 } from './raw-decoder';

class BitWriter {
    private readonly bytes: number[] = [];
    private count = 0;

    public write(value: number, bits: number): void {
        for (let i = bits - 1; i >= 0; i--) {
            if ((this.count & 7) === 0) {
                this.bytes.push(0);
            }
            if ((value >> i) & 1) {
                this.bytes[this.bytes.length - 1] |= 0x80 >> (this.count & 7);
            }
            this.count++;
        }
    }

    public finish(): Buffer {
        return Buffer.from([...this.bytes, 0]);
    }
}

function changesOf(row: Uint8Array): number[] {
    const changes: number[] = [];
    let previous = 1;
    row.forEach((value, x) => {
        if (value !== previous) {
            changes.push(x);
            previous = value;
        }
    });
    return changes;
}

const VERTICAL: Record<number, [number, number]> = {
    0: [1, 1],
    1: [0b011, 3],
    2: [0b000011, 6],
    3: [0b0000011, 7],
    [-1]: [0b010, 3],
    [-2]: [0b000010, 6],
    [-3]: [0b0000010, 7],
};

/** Test encoder after the format rules: mode choice pass, vertical, horizontal in this order. */
function encodeG5(pixels: Uint8Array, width: number, rows: number): Buffer {
    const out = new BitWriter();
    const longBits = longFieldBits(width);
    let reference: number[] = [];
    for (let row = 0; row < rows; row++) {
        const changes = changesOf(pixels.subarray(row * width, (row + 1) * width));
        const at = (list: number[], index: number): number => list[index] ?? width;
        let a0 = -1;
        let color = 1;
        while (a0 < width) {
            const a1Index = changes.findIndex(c => c > a0);
            const a1 = a1Index < 0 ? width : changes[a1Index];
            const a2 = a1Index < 0 ? width : at(changes, a1Index + 1);
            const b1Index = reference.findIndex((c, i) => c > a0 && (i % 2 === 0 ? 0 : 1) !== color);
            const b1 = b1Index < 0 ? width : reference[b1Index];
            const b2 = b1Index < 0 ? width : at(reference, b1Index + 1);
            if (b2 < a1) {
                out.write(0b0001, 4);
                a0 = b2;
            } else if (Math.abs(a1 - b1) <= 3) {
                const [code, bits] = VERTICAL[a1 - b1];
                out.write(code, bits);
                a0 = a1;
                color ^= 1;
            } else {
                const first = a1 - Math.max(a0, 0);
                const second = a2 - a1;
                out.write(0b001, 3);
                out.write(first >= 8 ? 1 : 0, 1);
                out.write(second >= 8 ? 1 : 0, 1);
                out.write(first, first >= 8 ? longBits : 3);
                out.write(second, second >= 8 ? longBits : 3);
                a0 = a2;
            }
        }
        reference = changes;
    }
    return out.finish();
}

function g5File(width: number, height: number, planes: Uint8Array[]): Buffer {
    const header = Buffer.from([6, width & 0xff, width >> 8, height & 0xff, height >> 8, planes.length]);
    const all = new Uint8Array(width * height * planes.length);
    planes.forEach((plane, i) => all.set(plane, i * width * height));
    return Buffer.concat([header, encodeG5(all, width, height * planes.length)]);
}

function seeded(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        return state / 0x7fffffff;
    };
}

function randomPlane(width: number, height: number, random: () => number): Uint8Array {
    const plane = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        let value = random() < 0.5 ? 1 : 0;
        for (let x = 0; x < width; x++) {
            if (random() < 0.15) {
                value ^= 1;
            }
            plane[y * width + x] = random() < 0.9 ? value : (plane[(y - 1) * width + x] ?? value);
        }
    }
    return plane;
}

function pixel(image: { width: number; rgb: Uint8Array }, x: number, y: number): number[] {
    const i = (y * image.width + x) * 3;
    return [image.rgb[i], image.rgb[i + 1], image.rgb[i + 2]];
}

const BWR = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] } as TagType['colortable'];
const M2_154: TagType = {
    name: 'M2 1.54"',
    width: 152,
    height: 152,
    rotatebuffer: 0,
    bpp: 2,
    g5_compression: '29',
    colortable: BWR,
};
const M2_29: TagType = { ...M2_154, name: 'M2 2.9"', width: 296, height: 128, rotatebuffer: 1 };

describe('G5 decoder', () => {
    it('decodes a hand made 16x2 stream', () => {
        const bits = decodeG5(Buffer.from([0x20, 0x86, 0x44, 0xb5, 0x00]), 16, 2);
        const rows = [Array.from(bits.subarray(0, 16)).join(''), Array.from(bits.subarray(16)).join('')];
        expect(rows).to.deep.equal(['0000111111110000', '0000011111100000']);
    });

    it('decodes what the test encoder writes for random images of many widths', () => {
        const random = seeded(7);
        for (const width of [8, 16, 24, 128, 152, 200, 296, 384]) {
            const rows = 1 + Math.floor(random() * 20);
            const plane = randomPlane(width, rows, random);
            expect(Array.from(decodeG5(encodeG5(plane, width, rows), width, rows)), `width ${width}`).to.deep.equal(
                Array.from(plane),
            );
        }
    });

    it('decodes all white and all black rows', () => {
        const white = new Uint8Array(128 * 3);
        const black = new Uint8Array(128 * 3).fill(1);
        expect(Array.from(decodeG5(encodeG5(white, 128, 3), 128, 3))).to.deep.equal(Array.from(white));
        expect(Array.from(decodeG5(encodeG5(black, 128, 3), 128, 3))).to.deep.equal(Array.from(black));
    });

    it('reports invalid codes and data that ends too early', () => {
        expect(() => decodeG5(Buffer.from([0x00, 0x00]), 16, 1)).to.throw(/invalid G5 code/);
        const stream = encodeG5(randomPlane(128, 10, seeded(3)), 128, 10);
        expect(() => decodeG5(stream.subarray(0, 4), 128, 10)).to.throw(/G5/);
    });
});

describe('Preview decoder with G5', () => {
    it('hwType 1 (M2 2.9", rotated buffer, one plane): decodes the upright picture', () => {
        const plane = new Uint8Array(128 * 296);
        plane[0] = 1;
        plane[5 * 128 + 100] = 1;
        const image = decodePreview(g5File(128, 296, [plane]), {
            tagType: M2_29,
            tagFirmware: 41,
            rotate: 0,
            invert: false,
        });
        expect([image.width, image.height]).to.deep.equal([296, 128]);
        expect(pixel(image, 295, 0)).to.deep.equal([0, 0, 0]);
        expect(pixel(image, 290, 100)).to.deep.equal([0, 0, 0]);
        expect(pixel(image, 0, 0)).to.deep.equal([255, 255, 255]);
    });

    it('hwType 0 (M2 1.54", two planes in one stream): black and red', () => {
        const black = new Uint8Array(152 * 152);
        const red = new Uint8Array(152 * 152);
        for (let x = 10; x < 60; x++) {
            black[20 * 152 + x] = 1;
            red[100 * 152 + x] = 1;
        }
        const image = decodePreview(g5File(152, 152, [black, red]), {
            tagType: M2_154,
            tagFirmware: 41,
            rotate: 0,
            invert: false,
        });
        expect([image.width, image.height]).to.deep.equal([152, 152]);
        expect(pixel(image, 30, 20)).to.deep.equal([0, 0, 0]);
        expect(pixel(image, 30, 100)).to.deep.equal([255, 0, 0]);
        expect(pixel(image, 30, 60)).to.deep.equal([255, 255, 255]);
    });

    it('reads plain planes without header when the AP did not compress', () => {
        const planeBytes = (152 * 152) / 8;
        const raw = Buffer.alloc(planeBytes);
        raw[0] = 0x80;
        const unpacked = unpackG5(raw, 152, 152);
        expect(unpacked.planes).to.equal(1);
        const image = decodePreview(raw, { tagType: M2_154, tagFirmware: 41, rotate: 0, invert: false });
        expect(pixel(image, 0, 0)).to.deep.equal([0, 0, 0]);
    });

    it('ignores G5 for older tag firmware', () => {
        const raw = Buffer.alloc((152 * 152) / 8);
        raw[1] = 0x80;
        const image = decodePreview(raw, { tagType: M2_154, tagFirmware: 40, rotate: 0, invert: false });
        expect(pixel(image, 8, 0)).to.deep.equal([0, 0, 0]);
    });

    it('rejects a header that does not fit the tag type', () => {
        const file = g5File(128, 296, [new Uint8Array(128 * 296)]);
        expect(() => decodePreview(file, { tagType: M2_154, tagFirmware: 41, rotate: 0, invert: false })).to.throw(
            /does not fit/,
        );
    });

    it('swaps black and white of an inverted tag', () => {
        const plane = new Uint8Array(152 * 152);
        plane[0] = 1;
        const image = decodePreview(g5File(152, 152, [plane]), {
            tagType: M2_154,
            tagFirmware: 41,
            rotate: 0,
            invert: true,
        });
        expect(pixel(image, 0, 0)).to.deep.equal([255, 255, 255]);
        expect(pixel(image, 1, 0)).to.deep.equal([0, 0, 0]);
    });
});

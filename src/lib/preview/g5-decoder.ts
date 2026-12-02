class BitReader {
    private position = 0;

    public constructor(private readonly data: Uint8Array) {}

    public bit(): number {
        const byte = this.data[this.position >> 3] ?? 0;
        const value = (byte >> (7 - (this.position & 7))) & 1;
        this.position++;
        return value;
    }

    public bits(count: number): number {
        let value = 0;
        for (let i = 0; i < count; i++) {
            value = (value << 1) | this.bit();
        }
        return value;
    }

    public get exhausted(): boolean {
        return this.position > this.data.length * 8;
    }
}

type Mode = { kind: 'pass' } | { kind: 'horizontal' } | { kind: 'vertical'; offset: number };

function readMode(reader: BitReader): Mode {
    if (reader.bit()) {
        return { kind: 'vertical', offset: 0 };
    }
    if (reader.bit()) {
        return { kind: 'vertical', offset: reader.bit() ? 1 : -1 };
    }
    if (reader.bit()) {
        return { kind: 'horizontal' };
    }
    if (reader.bit()) {
        return { kind: 'pass' };
    }
    if (reader.bit()) {
        return { kind: 'vertical', offset: reader.bit() ? 2 : -2 };
    }
    if (reader.bit()) {
        return { kind: 'vertical', offset: reader.bit() ? 3 : -3 };
    }
    throw new Error('invalid G5 code');
}

/**
 * Number of bits of a long run length field for a row width.
 *
 * @param width - pixels per row
 */
export function longFieldBits(width: number): number {
    return Math.floor(Math.log2(width)) + 1;
}

function changeColor(index: number): number {
    return index % 2 === 0 ? 0 : 1;
}

/**
 * Decodes a "G5" stream of an OpenEPaperLink access point into one byte per pixel (0 or 1), row by row.
 *
 * The stream follows the two dimensional coding of ITU-T T.6 (pass, horizontal and vertical modes with the T.6 mode
 * codes), with these differences: no end-of-line or end-of-block code, rows are not byte aligned, every row starts
 * with an imaginary pixel of value 1, the reference of the first row is a row without changes, and the horizontal mode
 * carries two plain binary run lengths after a 2 bit prefix (bit set = long field) instead of Huffman codes. A short
 * field has 3 bits, a long field as many bits as the row width has binary digits.
 *
 * @param stream - the G5 data after the 6 byte header
 * @param width - pixels per row
 * @param rows - number of rows (both planes together for a two plane image)
 */
export function decodeG5(stream: Uint8Array, width: number, rows: number): Uint8Array {
    if (!(width > 0 && rows > 0)) {
        throw new Error(`implausible G5 size ${width}x${rows}`);
    }
    const reader = new BitReader(stream);
    const longBits = longFieldBits(width);
    const pixels = new Uint8Array(width * rows);
    let reference: number[] = [];
    for (let row = 0; row < rows; row++) {
        const changes: number[] = [];
        let a0 = -1;
        let color = 1;
        let refIndex = 0;
        while (a0 < width) {
            while (refIndex < reference.length && reference[refIndex] <= a0) {
                refIndex++;
            }
            const b1Index = changeColor(refIndex) === color ? refIndex + 1 : refIndex;
            const b1 = reference[b1Index] ?? width;
            const b2 = reference[b1Index + 1] ?? width;
            const mode = readMode(reader);
            let next: number;
            if (mode.kind === 'pass') {
                next = b2;
            } else if (mode.kind === 'vertical') {
                next = b1 + mode.offset;
                if (next < 0 || next > width || next <= a0) {
                    throw new Error(`G5 row ${row}: change at ${next} out of place`);
                }
                if (next < width) {
                    changes.push(next);
                }
                color ^= 1;
            } else {
                const firstLong = reader.bit();
                const secondLong = reader.bit();
                const first = reader.bits(firstLong ? longBits : 3);
                const second = reader.bits(secondLong ? longBits : 3);
                const a1 = Math.max(a0, 0) + first;
                next = a1 + second;
                if (next > width || (a0 >= 0 && first === 0) || (second === 0 && a1 < width)) {
                    throw new Error(`G5 row ${row}: run lengths ${first}/${second} out of place`);
                }
                if (a1 < width) {
                    changes.push(a1);
                }
                if (next < width) {
                    changes.push(next);
                }
            }
            if (reader.exhausted) {
                throw new Error(`G5 data ends in row ${row}`);
            }
            a0 = next;
        }
        let value = 1;
        let changeIndex = 0;
        const offset = row * width;
        for (let x = 0; x < width; x++) {
            while (changes[changeIndex] === x) {
                value ^= 1;
                changeIndex++;
            }
            pixels[offset + x] = value;
        }
        reference = changes;
    }
    return pixels;
}

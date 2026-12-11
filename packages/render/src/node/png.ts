import { deflateSync, inflateSync } from 'node:zlib';

/** RGB image, 3 bytes per pixel, rows top to bottom. */
export interface RgbImage {
    width: number;
    height: number;
    rgb: Uint8Array;
    /** Opacity per pixel, only when the PNG has transparency */
    alpha?: Uint8Array;
}

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
})();

/**
 * CRC-32 as used by PNG chunks.
 *
 * @param data - bytes
 */
export function crc32(data: Uint8Array): number {
    let crc = 0xffffffff;
    for (const byte of data) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndData));
    return Buffer.concat([length, typeAndData, crc]);
}

/**
 * Encodes an RGB image as PNG (8 bit per channel, no filter).
 *
 * @param image - image
 */
export function encodePng(image: RgbImage): Buffer {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(image.width, 0);
    header.writeUInt32BE(image.height, 4);
    header[8] = 8;
    header[9] = 2;
    const stride = image.width * 3;
    const rows = Buffer.alloc((stride + 1) * image.height);
    for (let y = 0; y < image.height; y++) {
        rows[y * (stride + 1)] = 0;
        Buffer.from(image.rgb.buffer, image.rgb.byteOffset + y * stride, stride).copy(rows, y * (stride + 1) + 1);
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(rows)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * Decodes a PNG (grey and palette with 1, 2, 4 or 8 bit, RGB, grey with alpha and RGBA with 8 bit; no interlace) into
 * RGB. Transparency (alpha channel or `tRNS`) is blended over white, as on a white tag, and kept in `alpha`.
 *
 * @param data - PNG file
 */
export function decodePng(data: Buffer): RgbImage {
    if (data.length < 8 || data.readUInt32BE(0) !== 0x89504e47) {
        throw new Error('not a PNG file');
    }
    let offset = 8;
    let width = 0;
    let height = 0;
    let channels = 0;
    let colorType = 0;
    let depth = 8;
    let palette: Buffer | undefined;
    let alphas: Buffer | undefined;
    const parts: Buffer[] = [];
    while (offset + 8 <= data.length) {
        const length = data.readUInt32BE(offset);
        const type = data.toString('ascii', offset + 4, offset + 8);
        const body = data.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            if (offset !== 8 || length !== 13) {
                throw new Error('PNG with IHDR not as the first chunk or more than once');
            }
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            colorType = body[9];
            depth = body[8];
            const lowDepth = (colorType === 0 || colorType === 3) && [1, 2, 4].includes(depth);
            if ((depth !== 8 && !lowDepth) || CHANNELS[colorType] === undefined || body[12] !== 0) {
                throw new Error(
                    'only PNG with 8 bit samples (grey and palette also 1, 2, 4 bit) without interlace is supported',
                );
            }
            channels = CHANNELS[colorType];
        } else if (type === 'PLTE') {
            palette = body;
        } else if (type === 'tRNS') {
            alphas = body;
        } else if (type === 'IDAT') {
            parts.push(body);
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    if (channels === 0) {
        throw new Error('PNG without IHDR');
    }
    if (colorType === 3 && !palette) {
        throw new Error('palette PNG without palette');
    }
    const stride = Math.ceil((width * channels * depth) / 8);
    const step = Math.max(1, (channels * depth) / 8);
    const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: Math.max(1, (stride + 1) * height) });
    const packed = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let i = 0; i < stride; i++) {
            const left = i >= step ? packed[y * stride + i - step] : 0;
            const up = y > 0 ? packed[(y - 1) * stride + i] : 0;
            const upLeft = y > 0 && i >= step ? packed[(y - 1) * stride + i - step] : 0;
            let predictor = 0;
            if (filter === 1) {
                predictor = left;
            } else if (filter === 2) {
                predictor = up;
            } else if (filter === 3) {
                predictor = (left + up) >> 1;
            } else if (filter === 4) {
                const estimate = left + up - upLeft;
                const dl = Math.abs(estimate - left);
                const du = Math.abs(estimate - up);
                const dul = Math.abs(estimate - upLeft);
                predictor = dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
            }
            packed[y * stride + i] = (line[i] + predictor) & 0xff;
        }
    }
    let pixels = packed;
    if (depth < 8) {
        pixels = new Uint8Array(width * height);
        const max = (1 << depth) - 1;
        const scale = colorType === 0 ? 255 / max : 1;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const bit = x * depth;
                const value = (packed[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
                pixels[y * width + x] = Math.round(value * scale);
            }
        }
    }
    const key =
        alphas && colorType === 0 && alphas.length >= 2
            ? [Math.round(alphas.readUInt16BE(0) * (colorType === 0 && depth < 8 ? 255 / ((1 << depth) - 1) : 1))]
            : alphas && colorType === 2 && alphas.length >= 6
              ? [alphas.readUInt16BE(0), alphas.readUInt16BE(2), alphas.readUInt16BE(4)]
              : undefined;
    if (colorType === 2 && !key) {
        return { width, height, rgb: pixels };
    }
    const rgb = new Uint8Array(width * height * 3);
    const opacity = new Uint8Array(width * height);
    let transparent = false;
    const blend = (value: number, alpha: number): number => Math.round((value * alpha + 255 * (255 - alpha)) / 255);
    for (let i = 0; i < width * height; i++) {
        let r: number;
        let g: number;
        let b: number;
        let a = 255;
        if (colorType === 3) {
            const index = pixels[i];
            r = palette![index * 3] ?? 0;
            g = palette![index * 3 + 1] ?? 0;
            b = palette![index * 3 + 2] ?? 0;
            a = alphas && index < alphas.length ? alphas[index] : 255;
        } else if (colorType === 0 || colorType === 4) {
            r = g = b = pixels[i * channels];
            a = colorType === 4 ? pixels[i * 2 + 1] : key && r === key[0] ? 0 : 255;
        } else if (colorType === 2) {
            r = pixels[i * 3];
            g = pixels[i * 3 + 1];
            b = pixels[i * 3 + 2];
            a = key && r === key[0] && g === key[1] && b === key[2] ? 0 : 255;
        } else {
            r = pixels[i * 4];
            g = pixels[i * 4 + 1];
            b = pixels[i * 4 + 2];
            a = pixels[i * 4 + 3];
        }
        opacity[i] = a;
        transparent = transparent || a < 255;
        rgb[i * 3] = blend(r, a);
        rgb[i * 3 + 1] = blend(g, a);
        rgb[i * 3 + 2] = blend(b, a);
    }
    return transparent ? { width, height, rgb, alpha: opacity } : { width, height, rgb };
}

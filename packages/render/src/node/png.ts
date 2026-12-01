import { deflateSync, inflateSync } from 'node:zlib';

/** RGB image, 3 bytes per pixel, rows top to bottom. */
export interface RgbImage {
    width: number;
    height: number;
    rgb: Uint8Array;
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

/**
 * Decodes a PNG with 8 bit RGB or RGBA pixels (no interlace), as written by `encodePng`, into RGB.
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
    const parts: Buffer[] = [];
    while (offset + 8 <= data.length) {
        const length = data.readUInt32BE(offset);
        const type = data.toString('ascii', offset + 4, offset + 8);
        const body = data.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            if (body[8] !== 8 || (body[9] !== 2 && body[9] !== 6) || body[12] !== 0) {
                throw new Error('only 8 bit RGB or RGBA PNG without interlace is supported');
            }
            channels = body[9] === 2 ? 3 : 4;
        } else if (type === 'IDAT') {
            parts.push(body);
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    const stride = width * channels;
    const raw = inflateSync(Buffer.concat(parts));
    const pixels = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let i = 0; i < stride; i++) {
            const left = i >= channels ? pixels[y * stride + i - channels] : 0;
            const up = y > 0 ? pixels[(y - 1) * stride + i] : 0;
            const upLeft = y > 0 && i >= channels ? pixels[(y - 1) * stride + i - channels] : 0;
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
            pixels[y * stride + i] = (line[i] + predictor) & 0xff;
        }
    }
    if (channels === 3) {
        return { width, height, rgb: pixels };
    }
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
        rgb[i * 3] = pixels[i * 4];
        rgb[i * 3 + 1] = pixels[i * 4 + 1];
        rgb[i * 3 + 2] = pixels[i * 4 + 2];
    }
    return { width, height, rgb };
}

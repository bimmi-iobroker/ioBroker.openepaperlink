import { inflateSync } from 'node:zlib';
import type { TagType } from '../ap/types';
import { decodeG5 } from './g5-decoder';

const MAX_SIDE = 4096;

export interface DecodedImage {
    width: number;
    height: number;
    rgb: Uint8Array;
}

export interface DecodeOptions {
    tagType: TagType;
    tagFirmware: number;
    rotate: number;
    invert: boolean;
}

/**
 * Parses a compression threshold of a tag type (`zlib_compression` is a hex string of the minimum tag firmware).
 *
 * @param value - value from the tag type
 */
export function compressionThreshold(value: string | number | undefined): number | undefined {
    if (value === undefined || value === '' || value === 0) {
        return undefined;
    }
    return typeof value === 'number' ? value : parseInt(value, 16);
}

/**
 * Unpacks a G5 preview (6 byte header: header size, row width and rows per plane as uint16 LE, plane count) into black
 * and red plane like an uncompressed preview. The AP stores the plain planes without header when G5 would not be
 * smaller; such a file has exactly the size of one or two planes.
 *
 * @param raw - file content
 * @param rasterW - row width of the buffer
 * @param rasterH - rows of the buffer
 */
export function unpackG5(raw: Buffer, rasterW: number, rasterH: number): { data: Buffer; planes: number } {
    const planeBytes = Math.ceil((rasterW * rasterH) / 8);
    if (raw.length === planeBytes || raw.length === planeBytes * 2) {
        return { data: raw, planes: raw.length / planeBytes };
    }
    if (raw.length < 7 || raw[0] !== 6) {
        throw new Error(`G5 preview without valid header (${raw.length} bytes)`);
    }
    const width = raw.readUInt16LE(1);
    const height = raw.readUInt16LE(3);
    const planes = raw[5];
    if (width !== rasterW || height !== rasterH || (planes !== 1 && planes !== 2)) {
        throw new Error(
            `G5 header ${width}x${height} with ${planes} planes does not fit the raster ${rasterW}x${rasterH}`,
        );
    }
    const bits = decodeG5(raw.subarray(6), width, height * planes);
    const pixels = width * height;
    const data = Buffer.alloc(planeBytes * planes);
    for (let plane = 0; plane < planes; plane++) {
        for (let i = 0; i < pixels; i++) {
            if (bits[plane * pixels + i]) {
                data[plane * planeBytes + (i >> 3)] |= 0x80 >> (i & 7);
            }
        }
    }
    return { data, planes };
}

/**
 * Decodes an AP preview (`/current/<MAC>.raw`) into an upright RGB image: optional zlib with 4 byte length and
 * header or G5 with header, black and red plane (MSB first) or a packed bit stream for 3 or 4 bpp. zlib takes
 * precedence over G5 like on the AP.
 *
 * @param raw - file content
 * @param options - tag type, tag firmware, rotation and inversion as set on the drawing AP
 */
export function decodePreview(raw: Buffer, options: DecodeOptions): DecodedImage {
    const type = options.tagType;
    if (!(type.width > 0 && type.height > 0 && type.width <= MAX_SIDE && type.height <= MAX_SIDE)) {
        throw new Error(`implausible tag size ${type.width}x${type.height}`);
    }
    const rotatebuffer = Number(type.rotatebuffer ?? 0);
    const rasterW = rotatebuffer % 2 === 1 ? type.height : type.width;
    const rasterH = rotatebuffer % 2 === 1 ? type.width : type.height;
    const pixels = rasterW * rasterH;
    const planeBytes = Math.ceil(pixels / 8);
    let data = raw;
    let planes: number | undefined;
    const zlib = compressionThreshold(type.zlib_compression);
    if (zlib !== undefined && options.tagFirmware >= zlib) {
        const inflated = inflateSync(raw.subarray(4), { maxOutputLength: 64 + pixels * 2 });
        const headerSize = inflated[0];
        planes = headerSize >= 6 ? inflated[5] : undefined;
        data = inflated.subarray(headerSize);
    } else {
        const g5 = compressionThreshold(type.g5_compression);
        if (g5 !== undefined && options.tagFirmware >= g5) {
            ({ data, planes } = unpackG5(raw, rasterW, rasterH));
        }
    }
    const bpp = Number(type.bpp ?? 1);
    const palette = Object.values(type.colortable ?? { white: [255, 255, 255], black: [0, 0, 0] });
    if (options.invert && palette.length >= 2) {
        [palette[0], palette[1]] = [palette[1], palette[0]];
    }
    const indices = new Uint8Array(pixels);
    if (bpp === 3 || bpp === 4) {
        for (let i = 0; i < pixels; i++) {
            const bit = i * bpp;
            const byte = bit >> 3;
            const shift = bit & 7;
            const word = ((data[byte] ?? 0) << 8) | (data[byte + 1] ?? 0);
            indices[i] = (word >> (16 - shift - bpp)) & ((1 << bpp) - 1);
        }
    } else {
        const planeCount = planes ?? (data.length >= planeBytes * 2 ? 2 : 1);
        for (let i = 0; i < pixels; i++) {
            const byte = i >> 3;
            const mask = 0x80 >> (i & 7);
            let index = (data[byte] ?? 0) & mask ? 1 : 0;
            if (planeCount >= 2 && (data[byte + planeBytes] ?? 0) & mask) {
                index = index === 1 ? 3 : 2;
            }
            indices[i] = index;
        }
    }
    const raster = new Uint8Array(pixels * 3);
    for (let i = 0; i < pixels; i++) {
        const color = palette[indices[i]] ?? [255, 0, 255];
        raster[i * 3] = color[0];
        raster[i * 3 + 1] = color[1];
        raster[i * 3 + 2] = color[2];
    }
    const turns = (rotatebuffer + Number(options.rotate ?? 0)) % 4;
    return rotateClockwise({ width: rasterW, height: rasterH, rgb: raster }, turns);
}

/**
 * Rotates an RGB image by quarter turns clockwise.
 *
 * @param image - image
 * @param turns - number of quarter turns
 */
export function rotateClockwise(image: DecodedImage, turns: number): DecodedImage {
    let current = image;
    for (let t = 0; t < ((turns % 4) + 4) % 4; t++) {
        const { width, height, rgb } = current;
        const out = new Uint8Array(rgb.length);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const nx = height - 1 - y;
                const ny = x;
                const src = (y * width + x) * 3;
                const dst = (ny * height + nx) * 3;
                out[dst] = rgb[src];
                out[dst + 1] = rgb[src + 1];
                out[dst + 2] = rgb[src + 2];
            }
        }
        current = { width: height, height: width, rgb: out };
    }
    return current;
}

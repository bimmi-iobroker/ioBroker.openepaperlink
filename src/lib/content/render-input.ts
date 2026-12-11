import { existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { decode as decodeJpeg } from 'jpeg-js';
import type { Layout, LayoutElement, Rgb, RgbImageLike } from '../../../packages/render/src/index';
import { decodePng } from '../../../packages/render/src/node/png';
import type { TagType } from '../ap/types';

/** Source key of the fonts shipped with the adapter (folder `fonts/`). */
export const SHIPPED = 'shipped';

const FONT_NAME = /^[A-Za-z0-9._-]{1,40}\.ttf$/;

/**
 * Folder of the adapter package (the one with `io-package.json`), found upwards from this file so that it works from
 * the sources and from the bundled build.
 *
 * @param start - folder to start from
 */
export function packageRoot(start: string = __dirname): string {
    let current = start;
    for (let i = 0; i < 8; i++) {
        if (existsSync(join(current, 'io-package.json'))) {
            return current;
        }
        current = dirname(current);
    }
    throw new Error('adapter package folder not found');
}

/**
 * Lists the TrueType fonts shipped in `fonts/<family>/`.
 *
 * @param root - package folder
 * @returns file name to path
 */
export function shippedFonts(root: string = packageRoot()): Record<string, string> {
    const result: Record<string, string> = {};
    const base = join(root, 'fonts');
    if (!existsSync(base)) {
        return result;
    }
    for (const family of readdirSync(base, { withFileTypes: true })) {
        if (!family.isDirectory()) {
            continue;
        }
        for (const file of readdirSync(join(base, family.name))) {
            if (FONT_NAME.test(file)) {
                result[file] = join(base, family.name, file);
            }
        }
    }
    return result;
}

const PIXEL_NAME = /^[A-Za-z0-9]+Pixel-[A-Za-z0-9]+$/;

/**
 * Reads a shipped pixel font (`fonts/<family>/<name>.bin`, zlib-compressed `OEPF`) and returns it uncompressed after
 * checking the SHA-256 in its header.
 *
 * @param name - pixel font name, e.g. `BarlowPixel-SemiBold`
 * @param root - package folder
 */
export async function readShippedPixelFont(
    name: string,
    root: string = packageRoot(),
): Promise<Uint8Array | undefined> {
    if (!PIXEL_NAME.test(name)) {
        return undefined;
    }
    const base = join(root, 'fonts');
    if (!existsSync(base)) {
        return undefined;
    }
    for (const family of readdirSync(base, { withFileTypes: true })) {
        const path = join(base, family.name, `${name}.bin`);
        if (family.isDirectory() && existsSync(path)) {
            const raw = new Uint8Array(inflateSync(await readFile(path)));
            const hash = createHash('sha256').update(raw.subarray(37)).digest();
            if (!hash.equals(Buffer.from(raw.subarray(5, 37)))) {
                throw new Error(`pixel font ${name} is damaged (checksum)`);
            }
            return raw;
        }
    }
    return undefined;
}

/**
 * Reads a shipped font by file name.
 *
 * @param name - file name, e.g. `Barlow-SemiBold.ttf`
 */
export async function readShippedFont(name: string): Promise<Uint8Array | undefined> {
    if (!FONT_NAME.test(name)) {
        return undefined;
    }
    const path = shippedFonts()[name];
    return path ? new Uint8Array(await readFile(path)) : undefined;
}

/**
 * All elements of a layout with groups opened (the group itself is not listed).
 *
 * @param elements - element list
 */
export function flatElements(elements: LayoutElement[]): Exclude<LayoutElement, { type: 'group' }>[] {
    const out: Exclude<LayoutElement, { type: 'group' }>[] = [];
    for (const element of elements) {
        if (element.type === 'group') {
            out.push(...flatElements(element.elements));
        } else {
            out.push(element);
        }
    }
    return out;
}

/**
 * Font files a layout uses: texts, values and symbols, also inside groups.
 *
 * @param layout - layout
 */
export function layoutFontNames(layout: Layout): Set<string> {
    const names = new Set<string>();
    for (const element of flatElements(layout.elements)) {
        if (element.type === 'text' || element.type === 'value' || element.type === 'symbol') {
            names.add(element.font);
        }
    }
    return names;
}

/**
 * Palette of a tag type, black and white when the type has none.
 *
 * @param type - tag type
 */
export function paletteOf(type: TagType | undefined): Record<string, Rgb> {
    return type?.colortable && Object.keys(type.colortable).length > 0
        ? type.colortable
        : { white: [255, 255, 255], black: [0, 0, 0] };
}

/**
 * Decodes a PNG or JPEG file into RGB, refusing images larger than `maxSide` pixels per side.
 *
 * @param data - file content
 * @param maxSide - largest side in pixels
 */
export function decodeImage(data: Buffer, maxSide = 2048): RgbImageLike {
    if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        const width = data.length >= 24 ? data.readUInt32BE(16) : 0;
        const height = data.length >= 24 ? data.readUInt32BE(20) : 0;
        if (width > maxSide || height > maxSide) {
            throw new Error(`image is ${width} x ${height} pixels, at most ${maxSide} per side`);
        }
        return decodePng(data);
    }
    if (data[0] === 0xff && data[1] === 0xd8) {
        const image = decodeJpeg(data, {
            useTArray: true,
            formatAsRGBA: true,
            maxResolutionInMP: (maxSide * maxSide) / 1_000_000,
        });
        if (image.width > maxSide || image.height > maxSide) {
            throw new Error(`image is ${image.width} x ${image.height} pixels, at most ${maxSide} per side`);
        }
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let i = 0, j = 0; i < image.data.length; i += 4, j += 3) {
            rgb[j] = image.data[i];
            rgb[j + 1] = image.data[i + 1];
            rgb[j + 2] = image.data[i + 2];
        }
        return { width: image.width, height: image.height, rgb };
    }
    throw new Error('only PNG and JPEG images are supported');
}

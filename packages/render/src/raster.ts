import type { Rgb } from './colors';

/**
 * Palette indexed image in logical orientation. `colors` follows the order of the tag type `colortable`,
 * `indices[y * width + x]` points into `colors`, `textMask` is 1 where a text element set the pixel.
 */
export interface Raster {
    width: number;
    height: number;
    colors: Rgb[];
    indices: Uint8Array;
    textMask: Uint8Array;
}

/** RGB image with 3 bytes per pixel. */
export interface RgbImageLike {
    width: number;
    height: number;
    rgb: Uint8Array;
    /** Opacity per pixel (0 to 255); pixels below 128 are not drawn. Without it every pixel is opaque. */
    alpha?: Uint8Array;
}

/** Result of a pixel comparison. */
export interface ImageComparison {
    total: number;
    differing: number;
    percent: number;
    outsideGlyphEdges: number;
}

const BLACK_WHITE: Rgb[] = [
    [255, 255, 255],
    [0, 0, 0],
];

const FIRMWARE_RGB565: number[] = [
    0xffff, 0x0000, 0xf800, 0xffe0, 0xbdf7, 0x7bef, 0xfbcf, 0x8400, 0x07e0, 0x001f, 0xfbe0,
];

const FIRMWARE_NAMES: Record<string, number> = {
    white: 0,
    black: 1,
    red: 2,
    yellow: 3,
    lightgray: 4,
    darkgray: 5,
    pink: 6,
    brown: 7,
    green: 8,
    blue: 9,
    orange: 10,
};

/**
 * Colours of a tag palette in `colortable` order; an empty table means black and white.
 *
 * @param palette - `colortable` of the tag type
 */
export function paletteColors(palette: Record<string, Rgb> | undefined): Rgb[] {
    const colors = Object.values(palette ?? {});
    return colors.length > 0 ? colors.map(c => [c[0], c[1], c[2]] as Rgb) : BLACK_WHITE.map(c => [...c] as Rgb);
}

/**
 * Converts a firmware JSON colour (number 0 to 10, name or `#rrggbb`) to RGB565 like the AP: empty is black,
 * unknown values are white.
 *
 * @param value - colour from the firmware JSON
 */
export function firmwareColorToRgb565(value: number | string | undefined): number {
    if (value === undefined) {
        return 0xffff;
    }
    const text = String(value);
    if (text === '') {
        return 0x0000;
    }
    if (/^\d+$/.test(text)) {
        const index = Number(text);
        return index < FIRMWARE_RGB565.length ? FIRMWARE_RGB565[index] : 0xffff;
    }
    if (FIRMWARE_NAMES[text] !== undefined) {
        return FIRMWARE_RGB565[FIRMWARE_NAMES[text]];
    }
    const hex = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(text);
    if (hex) {
        const r = parseInt(hex[1], 16);
        const g = parseInt(hex[2], 16);
        const b = parseInt(hex[3], 16);
        return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
    }
    return 0xffff;
}

/**
 * Expands RGB565 to 8 bit per channel by repeating the high bits.
 *
 * @param value - RGB565 colour
 */
export function expandRgb565(value: number): Rgb {
    const r = (value >> 11) & 0x1f;
    const g = (value >> 5) & 0x3f;
    const b = value & 0x1f;
    return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

function isGrey(color: Rgb): boolean {
    return Math.abs(color[0] - color[1]) < 20 && Math.abs(color[2] - color[1]) < 20;
}

function isColourful(color: Rgb): boolean {
    return Math.abs(color[0] - color[1]) > 20 || Math.abs(color[2] - color[1]) > 20;
}

/**
 * Index of the nearest palette colour with the weighted distance of the AP (red 3, green 5.47, blue 1.53); grey
 * pixels never get a colourful palette entry. Ties go to the lower index.
 *
 * @param color - colour
 * @param colors - palette colours
 */
export function nearestColorIndex(color: Rgb, colors: Rgb[]): number {
    const grey = isGrey(color);
    let best = 0;
    let bestDistance = Infinity;
    colors.forEach((candidate, index) => {
        if (grey && isColourful(candidate)) {
            return;
        }
        const dr = color[0] - candidate[0];
        const dg = color[1] - candidate[1];
        const db = color[2] - candidate[2];
        const distance = 3 * dr * dr + 5.47 * dg * dg + 1.53 * db * db;
        if (distance < bestDistance) {
            bestDistance = distance;
            best = index;
        }
    });
    return best;
}

/**
 * Creates an empty raster filled with white (or the palette colour nearest to white).
 *
 * @param width - width in pixels
 * @param height - height in pixels
 * @param colors - palette colours
 */
export function createRaster(width: number, height: number, colors: Rgb[]): Raster {
    const indices = new Uint8Array(width * height);
    indices.fill(nearestColorIndex([255, 255, 255], colors));
    return { width, height, colors, indices, textMask: new Uint8Array(width * height) };
}

/**
 * Converts a raster into RGB, 3 bytes per pixel.
 *
 * @param raster - raster
 */
export function rasterToRgb(raster: Raster): Uint8Array {
    const out = new Uint8Array(raster.width * raster.height * 3);
    for (let i = 0; i < raster.indices.length; i++) {
        const color = raster.colors[raster.indices[i]];
        out[i * 3] = color[0];
        out[i * 3 + 1] = color[1];
        out[i * 3 + 2] = color[2];
    }
    return out;
}

/**
 * Compares two RGB images pixel by pixel. `outsideGlyphEdges` counts differing pixels that are not within one pixel
 * (8-neighbourhood) of a text pixel of the mask; without a mask it equals `differing`.
 *
 * @param a - first image
 * @param b - second image
 * @param textMask - optional text mask of the same size (1 = text pixel)
 */
export function compareImages(a: RgbImageLike, b: RgbImageLike, textMask?: Uint8Array): ImageComparison {
    if (a.width !== b.width || a.height !== b.height) {
        throw new Error(`image sizes differ: ${a.width}x${a.height} and ${b.width}x${b.height}`);
    }
    const { width, height } = a;
    const total = width * height;
    let differing = 0;
    let outsideGlyphEdges = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            const p = i * 3;
            if (a.rgb[p] === b.rgb[p] && a.rgb[p + 1] === b.rgb[p + 1] && a.rgb[p + 2] === b.rgb[p + 2]) {
                continue;
            }
            differing++;
            if (!textMask || !nearMask(textMask, width, height, x, y)) {
                outsideGlyphEdges++;
            }
        }
    }
    return { total, differing, percent: total > 0 ? (differing * 100) / total : 0, outsideGlyphEdges };
}

function nearMask(mask: Uint8Array, width: number, height: number, x: number, y: number): boolean {
    for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) {
            continue;
        }
        for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < width && mask[yy * width + xx]) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Turns a raster by a quarter turn clockwise: the top edge comes to the right. So an upright layout gets the
 * orientation of the tag type.
 *
 * @param raster - upright raster
 */
export function turnRaster(raster: Raster): Raster {
    const { width, height } = raster;
    const indices = new Uint8Array(raster.indices.length);
    const textMask = new Uint8Array(raster.textMask.length);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const target = x * height + (height - 1 - y);
            indices[target] = raster.indices[y * width + x];
            textMask[target] = raster.textMask[y * width + x];
        }
    }
    return { width: height, height: width, colors: raster.colors, indices, textMask };
}

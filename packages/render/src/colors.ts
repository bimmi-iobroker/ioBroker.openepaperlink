export type Rgb = [number, number, number];

const FIRMWARE_COLORS: [number, number][] = [
    [0, 0xffff],
    [1, 0x0000],
    [2, 0xf800],
    [3, 0xffe0],
    [4, 0xbdf7],
    [5, 0x7bef],
    [6, 0xfbcf],
    [7, 0x8400],
    [8, 0x07e0],
    [9, 0x001f],
    [10, 0xfbe0],
];

export const NAMED_COLORS: Record<string, Rgb> = {
    white: [255, 255, 255],
    black: [0, 0, 0],
    red: [255, 0, 0],
    yellow: [255, 255, 0],
};

export interface ResolvedColor {
    value: number | string;
    exact: boolean;
}

/**
 * Converts an RGB colour to RGB565 like the firmware (`#rrggbb` parsing in `getColor`).
 *
 * @param rgb - colour
 */
export function toRgb565(rgb: Rgb): number {
    const [r, g, b] = rgb;
    return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}

/** Colour name that stands for the warning colour of the tag: see {@link accentColor}. */
export const ACCENT = 'accent';

/**
 * Palette name the colour `accent` stands for on a tag: red when the palette has red, otherwise yellow when it has
 * yellow, otherwise black. Tags with 1 bit per pixel always get black, even when their colour table lists red (tag
 * type 58 does).
 *
 * @param palette - tag palette (`colortable` of the tag type)
 * @param bpp - bits per pixel of the tag type, if known
 */
export function accentColor(palette: Record<string, Rgb>, bpp?: number): 'red' | 'yellow' | 'black' {
    if (bpp === 1) {
        return 'black';
    }
    const names = Object.keys(palette).map(name => name.toLowerCase());
    if (names.includes('red')) {
        return 'red';
    }
    return names.includes('yellow') ? 'yellow' : 'black';
}

/**
 * Parses a colour given as palette name, `accent` or `#rrggbb`.
 *
 * @param color - colour text
 * @param palette - tag palette (`colortable` of the tag type)
 * @param bpp - bits per pixel of the tag type, for `accent`
 */
export function parseColor(color: string, palette: Record<string, Rgb>, bpp?: number): Rgb | undefined {
    const name = color.trim().toLowerCase();
    if (name === ACCENT) {
        return parseColor(accentColor(palette, bpp), palette);
    }
    if (palette[name]) {
        return palette[name];
    }
    if (NAMED_COLORS[name]) {
        return NAMED_COLORS[name];
    }
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(name);
    if (hex) {
        return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)];
    }
    return undefined;
}

/**
 * Maps a layout colour to the firmware JSON colour. The firmware takes fixed RGB values, not palette indices:
 * the fixed constant is used when it equals the colour in RGB565, otherwise `#rrggbb`. `exact` tells whether the
 * colour is part of the tag palette (otherwise the AP dithers it).
 *
 * @param color - colour text (palette name, `accent` or `#rrggbb`)
 * @param palette - tag palette
 * @param bpp - bits per pixel of the tag type, for `accent`
 */
export function firmwareColor(
    color: string | undefined,
    palette: Record<string, Rgb>,
    bpp?: number,
): ResolvedColor | undefined {
    const rgb = parseColor(color ?? 'black', palette, bpp);
    if (!rgb) {
        return undefined;
    }
    const exact = Object.values(palette).some(p => p[0] === rgb[0] && p[1] === rgb[1] && p[2] === rgb[2]);
    const rgb565 = toRgb565(rgb);
    const constant = FIRMWARE_COLORS.find(([, value]) => value === rgb565);
    if (constant) {
        return { value: constant[0], exact };
    }
    const hex = `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('')}`;
    return { value: hex, exact };
}

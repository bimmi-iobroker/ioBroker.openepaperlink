import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Rgb } from './colors';
import type { FirmwareElement } from './compiler';
import { loadFont, type RenderFont } from './font';
import type { Raster } from './raster';
import { renderFirmwareElements } from './render';

export const REPO = path.join(__dirname, '..', '..', '..');
export const RENDER_FIXTURES = path.join(REPO, 'test', 'fixtures', 'render');
export const SIGNIKA_FILE = path.join(REPO, 'test', 'fixtures', 'fonts', 'signika', 'Signika-SB.ttf');

let signika: RenderFont | undefined;

export function signikaFont(): RenderFont {
    signika ??= loadFont('Signika-SB.ttf', fs.readFileSync(SIGNIKA_FILE));
    return signika;
}

export const BW: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0] };
export const BWR: Record<string, Rgb> = { ...BW, red: [255, 0, 0] };
export const BWY: Record<string, Rgb> = { ...BW, yellow: [255, 255, 0] };
export const BWRY: Record<string, Rgb> = { ...BWR, yellow: [255, 255, 0] };
export const BWR_GREY: Record<string, Rgb> = { ...BWR, gray: [150, 150, 150] };
export const SEVEN: Record<string, Rgb> = {
    black: [0, 0, 0],
    white: [255, 255, 255],
    green: [0, 255, 0],
    blue: [0, 0, 255],
    red: [255, 0, 0],
    yellow: [255, 255, 0],
    orange: [255, 128, 0],
};

export function draw(
    elements: FirmwareElement[],
    width: number,
    height: number,
    palette: Record<string, Rgb> = BW,
    bpp?: number,
): Raster {
    return renderFirmwareElements(elements, {
        width,
        height,
        palette,
        renderFonts: { 'Signika-SB.ttf': signikaFont() },
        bpp,
    });
}

export function matrix(raster: Raster): string[] {
    const rows: string[] = [];
    for (let y = 0; y < raster.height; y++) {
        rows.push(Array.from(raster.indices.subarray(y * raster.width, (y + 1) * raster.width)).join(''));
    }
    return rows;
}

export function columns(raster: Raster, index: number): number[] {
    const result = new Set<number>();
    raster.indices.forEach((value, i) => {
        if (value === index) {
            result.add(i % raster.width);
        }
    });
    return [...result].sort((a, b) => a - b);
}

export function rows(raster: Raster, index: number): number[] {
    const result = new Set<number>();
    raster.indices.forEach((value, i) => {
        if (value === index) {
            result.add(Math.floor(i / raster.width));
        }
    });
    return [...result].sort((a, b) => a - b);
}

import type { Rgb } from './colors';
import { isPaletteRed, isPaletteYellow } from './ai-prompt';
import { compileLayout, type CompileContext, type CompileResult, type FirmwareElement } from './compiler';
import type { RenderFont } from './font';
import type { Layout } from './model';
import { QR_QUIET } from './qr';
import {
    createRaster,
    expandRgb565,
    firmwareColorToRgb565,
    nearestColorIndex,
    paletteColors,
    type Raster,
    type RgbImageLike,
} from './raster';
import { Painter } from './shapes';
import { drawText, GLYPH_RASTER_SHARP, type GlyphRasterOptions } from './text';
import { metricsForEngine, type TextEngine } from './ttf';
import { drawVlwText } from './vlw';

/** Context of the renderer: the compile context plus the fonts with outlines. */
export interface RenderContext extends CompileContext {
    renderFonts: Record<string, RenderFont>;
    fallbackFont?: RenderFont;
}

/** Context for drawing a firmware element list. */
export interface FirmwareRenderContext {
    width: number;
    height: number;
    palette: Record<string, Rgb>;
    renderFonts: Record<string, RenderFont>;
    fallbackFont?: RenderFont;
    bpp?: number;
    /**
     * Glyph rasteriser tuning for texts (image way: `GLYPH_RASTER_SHARP`, with advance and space of `textEngine`);
     * unset draws TrueType texts like the AP of `textEngine` (`GLYPH_RASTER` for `classic`, TinyTTF for `tinyttf`).
     */
    glyphRaster?: GlyphRasterOptions;
    /** Text engine of the drawing AP; default `classic`. */
    textEngine?: TextEngine;
    /** Images for `image` pseudo elements by key. */
    images?: Record<string, RgbImageLike>;
}

/** Result of rendering a layout: the compile result (JSON way) and the raster (image way) from the same list. */
export interface RenderResult {
    compile: CompileResult;
    raster: Raster;
}

/**
 * Compiles a layout and rasterises its drawing list in the way the layout goes: for the JSON way like the AP of
 * `textEngine` draws the JSON template, for the image way (small text, red element, limit, forced) with sharp text
 * (`GLYPH_RASTER_SHARP`, advance and space of `textEngine`) and the images drawn in.
 *
 * @param layout - layout
 * @param context - compile context plus render fonts
 */
export function renderLayout(layout: Layout, context: RenderContext): RenderResult {
    const compile = compileLayout(layout, context);
    const raster = renderFirmwareElements(compile.draw, {
        ...context,
        glyphRaster: compile.path === 'image' ? GLYPH_RASTER_SHARP : undefined,
    });
    return { compile, raster };
}

/**
 * Rasterises firmware JSON elements (`text`, `box`, `rbox`, `line`, `triangle`, `circle`) into a palette indexed
 * raster in logical orientation, without anti-aliasing. Texts whose font is not available as render font use the
 * fallback font or are skipped. Pseudo elements `{ image: [x, y, w, h, key, threshold] }` draw `context.images[key]`
 * scaled to w x h (nearest neighbour) and mapped per pixel without dithering: a clearly red pixel (red at least 128
 * and at least 80 above green and blue) becomes the red palette entry when the palette has one, otherwise a
 * luminance (0.299 R + 0.587 G + 0.114 B) below the threshold becomes black, the rest white; transparent pixels
 * (`alpha` below 128) are not drawn. A sixth value 1 dithers, 2 takes the nearest palette colour; a seventh value
 * `contain` or `cover` fits the picture into the box instead of stretching it. Missing images are skipped.
 * Pseudo elements `{ qr: [...] }` draw a code in black on a white box.
 *
 * @param elements - firmware element list
 * @param context - size, palette and fonts
 */
export function renderFirmwareElements(elements: FirmwareElement[], context: FirmwareRenderContext): Raster {
    const colors = paletteColors(context.palette);
    const raster = createRaster(context.width, context.height, colors);
    const painter = new Painter(raster);
    const trueColor = context.bpp === 16;
    const cache = new Map<number, number>();
    const colorIndex = (value: number | string | undefined): number => {
        const rgb565 = firmwareColorToRgb565(value);
        let index = cache.get(rgb565);
        if (index === undefined) {
            const rgb = expandRgb565(rgb565);
            if (trueColor) {
                index = colors.findIndex(c => c[0] === rgb[0] && c[1] === rgb[1] && c[2] === rgb[2]);
                if (index < 0) {
                    if (colors.length >= 256) {
                        index = nearestColorIndex(rgb, colors);
                    } else {
                        colors.push(rgb);
                        index = colors.length - 1;
                    }
                }
            } else {
                index = nearestColorIndex(rgb, colors);
            }
            cache.set(rgb565, index);
        }
        return index;
    };
    for (const element of elements) {
        drawElement(painter, element, context, colorIndex);
    }
    return raster;
}

function num(values: (number | string)[], index: number): number {
    const value = Number(values[index] ?? 0);
    return Number.isFinite(value) ? Math.trunc(value) : 0;
}

function drawElement(
    painter: Painter,
    element: FirmwareElement,
    context: FirmwareRenderContext,
    colorIndex: (value: number | string | undefined) => number,
): void {
    painter.text = false;
    if (Array.isArray(element.text)) {
        const v = element.text;
        const fontName = String(v[3] ?? '');
        const font = context.renderFonts[fontName] ?? context.renderFonts[`${fontName}.vlw`] ?? context.fallbackFont;
        if (!font) {
            return;
        }
        painter.color = colorIndex(v[4]);
        painter.text = true;
        drawFirmwareText(painter, font, v, context);
        painter.text = false;
    } else if (Array.isArray(element.qr)) {
        drawQr(painter, element.qr, colorIndex);
    } else if (Array.isArray(element.image)) {
        const v = element.image;
        const image = context.images?.[String(v[4] ?? '')];
        if (image) {
            const fitted = fitImage(image, num(v, 0), num(v, 1), num(v, 2), num(v, 3), String(v[7] ?? 'stretch'));
            const mode = Number(v[6] ?? 0);
            if (mode === 1) {
                ditherImage(painter, fitted.image, ...fitted.box);
            } else if (mode === 2) {
                drawNearest(painter, fitted.image, ...fitted.box);
            } else {
                drawImage(painter, fitted.image, ...fitted.box, Number(v[5] ?? 128));
            }
        }
    } else if (Array.isArray(element.box)) {
        const v = element.box;
        painter.color = colorIndex(v[4]);
        painter.fillRect(num(v, 0), num(v, 1), num(v, 2), num(v, 3));
        if (v.length >= 7) {
            painter.color = colorIndex(v[5]);
            for (let i = 0; i < num(v, 6); i++) {
                painter.strokeRect(num(v, 0) + i, num(v, 1) + i, num(v, 2) - 2 * i, num(v, 3) - 2 * i);
            }
        }
    } else if (Array.isArray(element.rbox)) {
        const v = element.rbox;
        const [x, y, w, h, r] = [num(v, 0), num(v, 1), num(v, 2), num(v, 3), num(v, 4)];
        painter.color = colorIndex(v[5]);
        painter.fillRoundRect(x, y, w, h, r);
        if (v.length >= 8) {
            painter.color = colorIndex(v[6]);
            for (let i = 0; i < num(v, 7); i++) {
                const radius = Math.trunc(r - i / 1.41);
                painter.strokeRoundRect(x + i, y + i, w - 2 * i, h - 2 * i, radius);
                if (i > 0) {
                    painter.strokeRoundRect(x + i - 1, y + i, w - 2 * i + 2, h - 2 * i, radius);
                }
            }
        }
    } else if (Array.isArray(element.line)) {
        const v = element.line;
        painter.color = colorIndex(v[4]);
        painter.line(num(v, 0), num(v, 1), num(v, 2), num(v, 3));
    } else if (Array.isArray(element.triangle)) {
        const v = element.triangle;
        painter.color = colorIndex(v[6]);
        painter.fillTriangle([num(v, 0), num(v, 1), num(v, 2), num(v, 3), num(v, 4), num(v, 5)]);
    } else if (Array.isArray(element.circle)) {
        const v = element.circle;
        const [x, y, r] = [num(v, 0), num(v, 1), num(v, 2)];
        painter.color = colorIndex(v[3]);
        painter.fillCircle(x, y, r);
        if (v.length >= 6) {
            painter.color = colorIndex(v[4]);
            for (let i = 0; i < num(v, 5); i++) {
                painter.strokeCircle(x, y, r - i);
                if (i > 0) {
                    painter.strokeCircle(x, y, Math.trunc(r - i - 0.5));
                }
            }
        }
    }
}

const engineFonts = new WeakMap<RenderFont, RenderFont>();

function drawFirmwareText(
    painter: Painter,
    font: RenderFont,
    v: (number | string)[],
    context: FirmwareRenderContext,
): void {
    const [x, y, text, align, size] = [num(v, 0), num(v, 1), String(v[2] ?? ''), num(v, 5), num(v, 6)];
    if (font.vlwFont) {
        drawVlwText(painter, font.vlwFont, x, y, text, align);
        return;
    }
    const engine = context.textEngine ?? 'classic';
    if (engine === 'tinyttf' && !context.glyphRaster && font.tinyttf && !font.pixelFont) {
        font.tinyttf().draw(painter, x, y, text, align, size);
        return;
    }
    let drawn = font;
    if (engine === 'tinyttf' && !font.pixelFont) {
        drawn = engineFonts.get(font) ?? { ...font, metrics: metricsForEngine(font.metrics, engine) };
        engineFonts.set(font, drawn);
    }
    drawText(painter, drawn, x, y, text, align, size, context.glyphRaster);
}

function fitImage(
    image: RgbImageLike,
    x: number,
    y: number,
    w: number,
    h: number,
    fit: string,
): { image: RgbImageLike; box: [number, number, number, number] } {
    if ((fit !== 'contain' && fit !== 'cover') || w <= 0 || h <= 0 || image.width <= 0 || image.height <= 0) {
        return { image, box: [x, y, w, h] };
    }
    if (fit === 'contain') {
        const scale = Math.min(w / image.width, h / image.height);
        const drawW = Math.max(1, Math.round(image.width * scale));
        const drawH = Math.max(1, Math.round(image.height * scale));
        return { image, box: [x + Math.floor((w - drawW) / 2), y + Math.floor((h - drawH) / 2), drawW, drawH] };
    }
    const scale = Math.max(w / image.width, h / image.height);
    const cropW = Math.min(image.width, Math.max(1, Math.round(w / scale)));
    const cropH = Math.min(image.height, Math.max(1, Math.round(h / scale)));
    const left = Math.floor((image.width - cropW) / 2);
    const top = Math.floor((image.height - cropH) / 2);
    const rgb = new Uint8Array(cropW * cropH * 3);
    const alpha = image.alpha ? new Uint8Array(cropW * cropH) : undefined;
    for (let row = 0; row < cropH; row++) {
        const from = (image.width * (top + row) + left) * 3;
        rgb.set(image.rgb.subarray(from, from + cropW * 3), row * cropW * 3);
        if (alpha && image.alpha) {
            const alphaFrom = image.width * (top + row) + left;
            alpha.set(image.alpha.subarray(alphaFrom, alphaFrom + cropW), row * cropW);
        }
    }
    return { image: { width: cropW, height: cropH, rgb, ...(alpha ? { alpha } : {}) }, box: [x, y, w, h] };
}

function drawQr(
    painter: Painter,
    v: (number | string)[],
    colorIndex: (value: number | string | undefined) => number,
): void {
    painter.color = colorIndex('white');
    painter.fillRect(num(v, 0), num(v, 1), num(v, 2), num(v, 3));
    painter.color = colorIndex('black');
    const scale = num(v, 6);
    const size = num(v, 7);
    const modules = String(v[8] ?? '');
    for (let row = 0; row < size; row++) {
        for (let col = 0; col < size; col++) {
            if (modules[row * size + col] === '1') {
                const left = num(v, 4) + (QR_QUIET + col) * scale;
                painter.fillRect(left, num(v, 5) + (QR_QUIET + row) * scale, scale, scale);
            }
        }
    }
}

function drawNearest(painter: Painter, image: RgbImageLike, x: number, y: number, w: number, h: number): void {
    if (w <= 0 || h <= 0 || image.width <= 0 || image.height <= 0) {
        return;
    }
    const colors = painter.raster.colors;
    const { width, height } = painter.raster;
    const rowFrom = Math.max(0, -y);
    const rowTo = Math.min(h, height - y);
    const colFrom = Math.max(0, -x);
    const colTo = Math.min(w, width - x);
    for (let row = rowFrom; row < rowTo; row++) {
        const sy = Math.min(image.height - 1, Math.floor(((row + 0.5) * image.height) / h));
        for (let col = colFrom; col < colTo; col++) {
            const sx = Math.min(image.width - 1, Math.floor(((col + 0.5) * image.width) / w));
            if (image.alpha && image.alpha[sy * image.width + sx] < 128) {
                continue;
            }
            const p = (sy * image.width + sx) * 3;
            painter.color = nearestColorIndex([image.rgb[p], image.rgb[p + 1], image.rgb[p + 2]], colors);
            painter.pixel(x + col, y + row);
        }
    }
}

function drawImage(
    painter: Painter,
    image: RgbImageLike,
    x: number,
    y: number,
    w: number,
    h: number,
    threshold: number,
): void {
    if (w <= 0 || h <= 0 || image.width <= 0 || image.height <= 0) {
        return;
    }
    const colors = painter.raster.colors;
    const black = nearestColorIndex([0, 0, 0], colors);
    const white = nearestColorIndex([255, 255, 255], colors);
    const red = colors.findIndex(isPaletteRed);
    const yellow = colors.findIndex(isPaletteYellow);
    const { width, height } = painter.raster;
    const rowFrom = Math.max(0, -y);
    const rowTo = Math.min(h, height - y);
    const colFrom = Math.max(0, -x);
    const colTo = Math.min(w, width - x);
    for (let row = rowFrom; row < rowTo; row++) {
        const sy = Math.min(image.height - 1, Math.floor(((row + 0.5) * image.height) / h));
        for (let col = colFrom; col < colTo; col++) {
            const sx = Math.min(image.width - 1, Math.floor(((col + 0.5) * image.width) / w));
            if (image.alpha && image.alpha[sy * image.width + sx] < 128) {
                continue;
            }
            const p = (sy * image.width + sx) * 3;
            const r = image.rgb[p];
            const g = image.rgb[p + 1];
            const b = image.rgb[p + 2];
            if (red >= 0 && r >= 128 && r - Math.max(g, b) >= 80) {
                painter.color = red;
            } else if (yellow >= 0 && r >= 128 && g >= 128 && Math.min(r, g) - b >= 80) {
                painter.color = yellow;
            } else {
                painter.color = 0.299 * r + 0.587 * g + 0.114 * b < threshold ? black : white;
            }
            painter.pixel(x + col, y + row);
        }
    }
}

function ditherImage(painter: Painter, image: RgbImageLike, x: number, y: number, w: number, h: number): void {
    if (w <= 0 || h <= 0 || image.width <= 0 || image.height <= 0) {
        return;
    }
    const colors = painter.raster.colors;
    const { width, height } = painter.raster;
    const rowFrom = Math.max(0, -y);
    const rowTo = Math.min(h, height - y);
    const colFrom = Math.max(0, -x);
    const colTo = Math.min(w, width - x);
    const cols = colTo - colFrom;
    if (cols <= 0 || rowTo <= rowFrom) {
        return;
    }
    let current = new Float32Array(cols * 3);
    let next = new Float32Array(cols * 3);
    for (let row = rowFrom; row < rowTo; row++) {
        const sy = Math.min(image.height - 1, Math.floor(((row + 0.5) * image.height) / h));
        for (let i = 0; i < cols; i++) {
            const sx = Math.min(image.width - 1, Math.floor(((colFrom + i + 0.5) * image.width) / w));
            const p = (sy * image.width + sx) * 3;
            for (let c = 0; c < 3; c++) {
                current[i * 3 + c] += image.rgb[p + c];
            }
        }
        for (let i = 0; i < cols; i++) {
            const col = colFrom + i;
            const sx = Math.min(image.width - 1, Math.floor(((col + 0.5) * image.width) / w));
            const wanted: Rgb = [0, 1, 2].map(c => Math.max(0, Math.min(255, current[i * 3 + c]))) as Rgb;
            const index = nearestColorIndex(wanted, colors);
            const chosen = colors[index];
            if (!image.alpha || image.alpha[sy * image.width + sx] >= 128) {
                painter.color = index;
                painter.pixel(x + col, y + row);
            }
            for (let c = 0; c < 3; c++) {
                const error = wanted[c] - chosen[c];
                if (i + 1 < cols) {
                    current[(i + 1) * 3 + c] += (error * 7) / 16;
                    next[(i + 1) * 3 + c] += error / 16;
                }
                if (i > 0) {
                    next[(i - 1) * 3 + c] += (error * 3) / 16;
                }
                next[i * 3 + c] += (error * 5) / 16;
            }
        }
        [current, next] = [next, current];
        next.fill(0);
    }
}

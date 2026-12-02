import type { PixelFont } from './pixel-font';
import { pixelAdvance, pixelStrike } from './pixel-font';
import type { Painter } from './shapes';

/**
 * Draws a text in a pixel font by stamping the glyphs of the picked size: same typesetting as `drawText` (start
 * after alignment with `floor(width / 2)` for centre, top line `y` with the base line at `y + ascent`, pixels left of
 * the start or outside the raster dropped, wrap to the start one line (`size`) lower when a glyph advance passes the
 * right edge, nothing after a line feed), but no outlines, no sampling and no rounding. Nothing is drawn below the
 * smallest size (the compiler replaces the font there).
 *
 * @param painter - target with colour already set
 * @param font - pixel font
 * @param x - x as given in the element
 * @param y - top line
 * @param text - text
 * @param align - 0 left, 1 centre, 2 right
 * @param size - font size in pixels
 */
export function drawPixelText(
    painter: Painter,
    font: PixelFont,
    x: number,
    y: number,
    text: string,
    align: number,
    size: number,
): void {
    const strike = pixelStrike(font, size);
    if (!strike) {
        return;
    }
    const chars = [...text].map(char => char.codePointAt(0)!);
    let width = 0;
    for (const code of chars) {
        width += pixelAdvance(strike, code);
    }
    const start = align === 1 ? x - Math.floor(width / 2) : align === 2 ? x - width : x;
    const { width: rasterWidth, height: rasterHeight } = painter.raster;
    let penX = start;
    let penY = y;
    for (let index = 0; index < chars.length; index++) {
        const code = chars[index];
        const advance = pixelAdvance(strike, code);
        if (index > 0 && penX + advance > rasterWidth) {
            penX = start;
            penY += size;
            if (penY > rasterHeight) {
                return;
            }
        }
        if (code === 0x0a) {
            return;
        }
        const glyph = strike.glyphs.get(code);
        if (glyph && glyph.height > 0) {
            const stride = Math.ceil(glyph.width / 8);
            const left = penX + glyph.left;
            const top = penY + strike.ascent - glyph.top;
            for (let row = 0; row < glyph.height; row++) {
                const base = glyph.offset + row * stride;
                for (let col = 0; col < glyph.width; col++) {
                    if (strike.data[base + (col >> 3)] & (0x80 >> (col & 7)) && left + col >= start) {
                        painter.pixel(left + col, top + row);
                    }
                }
            }
        }
        penX += advance;
    }
}

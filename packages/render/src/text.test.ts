import { expect } from 'chai';
import type { FirmwareElement } from './compiler';
import { renderFirmwareElements } from './render';
import { columns, draw, matrix, rows, signikaFont } from './support.test';
import { textWidth } from './ttf';

const FONT = 'Signika-SB.ttf';

function text(x: number, y: number, value: string, align = 0, size = 24): FirmwareElement {
    return { text: [x, y, value, FONT, 1, align, size] };
}

function shifted(rowsIn: string[], dx: number): string[] {
    return rowsIn.map(row => {
        const chars = [...row];
        const out = chars.map((_, i) => (i - dx >= 0 && i - dx < chars.length ? chars[i - dx] : '0'));
        return out.join('');
    });
}

function union(a: string[], b: string[]): string[] {
    return a.map((row, y) => [...row].map((c, x) => (c === '1' || b[y][x] === '1' ? '1' : '0')).join(''));
}

describe('Renderer text setting (TrueType like the AP)', () => {
    const metrics = signikaFont().metrics;
    const advance = (char: string, size: number): number =>
        Math.floor((metrics.advance(metrics.glyphIndex(char.codePointAt(0)!)) * size) / metrics.unitsPerEm);

    it('advances every glyph by the floored advance width without kerning', () => {
        const single = matrix(draw([text(10, 4, 'AV')], 120, 40)).map(r => r.slice(0, 120));
        const first = matrix(draw([text(10, 4, 'A')], 120, 40));
        const second = matrix(draw([text(10 + advance('A', 24), 4, 'V')], 120, 40));
        expect(single).to.deep.equal(union(first, second));
    });

    it('puts the top line at y (hhea ascent), glyphs below it', () => {
        const raster = draw([text(4, 10, 'H', 0, 40)], 60, 80);
        const ys = rows(raster, 1);
        expect(ys[ys.length - 1]).to.equal(10 + Math.floor((metrics.ascender * 40) / metrics.unitsPerEm) - 1);
        const lower = rows(draw([text(4, 30, 'H', 0, 40)], 60, 80), 1);
        expect(lower).to.deep.equal(ys.map(y => y + 20));
    });

    it('aligns centre and right with the AP width', () => {
        const width = textWidth(metrics, 'Garden 21', 24);
        const left = matrix(draw([text(100 - Math.floor(width / 2), 4, 'Garden 21')], 200, 40));
        expect(matrix(draw([text(100, 4, 'Garden 21', 1)], 200, 40))).to.deep.equal(left);
        const right = matrix(draw([text(190 - width, 4, 'Garden 21')], 200, 40));
        expect(matrix(draw([text(190, 4, 'Garden 21', 2)], 200, 40))).to.deep.equal(right);
    });

    it('drops pixels left of the start point', () => {
        expect(metrics.leftSideBearing(metrics.glyphIndex(0x192))).to.be.below(0);
        const clipped = draw([text(20, 4, '\u0192', 0, 40)], 60, 60);
        expect(Math.min(...columns(clipped, 1))).to.equal(20);
        const free = draw([text(20 - 10, 4, ' \u0192', 0, 40)], 60, 60);
        expect(Math.min(...columns(free, 1))).to.be.below(20);
        expect(clipped.indices.reduce((sum, v) => sum + v, 0)).to.be.below(free.indices.reduce((sum, v) => sum + v, 0));
    });

    it('wraps glyph by glyph to the start one line lower when an advance passes the right edge', () => {
        const width = 10 + advance('H', 20) * 2 + 2;
        const wrapped = matrix(draw([text(10, 2, 'HHH', 0, 20)], width, 50));
        const expected = matrix(
            draw([{ text: [10, 2, 'HH', FONT, 1, 0, 20] }, { text: [10, 22, 'H', FONT, 1, 0, 20] }], width, 50),
        );
        expect(wrapped).to.deep.equal(expected);
    });

    it('never wraps the first glyph', () => {
        const raster = draw([text(5, 2, 'W', 0, 30)], 20, 70);
        expect(Math.max(...rows(raster, 1))).to.be.below(32);
        expect(columns(raster, 1).length).to.be.greaterThan(0);
    });

    it('advances a quarter of the size for space and ideographic space', () => {
        const base = matrix(draw([text(4, 4, 'I')], 80, 40));
        const step = advance('I', 24) + 6;
        expect(matrix(draw([text(4, 4, 'I I')], 80, 40))).to.deep.equal(union(base, shifted(base, step)));
        expect(matrix(draw([text(4, 4, 'I　I')], 80, 40))).to.deep.equal(union(base, shifted(base, step)));
    });

    it('draws code points above U+FFFF as glyph 1', () => {
        const font = signikaFont();
        const glyphOne = {
            ...font,
            metrics: {
                ...font.metrics,
                glyphIndex: (code: number): number => (code === 0x58 ? 1 : font.metrics.glyphIndex(code)),
            },
        };
        const options = { width: 60, height: 40, palette: { white: [255, 255, 255], black: [0, 0, 0] } as never };
        const emoji = renderFirmwareElements([text(4, 4, '\u{1F600}')], { ...options, renderFonts: { [FONT]: font } });
        const reference = renderFirmwareElements([text(4, 4, 'X')], { ...options, renderFonts: { [FONT]: glyphOne } });
        expect(Array.from(emoji.indices)).to.deep.equal(Array.from(reference.indices));
    });

    it('draws nothing after a line feed', () => {
        expect(matrix(draw([text(4, 4, 'A\nB')], 80, 60))).to.deep.equal(matrix(draw([text(4, 4, 'A')], 80, 60)));
    });

    it('marks text pixels in the text mask only', () => {
        const raster = draw([{ box: [0, 0, 80, 10, 1] }, text(4, 12, 'Ab')], 80, 40);
        raster.indices.forEach((value, i) => {
            const y = Math.floor(i / 80);
            expect(raster.textMask[i]).to.equal(y >= 10 && value === 1 ? 1 : 0);
        });
    });

    it('uses the fallback font for texts without render font and skips them otherwise', () => {
        const element: FirmwareElement = { text: [4, 4, 'Ab', 'bahnschrift20', 1, 0, 24] };
        const palette = { white: [255, 255, 255], black: [0, 0, 0] } as never;
        const none = renderFirmwareElements([element], { width: 60, height: 40, palette, renderFonts: {} });
        expect(none.indices.every(v => v === 0)).to.equal(true);
        const fallback = renderFirmwareElements([element], {
            width: 60,
            height: 40,
            palette,
            renderFonts: {},
            fallbackFont: signikaFont(),
        });
        expect(Array.from(fallback.indices)).to.deep.equal(Array.from(draw([text(4, 4, 'Ab')], 60, 40).indices));
    });

    it('draws nothing for size 0', () => {
        expect(draw([text(4, 4, 'Ab', 0, 0)], 30, 20).indices.every(v => v === 0)).to.equal(true);
    });
});

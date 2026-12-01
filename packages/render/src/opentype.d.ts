declare module 'opentype.js' {
    export interface GlyphPoint {
        x: number;
        y: number;
        onCurve: boolean;
        lastPointOfContour?: boolean;
    }

    export interface Glyph {
        index: number;
        points?: GlyphPoint[];
        readonly path: unknown;
    }

    export interface GlyphSet {
        get(index: number): Glyph;
    }

    export interface Font {
        unitsPerEm: number;
        numGlyphs: number;
        glyphs: GlyphSet;
    }

    export function parse(buffer: ArrayBuffer, options?: { lowMemory?: boolean }): Font;
}

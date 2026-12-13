import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wrapWords } from '../../../packages/render/src/compiler';
import { metricsForEngine, readFontMetrics, textWidth, type FontMetrics } from '../../../packages/render/src/ttf';
import { packageRoot } from '../content/render-input';

/** Smallest font size of a library template in pixels. */
export const MIN_FONT = 10;
/** Height of a text line relative to its size: largest ascent minus descent (`hhea`) of the library fonts (Signika 1.232). */
export const INK = 1.24;
/** Line distance of wrapped texts relative to the size. */
export const LINE = 1.15;

/** Preferred font of copied templates when it is on all APs and approved. */
export const PREFERRED_FONT = 'Barlow-SemiBold.ttf';
/** Font of copied templates otherwise (part of the AP firmware). */
export const FALLBACK_FONT = 'Signika-SB.ttf';
/** Files of the fonts a copied template can get (see `libraryFont`) by name, relative to the `fonts` folder. */
export const LIBRARY_FONT_FILES: Readonly<Record<string, string>> = {
    [FALLBACK_FONT]: 'signika/Signika-SB.ttf',
    [PREFERRED_FONT]: 'barlow/Barlow-SemiBold.ttf',
};

/** Measures texts the way the widest of the library fonts and text engines draws them. */
export class Measure {
    private readonly fonts: FontMetrics[];

    /**
     * @param fonts - metrics of the library fonts
     */
    public constructor(fonts: readonly FontMetrics[]) {
        this.fonts = fonts.flatMap(font => [metricsForEngine(font, 'classic'), metricsForEngine(font, 'tinyttf')]);
    }

    /**
     * Widest width of a text over all fonts and engines.
     *
     * @param text - text
     * @param size - font size in pixels
     */
    public width(text: string, size: number): number {
        return Math.max(...this.fonts.map(font => textWidth(font, text, size)));
    }

    /**
     * Largest size from {@link MIN_FONT} to `maxSize` at which the text fits `width`, or 0 when it does not fit even
     * at the smallest size.
     *
     * @param text - text
     * @param width - available width in pixels
     * @param maxSize - largest size wanted
     */
    public fit(text: string, width: number, maxSize: number): number {
        let low = MIN_FONT;
        let high = Math.floor(maxSize);
        if (high < low || this.width(text, low) > width) {
            return 0;
        }
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (this.width(text, middle) <= width) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        return low;
    }

    /**
     * Most lines any font and engine needs for a wrapped text.
     *
     * @param text - text
     * @param size - font size in pixels
     * @param width - available width in pixels
     */
    public lines(text: string, size: number, width: number): number {
        let most = 0;
        for (const font of this.fonts) {
            const lines = wrapWords(font, text, size, width);
            if (lines.some(line => textWidth(font, line, size) > width)) {
                return Number.POSITIVE_INFINITY;
            }
            most = Math.max(most, lines.length);
        }
        return most;
    }
}

let shared: Measure | undefined;

/**
 * Measure with the library fonts of the package, read once.
 *
 * @param root - package folder (default: the adapter package)
 */
export function libraryMeasure(root: string = packageRoot()): Measure {
    if (!shared) {
        shared = new Measure(
            Object.values(LIBRARY_FONT_FILES).map(file => readFontMetrics(readFileSync(join(root, 'fonts', file)))),
        );
    }
    return shared;
}

/** The MDI subsets of the library in the order they are searched: font file and name list. */
export const LIBRARY_SYMBOL_FONTS: readonly { font: string; list: string }[] = [
    { font: 'oepl-mdi.ttf', list: 'symbols.json' },
    { font: 'oepl-mdi-2.ttf', list: 'symbols-2.json' },
];

const symbolLists = new Map<string, Record<string, number>>();

function symbolList(font: string, root: string): Record<string, number> {
    let list = symbolLists.get(font);
    if (!list) {
        const entry = LIBRARY_SYMBOL_FONTS.find(item => item.font === font);
        if (!entry) {
            throw new Error(`${font} is no symbol font of the library`);
        }
        list = JSON.parse(readFileSync(join(root, 'fonts', 'mdi', entry.list), 'utf8')) as Record<string, number>;
        symbolLists.set(font, list);
    }
    return list;
}

/**
 * Code point of a symbol of a bundled MDI subset (`fonts/mdi/symbols.json`, `symbols-2.json`).
 *
 * @param name - symbol name
 * @param font - font file (default: the first subset `oepl-mdi.ttf`)
 * @param root - package folder (default: the adapter package)
 */
export function symbolCode(
    name: string,
    font: string = LIBRARY_SYMBOL_FONTS[0].font,
    root: string = packageRoot(),
): number {
    const code = symbolList(font, root)[name];
    if (code === undefined) {
        throw new Error(`symbol ${name} is not in the bundled subset ${font}`);
    }
    return code;
}

/**
 * The first bundled MDI subset that holds all the given symbols (a symbol and its variants share one font).
 *
 * @param names - symbol names
 * @param root - package folder (default: the adapter package)
 */
export function symbolFontOf(names: readonly string[], root: string = packageRoot()): string {
    const entry = LIBRARY_SYMBOL_FONTS.find(item =>
        names.every(name => symbolList(item.font, root)[name] !== undefined),
    );
    if (!entry) {
        throw new Error(`no bundled subset holds all of ${names.join(', ')}`);
    }
    return entry.font;
}

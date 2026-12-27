/** Family of a symbol font: names mean the same picture only inside one family. */
export type SymbolFamily = 'mdi' | 'weather';

/** Code points by symbol font file and symbol name. */
export type SymbolCodes = Record<string, Record<string, number>>;

/** MDI subsets shipped with the adapter, in the order they are searched; the last one holds all symbols. */
export const MDI_SYMBOL_FONTS = ['oepl-mdi.ttf', 'oepl-mdi-2.ttf', 'oepl-mdi-3.ttf'] as const;

/** Symbol font with every MDI symbol of the adapter. */
export const MDI_FULL_FONT = MDI_SYMBOL_FONTS[2];

/** Weather Icons, shipped with the adapter and on every access point. */
export const WEATHER_SYMBOL_FONT = 'weathericons.ttf';

/** All symbol fonts shipped with the adapter. */
export const SYMBOL_FONTS: readonly string[] = [...MDI_SYMBOL_FONTS, WEATHER_SYMBOL_FONT];

/** First code point of the MDI subsets: the code of a symbol is this plus its place in the list of the font. */
export const FIRST_SYMBOL_CODE = 0xe000;

/**
 * Family of a symbol font.
 *
 * @param font - font file
 * @returns the family, `undefined` for a font that is no symbol font of the adapter
 */
export function symbolFamily(font: string): SymbolFamily | undefined {
    if (font === WEATHER_SYMBOL_FONT) {
        return 'weather';
    }
    return (MDI_SYMBOL_FONTS as readonly string[]).includes(font) ? 'mdi' : undefined;
}

/**
 * Symbol font for an element whose symbol and variants are `names` (they share one font). The current font stays when
 * it is of the family and holds all names; otherwise the first font that holds them and lies on the access points;
 * otherwise the first one that holds them.
 *
 * @param family - family the names belong to
 * @param names - symbol names without placeholders
 * @param options - current font, code points by font and the fonts on the access points
 * @param options.current - font of the element
 * @param options.codes - code points by font and name
 * @param options.present - fonts on all access points of the target
 * @returns the font file, `undefined` when no font of the family holds all names
 */
export function fontForSymbols(
    family: SymbolFamily,
    names: readonly string[],
    options: { current?: string; codes: SymbolCodes; present: readonly string[] },
): string | undefined {
    const holding = SYMBOL_FONTS.filter(
        font => symbolFamily(font) === family && names.every(name => options.codes[font]?.[name] !== undefined),
    );
    if (options.current !== undefined && holding.includes(options.current)) {
        return options.current;
    }
    return holding.find(font => options.present.includes(font)) ?? holding[0];
}

import type { SymbolElement } from '../../../../packages/render/src/model';
import {
    fontForSymbols,
    MDI_FULL_FONT,
    SYMBOL_FONTS,
    symbolFamily,
    WEATHER_SYMBOL_FONT,
    type SymbolCodes,
    type SymbolFamily,
} from '../../../../packages/render/src/symbol-fonts';

const PLACEHOLDER = /\{\{/;

/** Changed properties of a symbol element: font, symbol and variants change together in one step. */
export type SymbolPatch = Partial<Pick<SymbolElement, 'font' | 'symbol' | 'code' | 'variants'>>;

function namesOf(element: SymbolElement): string[] {
    return [element.symbol, ...(element.variants ?? []).map(variant => variant.symbol)];
}

/**
 * True when the symbol or a variant takes its name from a parameter: then the symbol font decides which names the
 * parameter may have and stays as chosen.
 *
 * @param element symbol element
 */
export function hasSymbolPlaceholder(element: SymbolElement): boolean {
    return namesOf(element).some(name => PLACEHOLDER.test(name));
}

/**
 * Patch that puts the element on a font with the codes of that font. Names the font does not have keep their code.
 *
 * @param element symbol element
 * @param font symbol font
 * @param codes code points by font and name
 */
export function withSymbolFont(element: SymbolElement, font: string, codes: SymbolCodes | undefined): SymbolPatch {
    const code = (name: string, old: number): number => codes?.[font]?.[name] ?? old;
    return {
        font,
        code: code(element.symbol, element.code),
        ...(element.variants
            ? { variants: element.variants.map(variant => ({ ...variant, code: code(variant.symbol, variant.code) })) }
            : {}),
    };
}

/**
 * Patch for a chosen symbol. Symbol and variants share one font, so the font of the element changes when it does not
 * hold all of them.
 *
 * @param element symbol element
 * @param index position in the variants, undefined for the symbol itself
 * @param choice chosen symbol
 * @param choice.family family of the symbol
 * @param choice.name name of the symbol
 * @param codes code points by font and name
 * @param present fonts on all APs of the target
 */
export function chooseSymbol(
    element: SymbolElement,
    index: number | undefined,
    choice: { family: SymbolFamily; name: string },
    codes: SymbolCodes,
    present: readonly string[],
): SymbolPatch {
    const changed: SymbolElement =
        index === undefined
            ? { ...element, symbol: choice.name }
            : {
                  ...element,
                  variants: (element.variants ?? []).map((variant, i) =>
                      i === index ? { ...variant, symbol: choice.name } : variant,
                  ),
              };
    const known = (name: string): boolean =>
        SYMBOL_FONTS.some(font => symbolFamily(font) === choice.family && codes[font]?.[name] !== undefined);
    const font = hasSymbolPlaceholder(changed)
        ? element.font
        : (fontForSymbols(choice.family, namesOf(changed).filter(known), { current: element.font, codes, present }) ??
          element.font);
    return { ...withSymbolFont(changed, font, codes), symbol: changed.symbol };
}

/**
 * Symbols the choice may offer: with a placeholder only names of the font of the element, with variants only its
 * family (MDI and Weather Icons share no font), otherwise all.
 *
 * @param element symbol element
 * @param index position in the variants, undefined for the symbol itself
 */
export function symbolLimit(
    element: SymbolElement,
    index: number | undefined,
): { font?: string; family?: SymbolFamily } {
    if (hasSymbolPlaceholder(element)) {
        return { font: element.font };
    }
    const alone = index === undefined && !element.variants?.length;
    return alone ? {} : { family: symbolFamily(element.font) };
}

/**
 * Fixed names of the element a font does not have.
 *
 * @param element symbol element
 * @param font symbol font
 * @param codes code points by font and name
 */
export function namesMissingIn(element: SymbolElement, font: string, codes: SymbolCodes | undefined): string[] {
    return codes ? namesOf(element).filter(name => !PLACEHOLDER.test(name) && codes[font]?.[name] === undefined) : [];
}

/**
 * Font and code the editor draws a symbol with: the full MDI font and the Weather Icons hold every symbol, their codes
 * differ from those of the smaller fonts. An unknown name or a placeholder is drawn with the font of the element.
 *
 * @param font font of the element
 * @param name symbol name
 * @param code code of the element
 * @param codes code points by font and name
 */
export function shownSymbol(
    font: string,
    name: string,
    code: number,
    codes: SymbolCodes | undefined,
): { font: string; code: number } {
    const family = symbolFamily(font);
    const shown = family === 'mdi' ? MDI_FULL_FONT : family === 'weather' ? WEATHER_SYMBOL_FONT : undefined;
    const known = shown ? codes?.[shown]?.[name] : undefined;
    return shown && known !== undefined ? { font: shown, code: known } : { font, code };
}

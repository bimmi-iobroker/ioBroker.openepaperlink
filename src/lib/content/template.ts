import { instantiate, ParamError, type Layout } from '../../../packages/render/src/index';

/** Symbol code points by symbol font file and symbol name (as answered by `getSymbols`). */
export type SymbolCatalog = Record<string, Record<string, number>>;

/**
 * Fills in the parameters of a layout (template) with {@link instantiate}, symbol codes from the catalogue.
 *
 * @param layout - layout, not changed
 * @param params - parameter values by key
 * @param catalog - symbol catalogue
 * @throws {ParamError} when parameter values are missing or invalid
 */
export function resolveTemplate(layout: Layout, params: Record<string, unknown>, catalog: SymbolCatalog): Layout {
    return instantiate(layout, params, {
        symbolCode: (font, name) => {
            const code = catalog[font]?.[name];
            return typeof code === 'number' ? code : undefined;
        },
    });
}

/**
 * Parameter values from the editor test values of a layout (`param.<key>` entries), used when no values are given.
 *
 * @param layout - layout
 */
export function testParams(layout: Layout): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(layout.testValues ?? {})) {
        if (key.startsWith('param.')) {
            result[key.slice(6)] = value;
        }
    }
    return result;
}

/**
 * Message of a parameter error, `undefined` for any other error.
 *
 * @param error - thrown value
 */
export function paramErrorText(error: unknown): string | undefined {
    return error instanceof ParamError ? `parameters not usable: ${error.message}` : undefined;
}

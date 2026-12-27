import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    FIRST_SYMBOL_CODE,
    MDI_SYMBOL_FONTS,
    WEATHER_SYMBOL_FONT,
    type SymbolCodes,
} from '../../../packages/render/src/symbol-fonts';

/** Group of the symbol choice. */
export interface SymbolGroup {
    id: string;
    names: string[];
}

/** `fonts/mdi/symbols.json`, written by `scripts/build-mdi-subset.ts`. */
export interface SymbolCatalogFile {
    /** Names by MDI subset; the code point is U+E000 plus the place in the list. */
    fonts: Record<string, string[]>;
    groups: SymbolGroup[];
    /** Search terms by MDI name: German ones, after `; ` more English ones. */
    terms: Record<string, string>;
    /** Search terms by Weather Icons name. */
    weatherTerms: Record<string, string>;
}

/** Path of the catalogue in the package. */
export const CATALOG_FILE = 'fonts/mdi/symbols.json';

/** Path of the name list of the Weather Icons in the package. */
export const WEATHER_FILE = 'fonts/weathericons/symbols.json';

/**
 * Reads the catalogue of the MDI subsets.
 *
 * @param root - package folder
 */
export function readCatalogFile(root: string): SymbolCatalogFile {
    return JSON.parse(readFileSync(join(root, CATALOG_FILE), 'utf8')) as SymbolCatalogFile;
}

/**
 * Code points by name of the MDI subsets.
 *
 * @param catalog - catalogue
 */
export function mdiCodes(catalog: SymbolCatalogFile): SymbolCodes {
    return Object.fromEntries(
        MDI_SYMBOL_FONTS.map(font => [
            font,
            Object.fromEntries((catalog.fonts[font] ?? []).map((name, i) => [name, FIRST_SYMBOL_CODE + i])),
        ]),
    );
}

/**
 * Code points by name of the Weather Icons.
 *
 * @param root - package folder
 */
export function weatherCodes(root: string): SymbolCodes {
    return {
        [WEATHER_SYMBOL_FONT]: JSON.parse(readFileSync(join(root, WEATHER_FILE), 'utf8')) as Record<string, number>,
    };
}

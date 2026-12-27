import {
    MDI_FULL_FONT,
    symbolFamily,
    WEATHER_SYMBOL_FONT,
    type SymbolCodes,
    type SymbolFamily,
} from '../../../packages/render/src/symbol-fonts';

/** Group id of the Weather Icons in the symbol choice. */
export const WEATHER_GROUP = 'weather-icons';

/** Answer of `getSymbols`; `groups` and `terms` are missing in answers of adapters up to 0.10.0-beta.3. */
export interface SymbolsAnswer {
    ok: boolean;
    error?: string;
    symbols?: SymbolCodes;
    groups?: { id: string; names: string[] }[];
    terms?: { mdi: Record<string, string>; weather: Record<string, string> };
}

/** Symbol of the choice. */
export interface SymbolEntry {
    family: SymbolFamily;
    name: string;
    group: string;
    /** Font and code the choice draws the symbol with. */
    font: string;
    code: number;
    /** Name and German terms, found anywhere in a word (`Müll` in `Restmüll`), without accents and with `ae`, `oe`, `ue`. */
    plain: string;
    expanded: string;
    /** English terms, found only from the start of a word (`cat` not in `notification`). */
    english: string;
}

/** Symbols for the editor and the parameter form. */
export interface SymbolLibrary {
    codes: SymbolCodes;
    /** Group ids in the order of the choice. */
    groups: string[];
    entries: SymbolEntry[];
}

/** English label of a group (key of the translations). */
export const GROUP_LABELS: Record<string, string> = {
    home: 'House and rooms',
    furniture: 'Furniture and light',
    household: 'Household and waste',
    kitchen: 'Kitchen and food',
    shopping: 'Shopping and money',
    weather: 'Weather and sky',
    climate: 'Heating and air',
    water: 'Water and bath',
    energy: 'Power and battery',
    security: 'Security and alarm',
    technology: 'Devices and network',
    calendar: 'Calendar and time',
    festive: 'Festive days',
    garden: 'Garden and plants',
    animals: 'Animals and insects',
    people: 'People and family',
    health: 'Health and care',
    leisure: 'Leisure and travel',
    traffic: 'Vehicles and transport',
    mail: 'Mail and messages',
    arrows: 'Arrows and directions',
    signs: 'Signs and numbers',
    [WEATHER_GROUP]: 'Weather Icons',
};

function plainText(text: string): string {
    return text
        .toLowerCase()
        .replace(/ß/g, 'ss')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function expandedText(text: string): string {
    return plainText(text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'));
}

/**
 * Builds the symbols of the choice from the answer of `getSymbols`: every MDI name once, the Weather Icons as last
 * group.
 *
 * @param answer answer of `getSymbols`
 * @returns the symbols, undefined when the answer has none
 */
export function symbolLibrary(answer: SymbolsAnswer | undefined): SymbolLibrary | undefined {
    const codes = answer?.ok ? answer.symbols : undefined;
    if (!codes) {
        return undefined;
    }
    const entry = (family: SymbolFamily, font: string, name: string, group: string): SymbolEntry[] => {
        const code = codes[font]?.[name];
        if (code === undefined) {
            return [];
        }
        const [german = '', english = ''] = (answer?.terms?.[family]?.[name] ?? '').split('; ');
        const text = `${name} ${german}`.trim();
        return [
            {
                family,
                name,
                group,
                font,
                code,
                plain: plainText(text),
                expanded: expandedText(text),
                english: plainText(english),
            },
        ];
    };
    const groups = answer?.groups ?? [];
    const entries = [
        ...groups.flatMap(group => group.names.flatMap(name => entry('mdi', MDI_FULL_FONT, name, group.id))),
        ...Object.keys(codes[WEATHER_SYMBOL_FONT] ?? {})
            .sort()
            .flatMap(name => entry('weather', WEATHER_SYMBOL_FONT, name, WEATHER_GROUP)),
    ];
    return { codes, groups: [...groups.map(group => group.id), WEATHER_GROUP], entries };
}

function wordRank(text: string, word: string): number {
    const at = text.indexOf(word);
    if (at < 0) {
        return -1;
    }
    if (at === 0) {
        return 0;
    }
    return text.includes(` ${word}`) || text.includes(`-${word}`) ? 1 : 2;
}

/**
 * Searches symbols by name and by the German and English terms, whatever the language of the admin. Case, accents and
 * `ä`/`ae`/`a` make no difference; all words must match. Best first: name starts with the word, a word starts with it,
 * the rest.
 *
 * @param entries symbols
 * @param query search text
 * @returns matching symbols, all of them for an empty search
 */
export function searchSymbols<T extends Pick<SymbolEntry, 'plain' | 'expanded' | 'english'>>(
    entries: readonly T[],
    query: string,
): T[] {
    const words = query.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
        return [...entries];
    }
    const found: { entry: T; rank: number }[] = [];
    for (const entry of entries) {
        const ranks = words.map(word => {
            const inEnglish = ` ${entry.english}`.includes(` ${plainText(word)}`) ? 1 : -1;
            const all = [
                wordRank(entry.plain, plainText(word)),
                wordRank(entry.expanded, expandedText(word)),
                inEnglish,
            ];
            return Math.min(...all.map(rank => (rank < 0 ? Infinity : rank)));
        });
        const rank = Math.max(...ranks);
        if (rank !== Infinity) {
            found.push({ entry, rank });
        }
    }
    return found.sort((a, b) => a.rank - b.rank).map(item => item.entry);
}

/**
 * Filters symbol names (options of a parameter field) by the same search.
 *
 * @param library symbols with their terms
 * @param names names on offer
 * @param query search text
 * @param fonts symbol fonts the parameter is used with, for equal names of both families
 * @returns matching names, best first
 */
export function searchNames(
    library: SymbolLibrary | undefined,
    names: readonly string[],
    query: string,
    fonts: readonly string[],
): string[] {
    const families = new Set(fonts.map(symbolFamily));
    const byName = new Map<string, SymbolEntry>();
    for (const entry of library?.entries ?? []) {
        if (!byName.has(entry.name) && (families.size === 0 || families.has(entry.family))) {
            byName.set(entry.name, entry);
        }
    }
    const items = names.map(name => {
        const entry = byName.get(name);
        return {
            name,
            plain: entry?.plain ?? plainText(name),
            expanded: entry?.expanded ?? expandedText(name),
            english: entry?.english ?? '',
        };
    });
    return searchSymbols(items, query).map(item => item.name);
}

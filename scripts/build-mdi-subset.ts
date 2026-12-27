import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readTrueTypeSource } from '../packages/render/src/node/ttf-source';
import { buildSubsetFont } from '../packages/render/src/node/ttf-writer';
import { FIRST_SYMBOL_CODE, MDI_SYMBOL_FONTS } from '../packages/render/src/symbol-fonts';
import type { SymbolCatalogFile } from '../src/lib/library/symbol-catalog';

const ROOT = path.join(__dirname, '..');
const PACKAGE = path.join(ROOT, 'node_modules', '@mdi', 'font');
const SOURCE = path.join(ROOT, 'fonts', 'mdi');
const FIRST_CODE = FIRST_SYMBOL_CODE;
const LAST_CODE = 0xf8ff;
const WEATHER_GROUP = 'weather-icons';

function readVariables(file: string): Map<string, number> {
    const codes = new Map<string, number>();
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/^\s*"([a-z0-9-]+)":\s*([0-9A-Fa-f]+),?\s*$/gm)) {
        codes.set(match[1], parseInt(match[2], 16));
    }
    return codes;
}

function readNames(file: string): string[] {
    const names = fs
        .readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.length > 0);
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    if (duplicates.length > 0) {
        throw new Error(`${path.basename(file)} lists names twice: ${duplicates.join(', ')}`);
    }
    return names;
}

/** One subset font: its symbol lists in the order of the code points, file and family name, date of the change. */
interface Subset {
    lists: string[];
    font: string;
    family: string;
    date: string;
}

const SUBSETS: Subset[] = [
    { lists: ['symbols.txt'], font: MDI_SYMBOL_FONTS[0], family: 'OEPL MDI Subset', date: '2026-12-01' },
    { lists: ['symbols-2.txt'], font: MDI_SYMBOL_FONTS[1], family: 'OEPL MDI Subset 2', date: '2026-12-13' },
    {
        lists: ['symbols.txt', 'symbols-2.txt', 'symbols-3.txt'],
        font: MDI_SYMBOL_FONTS[2],
        family: 'OEPL MDI Subset 3',
        date: '2026-12-27',
    },
];

/** Catalogue source: search terms by name in the order of the file, by group. */
type CatalogSource = Map<string, Map<string, string>>;

function readCatalogSource(file: string): CatalogSource {
    const groups: CatalogSource = new Map();
    let group: Map<string, string> | undefined;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (line.trim() === '' || line.startsWith('#')) {
            continue;
        }
        const heading = /^\[([a-z-]+)\]$/.exec(line);
        if (heading) {
            group = new Map();
            groups.set(heading[1], group);
            continue;
        }
        const entry = /^([a-z0-9-]+): ([^;]+)(?:; (.+))?$/.exec(line);
        if (!entry || !group) {
            throw new Error(`catalog.txt: line not usable: ${line}`);
        }
        if (group.has(entry[1])) {
            throw new Error(`catalog.txt lists ${entry[1]} twice in one group`);
        }
        group.set(entry[1], [entry[2], entry[3]].filter(Boolean).join('; '));
    }
    return groups;
}

function checkSame(what: string, actual: Iterable<string>, expected: Iterable<string>): void {
    const left = [...actual].sort();
    const right = [...expected].sort();
    const difference = [
        ...left.filter((name, i) => !right.includes(name) || left.indexOf(name) !== i),
        ...right.filter(name => !left.includes(name)),
    ];
    if (difference.length > 0) {
        throw new Error(`${what}: missing, unknown or listed twice: ${difference.join(', ')}`);
    }
}

function notice(version: string, counts: number[]): string {
    return [
        SUBSETS.map(subset => subset.font).join(', '),
        '',
        `These fonts are modified versions of the Material Design Icons webfont (npm package @mdi/font ${version},`,
        'file fonts/materialdesignicons-webfont.ttf, https://github.com/Templarian/MaterialDesign-Webfont),',
        'distributed under the Apache License, Version 2.0. The full license of the package is in LICENSE.',
        '',
        'Changes made:',
        ...SUBSETS.map(
            (subset, i) => `- ${subset.font} (${subset.date}): subset of ${counts[i]} symbols, "${subset.family}".`,
        ),
        '- The symbols of each font are listed in symbols.json (source lists in the repository).',
        '- Code points: the symbols are moved from U+F0001 and above to the private use area, consecutively from',
        '  U+E000 in the order of the list in symbols.json.',
        '- Tables rebuilt for the OpenEPaperLink access point: character map (3,1) format 4 only,',
        '  numberOfHMetrics = numGlyphs, glyf/loca, head, hhea, maxp 1.0, OS/2, post 3.0, name.',
        '- Glyph outlines and advance widths are unchanged.',
        '',
    ].join('\n');
}

function buildOne(
    subset: Subset,
    out: string,
    version: string,
    source: ReturnType<typeof readTrueTypeSource>,
    variables: Map<string, number>,
): string[] {
    const names = [...new Set(subset.lists.flatMap(list => readNames(path.join(SOURCE, list))))];
    if (FIRST_CODE + names.length - 1 > LAST_CODE) {
        throw new Error(`too many symbols: ${names.length}`);
    }
    const unknown = names.filter(name => !variables.has(name));
    if (unknown.length > 0) {
        throw new Error(`unknown symbol names: ${unknown.join(', ')}`);
    }
    const glyphs = names.map((name, i) => {
        const index = source.glyphIndex(variables.get(name)!);
        if (index === 0) {
            throw new Error(`symbol ${name} has no glyph in the font`);
        }
        const glyph = source.glyph(index);
        return { code: FIRST_CODE + i, advance: glyph.advance, lsb: glyph.lsb, glyf: glyph.glyf };
    });
    const font = buildSubsetFont({
        unitsPerEm: source.unitsPerEm,
        ascender: source.ascender,
        descender: source.descender,
        lineGap: source.lineGap,
        familyName: subset.family,
        version: '1.000',
        copyright: `Subset of Material Design Icons (@mdi/font ${version}) by Pictogrammers`,
        license: 'Apache License, Version 2.0',
        licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
        glyphs,
    });
    fs.writeFileSync(path.join(out, subset.font), font);
    const md5 = createHash('md5').update(font).digest('hex');
    console.log(`${subset.font}: ${names.length} symbols, ${font.length} bytes, md5 ${md5}`);
    return names;
}

/**
 * Builds the MDI subsets, the catalogue `symbols.json` and the notice.
 *
 * @param out - target folder (default: `fonts/mdi`)
 */
export function buildMdi(out: string = SOURCE): void {
    const version = (JSON.parse(fs.readFileSync(path.join(PACKAGE, 'package.json'), 'utf8')) as { version: string })
        .version;
    const source = readTrueTypeSource(
        new Uint8Array(fs.readFileSync(path.join(PACKAGE, 'fonts', 'materialdesignicons-webfont.ttf'))),
    );
    const variables = readVariables(path.join(PACKAGE, 'scss', '_variables.scss'));
    const lists = SUBSETS.map(subset => buildOne(subset, out, version, source, variables));

    const groups = readCatalogSource(path.join(SOURCE, 'catalog.txt'));
    const weather = groups.get(WEATHER_GROUP) ?? new Map<string, string>();
    groups.delete(WEATHER_GROUP);
    const weatherNames = Object.keys(
        JSON.parse(fs.readFileSync(path.join(ROOT, 'fonts', 'weathericons', 'symbols.json'), 'utf8')) as object,
    );
    checkSame(
        'catalog.txt against the symbol lists',
        [...groups.values()].flatMap(group => [...group.keys()]),
        lists[2],
    );
    checkSame('catalog.txt against the Weather Icons', weather.keys(), weatherNames);
    const catalog: SymbolCatalogFile = {
        fonts: Object.fromEntries(SUBSETS.map((subset, i) => [subset.font, lists[i]])),
        groups: [...groups].map(([id, names]) => ({ id, names: [...names.keys()] })),
        terms: Object.fromEntries([...groups.values()].flatMap(group => [...group])),
        weatherTerms: Object.fromEntries(weather),
    };
    fs.writeFileSync(path.join(out, 'symbols.json'), `${JSON.stringify(catalog)}\n`);
    fs.copyFileSync(path.join(PACKAGE, 'LICENSE'), path.join(out, 'LICENSE'));
    fs.writeFileSync(
        path.join(out, 'NOTICE'),
        notice(
            version,
            lists.map(list => list.length),
        ),
    );
}

if (require.main === module) {
    buildMdi();
}

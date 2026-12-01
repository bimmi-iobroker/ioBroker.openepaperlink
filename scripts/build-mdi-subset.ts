import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readTrueTypeSource } from '../packages/render/src/node/ttf-source';
import { buildSubsetFont } from '../packages/render/src/node/ttf-writer';

const ROOT = path.join(__dirname, '..');
const PACKAGE = path.join(ROOT, 'node_modules', '@mdi', 'font');
const OUT = path.join(ROOT, 'fonts', 'mdi');
const FIRST_CODE = 0xe000;
const LAST_CODE = 0xf8ff;
const CHANGE_DATE = '2026-12-01';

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
        throw new Error(`symbols.txt lists names twice: ${duplicates.join(', ')}`);
    }
    return names;
}

function notice(version: string, count: number): string {
    return [
        'oepl-mdi.ttf',
        '',
        `This font is a modified version of the Material Design Icons webfont (npm package @mdi/font ${version},`,
        'file fonts/materialdesignicons-webfont.ttf, https://github.com/Templarian/MaterialDesign-Webfont),',
        'distributed under the Apache License, Version 2.0. The full license of the package is in LICENSE.',
        '',
        `Changes made on ${CHANGE_DATE}:`,
        `- Subset: only the ${count} symbols listed in symbols.txt are kept.`,
        '- Code points: the symbols are moved from U+F0001 and above to the private use area, consecutively from',
        '  U+E000 in the order of symbols.txt (mapping name -> code point in symbols.json).',
        '- Tables rebuilt for the OpenEPaperLink access point: character map (3,1) format 4 only,',
        '  numberOfHMetrics = numGlyphs, glyf/loca, head, hhea, maxp 1.0, OS/2, post 3.0, name.',
        '- Renamed to "OEPL MDI Subset". Glyph outlines and advance widths are unchanged.',
        '',
    ].join('\n');
}

function main(): void {
    const version = (JSON.parse(fs.readFileSync(path.join(PACKAGE, 'package.json'), 'utf8')) as { version: string })
        .version;
    const source = readTrueTypeSource(
        new Uint8Array(fs.readFileSync(path.join(PACKAGE, 'fonts', 'materialdesignicons-webfont.ttf'))),
    );
    const variables = readVariables(path.join(PACKAGE, 'scss', '_variables.scss'));
    const names = readNames(path.join(OUT, 'symbols.txt'));
    if (FIRST_CODE + names.length - 1 > LAST_CODE) {
        throw new Error(`too many symbols: ${names.length}`);
    }
    const unknown = names.filter(name => !variables.has(name));
    if (unknown.length > 0) {
        throw new Error(`unknown symbol names: ${unknown.join(', ')}`);
    }
    const symbols: Record<string, number> = {};
    const glyphs = names.map((name, i) => {
        const index = source.glyphIndex(variables.get(name)!);
        if (index === 0) {
            throw new Error(`symbol ${name} has no glyph in the font`);
        }
        const glyph = source.glyph(index);
        symbols[name] = FIRST_CODE + i;
        return { code: FIRST_CODE + i, advance: glyph.advance, lsb: glyph.lsb, glyf: glyph.glyf };
    });
    const font = buildSubsetFont({
        unitsPerEm: source.unitsPerEm,
        ascender: source.ascender,
        descender: source.descender,
        lineGap: source.lineGap,
        familyName: 'OEPL MDI Subset',
        version: '1.000',
        copyright: `Subset of Material Design Icons (@mdi/font ${version}) by Pictogrammers`,
        license: 'Apache License, Version 2.0',
        licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
        glyphs,
    });
    fs.writeFileSync(path.join(OUT, 'oepl-mdi.ttf'), font);
    fs.writeFileSync(path.join(OUT, 'symbols.json'), `${JSON.stringify(symbols, null, 2)}\n`);
    fs.copyFileSync(path.join(PACKAGE, 'LICENSE'), path.join(OUT, 'LICENSE'));
    fs.writeFileSync(path.join(OUT, 'NOTICE'), notice(version, names.length));
    const md5 = createHash('md5').update(font).digest('hex');
    console.log(`oepl-mdi.ttf: ${names.length} symbols, ${font.length} bytes, md5 ${md5}`);
}

main();

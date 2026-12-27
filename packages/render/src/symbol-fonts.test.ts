import { expect } from 'chai';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildMdi } from '../../../scripts/build-mdi-subset';
import { mdiCodes, readCatalogFile, weatherCodes } from '../../../src/lib/library/symbol-catalog';
import { loadFont } from './font';
import type { LayoutElement } from './model';
import { renderLayout } from './render';
import { fontForSymbols, MDI_FULL_FONT, MDI_SYMBOL_FONTS, symbolFamily, WEATHER_SYMBOL_FONT } from './symbol-fonts';

const ROOT = path.join(__dirname, '..', '..', '..');
const FOLDER = path.join(ROOT, 'fonts', 'mdi');
const CATALOG = readCatalogFile(ROOT);
const CODES = { ...mdiCodes(CATALOG), ...weatherCodes(ROOT) };
const [FIRST, SECOND, THIRD] = MDI_SYMBOL_FONTS;

describe('symbol fonts', () => {
    it('gives every name of the first two fonts the code it had up to 0.9.0', () => {
        const before = JSON.parse(
            fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'fonts', 'mdi-codes-0.9.0.json'), 'utf8'),
        ) as Record<string, Record<string, number>>;
        expect(CODES[FIRST]).to.deep.equal(before[FIRST]);
        expect(CODES[SECOND]).to.deep.equal(before[SECOND]);
    });

    it('holds all symbols of the first two fonts in the third one', () => {
        const names = Object.keys(CODES[THIRD]);
        expect(names).to.include.members([...Object.keys(CODES[FIRST]), ...Object.keys(CODES[SECOND])]);
        expect(new Set(names).size).to.equal(names.length);
    });

    it('lists every symbol in exactly one group and with search terms', () => {
        const grouped = CATALOG.groups.flatMap(group => group.names);
        expect([...grouped].sort()).to.deep.equal(Object.keys(CODES[THIRD]).sort());
        for (const name of grouped) {
            expect(CATALOG.terms[name], name).to.match(/^\S.*\S$/);
        }
        expect(Object.keys(CATALOG.weatherTerms).sort()).to.deep.equal(Object.keys(CODES[WEATHER_SYMBOL_FONT]).sort());
    });

    it('draws visible pixels for every symbol of the third font', () => {
        const font = loadFont(THIRD, new Uint8Array(fs.readFileSync(path.join(FOLDER, THIRD))));
        const empty = Object.entries(CODES[THIRD]).filter(([symbol, code]) => {
            const element: LayoutElement = { type: 'symbol', x: 4, y: 4, font: THIRD, symbol, code, size: 24 };
            const { raster } = renderLayout(
                { schema: 1, elements: [element] },
                {
                    width: 32,
                    height: 32,
                    palette: { white: [255, 255, 255], black: [0, 0, 0] },
                    fonts: { [THIRD]: font.metrics },
                    renderFonts: { [THIRD]: font },
                },
            );
            return raster.indices.filter(index => index !== raster.indices[0]).length < 10;
        });
        expect(empty.map(([name]) => name)).to.deep.equal([]);
    });

    it('is built again byte for byte from the lists', () => {
        const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oepl-mdi-'));
        const log = console.log;
        console.log = () => undefined;
        try {
            buildMdi(out);
            for (const file of [...MDI_SYMBOL_FONTS, 'symbols.json', 'NOTICE', 'LICENSE']) {
                const built = fs.readFileSync(path.join(out, file));
                expect(built.equals(fs.readFileSync(path.join(FOLDER, file))), file).to.equal(true);
            }
        } finally {
            console.log = log;
            fs.rmSync(out, { recursive: true });
        }
    });
});

describe('font for symbols', () => {
    const pick = (names: string[], current?: string, present: string[] = [...MDI_SYMBOL_FONTS]): string | undefined =>
        fontForSymbols('mdi', names, { current, codes: CODES, present });

    it('keeps the current font while it holds all names', () => {
        expect(pick(['home'], FIRST)).to.equal(FIRST);
        expect(pick(['home', 'cat'], THIRD)).to.equal(THIRD);
        expect(pick(['home'], THIRD)).to.equal(THIRD);
    });

    it('changes to the full font when symbol and variants need it', () => {
        expect(pick(['home', 'cat'], FIRST)).to.equal(MDI_FULL_FONT);
        expect(pick(['home', 'silverware-fork-knife'], FIRST)).to.equal(MDI_FULL_FONT);
    });

    it('prefers a font that lies on the access points and names the needed one otherwise', () => {
        expect(pick(['silverware-fork-knife'], FIRST, [THIRD])).to.equal(THIRD);
        expect(pick(['silverware-fork-knife'], FIRST, [])).to.equal(SECOND);
        expect(pick(['cat'], FIRST, [FIRST])).to.equal(THIRD);
    });

    it('separates equal names of MDI and Weather Icons by the family', () => {
        const options = { codes: CODES, present: [...MDI_SYMBOL_FONTS, WEATHER_SYMBOL_FONT] };
        expect(fontForSymbols('mdi', ['cloud'], { ...options, current: WEATHER_SYMBOL_FONT })).to.not.equal(
            WEATHER_SYMBOL_FONT,
        );
        expect(fontForSymbols('weather', ['cloud'], { ...options, current: THIRD })).to.equal(WEATHER_SYMBOL_FONT);
        expect(symbolFamily(WEATHER_SYMBOL_FONT)).to.equal('weather');
        expect(symbolFamily(THIRD)).to.equal('mdi');
        expect(symbolFamily('Barlow-SemiBold.ttf')).to.equal(undefined);
    });

    it('finds no font for an unknown name', () => {
        expect(pick(['no-such-symbol'])).to.equal(undefined);
    });
});

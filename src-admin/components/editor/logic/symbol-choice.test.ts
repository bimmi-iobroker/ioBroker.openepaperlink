import { expect } from 'chai';
import * as path from 'node:path';
import type { SymbolElement } from '../../../../packages/render/src/model';
import { mdiCodes, readCatalogFile, weatherCodes } from '../../../../src/lib/library/symbol-catalog';
import {
    chooseSymbol,
    hasSymbolPlaceholder,
    namesMissingIn,
    shownSymbol,
    symbolLimit,
    withSymbolFont,
} from './symbol-choice';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const CODES = { ...mdiCodes(readCatalogFile(ROOT)), ...weatherCodes(ROOT) };
const [FIRST, SECOND, THIRD, WEATHER] = ['oepl-mdi.ttf', 'oepl-mdi-2.ttf', 'oepl-mdi-3.ttf', 'weathericons.ttf'];
const ALL = [FIRST, SECOND, THIRD, WEATHER];
const WHEN = { op: '>', value: 1 } as never;

function element(font: string, symbol: string, variants?: string[]): SymbolElement {
    const code = (name: string): number => CODES[font][name] ?? 1;
    return {
        type: 'symbol',
        x: 0,
        y: 0,
        size: 20,
        font,
        symbol,
        code: code(symbol),
        ...(variants ? { variants: variants.map(name => ({ when: WHEN, symbol: name, code: code(name) })) } : {}),
    };
}

describe('symbol choice of the editor', () => {
    it('keeps the font for a symbol it holds', () => {
        expect(
            chooseSymbol(element(FIRST, 'home'), undefined, { family: 'mdi', name: 'garage' }, CODES, ALL),
        ).to.deep.equal({ font: FIRST, symbol: 'garage', code: CODES[FIRST].garage });
    });

    it('changes the font and the codes of symbol and variants together', () => {
        const patch = chooseSymbol(element(FIRST, 'home', ['garage']), 0, { family: 'mdi', name: 'cat' }, CODES, ALL);
        expect(patch).to.deep.equal({
            font: THIRD,
            symbol: 'home',
            code: CODES[THIRD].home,
            variants: [{ when: WHEN, symbol: 'cat', code: CODES[THIRD].cat }],
        });
    });

    it('goes from the Weather Icons to MDI and back for equal names', () => {
        const toMdi = chooseSymbol(element(WEATHER, 'cloud'), undefined, { family: 'mdi', name: 'cloud' }, CODES, ALL);
        expect(toMdi.font).to.not.equal(WEATHER);
        expect(toMdi.code).to.equal(CODES[toMdi.font!].cloud);
        const back = chooseSymbol(element(THIRD, 'cloud'), undefined, { family: 'weather', name: 'cloud' }, CODES, ALL);
        expect(back).to.deep.equal({ font: WEATHER, symbol: 'cloud', code: CODES[WEATHER].cloud });
    });

    it('keeps the font while a name comes from a parameter', () => {
        const bound = element(FIRST, '{{param.icon}}', ['home']);
        expect(hasSymbolPlaceholder(bound)).to.equal(true);
        expect(chooseSymbol(bound, 0, { family: 'mdi', name: 'garage' }, CODES, ALL).font).to.equal(FIRST);
        expect(symbolLimit(bound, 0)).to.deep.equal({ font: FIRST });
    });

    it('sets the codes of fixed names again when the font changes and names what a font lacks', () => {
        const bound = element(SECOND, '{{param.icon}}', ['silverware-fork-knife']);
        expect(CODES[SECOND]['silverware-fork-knife']).to.not.equal(CODES[THIRD]['silverware-fork-knife']);
        const patch = withSymbolFont(bound, THIRD, CODES);
        expect(patch.variants?.[0].code).to.equal(CODES[THIRD]['silverware-fork-knife']);
        expect(patch.code).to.equal(bound.code);
        expect(namesMissingIn(bound, FIRST, CODES)).to.deep.equal(['silverware-fork-knife']);
        expect(namesMissingIn(bound, THIRD, CODES)).to.deep.equal([]);
    });

    it('offers both families only for a symbol without variants', () => {
        expect(symbolLimit(element(FIRST, 'home'), undefined)).to.deep.equal({});
        expect(symbolLimit(element(WEATHER, 'cloud', ['fire']), undefined)).to.deep.equal({ family: 'weather' });
        expect(symbolLimit(element(FIRST, 'home', ['garage']), 0)).to.deep.equal({ family: 'mdi' });
    });

    it('draws a symbol of the second font with the code of the full font', () => {
        const name = 'silverware-fork-knife';
        expect(shownSymbol(SECOND, name, CODES[SECOND][name], CODES)).to.deep.equal({
            font: THIRD,
            code: CODES[THIRD][name],
        });
        expect(shownSymbol(SECOND, '{{param.icon}}', 0xe000, CODES)).to.deep.equal({ font: SECOND, code: 0xe000 });
        expect(shownSymbol(WEATHER, 'cloud', 1, CODES)).to.deep.equal({ font: WEATHER, code: CODES[WEATHER].cloud });
    });
});

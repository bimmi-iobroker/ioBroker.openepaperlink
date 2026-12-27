import { expect } from 'chai';
import * as path from 'node:path';
import { mdiCodes, readCatalogFile, weatherCodes } from '../../../src/lib/library/symbol-catalog';
import { GROUP_LABELS, searchNames, searchSymbols, symbolLibrary, WEATHER_GROUP } from './symbol-search';

const ROOT = path.join(__dirname, '..', '..', '..');
const CATALOG = readCatalogFile(ROOT);
const LIBRARY = symbolLibrary({
    ok: true,
    symbols: { ...mdiCodes(CATALOG), ...weatherCodes(ROOT) },
    groups: CATALOG.groups,
    terms: { mdi: CATALOG.terms, weather: CATALOG.weatherTerms },
})!;

const find = (query: string): string[] => searchSymbols(LIBRARY.entries, query).map(entry => entry.name);

describe('symbol search', () => {
    it('finds the same cat in German and English', () => {
        expect(find('Katze')[0]).to.equal('cat');
        expect(find('cat')[0]).to.equal('cat');
        expect(find('cat')).to.not.include('bell');
        expect(find('notif')).to.include('bell');
        expect(find('KATZE')).to.deep.equal(find('katze'));
    });

    it('treats umlauts, their two letter form and the plain letter alike', () => {
        const bins = find('Müll');
        expect(bins).to.include('trash-can');
        expect(find('muell')).to.have.members(bins);
        expect(find('mull')).to.include.members(bins);
        expect(find('Giesskanne')).to.deep.equal(find('Gießkanne'));
        expect(find('Gießkanne')).to.include('watering-can');
    });

    it('needs all words and puts names that start with the word first', () => {
        expect(find('battery 50')[0]).to.equal('battery-50');
        expect(find('Katze Hund')).to.deep.equal([]);
        const ranked = find('home');
        const firstOther = ranked.findIndex(name => !name.startsWith('home'));
        expect(ranked.slice(0, firstOther).every(name => name.startsWith('home'))).to.equal(true);
        expect(ranked.slice(firstOther).some(name => name.startsWith('home'))).to.equal(false);
    });

    it('lists every MDI name once and keeps equal names of the Weather Icons', () => {
        expect(find('')).to.have.length(LIBRARY.entries.length);
        const clouds = LIBRARY.entries.filter(entry => entry.name === 'cloud');
        expect(clouds.map(entry => entry.family)).to.deep.equal(['mdi', 'weather']);
        expect(LIBRARY.entries.filter(entry => entry.name === 'home')).to.have.length(1);
        expect(LIBRARY.groups.at(-1)).to.equal(WEATHER_GROUP);
    });

    it('has a label for every group', () => {
        expect(LIBRARY.groups.filter(group => !GROUP_LABELS[group])).to.deep.equal([]);
    });

    it('searches the names of a parameter by the same terms', () => {
        expect(searchNames(LIBRARY, ['cat', 'dog'], 'Hund', ['oepl-mdi-3.ttf'])).to.deep.equal(['dog']);
        expect(searchNames(undefined, ['cat', 'dog'], 'ca', [])).to.deep.equal(['cat']);
    });

    it('works without groups and terms and without symbols', () => {
        const old = symbolLibrary({ ok: true, symbols: { 'weathericons.ttf': { rain: 1 } } })!;
        expect(searchSymbols(old.entries, 'rain')).to.have.length(1);
        expect(symbolLibrary({ ok: false })).to.equal(undefined);
        expect(symbolLibrary(undefined)).to.equal(undefined);
    });
});

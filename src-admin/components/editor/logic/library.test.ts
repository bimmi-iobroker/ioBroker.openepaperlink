import { expect } from 'chai';
import { describe, it } from 'mocha';
import {
    bindingList,
    canTurn,
    exportFilename,
    exportFileText,
    LIBRARY_LABELS,
    libraryKindId,
    libraryLabel,
    libraryNote,
    librarySizeGroups,
    parseSizeKey,
    readImportFile,
    sizeKey,
    sortLibrary,
    templateSize,
    type LibraryEntry,
} from './library';
import { LIBRARY_KINDS } from '../../../../src/lib/library/catalog';

const entry = (id: string, nameKey: string, w: number, h: number): LibraryEntry => ({
    id,
    name: id,
    nameKey,
    size: { w, h },
    kind: 'x',
});

describe('editor library and exchange', () => {
    it('names every template of the library', () => {
        for (const item of LIBRARY_KINDS) {
            expect(LIBRARY_LABELS, item.nameKey).to.have.property(item.nameKey);
            expect(libraryLabel(item)).to.equal(item.name);
        }
        expect(libraryLabel({ name: 'Own', nameKey: 'library_unknown' })).to.equal('Own');
    });

    it('lists only the chosen size, templates with costs last, else by name', () => {
        const list = [
            { ...entry('l', 'library_level', 384, 168) },
            { ...entry('a', 'library_ai_weather', 384, 168), kind: 'aiWeather' },
            entry('d', 'library_date', 384, 168),
            entry('c', 'library_chart', 296, 128),
        ];
        expect(sortLibrary(list, { w: 384, h: 168 }).map(item => item.id)).to.deep.equal(['d', 'l', 'a']);
        expect(sortLibrary(list, { w: 296, h: 128 }).map(item => item.id)).to.deep.equal(['c']);
        expect(sortLibrary(list, { w: 1, h: 1 })).to.deep.equal([]);
    });

    it('offers the sizes of the own tags first, once each and smallest first, then all sizes', () => {
        const all = [
            { w: 152, h: 152, types: 4 },
            { w: 296, h: 128, types: 10 },
        ];
        const groups = librarySizeGroups(
            [
                { w: 296, h: 128 },
                { w: 0, h: 0 },
                { w: 200, h: 100 },
                { w: 296, h: 128 },
            ],
            all,
        );
        expect(groups.own).to.deep.equal([
            { w: 200, h: 100 },
            { w: 296, h: 128, types: 10 },
        ]);
        expect(groups.all).to.deep.equal(all);
    });

    it('swaps the size for a tag mounted turned by 90 degrees, square tags have no mounting', () => {
        expect(templateSize('296x128', true)).to.deep.equal({ w: 128, h: 296 });
        expect(templateSize('296x128', false)).to.deep.equal({ w: 296, h: 128 });
        expect(templateSize('', true)).to.equal(undefined);
        expect([canTurn('296x128'), canTurn('200x200'), canTurn('')]).to.deep.equal([true, false, false]);
    });

    it('reads and writes the keys of the size field and the kind of an entry', () => {
        expect(sizeKey({ w: 296, h: 128 })).to.equal('296x128');
        expect(parseSizeKey('296x128')).to.deep.equal({ w: 296, h: 128 });
        expect(parseSizeKey('')).to.equal(undefined);
        expect(parseSizeKey('296 x 128')).to.equal(undefined);
        expect(libraryKindId({ id: 'doors-windows-296x128' })).to.equal('doors-windows');
        expect(libraryKindId({ id: 'field2-1360x480' })).to.equal('field2');
    });

    it('writes the export file and a safe file name', () => {
        expect(exportFileText({ format: 'f', layout: { a: 1 } })).to.equal(
            '{\n  "format": "f",\n  "layout": {\n    "a": 1\n  }\n}\n',
        );
        expect(exportFilename('room.layout.json', 'room')).to.equal('room.layout.json');
        expect(exportFilename('../x.json', 'room')).to.equal('room.layout.json');
        expect(exportFilename(undefined, 'room')).to.equal('room.layout.json');
    });

    it('lists the bindings taken out', () => {
        expect(bindingList({ temp: 'a.0.t', icon_path: 'pic.png' })).to.deep.equal([
            { key: 'icon_path', value: 'pic.png' },
            { key: 'temp', value: 'a.0.t' },
        ]);
        expect(bindingList(null)).to.deep.equal([]);
    });

    it('checks an import file before sending it', () => {
        expect(readImportFile('{"format":"openepaperlink-layout","schema":1,"layout":{}}')).to.deep.equal({
            ok: true,
            file: { format: 'openepaperlink-layout', schema: 1, layout: {} },
        });
        expect(readImportFile('nope')).to.deep.equal({ ok: false, error: 'The file is not valid JSON' });
        expect(readImportFile('{"schema":1}')).to.deep.equal({
            ok: false,
            error: 'The file is not an exported layout',
        });
        expect(readImportFile('[]')).to.deep.equal({ ok: false, error: 'The file is not an exported layout' });
    });
});

describe('library order and note (UA-22)', () => {
    const SIZE = { w: 384, h: 168 };
    const ai: LibraryEntry = { ...entry('ai', 'library_ai_weather', 384, 168), kind: 'aiWeather' };
    const field2: LibraryEntry = { ...entry('f2', 'library_field2', 384, 168), kind: 'field2' };
    const date: LibraryEntry = { ...entry('d', 'library_date', 384, 168), kind: 'date' };

    it('puts the AI template at the end of its size', () => {
        expect(sortLibrary([ai, field2], SIZE).map(item => item.id)).to.deep.equal(['f2', 'ai']);
    });

    it('sorts by the name in the UI language', () => {
        const de: Record<string, string> = { 'Two fields': 'Zwei Felder', Date: 'Datum' };
        const t = (key: string): string => de[key] ?? key;
        expect(sortLibrary([field2, date], SIZE, t).map(item => item.id)).to.deep.equal(['d', 'f2']);
        const reverse: Record<string, string> = { 'Two fields': 'A', Date: 'B' };
        expect(sortLibrary([date, field2], SIZE, key => reverse[key] ?? key).map(item => item.id)).to.deep.equal([
            'f2',
            'd',
        ]);
    });

    it('names the costs only at the AI template', () => {
        expect(libraryNote(ai)).to.equal('needs an AI service with costs');
        expect(libraryNote(field2)).to.equal('');
    });
});

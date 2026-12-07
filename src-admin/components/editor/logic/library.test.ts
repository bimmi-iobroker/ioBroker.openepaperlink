import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'mocha';
import {
    bindingList,
    exportFilename,
    exportFileText,
    LIBRARY_LABELS,
    libraryLabel,
    libraryNote,
    readImportFile,
    sortLibrary,
    type LibraryEntry,
} from './library';

const entry = (id: string, nameKey: string, w: number, h: number): LibraryEntry => ({
    id,
    name: id,
    nameKey,
    size: { w, h },
    kind: 'x',
});

describe('editor library and exchange', () => {
    it('names every template of the shipped library', () => {
        const index = path.join(__dirname, '..', '..', '..', '..', 'lib', 'library', 'index.json');
        if (!fs.existsSync(index)) {
            return;
        }
        const entries = JSON.parse(fs.readFileSync(index, 'utf8')) as LibraryEntry[];
        for (const item of entries) {
            expect(LIBRARY_LABELS, item.nameKey).to.have.property(item.nameKey);
            expect(libraryLabel(item)).to.equal(item.name);
        }
        expect(libraryLabel({ name: 'Own', nameKey: 'library_unknown' })).to.equal('Own');
    });

    it('sorts the templates of the target size first', () => {
        const list = [
            entry('b', 'library_level', 384, 168),
            entry('a', 'library_date', 384, 168),
            entry('c', 'library_chart', 296, 128),
        ];
        expect(sortLibrary(list).map(item => item.id)).to.deep.equal(['c', 'a', 'b']);
        expect(sortLibrary(list, { w: 384, h: 168 }).map(item => item.id)).to.deep.equal(['a', 'b', 'c']);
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
    const ai: LibraryEntry = { ...entry('ai', 'library_ai_weather', 384, 168), kind: 'aiWeather' };
    const field2: LibraryEntry = { ...entry('f2', 'library_field2', 384, 168), kind: 'field2' };
    const date: LibraryEntry = { ...entry('d', 'library_date', 384, 168), kind: 'date' };

    it('puts the AI template at the end of its size', () => {
        expect(sortLibrary([ai, field2]).map(item => item.id)).to.deep.equal(['f2', 'ai']);
    });

    it('sorts by the name in the UI language', () => {
        const de: Record<string, string> = { 'Two fields': 'Zwei Felder', Date: 'Datum' };
        const t = (key: string): string => de[key] ?? key;
        expect(sortLibrary([field2, date], undefined, t).map(item => item.id)).to.deep.equal(['d', 'f2']);
        const reverse: Record<string, string> = { 'Two fields': 'A', Date: 'B' };
        expect(sortLibrary([date, field2], undefined, key => reverse[key] ?? key).map(item => item.id)).to.deep.equal([
            'f2',
            'd',
        ]);
    });

    it('names the costs only at the AI template', () => {
        expect(libraryNote(ai)).to.equal('needs an AI service with costs');
        expect(libraryNote(field2)).to.equal('');
    });
});

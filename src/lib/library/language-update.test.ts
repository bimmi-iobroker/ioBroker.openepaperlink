import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Layout, TextElement, ValueElement } from '../../../packages/render/src/model';
import { LayoutApi } from '../ui/layout-api';
import { buildTemplate, LIBRARY_KINDS } from './catalog';
import {
    changeLanguage,
    LIBRARY_LANGUAGE_STATE,
    markLibraryCopy,
    recognizeTemplate,
    updateLibraryLanguage,
    type LanguageUpdateHost,
} from './language-update';
import { TAG_SIZES } from './sizes';
import type { LibraryKind } from './templates';
import { flatElements, textAt, textPlaces } from './text-places';
import { LIBRARY_LANGUAGES, type LibraryLanguage } from './texts';

const ROOT = path.join(__dirname, '..', '..', '..');
const OLD = path.join(ROOT, 'test', 'fixtures', 'library-0.6.1');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const V080 = require(path.join(ROOT, 'test', 'fixtures', 'layout-check-0.8.0.js')) as {
    checkLayout(layout: unknown): string[];
    validateLayout(layout: unknown): unknown[];
};
const SIZES = [
    ...TAG_SIZES.map(({ w, h }) => ({ w, h })),
    ...TAG_SIZES.filter(size => size.w !== size.h).map(size => ({ w: size.h, h: size.w })),
];

function copyOf(
    kind: LibraryKind,
    size = { w: 296, h: 128 },
    language: LibraryLanguage = 'en',
    font = 'Signika-SB.ttf',
): Layout {
    const built = buildTemplate(kind, size, language);
    if (!built.available) {
        throw new Error(`${kind} not available`);
    }
    const text = JSON.stringify({ ...built.layout, id: 'copy', version: 1 });
    return JSON.parse(text.replaceAll('@default', font)) as Layout;
}

function change(layout: Layout, language: LibraryLanguage): Layout {
    const result = changeLanguage(layout, layout.library ?? recognizeTemplate(layout), language);
    if (!result) {
        throw new Error('not recognized');
    }
    return result.layout;
}

function titleOf(layout: Layout): unknown {
    return layout.params?.find(def => def.key === 'title')?.default;
}

function unmarked(layout: Layout): Layout {
    const copy = structuredClone(layout);
    delete copy.library;
    return copy;
}

interface FakeHost extends LanguageUpdateHost {
    files: Map<string, string>;
    states: Map<string, unknown>;
    lines: string[];
    writes: string[];
    beforeWrite?: (file: string) => void;
}

function fakeHost(layouts: Layout[]): FakeHost {
    const files = new Map(layouts.map(layout => [`${layout.id}.json`, JSON.stringify(layout)]));
    const states = new Map<string, unknown>();
    const lines: string[] = [];
    const writes: string[] = [];
    const api = new LayoutApi({
        namespace: 'openepaperlink.0',
        readFileAsync: (_dir, file) =>
            files.has(file) ? Promise.resolve({ file: files.get(file)! }) : Promise.reject(new Error('Not exists')),
        writeFileAsync: (_dir, file, data) => {
            writes.push(file);
            files.set(file, data.toString());
            return Promise.resolve();
        },
        delFileAsync: () => Promise.resolve(),
        getStatesAsync: () => Promise.resolve({}),
    });
    const host: FakeHost = {
        namespace: 'openepaperlink.0',
        files,
        states,
        lines,
        writes,
        log: { info: text => void lines.push(`info ${text}`), warn: text => void lines.push(`warn ${text}`) },
        readDirAsync: () => Promise.resolve([...files.keys()].map(file => ({ file, isDir: false }))),
        readFileAsync: (_dir, file) =>
            files.has(file) ? Promise.resolve({ file: files.get(file)! }) : Promise.reject(new Error('Not exists')),
        getStateAsync: id => Promise.resolve(states.has(id) ? ({ val: states.get(id) } as ioBroker.State) : null),
        setState: (id, value) => states.set(id, value),
        saveLayout: (layout, expectedVersion) => {
            host.beforeWrite?.(`${layout.id}.json`);
            return api.handle('saveLayout', { layout, expectedVersion }) as Promise<{ ok: boolean }>;
        },
    };
    return host;
}

const read = (host: FakeHost, id = 'copy'): Layout => JSON.parse(host.files.get(`${id}.json`)!) as Layout;

describe('language of library copies', () => {
    it('knows every text of every template that differs between the languages', () => {
        const missed = new Set<string>();
        for (const { kind } of LIBRARY_KINDS) {
            const { places } = textPlaces(kind);
            for (const size of SIZES) {
                const english = buildTemplate(kind, size);
                for (const language of LIBRARY_LANGUAGES.slice(1)) {
                    const other = buildTemplate(kind, size, language);
                    if (!english.available || !other.available) {
                        continue;
                    }
                    const all = (layout: Layout): string[] => [
                        ...(layout.params ?? []).map(def => `param.${def.key}`),
                        ...flatElements(layout.elements).flatMap(element =>
                            ['text', 'prefix', 'fallback', 'unit'].map(field => `${element.id}.${field}`),
                        ),
                    ];
                    for (const place of all(english.layout)) {
                        if (textAt(english.layout, place) !== textAt(other.layout, place) && !places.has(place)) {
                            missed.add(`${kind} ${place}`);
                        }
                    }
                }
            }
        }
        expect([...missed]).to.deep.equal([]);
    }).timeout(300_000);

    it('recognizes every template in every size and changes nothing on an English system', () => {
        const wrong: string[] = [];
        for (const { kind } of LIBRARY_KINDS) {
            for (const size of SIZES) {
                if (!buildTemplate(kind, size).available) {
                    continue;
                }
                const layout = copyOf(kind, size);
                const result = changeLanguage(layout, recognizeTemplate(layout), 'en');
                const same = kind.startsWith('shopping')
                    ? result?.layout.library?.kind.startsWith('shopping')
                    : result?.layout.library?.kind === kind;
                if (
                    !same ||
                    result!.changes.length > 0 ||
                    JSON.stringify(unmarked(result!.layout)) !== JSON.stringify(layout)
                ) {
                    wrong.push(`${kind} ${size.w}x${size.h}`);
                }
            }
        }
        expect(wrong).to.deep.equal([]);
    }).timeout(300_000);

    it('leads from English over every language back to exactly the first texts', () => {
        const wrong: string[] = [];
        for (const { kind } of LIBRARY_KINDS) {
            for (const size of [
                { w: 296, h: 128 },
                { w: 384, h: 168 },
                { w: 128, h: 296 },
                { w: 400, h: 300 },
            ]) {
                if (!buildTemplate(kind, size).available) {
                    continue;
                }
                for (const language of LIBRARY_LANGUAGES.slice(1)) {
                    const layout = copyOf(kind, size);
                    const back = change(change(change(layout, language), 'de'), 'en');
                    if (JSON.stringify(unmarked(back)) !== JSON.stringify(layout)) {
                        wrong.push(`${kind} ${size.w}x${size.h} ${language}`);
                    }
                }
            }
        }
        expect(wrong).to.deep.equal([]);
    }).timeout(120_000);

    it('changes only texts: place, size, font, bindings, test values and name stay', () => {
        const layout = copyOf('wasteAgenda', { w: 384, h: 168 });
        const german = change(layout, 'de');
        const bare = (value: Layout): unknown => ({
            ...value,
            library: undefined,
            params: value.params?.map(def => ({ ...def, default: def.type === 'string' ? '' : def.default })),
            elements: value.elements.map(element => ({ ...element, text: '', prefix: '', fallback: '' })),
        });
        expect(bare(german)).to.deep.equal(bare(layout));
        expect(titleOf(german)).to.equal('TERMINE');
        expect(german.library?.texts['param.title']).to.equal('TERMINE');
    });

    it('never touches an edited text, also when it is another wording of the library', () => {
        const layout = copyOf('shoppingBring', { w: 384, h: 168 });
        expect(titleOf(layout)).to.equal('SHOPPING LIST');
        for (const own of ['SHOPPING', 'Shopping list', 'SHOPPING LIST ', 'Einkauf', '']) {
            layout.params!.find(def => def.key === 'title')!.default = own;
            const german = change(layout, 'de');
            expect(titleOf(german)).to.equal(own);
            expect(german.library?.texts).to.not.have.property('param.title');
            expect(titleOf(change(german, 'en'))).to.equal(own);
        }
    });

    it('keeps a text typed by hand in the new language when the language goes back to English', () => {
        const layout = copyOf('date', { w: 384, h: 168 });
        layout.params!.find(def => def.key === 'label')!.default = 'Heute';
        const german = change(layout, 'de');
        const english = change(german, 'en');
        expect(textAt(english, 'param.label')).to.equal('Heute');
        expect(textAt(english, 'param.title')).to.equal('Date');
    });

    it('takes the template with the most parts and accepts elements of the user', () => {
        const layout = copyOf('batteryWatch', { w: 384, h: 168 });
        layout.elements.push({ id: 'mine', type: 'box', x: 1, y: 1, w: 5, h: 5 });
        expect(recognizeTemplate(layout)?.kind).to.equal('batteryWatch');
        layout.elements = layout.elements.filter(element => element.id !== 'title');
        layout.params = layout.params!.filter(def => def.key !== 'title');
        expect(recognizeTemplate(layout)).to.equal(undefined);
    });

    it('recognizes no layout without fixed size', () => {
        expect(recognizeTemplate({ ...copyOf('mealPlan'), size: 'tag' })).to.equal(undefined);
    });

    it('takes a shorter wording or leaves the text when the width is too small', () => {
        const layout = copyOf('shoppingBring', { w: 384, h: 168 });
        const title = layout.elements.find(element => element.id === 'title') as TextElement;
        title.maxWidth = 20;
        const result = changeLanguage(layout, recognizeTemplate(layout), 'de')!;
        expect(titleOf(result.layout)).to.equal('SHOPPING LIST');
        expect(result.layout.library?.texts['param.title']).to.equal('SHOPPING LIST');
        expect(result.kept).to.include('SHOPPING LIST');
    });

    it('leaves texts in a font of the user and parameters no element shows', () => {
        const own = copyOf('notice', { w: 296, h: 128 }, 'en', 'my-font.ttf');
        expect(titleOf(change(own, 'de'))).to.equal('Notice');
        const unused = copyOf('notice');
        (unused.elements.find(element => element.id === 'title') as TextElement).text = 'Home';
        expect(titleOf(change(unused, 'de'))).to.equal('Notice');
    });

    it('checks a parameter in all elements that show it', () => {
        const layout = copyOf('notice', { w: 384, h: 168 });
        const title = layout.elements.find(element => element.id === 'title') as TextElement;
        expect(titleOf(change(layout, 'de'))).to.not.equal('Notice');
        layout.elements.push({ ...title, id: 'second', maxWidth: 5 });
        expect(titleOf(change(layout, 'de'))).to.equal('Notice');
    });

    it('follows the size of a layout that was changed later with the longest wording that fits', () => {
        const layout = change(copyOf('shoppingBring', { w: 384, h: 168 }), 'de');
        layout.size = { w: 500, h: 300 };
        expect(titleOf(change(layout, 'en'))).to.equal('SHOPPING LIST');
    });

    it('leaves a layout with a damaged or unknown mark alone', () => {
        const layout = copyOf('notice');
        for (const mark of [
            null,
            5,
            [],
            {},
            { kind: 'unknown', lang: 'en', texts: {} },
            { kind: 'notice', lang: 'en' },
            { kind: 'notice', lang: 'en', texts: { a: 1 } },
        ]) {
            expect(changeLanguage(layout, mark, 'de')).to.equal(undefined);
        }
    });

    for (const file of fs.readdirSync(OLD).filter(name => name.endsWith('.json'))) {
        it(`recognizes ${file} of 0.6.1 and leads back to its texts`, () => {
            const layout = JSON.parse(
                fs.readFileSync(path.join(OLD, file), 'utf8').replaceAll('@default', 'Signika-SB.ttf'),
            ) as Layout;
            const mark = recognizeTemplate(layout);
            expect(mark?.kind).to.equal(LIBRARY_KINDS.find(info => file.startsWith(`${info.slug}-`))?.kind);
            for (const language of LIBRARY_LANGUAGES) {
                const other = change(layout, language);
                expect(unmarked(change(change(other, 'fr'), 'en')), language).to.deep.equal(layout);
                if (language === 'de' && textPlaces(mark!.kind as LibraryKind).places.size > 0) {
                    expect(unmarked(other)).to.not.deep.equal(layout);
                }
            }
        });
    }

    it('gives layouts 0.8.0 still reads and stores', () => {
        for (const { kind } of LIBRARY_KINDS) {
            const layout = change(copyOf(kind, { w: 384, h: 168 }), 'de');
            expect(layout.library?.lang).to.equal('de');
            expect(V080.checkLayout(layout), kind).to.deep.equal([]);
            expect(V080.validateLayout(layout), kind).to.deep.equal([]);
        }
        expect(V080.checkLayout({ schema: 2 })).to.not.deep.equal([]);
    });

    it('marks a copy with the texts of its own language', () => {
        const mark = markLibraryCopy('ventilate', copyOf('ventilate', { w: 384, h: 168 }, 'de'), 'de');
        expect(mark.lang).to.equal('de');
        expect(Object.values(mark.texts)).to.include('LÜFTUNG');
    });

    it('keeps a value with prefix inside its width', () => {
        const layout = copyOf('waterLevel', { w: 296, h: 128 });
        const updated = layout.elements.find(element => element.id === 'updated') as ValueElement;
        updated.maxWidth = 30;
        expect(textAt(change(layout, 'de'), 'updated.prefix')).to.equal(textAt(layout, 'updated.prefix'));
    });
});

describe('update of the stored library copies', () => {
    it('changes copies of 0.8.0 once, raises the version and remembers the language', async () => {
        const own: Layout = { schema: 1, id: 'own', version: 3, size: { w: 296, h: 128 }, elements: [] };
        const host = fakeHost([copyOf('mealPlan'), own]);
        await updateLibraryLanguage(host, 'de');
        expect(read(host).version).to.equal(2);
        expect(textAt(read(host), 'param.title')).to.equal('ESSENSPLAN');
        expect(read(host, 'own')).to.deep.equal(own);
        expect(host.states.get(LIBRARY_LANGUAGE_STATE)).to.equal('de');
        expect(host.lines.filter(line => line.includes('"MEAL PLAN" to "ESSENSPLAN"'))).to.have.length(1);
        host.writes.length = 0;
        await updateLibraryLanguage(host, 'de');
        expect(host.writes).to.deep.equal([]);
    });

    it('only adds the mark on an English system', async () => {
        const layout = copyOf('mealPlan');
        const host = fakeHost([layout]);
        await updateLibraryLanguage(host, 'en');
        expect({ ...unmarked(read(host)), version: 1 }).to.deep.equal(layout);
        expect(read(host).library?.kind).to.equal('mealPlan');
        expect(host.lines).to.deep.equal([]);
    });

    it('leaves layouts without mark alone after the first run, but follows a new language', async () => {
        const host = fakeHost([copyOf('mealPlan')]);
        await updateLibraryLanguage(host, 'de');
        host.files.set('late.json', JSON.stringify({ ...copyOf('notice'), id: 'late' }));
        await updateLibraryLanguage(host, 'fr');
        expect(read(host, 'late').library).to.equal(undefined);
        expect(read(host).library?.lang).to.equal('fr');
        await updateLibraryLanguage(host, 'en');
        expect(textAt(read(host), 'param.title')).to.equal('MEAL PLAN');
    });

    it('skips files that are no layout with one warning each and still finishes', async () => {
        const host = fakeHost([copyOf('mealPlan')]);
        host.files.set('broken.json', '{');
        host.files.set('other.json', JSON.stringify({ ...copyOf('notice'), id: 'elsewhere' }));
        await updateLibraryLanguage(host, 'de');
        expect(host.lines.filter(line => line.startsWith('warn '))).to.have.length(2);
        expect(host.files.get('broken.json')).to.equal('{');
        expect(host.states.get(LIBRARY_LANGUAGE_STATE)).to.equal('de');
    });

    it('reads a layout again when it was saved meanwhile and keeps that change', async () => {
        const host = fakeHost([copyOf('mealPlan')]);
        host.beforeWrite = file => {
            host.beforeWrite = undefined;
            const layout = JSON.parse(host.files.get(file)!) as Layout;
            host.files.set(file, JSON.stringify({ ...layout, name: 'Mine', version: 2 }));
        };
        await updateLibraryLanguage(host, 'de');
        expect(read(host).name).to.equal('Mine');
        expect(read(host).version).to.equal(3);
        expect(textAt(read(host), 'param.title')).to.equal('ESSENSPLAN');
    });

    it('tries again at the next start after a write error', async () => {
        const host = fakeHost([copyOf('mealPlan')]);
        host.beforeWrite = () => {
            throw new Error('disk full');
        };
        await updateLibraryLanguage(host, 'de');
        expect(host.states.has(LIBRARY_LANGUAGE_STATE)).to.equal(false);
        expect(host.lines.join()).to.include('disk full');
        host.beforeWrite = undefined;
        await updateLibraryLanguage(host, 'de');
        expect(textAt(read(host), 'param.title')).to.equal('ESSENSPLAN');
        expect(host.states.get(LIBRARY_LANGUAGE_STATE)).to.equal('de');
    });

    it('tries again at the next start when the folder of the layouts was not readable', async () => {
        const host = fakeHost([copyOf('mealPlan')]);
        const readDir = host.readDirAsync;
        host.readDirAsync = () => Promise.reject(new Error('DB closed'));
        await updateLibraryLanguage(host, 'de');
        expect(host.states.has(LIBRARY_LANGUAGE_STATE)).to.equal(false);
        expect(host.lines.join()).to.include('Layouts not readable');
        host.readDirAsync = readDir;
        await updateLibraryLanguage(host, 'de');
        expect(textAt(read(host), 'param.title')).to.equal('ESSENSPLAN');
    });

    it('notes the language on a new system without a folder for layouts', async () => {
        const host = fakeHost([]);
        host.readDirAsync = () => Promise.reject(new Error('Not exists'));
        await updateLibraryLanguage(host, 'de');
        expect(host.states.get(LIBRARY_LANGUAGE_STATE)).to.equal('de');
        expect(host.lines).to.deep.equal([]);
    });

    it('leaves a layout with an emptied mark alone, also in the first run', async () => {
        const host = fakeHost([{ ...copyOf('mealPlan'), library: null as unknown as undefined }]);
        await updateLibraryLanguage(host, 'de');
        expect(host.writes).to.deep.equal([]);
    });
});

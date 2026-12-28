import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Rgb } from '../../../packages/render/src/colors';
import { compileLayout } from '../../../packages/render/src/compiler';
import { evaluateCondition } from '../../../packages/render/src/conditions';
import { EXPORT_FORMAT, exportLayout } from '../../../packages/render/src/exchange';
import { AI_WEATHER_RULES } from '../../../packages/render/src/ai-prompt';
import type { Layout, StateSnapshot } from '../../../packages/render/src/model';
import { instantiate, isStateId } from '../../../packages/render/src/params';
import { readFontMetrics } from '../../../packages/render/src/ttf';
import { checkLayout } from './layout-api';
import {
    FALLBACK_FONT,
    handleLibraryMessage,
    LIBRARY_FONT,
    libraryFont,
    PREFERRED_FONT,
    replaceLibraryFont,
    type LibraryHost,
    type LibraryItem,
} from './library-api';
import { buildTemplate, LIBRARY_KINDS, type LibraryKind } from '../library/catalog';
import type { LibraryLanguage } from '../library/texts';

interface Entry {
    id: string;
    name: string;
    nameKey: string;
    size: { w: number; h: number };
    kind: LibraryKind;
}

const ROOT = path.join(__dirname, '..', '..', '..');
const DIR = 'openepaperlink.0.layouts';
const INDEX: Entry[] = LIBRARY_KINDS.flatMap(info =>
    [
        { w: 296, h: 128 },
        { w: 384, h: 168 },
    ].map(size => ({
        id: `${info.slug}-${size.w}x${size.h}`,
        name: info.name,
        nameKey: info.nameKey,
        size,
        kind: info.kind,
    })),
);
const SIGNIKA = readFontMetrics(fs.readFileSync(path.join(ROOT, 'fonts', 'signika', 'Signika-SB.ttf')));
const BARLOW = readFontMetrics(fs.readFileSync(path.join(ROOT, 'fonts', 'barlow', 'Barlow-SemiBold.ttf')));
const MDI = readFontMetrics(fs.readFileSync(path.join(ROOT, 'fonts', 'mdi', 'oepl-mdi.ttf')));
const MDI2 = readFontMetrics(fs.readFileSync(path.join(ROOT, 'fonts', 'mdi', 'oepl-mdi-2.ttf')));
const SYMBOL_FONT = 'oepl-mdi.ttf';
const SYMBOL_FONT_2 = 'oepl-mdi-2.ttf';
const BUILDING_BLOCKS = new Set(['date', 'valueTrend', 'field2', 'field4', 'level', 'chart', 'notice']);
const EXAMPLES = new Set([
    'waterLevel',
    'plantCare',
    'greeting',
    'quote',
    'doorsWindows',
    'deviceStatus',
    'nowPlaying',
]);
const AI_PICTURES = new Set(['aiWeather']);
/** Examples fed by a script (0.7.0): states as `{{param.folder}}.<name>`, symbols of both MDI subsets. */
const SCRIPT_EXAMPLES = new Set([
    'mealPlan',
    'shoppingBring',
    'shoppingAlexa',
    'pinboard',
    'wasteAgenda',
    'countdown',
    'batteryWatch',
]);
/** Examples of 0.7.0 bound to states by parameters, with symbols of both MDI subsets. */
const STATE_EXAMPLES = new Set([
    'weatherDay',
    'pvBoard',
    'heatingRooms',
    'ventilate',
    'grill',
    'serverStatus',
    'acknowledge',
]);
/** Templates with a QR code. */
const CODES = new Set(['guestWifi', 'qrLink']);
/** Script examples that go the image way when their rows or wrapped texts need more than eight text lines. */
const LONG_TEXTS = new Set([
    'mealPlan',
    'shoppingBring',
    'shoppingAlexa',
    'pinboard',
    'wasteAgenda',
    'weatherDay',
    'batteryWatch',
    'heatingRooms',
    'serverStatus',
]);
const BWR: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };

function fakeHost(): LibraryHost & { files: Map<string, string> } {
    const files = new Map<string, string>();
    return {
        namespace: 'openepaperlink.0',
        files,
        readFileAsync: (adapter, file) => {
            const content = files.get(`${adapter}/${file}`);
            return content === undefined ? Promise.reject(new Error('Not exists')) : Promise.resolve({ file: content });
        },
        writeFileAsync: (adapter, file, data) => {
            files.set(`${adapter}/${file}`, data.toString());
            return Promise.resolve();
        },
    };
}

function template(entry: Entry): Layout {
    const built = buildTemplate(entry.kind, entry.size);
    if (!built.available) {
        throw new Error(`${entry.id} not available`);
    }
    return built.layout;
}

function stored(host: { files: Map<string, string> }, id: string): Layout {
    return JSON.parse(host.files.get(`${DIR}/${id}.json`) ?? 'null') as Layout;
}

function strings(value: unknown, key = '', found: [string, string][] = []): [string, string][] {
    if (typeof value === 'string') {
        found.push([key, value]);
    } else if (Array.isArray(value)) {
        value.forEach(item => strings(item, key, found));
    } else if (value && typeof value === 'object') {
        for (const [name, item] of Object.entries(value)) {
            strings(item, name, found);
        }
    }
    return found;
}

describe('template library in the sizes up to 0.6.1', () => {
    it('has 7 building blocks, 7 examples, 1 AI picture and the examples of 0.7.0 in 296x128 and 384x168 with unique ids and translation keys', () => {
        const count =
            2 *
            (BUILDING_BLOCKS.size +
                EXAMPLES.size +
                AI_PICTURES.size +
                SCRIPT_EXAMPLES.size +
                STATE_EXAMPLES.size +
                CODES.size);
        expect(INDEX).to.have.length(count);
        expect(new Set(INDEX.map(item => item.id)).size).to.equal(count);
        expect(new Set(INDEX.map(item => item.kind))).to.deep.equal(
            new Set([...BUILDING_BLOCKS, ...EXAMPLES, ...AI_PICTURES, ...SCRIPT_EXAMPLES, ...STATE_EXAMPLES, ...CODES]),
        );
        expect(LIBRARY_KINDS.slice(0, 15).map(info => info.kind)).to.deep.equal([
            ...BUILDING_BLOCKS,
            ...EXAMPLES,
            ...AI_PICTURES,
        ]);
        for (const kind of new Set(INDEX.map(item => item.kind))) {
            const sizes = INDEX.filter(item => item.kind === kind).map(item => `${item.size.w}x${item.size.h}`);
            expect(sizes, kind).to.deep.equal(['296x128', '384x168']);
        }
        for (const entry of INDEX) {
            expect(entry.nameKey).to.match(/^library_[a-z0-9_]+$/);
            expect(entry.name).to.match(/^[A-Z][A-Za-z0-9 -]+$/);
            expect(template(entry).id).to.equal(entry.id);
            expect(template(entry).size).to.deep.equal(entry.size);
        }
    });

    it('binds states only through parameters without default and uses the placeholder font', () => {
        for (const entry of INDEX) {
            const layout = template(entry);
            const required = new Set((layout.params ?? []).filter(p => p.default === undefined).map(p => p.key));
            for (const def of layout.params ?? []) {
                if (def.type === 'state') {
                    expect(def, entry.id).not.to.have.property('default');
                }
            }
            const found = strings(layout.elements);
            const states = found.filter(([key]) => key === 'state');
            expect(states.length > 0, entry.id).to.equal(entry.kind !== 'notice' && !CODES.has(entry.kind));
            for (const [, state] of states) {
                if (SCRIPT_EXAMPLES.has(entry.kind)) {
                    expect(state, entry.id).to.match(/^\{\{param\.folder\}\}\.[a-zA-Z0-9]+$/);
                    continue;
                }
                const match = /^\{\{param\.([a-zA-Z0-9_]+)\}\}$/.exec(state);
                expect(match, `${entry.id}: ${state}`).not.to.equal(null);
                expect(required.has(match![1]), `${entry.id}: ${state}`).to.equal(true);
            }
            if (SCRIPT_EXAMPLES.has(entry.kind)) {
                expect(
                    layout.params?.find(def => def.key === 'folder'),
                    entry.id,
                ).to.deep.include({ type: 'string' });
                expect(layout.params?.find(def => def.key === 'folder')?.default, entry.id).to.match(
                    /^0_userdata\.0\.oepl\.[a-z_]+$/,
                );
            }
            const allowed =
                SCRIPT_EXAMPLES.has(entry.kind) || STATE_EXAMPLES.has(entry.kind)
                    ? [LIBRARY_FONT, SYMBOL_FONT, SYMBOL_FONT_2]
                    : EXAMPLES.has(entry.kind)
                      ? [LIBRARY_FONT, SYMBOL_FONT]
                      : [LIBRARY_FONT];
            for (const [, font] of found.filter(([key]) => key === 'font')) {
                expect(allowed, `${entry.id}: ${font}`).to.include(font);
            }
            expect(JSON.stringify(exportLayout(layout).layout), entry.id).to.equal(
                JSON.stringify(exportLayout(exportLayout(layout).layout).layout),
            );
        }
    });

    it('keeps example values of state parameters under the placeholder, not as state id (UA-02)', () => {
        for (const entry of INDEX) {
            const layout = template(entry);
            for (const def of (layout.params ?? []).filter(param => param.type === 'state')) {
                const value = layout.testValues?.[`param.${def.key}`];
                expect(value === undefined || isStateId(value), `${entry.id} param.${def.key}`).to.equal(true);
            }
        }
    });

    it('passes the layout check', () => {
        for (const entry of INDEX) {
            expect(checkLayout(template(entry)), entry.id).to.deep.equal([]);
        }
    });

    it('compiles every non-chart template with invented values in both fonts without red elements (examples with the bundled symbol font)', () => {
        const overLimit: string[] = [];
        for (const entry of INDEX.filter(
            item => item.kind !== 'chart' && !AI_PICTURES.has(item.kind) && !CODES.has(item.kind),
        )) {
            for (const font of [FALLBACK_FONT, PREFERRED_FONT]) {
                const layout = replaceLibraryFont(template(entry), font);
                const bindings: Record<string, string> = {};
                const states: Record<string, StateSnapshot> = {};
                for (const def of layout.params ?? []) {
                    if (def.type === 'state') {
                        bindings[def.key] = `0_userdata.0.example.${def.key}`;
                        states[bindings[def.key]] = { val: Number(layout.testValues?.[`{{param.${def.key}}}`] ?? 1) };
                    }
                }
                if (SCRIPT_EXAMPLES.has(entry.kind)) {
                    bindings.folder = '0_userdata.0.example';
                    for (const [key, val] of Object.entries(layout.testValues ?? {})) {
                        states[key.replace('{{param.folder}}', bindings.folder)] = { val };
                    }
                }
                const result = compileLayout(instantiate(layout, bindings), {
                    width: entry.size.w,
                    height: entry.size.h,
                    palette: BWR,
                    fonts: {
                        [FALLBACK_FONT]: SIGNIKA,
                        [PREFERRED_FONT]: BARLOW,
                        ...(EXAMPLES.has(entry.kind) ||
                        SCRIPT_EXAMPLES.has(entry.kind) ||
                        STATE_EXAMPLES.has(entry.kind)
                            ? { [SYMBOL_FONT]: MDI }
                            : {}),
                        ...(SCRIPT_EXAMPLES.has(entry.kind) || STATE_EXAMPLES.has(entry.kind)
                            ? { [SYMBOL_FONT_2]: MDI2 }
                            : {}),
                    },
                    states,
                });
                for (const report of result.reports) {
                    expect(report.level, `${entry.id} ${font}: ${report.reasons.join(', ')}`).not.to.equal('red');
                }
                for (const reason of result.reasons) {
                    expect(reason, `${entry.id} ${font}`).to.match(/^estimated render time/);
                    if (!LONG_TEXTS.has(entry.kind)) {
                        overLimit.push(entry.id);
                    }
                }
            }
        }
        expect([...new Set(overLimit)]).to.deep.equal([]);
    });
});

describe('library template "Weather of the day"', () => {
    const ids = {
        max: '0_userdata.0.weather.max',
        min: '0_userdata.0.weather.min',
        description: '0_userdata.0.weather.text',
        rain: '0_userdata.0.weather.rain',
        ice: '0_userdata.0.weather.ice',
    };
    const states = (rain: number, ice: boolean): { states: Record<string, StateSnapshot> } => ({
        states: { [ids.rain]: { val: rain }, [ids.ice]: { val: ice } },
    });

    it('shows the rain symbol from the rain limit on and the ice line only with ice', () => {
        for (const entry of INDEX.filter(item => item.kind === 'weatherDay')) {
            for (const [limit, below, at] of [
                [undefined, 49, 50],
                [70, 69, 70],
            ] as const) {
                const layout = instantiate(template(entry), limit === undefined ? ids : { ...ids, rainLimit: limit });
                const byId = (id: string): Record<string, unknown> =>
                    layout.elements.find(element => element.id === id) as unknown as Record<string, unknown>;
                const variants = byId('icon').variants as {
                    when: Parameters<typeof evaluateCondition>[0];
                    symbol: string;
                }[];
                expect(
                    variants.map(variant => variant.symbol),
                    entry.id,
                ).to.deep.equal(['weather-rainy']);
                expect(evaluateCondition(variants[0].when, states(below, false)), `${entry.id} ${below}`).to.equal(
                    false,
                );
                expect(evaluateCondition(variants[0].when, states(at, false)), `${entry.id} ${at}`).to.equal(true);
                for (const id of ['ice-icon', 'ice-text']) {
                    const when = byId(id).visibleIf as Parameters<typeof evaluateCondition>[0];
                    expect(byId(id).color, `${entry.id} ${id}`).to.equal('accent');
                    expect(evaluateCondition(when, states(at, true)), `${entry.id} ${id}`).to.equal(true);
                    expect(evaluateCondition(when, states(at, false)), `${entry.id} ${id}`).to.equal(false);
                }
            }
        }
    });
});

describe('library template "Countdown"', () => {
    it('hides number and date while the script has no event (days -1)', () => {
        for (const entry of INDEX.filter(item => item.kind === 'countdown')) {
            const layout = instantiate(template(entry), { folder: '0_userdata.0.oepl.countdown' });
            for (const id of ['days', 'date']) {
                const element = layout.elements.find(item => item.id === id) as unknown as Record<string, unknown>;
                const when = element.visibleIf as Parameters<typeof evaluateCondition>[0];
                const at = (days: number): { states: Record<string, StateSnapshot> } => ({
                    states: { '0_userdata.0.oepl.countdown.days': { val: days } },
                });
                expect(evaluateCondition(when, at(-1)), `${entry.id} ${id}`).to.equal(false);
                expect(evaluateCondition(when, at(0)), `${entry.id} ${id}`).to.equal(true);
                expect(evaluateCondition(when, at(12)), `${entry.id} ${id}`).to.equal(true);
            }
        }
    });
});

type Condition = Parameters<typeof evaluateCondition>[0];
const at = (values: Record<string, unknown>): { states: Record<string, StateSnapshot> } => ({
    states: Object.fromEntries(Object.entries(values).map(([id, val]) => [id, { val } as StateSnapshot])),
});
const elementOf = (layout: Layout, id: string): Record<string, unknown> =>
    layout.elements.find(element => element.id === id) as unknown as Record<string, unknown>;
const accentWhen = (element: Record<string, unknown>): Condition =>
    (element.colorIf as { when: Condition; color: string }[]).find(rule => rule.color === 'accent')!.when;

describe('library template "Ventilation hint"', () => {
    it('shows the hint and the alert drop from the limit on, also with an own limit', () => {
        for (const entry of INDEX.filter(item => item.kind === 'ventilate')) {
            for (const [limit, below, from] of [
                [undefined, 64, 65],
                [80, 79, 80],
            ] as const) {
                const ids = { humidity: '0_userdata.0.bath.humidity' };
                const layout = instantiate(template(entry), limit === undefined ? ids : { ...ids, limit });
                const when = elementOf(layout, 'advice').visibleIf as Condition;
                expect(evaluateCondition(when, at({ [ids.humidity]: below })), `${entry.id} ${below}`).to.equal(false);
                expect(evaluateCondition(when, at({ [ids.humidity]: from })), `${entry.id} ${from}`).to.equal(true);
                expect(elementOf(layout, 'advice').color).to.equal('accent');
                const icon = elementOf(layout, 'icon');
                if (icon) {
                    const variant = (icon.variants as { when: Condition; symbol: string }[])[0];
                    expect(variant.symbol).to.equal('water-percent-alert');
                    expect(evaluateCondition(variant.when, at({ [ids.humidity]: from }))).to.equal(true);
                }
            }
        }
    });
});

describe('library template "Heating by room"', () => {
    it('marks a room with an open window and keeps only the parameters of the rooms shown', () => {
        for (const entry of INDEX.filter(item => item.kind === 'heatingRooms')) {
            const layout = template(entry);
            const keys = (layout.params ?? []).map(param => param.key);
            expect(keys, entry.id).to.include.members(['label1', 'actual1', 'window1']);
            for (let n = 1; n <= 4; n++) {
                const shown = layout.elements.some(element => element.id === `label${n}`);
                expect(keys.includes(`label${n}`), `${entry.id} room ${n}`).to.equal(shown);
                if (!shown) {
                    continue;
                }
                const ids = Object.fromEntries(
                    (layout.params ?? [])
                        .filter(param => param.type === 'state')
                        .map(param => [param.key, `0_userdata.0.room${param.key.slice(-1)}.${param.key.slice(0, -1)}`]),
                );
                const bound = instantiate(layout, ids);
                const when = accentWhen(elementOf(bound, `actual${n}`));
                const open = at({ [`0_userdata.0.room${n}.window`]: true });
                const closed = at({ [`0_userdata.0.room${n}.window`]: false });
                expect(evaluateCondition(when, open), `${entry.id} ${n}`).to.equal(true);
                expect(evaluateCondition(when, closed), `${entry.id} ${n}`).to.equal(false);
            }
        }
        const small = buildTemplate('heatingRooms', { w: 128, h: 64 });
        const large = buildTemplate('heatingRooms', { w: 640, h: 384 });
        expect(small.available && large.available).to.equal(true);
        if (small.available && large.available) {
            expect(small.layout.params!.length).to.be.below(large.layout.params!.length);
            expect(large.layout.params!.map(param => param.key)).to.include('window4');
        }
    });
});

describe('library template "Battery watch"', () => {
    it('shows the counters in the accent colour from 1 on', () => {
        for (const entry of INDEX.filter(item => item.kind === 'batteryWatch')) {
            const folder = '0_userdata.0.oepl.battery_watch';
            const layout = instantiate(template(entry), { folder });
            for (const id of ['lowCount', 'offlineCount']) {
                const element = elementOf(layout, id);
                if (!element) {
                    continue;
                }
                const when = accentWhen(element);
                expect(evaluateCondition(when, at({ [`${folder}.${id}`]: 0 })), `${entry.id} ${id}`).to.equal(false);
                expect(evaluateCondition(when, at({ [`${folder}.${id}`]: 1 })), `${entry.id} ${id}`).to.equal(true);
            }
        }
    });
});

describe('library template "Solar power"', () => {
    it('shows yield and forecast in kWh from Wh and draws the chart from 0', () => {
        for (const entry of INDEX.filter(item => item.kind === 'pvBoard')) {
            const layout = template(entry);
            for (const id of ['yieldToday', 'forecastTomorrow']) {
                const element = elementOf(layout, id);
                if (element) {
                    expect((element.format as { factor: number }).factor, `${entry.id} ${id}`).to.equal(0.001);
                }
            }
            const chart = elementOf(layout, 'chart');
            if (chart) {
                expect(chart.min, entry.id).to.equal(0);
            }
        }
    });
});

describe('library template "Grill thermometer"', () => {
    it('shows a probe in the accent colour from its target on and keeps only the probes shown', () => {
        for (const entry of INDEX.filter(item => item.kind === 'grill')) {
            const layout = template(entry);
            const keys = (layout.params ?? []).map(param => param.key);
            for (const n of [1, 2]) {
                const shown = layout.elements.some(element => element.id === `temp${n}`);
                expect(keys.includes(`temp${n}`), `${entry.id} probe ${n}`).to.equal(shown);
                if (!shown) {
                    continue;
                }
                const id = `0_userdata.0.grill.probe${n}`;
                const ids = Object.fromEntries(
                    keys
                        .filter(key => /^temp\d$/.test(key))
                        .map(key => [key, `0_userdata.0.grill.probe${key.slice(-1)}`]),
                );
                const bound = instantiate(layout, { ...ids, [`target${n}`]: 60 });
                const when = accentWhen(elementOf(bound, `temp${n}`));
                expect(evaluateCondition(when, at({ [id]: 59 })), `${entry.id} ${n}`).to.equal(false);
                expect(evaluateCondition(when, at({ [id]: 60 })), `${entry.id} ${n}`).to.equal(true);
            }
        }
    });
});

describe('library template "Server status"', () => {
    it('shows a load in the accent colour from 90 % on', () => {
        for (const entry of INDEX.filter(item => item.kind === 'serverStatus')) {
            const ids = {
                cpu: '0_userdata.0.server.cpu',
                ram: '0_userdata.0.server.ram',
                disk: '0_userdata.0.server.disk',
                lastBackup: '0_userdata.0.server.backup',
            };
            const layout = instantiate(template(entry), ids);
            for (const key of ['cpu', 'ram', 'disk'] as const) {
                const when = accentWhen(elementOf(layout, key));
                expect(evaluateCondition(when, at({ [ids[key]]: 89 })), `${entry.id} ${key}`).to.equal(false);
                expect(evaluateCondition(when, at({ [ids[key]]: 90 })), `${entry.id} ${key}`).to.equal(true);
            }
        }
    });
});

describe('library template "AI weather picture with temperature"', () => {
    it('has the AI picture over the whole label with the weather template and reuse off, the temperature bottom right', () => {
        for (const entry of INDEX.filter(item => item.kind === 'aiWeather')) {
            const layout = template(entry);
            const [picture, ...rest] = layout.elements;
            expect(picture, entry.id).to.deep.include({ type: 'image', x: 0, y: 0, w: entry.size.w, h: entry.size.h });
            if (picture.type !== 'image') {
                throw new Error('no image');
            }
            expect(picture.ai?.source).to.deep.equal({ state: '{{param.weather}}' });
            expect(picture.ai?.rules).to.deep.equal(AI_WEATHER_RULES);
            expect(picture.ai?.reuse).to.equal(undefined);
            expect((layout.params ?? []).map(def => [def.key, def.type, def.default])).to.deep.equal([
                ['weather', 'state', undefined],
                ['temperature', 'state', undefined],
                ['unit', 'string', ' °C'],
            ]);
            const value = rest.find(element => element.type === 'value');
            expect(value, entry.id).to.deep.include({ align: 'right', color: 'black' });
            const box = rest.find(element => element.type === 'box');
            expect(box, entry.id).to.deep.include({ fill: 'white' });
            expect(box!.x + (box as { w: number }).w).to.equal(entry.size.w);
            expect(box!.y + (box as { h: number }).h).to.equal(entry.size.h);
        }
    });

    it('gets file storage and path of the instance when copied', async () => {
        const host = fakeHost();
        const answer = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'ai-weather-296x128', id: 'weather', fontsOnAllAps: [], barlowApproved: false },
            host,
        );
        expect(answer).to.deep.include({ ok: true, id: 'weather' });
        const picture = stored(host, 'weather').elements[0];
        expect(picture).to.deep.include({ adapter: 'openepaperlink.0', path: 'ai/weather-picture.png' });
    });
});

describe('library commands', () => {
    it('picks Barlow only when it is on all APs and approved', () => {
        expect(libraryFont(['Barlow-SemiBold.ttf', 'Signika-SB.ttf'], true)).to.equal('Barlow-SemiBold.ttf');
        expect(libraryFont(['Barlow-SemiBold.ttf'], false)).to.equal('Signika-SB.ttf');
        expect(libraryFont(['Signika-SB.ttf'], true)).to.equal('Signika-SB.ttf');
    });

    it('lists the library in 296x128 without a size, as up to 0.6.1', async () => {
        const answer = await handleLibraryMessage('getLibrary', {}, fakeHost());
        expect(answer).to.deep.include({ ok: true, size: { w: 296, h: 128 }, offered: true, tested: true });
        const items = answer?.items as LibraryItem[];
        expect(items).to.have.length(LIBRARY_KINDS.length);
        const trend = items.find(item => item.id === 'value-trend-296x128');
        expect(trend).to.include({ name: 'Value with trend', nameKey: 'library_value_trend', kind: 'valueTrend' });
        expect(trend).to.include({ available: true });
        expect(trend?.size).to.deep.equal({ w: 296, h: 128 });
        expect(trend?.params).to.deep.include({ key: 'value', type: 'state' });
        expect(answer?.sizes).to.have.length(44);
        expect(answer?.sizes).to.deep.include({ w: 296, h: 128, types: 10 });
    });

    it('lists the library in a given size, marks gaps and sizes outside the list', async () => {
        const tall = await handleLibraryMessage('getLibrary', { size: { w: 100, h: 250 } }, fakeHost());
        expect(tall).to.deep.include({ ok: true, offered: true, tested: false });
        const gaps = (tall?.items as LibraryItem[]).filter(item => !item.available).map(item => item.kind);
        expect(gaps).to.deep.equal(['plantCare', 'heatingRooms', 'guestWifi']);
        expect((tall?.items as LibraryItem[]).find(item => item.kind === 'plantCare')).to.include({
            reason: 'not available in this size',
        });
        const small = await handleLibraryMessage('getLibrary', { size: { w: 100, h: 60 } }, fakeHost());
        expect(small).to.deep.include({ ok: true, offered: false });
        expect((small?.items as LibraryItem[]).every(item => !item.available)).to.equal(true);
        expect(await handleLibraryMessage('getLibrary', { size: 'big' }, fakeHost())).to.deep.include({
            ok: false,
            code: 'invalid',
        });
    });

    it('copies the kind in a given size and refuses a gap', async () => {
        const host = fakeHost();
        const answer = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'doors-windows', size: { w: 152, h: 200 }, fontsOnAllAps: [], barlowApproved: false },
            host,
        );
        expect(answer).to.deep.include({ ok: true, id: 'doors-windows-152x200', font: FALLBACK_FONT });
        expect(stored(host, 'doors-windows-152x200').size).to.deep.equal({ w: 152, h: 200 });
        expect(JSON.stringify(stored(host, 'doors-windows-152x200'))).to.contain('"accent"');
        const gap = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'plant-care', size: { w: 100, h: 250 } },
            host,
        );
        expect(gap).to.deep.include({
            ok: false,
            code: 'notAvailable',
            error: 'library template plant-care: not available in this size',
        });
        const noSize = await handleLibraryMessage('copyFromLibrary', { libraryId: 'plant-care' }, host);
        expect(noSize).to.deep.include({ ok: false, code: 'invalid' });
        const badSize = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'plant-care', size: { w: 3000, h: 1000 } },
            host,
        );
        expect(badSize).to.deep.include({ ok: false, code: 'invalid' });
        const tooSmall = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'plant-care', size: { w: 100, h: 60 } },
            host,
        );
        expect(tooSmall).to.deep.include({ ok: false, code: 'notAvailable' });
    });

    it('copies a template as new layout with the resolved font and never overwrites', async () => {
        const host = fakeHost();
        const message = { libraryId: 'field2-296x128', fontsOnAllAps: [PREFERRED_FONT], barlowApproved: true };
        const first = await handleLibraryMessage('copyFromLibrary', message, host);
        expect(first).to.deep.include({ ok: true, id: 'field2-296x128', font: PREFERRED_FONT });
        const layout = stored(host, 'field2-296x128');
        expect(layout.version).to.equal(1);
        expect(layout.name).to.equal('Two fields 296x128');
        expect(JSON.stringify(layout)).not.to.contain(LIBRARY_FONT);
        expect(JSON.stringify(layout)).to.contain(PREFERRED_FONT);

        const second = await handleLibraryMessage('copyFromLibrary', { ...message, barlowApproved: false }, host);
        expect(second).to.deep.include({ ok: true, id: 'field2-296x128-2', font: FALLBACK_FONT });
        expect(JSON.stringify(stored(host, 'field2-296x128-2'))).to.contain(FALLBACK_FONT);
        expect(stored(host, 'field2-296x128').version).to.equal(1);

        const named = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'notice-384x168', id: 'hall', name: 'Hall', fontsOnAllAps: [], barlowApproved: true },
            host,
        );
        expect(named).to.deep.include({ ok: true, id: 'hall', font: FALLBACK_FONT });
        expect(stored(host, 'hall').name).to.equal('Hall');
        const taken = await handleLibraryMessage('copyFromLibrary', { libraryId: 'notice-384x168', id: 'hall' }, host);
        expect(taken).to.deep.include({ ok: false, code: 'exists' });
        expect(await handleLibraryMessage('copyFromLibrary', { libraryId: 'nope' }, host)).to.deep.include({
            ok: false,
            code: 'notFound',
        });
        expect(
            await handleLibraryMessage('copyFromLibrary', { libraryId: 'notice-384x168', id: 'Bad Id' }, host),
        ).to.deep.include({ ok: false, code: 'invalid' });
    });

    it('exports a stored layout with its bindings', async () => {
        const host = fakeHost();
        const layout: Layout = {
            schema: 1,
            id: 'kitchen',
            version: 4,
            elements: [
                {
                    id: 'temp',
                    type: 'value',
                    x: 0,
                    y: 0,
                    font: FALLBACK_FONT,
                    size: 20,
                    source: { state: '0_userdata.0.example.temperature' },
                },
            ],
        };
        host.files.set(`${DIR}/kitchen.json`, JSON.stringify(layout));
        const answer = await handleLibraryMessage('exportLayout', { id: 'kitchen' }, host);
        expect(answer).to.deep.include({ ok: true, filename: 'kitchen.layout.json' });
        expect(answer?.bindings).to.deep.equal({ temp: '0_userdata.0.example.temperature' });
        expect(answer?.file).to.deep.equal(exportLayout(layout));
        expect(JSON.stringify(answer?.file)).not.to.contain('0_userdata');
        expect(await handleLibraryMessage('exportLayout', { id: 'missing' }, host)).to.deep.include({
            ok: false,
            code: 'notFound',
        });
    });

    it('imports a file as new layout, renames on a collision and rejects invalid files', async () => {
        const host = fakeHost();
        const file = {
            format: EXPORT_FORMAT,
            schema: 1,
            layout: { schema: 1, id: 'shared', elements: [{ type: 'box', x: 0, y: 0, w: 5, h: 5 }] },
        };
        expect(await handleLibraryMessage('importLayout', { file }, host)).to.deep.equal({
            ok: true,
            id: 'shared',
            renamed: false,
        });
        expect(await handleLibraryMessage('importLayout', { file: JSON.stringify(file) }, host)).to.deep.equal({
            ok: true,
            id: 'shared-2',
            renamed: true,
        });
        expect(await handleLibraryMessage('importLayout', { file }, host)).to.deep.include({ id: 'shared-3' });
        expect(stored(host, 'shared-2').id).to.equal('shared-2');
        expect(stored(host, 'shared').version).to.equal(1);
        const bad = await handleLibraryMessage('importLayout', { file: { format: 'x' } }, host);
        expect(bad).to.deep.include({ ok: false, code: 'invalid' });
        expect(host.files.size).to.equal(3);
    });

    it('ignores other commands', async () => {
        expect(await handleLibraryMessage('saveLayout', {}, fakeHost())).to.equal(undefined);
    });
});

describe('library in the system language', () => {
    const size = { w: 384, h: 168 };
    const hostIn = (language: LibraryLanguage): ReturnType<typeof fakeHost> =>
        Object.assign(fakeHost(), { libraryLanguage: () => Promise.resolve(language) });
    const titleOf = (params: { key: string; default?: unknown }[] | undefined): unknown =>
        params?.find(def => def.key === 'title')?.default;

    it('lists and copies the templates in that language and marks the copy', async () => {
        const host = hostIn('de');
        const list = await handleLibraryMessage('getLibrary', { size }, host);
        const item = (list?.items as LibraryItem[]).find(entry => entry.kind === 'mealPlan');
        expect(titleOf(item?.params)).to.equal('ESSENSPLAN');
        const answer = await handleLibraryMessage('copyFromLibrary', { libraryId: 'meal-plan', size }, host);
        const copy = stored(host, answer?.id as string);
        expect(titleOf(copy.params)).to.equal('ESSENSPLAN');
        expect(copy.library?.kind).to.equal('mealPlan');
        expect(copy.library?.lang).to.equal('de');
        expect(copy.library?.texts['param.title']).to.equal('ESSENSPLAN');
    });

    it('copies in English without a language', async () => {
        const host = fakeHost();
        const answer = await handleLibraryMessage('copyFromLibrary', { libraryId: 'meal-plan', size }, host);
        const copy = stored(host, answer?.id as string);
        expect(titleOf(copy.params)).to.equal('MEAL PLAN');
        expect(copy.library?.lang).to.equal('en');
    });

    it('exports and imports without the mark, also files of 0.8.0 that still carry one', async () => {
        const host = hostIn('de');
        const answer = await handleLibraryMessage('copyFromLibrary', { libraryId: 'meal-plan', size }, host);
        const exported = await handleLibraryMessage('exportLayout', { id: answer?.id }, host);
        const file = exported?.file as { layout: Layout };
        expect(file.layout).to.not.have.property('library');
        file.layout.library = { kind: 'mealPlan', lang: 'en', texts: {} };
        const imported = await handleLibraryMessage('importLayout', { file }, host);
        expect(imported?.ok).to.equal(true);
        expect(stored(host, imported?.id as string)).to.not.have.property('library');
    });

    it('copies a template for a tag mounted turned by 90 degrees', async () => {
        const host = hostIn('de');
        const answer = await handleLibraryMessage(
            'copyFromLibrary',
            { libraryId: 'meal-plan', size: { w: 128, h: 296 } },
            host,
        );
        expect(stored(host, answer?.id as string).size).to.deep.equal({ w: 128, h: 296 });
    });
});

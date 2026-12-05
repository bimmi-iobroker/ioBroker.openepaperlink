import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Rgb } from './colors';
import { compileLayout, type CompileContext } from './compiler';
import { EXPORT_FORMAT, ExchangeError, exportLayout, extractBindings, importLayout } from './exchange';
import type { Layout, StateSnapshot } from './model';
import { instantiate } from './params';
import { readFontMetrics } from './ttf';

const ROOT = path.join(__dirname, '..', '..', '..');
const SIGNIKA = readFontMetrics(fs.readFileSync(path.join(ROOT, 'fonts', 'signika', 'Signika-SB.ttf')));
const BWR: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };

function fixture(name: string): Layout {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'render', name), 'utf8')) as Layout;
}

const STATES: Record<string, StateSnapshot> = {
    'test.0.level': { val: 2.345, ts: 1764600000000, lc: 1764600000000 },
    'test.0.rising': { val: true },
    '0_userdata.0.example.temperature': { val: 21.5, ts: 1764600000000, lc: 1764500000000 },
    '0_userdata.0.example.humidity': { val: 64 },
    '0_userdata.0.example.window': { val: false },
    '0_userdata.0.example.tank': { val: 72 },
};

function bound(): Layout {
    return {
        schema: 1,
        id: 'bound',
        name: 'Bound',
        size: { w: 296, h: 128 },
        version: 7,
        testValues: { '0_userdata.0.example.temperature': 20 },
        params: [
            { key: 'title', type: 'string', default: 'Living room' },
            { key: 'sensor', type: 'state', default: '0_userdata.0.example.humidity' },
        ],
        elements: [
            { id: 'head', type: 'text', x: 4, y: 2, text: '{{param.title}}', font: 'Signika-SB.ttf', size: 18 },
            {
                id: 'temp',
                type: 'value',
                x: 10,
                y: 30,
                font: 'Signika-SB.ttf',
                size: 30,
                source: { state: '0_userdata.0.example.temperature' },
                format: { decimals: 1, unit: ' °C' },
                visibleIf: { source: { state: '0_userdata.0.example.window' }, op: '==', value: false },
                colorIf: [
                    {
                        prop: 'color',
                        when: { source: { state: '0_userdata.0.example.temperature' }, op: '>', value: 21 },
                        color: 'red',
                    },
                ],
            },
            {
                id: 'hum',
                type: 'value',
                x: 200,
                y: 30,
                font: 'Signika-SB.ttf',
                size: 20,
                source: { state: '{{param.sensor}}' },
            },
            {
                id: 'tiles',
                type: 'group',
                x: 0,
                y: 80,
                elements: [
                    {
                        id: 'tank-bar',
                        type: 'bar',
                        x: 4,
                        y: 4,
                        w: 200,
                        h: 12,
                        min: 0,
                        max: 100,
                        source: { state: '0_userdata.0.example.tank' },
                        fill: 'black',
                    },
                    {
                        id: 'trend',
                        type: 'trend',
                        x: 220,
                        y: 0,
                        w: 30,
                        h: 30,
                        source: { state: '0_userdata.0.example.temperature', use: 'val' },
                        mode: 'previous',
                        style: 'arrow',
                    },
                ],
            },
        ],
    };
}

function withImage(): Layout {
    const layout = bound();
    layout.id = 'with-image';
    layout.elements.push({
        id: 'logo',
        type: 'image',
        x: 260,
        y: 90,
        w: 2,
        h: 2,
        adapter: 'vis.0',
        path: 'example/logo.png',
    });
    return layout;
}

function context(layout: Layout): CompileContext {
    const size = layout.size && layout.size !== 'tag' ? layout.size : { w: 296, h: 128 };
    return {
        width: size.w,
        height: size.h,
        palette: BWR,
        fonts: { 'Signika-SB.ttf': SIGNIKA },
        states: STATES,
        previous: { trend: 20 },
        images: { 'vis.0/example/logo.png': { width: 2, height: 2, rgb: new Uint8Array(12) } },
    };
}

const LAYOUTS: Layout[] = [
    fixture('ref-296x128.json'),
    fixture('ref-384x168.json'),
    fixture('probe-like-384x168.json'),
    bound(),
    withImage(),
];

function chartLike(): Layout {
    const layout = bound();
    layout.elements.push({
        id: 'curve',
        type: 'chart',
        x: 0,
        y: 0,
        w: 100,
        h: 50,
        instance: 'history.0',
        series: [
            { source: { state: '0_userdata.0.example.temperature' } },
            { source: { state: '0_userdata.0.example.outside' }, style: 'step' },
        ],
        hours: 24,
        aggregate: 'average',
    } as unknown as Layout['elements'][number]);
    return layout;
}

function stateFields(value: unknown, found: string[] = []): string[] {
    if (Array.isArray(value)) {
        value.forEach(item => stateFields(item, found));
    } else if (value && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) {
            if (key === 'state' && typeof item === 'string') {
                found.push(item);
            }
            stateFields(item, found);
        }
    }
    return found;
}

describe('layout export', () => {
    it('wraps the layout in the export format', () => {
        const file = exportLayout(bound());
        expect(file.format).to.equal(EXPORT_FORMAT);
        expect(file.format).to.equal('openepaperlink-layout');
        expect(file.schema).to.equal(1);
        expect(file.layout.id).to.equal('bound');
    });

    it('turns every fixed state binding into a state parameter without default', () => {
        const file = exportLayout(bound());
        expect(file.layout.params).to.deep.equal([
            { key: 'title', type: 'string', default: 'Living room' },
            { key: 'sensor', type: 'state' },
            { key: 'temp', type: 'state' },
            { key: 'temp_visibleIf', type: 'state' },
            { key: 'tank_bar', type: 'state' },
        ]);
        const text = JSON.stringify(file);
        expect(text).to.contain('"state":"{{param.temp}}"');
        expect(text).to.contain('"state":"{{param.temp_visibleIf}}"');
        expect(text).to.contain('"state":"{{param.tank_bar}}"');
    });

    it('uses one parameter for the same state id', () => {
        const states = stateFields(exportLayout(bound()).layout.elements);
        expect(states.filter(id => id === '{{param.temp}}')).to.have.length(3);
    });

    it('drops test values, version, instance and state defaults; image paths become parameters', () => {
        const file = exportLayout(withImage());
        expect(file.layout).not.to.have.property('testValues');
        expect(file.layout).not.to.have.property('version');
        const logo = file.layout.elements.find(e => e.id === 'logo') as unknown as Record<string, unknown>;
        expect(logo.adapter).to.equal('{{param.logo_adapter}}');
        expect(logo.path).to.equal('{{param.logo_path}}');
        expect(file.layout.params).to.deep.include({ key: 'logo_adapter', type: 'string' });
        expect(file.layout.params).to.deep.include({ key: 'logo_path', type: 'string' });
        const chart = exportLayout(chartLike()).layout.elements.find(e => e.id === 'curve') as unknown as Record<
            string,
            unknown
        >;
        expect(chart).not.to.have.property('instance');
        expect(JSON.stringify(chart.series)).to.equal(
            '[{"source":{"state":"{{param.temp}}"}},{"source":{"state":"{{param.curve_series}}"},"style":"step"}]',
        );
    });

    it('has no state id outside parameters without default', () => {
        for (const layout of [...LAYOUTS, chartLike()]) {
            const file = exportLayout(layout);
            const text = JSON.stringify(file);
            for (const id of Object.keys(STATES).concat('0_userdata.0.example.outside', 'vis.0', 'example/logo.png')) {
                expect(text, `${layout.id}: ${id}`).not.to.contain(id);
            }
            const required = new Set((file.layout.params ?? []).filter(p => p.default === undefined).map(p => p.key));
            for (const state of stateFields(file.layout)) {
                const match = /^\{\{param\.([a-zA-Z0-9_]+)\}\}$/.exec(state);
                expect(match, `${layout.id}: ${state}`).not.to.equal(null);
                expect(required.has(match![1]), `${layout.id}: ${state}`).to.equal(true);
            }
            for (const def of file.layout.params ?? []) {
                if (def.type === 'state') {
                    expect(def).not.to.have.property('default');
                }
            }
        }
    });

    it('takes a state field with a partial placeholder out as one state parameter and drops defaults in state fields', () => {
        const layout: Layout = {
            schema: 1,
            id: 'partial',
            params: [
                { key: 'dev', type: 'string', default: 'ABC123' },
                { key: 'whole', type: 'string', default: '0_userdata.0.example.window' },
                { key: 'title', type: 'string', default: 'Room' },
            ],
            elements: [
                {
                    id: 'head',
                    type: 'text',
                    x: 0,
                    y: 0,
                    text: '{{param.title}} {{param.dev}}',
                    font: 'f.ttf',
                    size: 10,
                },
                {
                    id: 'temp',
                    type: 'value',
                    x: 0,
                    y: 20,
                    font: 'f.ttf',
                    size: 10,
                    source: { state: 'hm-rpc.0.{{param.dev}}.TEMP' },
                    visibleIf: { source: { state: '{{param.whole}}' }, op: '==', value: false },
                },
            ],
        };
        const file = exportLayout(layout);
        const text = JSON.stringify(file);
        for (const secret of ['hm-rpc.0', 'ABC123', '0_userdata.0.example.window']) {
            expect(text, secret).not.to.contain(secret);
        }
        expect(file.layout.params).to.deep.equal([
            { key: 'dev', type: 'string' },
            { key: 'whole', type: 'string' },
            { key: 'title', type: 'string', default: 'Room' },
            { key: 'temp', type: 'state' },
        ]);
        expect(stateFields(file.layout)).to.deep.equal(['{{param.temp}}', '{{param.whole}}']);
        expect(extractBindings(layout)).to.deep.equal({
            temp: 'hm-rpc.0.ABC123.TEMP',
            whole: '0_userdata.0.example.window',
            dev: 'ABC123',
        });
    });

    it('has no state id outside parameters without default, also for partial placeholders', () => {
        const layout = bound();
        layout.params!.push({ key: 'dev', type: 'string', default: 'XY9' });
        layout.elements.push({
            id: 'partial',
            type: 'value',
            x: 0,
            y: 0,
            font: 'Signika-SB.ttf',
            size: 10,
            source: { state: '0_userdata.0.{{ param.dev }}.level' },
        });
        const file = exportLayout(layout);
        const required = new Set((file.layout.params ?? []).filter(p => p.default === undefined).map(p => p.key));
        for (const state of stateFields(file.layout)) {
            const match = /^\{\{param\.([a-zA-Z0-9_]+)\}\}$/.exec(state);
            expect(match, state).not.to.equal(null);
            expect(required.has(match![1]), state).to.equal(true);
        }
        expect(JSON.stringify(file)).not.to.contain('XY9');
    });

    it('extracts the bindings that were taken out', () => {
        expect(extractBindings(withImage())).to.deep.equal({
            sensor: '0_userdata.0.example.humidity',
            temp: '0_userdata.0.example.temperature',
            temp_visibleIf: '0_userdata.0.example.window',
            tank_bar: '0_userdata.0.example.tank',
            logo_adapter: 'vis.0',
            logo_path: 'example/logo.png',
        });
        expect(extractBindings(fixture('ref-296x128.json'))).to.deep.equal({});
    });

    it('does not change the layout it exports', () => {
        const layout = withImage();
        const before = JSON.stringify(layout);
        exportLayout(layout);
        extractBindings(layout);
        expect(JSON.stringify(layout)).to.equal(before);
    });
});

describe('layout import', () => {
    it('round trip: export(import(export(L))) is byte equal to export(L)', () => {
        for (const layout of [...LAYOUTS, chartLike()]) {
            const once = JSON.stringify(exportLayout(layout), null, 2);
            const file = JSON.parse(once) as unknown;
            const imported = importLayoutLoose(file);
            expect(JSON.stringify(exportLayout(imported), null, 2), layout.id).to.equal(once);
        }
    });

    it('round trip: the instantiated import compiles like the original', () => {
        for (const layout of LAYOUTS) {
            const imported = importLayout(exportLayout(layout), []).layout;
            const filled = instantiate(imported, extractBindings(layout));
            const expected = compileLayout(instantiate(layout, {}), context(layout));
            const actual = compileLayout(filled, context(layout));
            expect(actual.json, layout.id).to.equal(expected.json);
            expect(actual.path, layout.id).to.equal(expected.path);
            expect(actual.pathReason, layout.id).to.equal(expected.pathReason);
        }
    });

    it('accepts JSON text and gives a new id on a collision, never the existing one', () => {
        const text = JSON.stringify(exportLayout(bound()));
        expect(importLayout(text, ['other'])).to.include({ id: 'bound', renamed: false });
        const second = importLayout(text, ['bound', 'bound-2']);
        expect(second.id).to.equal('bound-3');
        expect(second.renamed).to.equal(true);
        expect(second.layout.id).to.equal('bound-3');
        const long = { ...exportLayout(bound()), layout: { ...exportLayout(bound()).layout, id: 'a'.repeat(40) } };
        const renamed = importLayout(long, ['a'.repeat(40)]);
        expect(renamed.id).to.equal(`${'a'.repeat(38)}-2`);
    });

    it('drops version and test values of an imported layout', () => {
        const file = { format: EXPORT_FORMAT, schema: 1, layout: { ...bound(), version: 3 } };
        const { layout } = importLayout(file, []);
        expect(layout).not.to.have.property('version');
        expect(layout).not.to.have.property('testValues');
    });

    it('rejects foreign files and invalid layouts like saveLayout', () => {
        const problems = (file: unknown): string[] => {
            try {
                importLayout(file, []);
                return [];
            } catch (error) {
                expect(error).to.be.instanceOf(ExchangeError);
                return (error as ExchangeError).problems;
            }
        };
        expect(problems('not json')).to.deep.equal(['file is not valid JSON']);
        expect(problems({ format: 'other', schema: 1, layout: bound() })).to.deep.equal([
            'format must be openepaperlink-layout',
        ]);
        expect(problems({ format: EXPORT_FORMAT, schema: 2, layout: bound() })).to.deep.equal(['schema must be 1']);
        expect(problems({ format: EXPORT_FORMAT, schema: 1 })).to.deep.equal(['layout must be an object']);
        expect(
            problems({ format: EXPORT_FORMAT, schema: 1, layout: { ...bound(), elements: [{ type: 'video' }] } }),
        ).to.deep.equal(['elements[0] has an unknown type']);
        expect(
            problems({ format: EXPORT_FORMAT, schema: 1, layout: { ...bound(), params: [{ key: 'a b' }] } }),
        ).to.deep.equal(['params[0].key must be a-z, A-Z, 0-9 or _']);
    });
});

function importLayoutLoose(file: unknown): Layout {
    try {
        return importLayout(file, []).layout;
    } catch (error) {
        if ((error as ExchangeError).problems?.some(p => p.includes('unknown type'))) {
            return (file as { layout: Layout }).layout;
        }
        throw error;
    }
}

describe('export of states inserted into texts', () => {
    it('turns states inserted into texts into state parameters', () => {
        const layout: Layout = {
            schema: 1,
            id: 'inline',
            elements: [
                {
                    id: 'ph',
                    type: 'text',
                    x: 0,
                    y: 0,
                    text: 'pH {{state:a.0.min}} to {{state:a.0.max}}',
                    font: 'F.ttf',
                    size: 10,
                },
            ],
        };
        const file = exportLayout(layout);
        const text = (file.layout.elements[0] as { text: string }).text;
        expect(text).to.equal('pH {{state:{{param.ph_state}}}} to {{state:{{param.ph_state_2}}}}');
        expect(extractBindings(layout)).to.deep.equal({ ph_state: 'a.0.min', ph_state_2: 'a.0.max' });
        const back = instantiate(file.layout, extractBindings(layout));
        expect((back.elements[0] as { text: string }).text).to.equal('pH {{state:a.0.min}} to {{state:a.0.max}}');
    });
});

describe('export of AI pictures', () => {
    const layout: Layout = {
        schema: 1,
        id: 'weather',
        elements: [
            {
                id: 'picture',
                type: 'image',
                x: 0,
                y: 0,
                w: 296,
                h: 128,
                adapter: 'openepaperlink.0',
                path: 'ai/weather-picture.png',
                ai: {
                    source: { state: 'my.0.weather' },
                    rules: [
                        { words: 'rain', prompt: 'Rain at {{state:my.0.place}}. {{colors}}' },
                        { prompt: '{{value}}' },
                    ],
                },
            },
        ],
    };

    it('keeps the derived file of an AI picture and turns its states into parameters', () => {
        const file = exportLayout(layout);
        const element = file.layout.elements[0] as {
            adapter: string;
            path: string;
            ai: { source: { state: string }; rules: { prompt: string }[] };
        };
        expect(element.adapter).to.equal('openepaperlink.0');
        expect(element.path).to.equal('ai/weather-picture.png');
        expect(element.ai.source.state).to.equal('{{param.picture_ai}}');
        expect(element.ai.rules[0].prompt).to.equal('Rain at {{state:{{param.picture_state}}}}. {{colors}}');
        expect(extractBindings(layout)).to.deep.equal({ picture_ai: 'my.0.weather', picture_state: 'my.0.place' });
        expect(JSON.stringify(file)).not.to.contain('my.0.');
        const back = instantiate(file.layout, extractBindings(layout));
        expect(back.elements[0]).to.deep.equal(layout.elements[0]);
    });
});

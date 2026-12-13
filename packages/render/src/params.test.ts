import { expect } from 'chai';
import type { Layout } from './model';
import { instantiate, ParamError, placeholderKeys, testValuesForPreview } from './params';

const SYMBOLS: Record<string, Record<string, number>> = {
    'oepl-mdi.ttf': { home: 57344, 'weather-sunny': 57355 },
};
const symbolCode = (font: string, name: string): number | undefined => SYMBOLS[font]?.[name];

function template(): Layout {
    return {
        schema: 1,
        id: 'room',
        name: 'Room {{param.room}}',
        size: { w: 296, h: 128 },
        background: '{{param.paper}}',
        params: [
            { key: 'room', type: 'string', default: 'Kitchen' },
            { key: 'temperature', type: 'state' },
            { key: 'ink', type: 'color', default: 'black' },
            { key: 'paper', type: 'color', default: 'white' },
            { key: 'icon', type: 'symbol', default: 'home' },
            { key: 'limit', type: 'number', default: 25 },
        ],
        elements: [
            { id: 'title', type: 'text', x: 4, y: 2, text: '{{param.room}}', font: 'Signika-SB.ttf', size: 18 },
            {
                id: 'group',
                type: 'group',
                x: 0,
                y: 30,
                elements: [
                    {
                        id: 'temp',
                        type: 'value',
                        x: 10,
                        y: 0,
                        font: 'Signika-SB.ttf',
                        size: 30,
                        color: '{{param.ink}}',
                        source: { state: '{{param.temperature}}' },
                        format: { decimals: 1, unit: ' °C in {{param.room}}' },
                        visibleIf: {
                            all: [
                                { source: { state: '{{param.temperature}}' }, op: '>', value: -50 },
                                { source: { param: 'limit' }, op: '>', value: 0 },
                            ],
                        },
                        colorIf: [
                            {
                                prop: 'color',
                                when: { source: { state: '{{param.temperature}}' }, op: '>', value: 25 },
                                color: 'red',
                            },
                        ],
                    },
                    {
                        id: 'icon',
                        type: 'symbol',
                        x: 200,
                        y: 0,
                        font: 'oepl-mdi.ttf',
                        symbol: '{{param.icon}}',
                        code: 0,
                        size: 40,
                        variants: [
                            {
                                when: { source: { state: '{{param.temperature}}' }, op: '>', value: 30 },
                                symbol: 'weather-sunny',
                                code: 57355,
                            },
                        ],
                    },
                ],
            },
        ],
    };
}

describe('instantiate (layout parameters)', () => {
    it('replaces placeholders in all strings, also inside groups and conditions', () => {
        const result = instantiate(template(), { temperature: '0_userdata.0.example.temperature' }, { symbolCode });
        expect(result.name).to.equal('Room Kitchen');
        expect(result.background).to.equal('white');
        const group = result.elements[1] as Extract<Layout['elements'][number], { type: 'group' }>;
        const value = group.elements[0] as Extract<Layout['elements'][number], { type: 'value' }>;
        expect(value.source).to.deep.equal({ state: '0_userdata.0.example.temperature' });
        expect(value.color).to.equal('black');
        expect(value.format?.unit).to.equal(' °C in Kitchen');
        expect(JSON.stringify(value.visibleIf)).to.contain('0_userdata.0.example.temperature');
        expect(JSON.stringify(value.colorIf)).to.contain('0_userdata.0.example.temperature');
        expect(JSON.stringify(result)).not.to.contain('{{param.');
    });

    it('looks up the symbol code of a symbol parameter', () => {
        const result = instantiate(
            template(),
            { temperature: '0_userdata.0.example.temperature', icon: 'weather-sunny' },
            { symbolCode },
        );
        const icon = (result.elements[1] as { elements: { symbol?: string; code?: number }[] }).elements[1];
        expect(icon.symbol).to.equal('weather-sunny');
        expect(icon.code).to.equal(57355);
    });

    it('stores the resolved values as defaults, so that {param} operands still work', () => {
        const result = instantiate(template(), { temperature: '0_userdata.0.example.t', limit: 5 }, { symbolCode });
        expect(result.params?.find(p => p.key === 'limit')?.default).to.equal(5);
        expect(result.params?.find(p => p.key === 'temperature')?.default).to.equal('0_userdata.0.example.t');
    });

    it('keeps number fields unchanged', () => {
        const result = instantiate(template(), { temperature: 'a.0.b', limit: 99 }, { symbolCode });
        const value = (result.elements[1] as unknown as { elements: Record<string, unknown>[] }).elements[0];
        expect(value.x).to.equal(10);
        expect(value.size).to.equal(30);
        expect((value.format as { decimals: number }).decimals).to.equal(1);
    });

    it('does not change the original layout', () => {
        const original = template();
        const copy = JSON.parse(JSON.stringify(original)) as Layout;
        instantiate(original, { temperature: 'a.0.b' }, { symbolCode });
        expect(original).to.deep.equal(copy);
    });

    it('returns an identical layout when there are no placeholders', () => {
        const plain: Layout = {
            schema: 1,
            id: 'plain',
            elements: [
                { type: 'box', x: 0, y: 0, w: 10, h: 10, fill: 'black' },
                { type: 'value', x: 0, y: 0, font: 'f.ttf', size: 10, source: { state: 'a.0.b' } },
            ],
        };
        const result = instantiate(plain, {});
        expect(result).to.deep.equal(plain);
        expect(result).not.to.equal(plain);
        expect(JSON.stringify(result)).to.equal(JSON.stringify(plain));
    });

    it('names a missing required parameter', () => {
        expect(() => instantiate(template(), {}, { symbolCode }))
            .to.throw(ParamError, /temperature/)
            .with.property('problems')
            .that.deep.includes({ key: 'temperature', reason: 'missing' });
    });

    it('checks the type of every parameter', () => {
        const bad = (params: Record<string, unknown>): string[] => {
            try {
                instantiate(template(), { temperature: 'a.0.b', ...params }, { symbolCode });
                return [];
            } catch (error) {
                return (error as ParamError).problems.map(p => `${p.key}:${p.reason}`);
            }
        };
        expect(bad({ temperature: 'not a state id' })).to.deep.equal(['temperature:type']);
        expect(bad({ temperature: 'a.0.*' })).to.deep.equal(['temperature:type']);
        expect(bad({ temperature: '{{param.x}}' })).to.deep.equal(['temperature:type']);
        expect(bad({ ink: 'purple' })).to.deep.equal(['ink:type']);
        expect(bad({ ink: '#12345' })).to.deep.equal(['ink:type']);
        expect(bad({ ink: '#a0B1c2' })).to.deep.equal([]);
        expect(bad({ limit: 'abc' })).to.deep.equal(['limit:type']);
        expect(bad({ limit: '12.5' })).to.deep.equal([]);
        expect(bad({ room: { a: 1 } })).to.deep.equal(['room:type']);
        expect(bad({ icon: 'no-such-symbol' })).to.deep.equal(['icon:symbol']);
    });

    it('accepts colour names from the options', () => {
        const result = instantiate(
            template(),
            { temperature: 'a.0.b', ink: 'purple' },
            { symbolCode, colorNames: ['purple', 'white'] },
        );
        expect(JSON.stringify(result)).to.contain('"purple"');
    });

    it('needs a symbol lookup when a symbol name comes from a parameter', () => {
        expect(() => instantiate(template(), { temperature: 'a.0.b' })).to.throw(ParamError, /icon/);
    });

    it('leaves placeholders of undeclared parameters alone unless a value is given', () => {
        const layout: Layout = {
            schema: 1,
            elements: [{ type: 'text', x: 0, y: 0, text: '{{param.a}}/{{ param.b }}', font: 'f.ttf', size: 10 }],
        };
        const result = instantiate(layout, { b: 7 });
        expect((result.elements[0] as { text: string }).text).to.equal('{{param.a}}/7');
    });

    it('checks state fields after filling in: only complete state ids, no undeclared parameters', () => {
        const layout = (state: string, params: Layout['params']): Layout => ({
            schema: 1,
            params,
            elements: [
                {
                    type: 'value',
                    x: 0,
                    y: 0,
                    font: 'f.ttf',
                    size: 10,
                    source: { state },
                    visibleIf: { source: { state }, op: '==', value: 1 },
                },
            ],
        });
        const stateOf = (result: Layout): string => (result.elements[0] as { source: { state: string } }).source.state;
        expect(
            stateOf(
                instantiate(layout('hm-rpc.0.{{param.dev}}.TEMP', [{ key: 'dev', type: 'string' }]), { dev: 'AB1' }),
            ),
        ).to.equal('hm-rpc.0.AB1.TEMP');
        expect(() => instantiate(layout('{{param.dev}}', [{ key: 'dev', type: 'string' }]), { dev: 'a.0.*' })).to.throw(
            ParamError,
            /dev: value does not fit the type/,
        );
        expect(() => instantiate(layout('a.0.{{param.dev}}', [{ key: 'dev', type: 'string' }]), { dev: '' })).to.throw(
            ParamError,
            /dev/,
        );
        expect(() => instantiate(layout('{{param.n}}', [{ key: 'n', type: 'number' }]), { n: 5 })).to.throw(
            ParamError,
            /n: value does not fit the type/,
        );
        const undeclared = instantiate(layout('{{param.free}}', []), { free: 'a.0.secret' });
        expect(stateOf(undeclared)).to.equal('{{param.free}}');
        expect(JSON.stringify(undeclared)).not.to.contain('a.0.secret');
    });

    it('lists the parameter keys a layout refers to', () => {
        expect(placeholderKeys(template())).to.deep.equal(['room', 'paper', 'ink', 'temperature', 'icon']);
    });
});

describe('testValuesForPreview with folder parameters', () => {
    const defs = [
        { key: 'title', type: 'string' as const, default: 'List' },
        { key: 'folder', type: 'string' as const, default: '0_userdata.0.oepl.list' },
    ];
    const values = { '{{param.folder}}.item1': 'Milk', '{{param.folder}}.count': 3 };

    it('adds the test values under the state ids of the default folder', () => {
        const result = testValuesForPreview(values, defs);
        expect(result['0_userdata.0.oepl.list.item1']).to.equal('Milk');
        expect(result['0_userdata.0.oepl.list.count']).to.equal(3);
        expect(result['{{param.folder}}.item1']).to.equal('Milk');
    });

    it('uses the given folder of the preview', () => {
        const result = testValuesForPreview(values, defs, { folder: 'javascript.0.shop' });
        expect(result['javascript.0.shop.item1']).to.equal('Milk');
        expect(result).to.not.have.property('0_userdata.0.oepl.list.item1');
    });

    it('keeps an own test value of the resolved state', () => {
        const result = testValuesForPreview({ ...values, '0_userdata.0.oepl.list.item1': 'Bread' }, defs);
        expect(result['0_userdata.0.oepl.list.item1']).to.equal('Bread');
    });

    it('adds nothing when the result is no state id or a parameter is unknown', () => {
        const result = testValuesForPreview({ '{{param.title}} x': 1, '{{param.other}}.a': 2 }, defs);
        expect(Object.keys(result).sort()).to.deep.equal(['{{param.other}}.a', '{{param.title}} x']);
    });
});

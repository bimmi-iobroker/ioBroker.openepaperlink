import { expect } from 'chai';
import { describe, it } from 'mocha';
import type { Layout } from '../../../packages/render/src/model';
import {
    checkParamValues,
    codeValueOfState,
    stateOfCodeValue,
    paramFields,
    paramsToJson,
    paramValuesFromJson,
    readParamDefs,
    symbolChoices,
} from './param-form';

const layout: Layout = {
    schema: 1,
    params: [
        { key: 'name', type: 'string', default: 'Room' },
        { key: 'temp', type: 'state' },
        { key: 'limit', type: 'number', default: 5 },
        { key: 'ink', type: 'color', default: 'black' },
        { key: 'icon', type: 'symbol', default: 'home' },
        { key: 'plain' },
        { key: 'name', type: 'number' },
        { key: '' },
    ],
    elements: [
        {
            type: 'group',
            x: 0,
            y: 0,
            elements: [
                { type: 'symbol', x: 0, y: 0, font: 'a.ttf', symbol: '{{param.icon}}', code: 0, size: 10 },
                {
                    type: 'symbol',
                    x: 0,
                    y: 0,
                    font: 'b.ttf',
                    symbol: 'x',
                    code: 0,
                    size: 10,
                    variants: [
                        { when: { source: { value: 1 }, op: '==', value: 1 }, symbol: '{{ param.icon }}', code: 0 },
                    ],
                },
            ],
        },
    ],
};

const symbols = { 'a.ttf': { home: 1, sofa: 2, bed: 3 }, 'b.ttf': { home: 1, sofa: 2 }, 'c.ttf': { zap: 4 } };

describe('parameter form', () => {
    it('builds the fields from the definitions', () => {
        const fields = paramFields(layout);
        expect(fields.map(field => field.key)).to.deep.equal(['name', 'temp', 'limit', 'ink', 'icon', 'plain']);
        expect(fields[0]).to.deep.equal({
            key: 'name',
            type: 'string',
            defaultText: 'Room',
            required: false,
            fonts: [],
        });
        expect(fields[1]).to.include({ type: 'state', required: true, defaultText: '' });
        expect(fields[2]).to.include({ defaultText: '5' });
        expect(fields[4].fonts).to.deep.equal(['a.ttf', 'b.ttf']);
        expect(fields[5]).to.include({ type: 'string', required: true });
        expect(paramFields(undefined)).to.deep.equal([]);
    });

    it('offers the state below the tag a parameter suggests, only for states', () => {
        const fields = paramFields({
            params: [
                { key: 'done', type: 'state', suggest: 'events.lastAck' },
                { key: 'title', type: 'string', suggest: 'events.lastAck' },
                { key: 'other', type: 'state' },
            ],
            elements: [],
        });
        expect(fields.map(field => field.suggest)).to.deep.equal(['events.lastAck', undefined, undefined]);
        expect('suggest' in fields[2]).to.equal(false);
    });

    it('reads stored values and keeps undeclared keys', () => {
        const fields = paramFields(layout);
        expect(paramValuesFromJson(fields, '')).to.deep.equal({ ok: true, values: {}, extra: {} });
        expect(paramValuesFromJson(fields, '{"temp":"a.0.t","limit":7,"old":true,"ink":null}')).to.deep.equal({
            ok: true,
            values: { temp: 'a.0.t', limit: '7', ink: '' },
            extra: { old: true },
        });
        expect(paramValuesFromJson(fields, '{x')).to.deep.equal({ ok: false, error: 'Invalid JSON' });
        expect(paramValuesFromJson(fields, '[1]')).to.deep.equal({
            ok: false,
            error: 'Parameters must be a JSON object',
        });
    });

    it('checks values like the adapter, empty takes the default', () => {
        const fields = paramFields(layout);
        expect(checkParamValues(fields, { temp: 'a.0.t', plain: 'x' })).to.deep.equal({});
        expect(checkParamValues(fields, {})).to.deep.equal({
            temp: 'Required: the layout has no default',
            plain: 'Required: the layout has no default',
        });
        expect(
            checkParamValues(fields, { temp: 'a', limit: '1,5', ink: 'violet', icon: 'a b', plain: 'x' }),
        ).to.deep.equal({
            temp: 'Enter a complete state ID',
            limit: 'Enter a number',
            ink: 'Colour name of the palette or #rrggbb',
            icon: 'Unknown symbol',
        });
        expect(checkParamValues(fields, { temp: 'a.0.t', plain: 'x', ink: '#A0b0C0' })).to.deep.equal({});
        expect(
            checkParamValues(fields, { temp: 'a.0.t', plain: 'x', ink: 'gray' }, { colorNames: ['white'] }),
        ).to.have.property('ink');
        expect(checkParamValues(fields, { temp: 'a.0.t', plain: 'x', icon: 'bed' }, { symbols })).to.deep.equal({
            icon: 'Unknown symbol',
        });
        expect(checkParamValues(fields, { temp: 'a.0.t', plain: 'x', icon: 'sofa' }, { symbols })).to.deep.equal({});
    });

    it('writes only filled values, numbers as numbers', () => {
        const fields = paramFields(layout);
        expect(paramsToJson(fields, {})).to.equal('');
        expect(paramsToJson(fields, { name: ' Bath ', temp: ' a.0.t ', limit: '7', ink: '' }, { old: true })).to.equal(
            '{"old":true,"name":" Bath ","temp":"a.0.t","limit":7}',
        );
    });

    it('offers the symbols every font of the parameter has', () => {
        const [icon] = paramFields(layout).filter(field => field.key === 'icon');
        expect(symbolChoices(icon, symbols)).to.deep.equal(['home', 'sofa']);
        expect(symbolChoices({ ...icon, fonts: [] }, symbols)).to.deep.equal(['bed', 'home', 'sofa', 'zap']);
        expect(symbolChoices(icon, undefined)).to.deep.equal([]);
    });

    it('reads parameter definitions from unknown values', () => {
        expect(readParamDefs([{ key: 'a' }, { key: 1 }, null, 'x'])).to.deep.equal([{ key: 'a' }]);
        expect(readParamDefs(undefined)).to.deep.equal([]);
    });
});

describe('parameters of a QR code in the form', () => {
    const PASSWORD_FIELD = '{{param.pw}}';
    const layout: Pick<Layout, 'params' | 'elements'> = {
        params: [
            { key: 'net', type: 'string', default: 'Guest' },
            { key: 'pw', type: 'string' },
            { key: 'title', type: 'string', default: '' },
            { key: 'hint', type: 'string', secret: true },
        ],
        elements: [
            {
                type: 'group',
                x: 0,
                y: 0,
                elements: [
                    {
                        type: 'image',
                        x: 0,
                        y: 0,
                        w: 120,
                        h: 120,
                        adapter: '',
                        path: '',
                        qr: { kind: 'wifi', ssid: '{{param.net}}', password: PASSWORD_FIELD },
                    },
                ],
            },
        ],
    };
    const fields = paramFields(layout);

    it('marks the fields a state can fill and the secret ones', () => {
        expect(fields.map(({ key, code, secret }) => [key, code === true, secret === true])).to.deep.equal([
            ['net', true, false],
            ['pw', true, true],
            ['title', false, false],
            ['hint', false, true],
        ]);
    });

    it('does not ask for a secret value, the layout is sent without the code then', () => {
        expect(fields.find(field => field.key === 'pw')?.required).to.equal(false);
        expect(checkParamValues(fields, {})).to.deep.equal({});
    });

    it('reads and writes a state as placeholder and checks its id', () => {
        expect(stateOfCodeValue('{{state:0_userdata.0.guest}}')).to.equal('0_userdata.0.guest');
        expect(stateOfCodeValue('{{state:}}')).to.equal('');
        expect(stateOfCodeValue('Guest')).to.equal(undefined);
        expect(codeValueOfState('a.0.b')).to.equal('{{state:a.0.b}}');
        expect(checkParamValues(fields, { net: '{{state:}}' })).to.have.keys(['net']);
        expect(checkParamValues(fields, { net: '{{state:a.0.b}}', pw: '{{state:x' })).to.deep.equal({});
        expect(paramsToJson(fields, { pw: '{{state:a.0.b}}' })).to.equal('{"pw":"{{state:a.0.b}}"}');
    });
});

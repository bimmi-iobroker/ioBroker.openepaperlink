import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'mocha';
import type { Layout } from '../../../../packages/render/src/model';
import {
    boundParamKey,
    fitsParamType,
    instantiateForPreview,
    paramForField,
    paramListIssues,
    parseParamDefault,
    placeholder,
    previewParams,
    previewProblems,
    previewTestValues,
    sanitizeParamKey,
    testValueHelp,
    suggestParamKey,
    colorChoices,
    colorLabel,
    swatchColor,
    sizeEstimateValues,
} from './params';

const template = (): Layout => ({
    schema: 1,
    id: 'room',
    params: [
        { key: 'name', type: 'string', default: 'Room' },
        { key: 'temp', type: 'state' },
        { key: 'icon', type: 'symbol', default: 'home' },
    ],
    elements: [
        { type: 'text', id: 't', x: 0, y: 0, text: '{{param.name}}', font: 'f.ttf', size: 10 },
        { type: 'value', id: 'v', x: 0, y: 20, font: 'f.ttf', size: 10, source: { state: '{{param.temp}}' } },
        { type: 'symbol', id: 's', x: 0, y: 40, font: 'sym.ttf', symbol: '{{param.icon}}', code: 0, size: 10 },
    ],
});

const symbols = { 'sym.ttf': { home: 0xe001, sofa: 0xe002 } };

describe('editor parameters', () => {
    it('builds and recognises placeholders', () => {
        expect(placeholder('temp')).to.equal('{{param.temp}}');
        expect(boundParamKey('{{param.temp}}')).to.equal('temp');
        expect(boundParamKey(' {{ param.temp }} ')).to.equal('temp');
        expect(boundParamKey('Temp {{param.temp}}')).to.equal(undefined);
        expect(boundParamKey(5)).to.equal(undefined);
        expect(sanitizeParamKey('a-b c.d_1')).to.equal('abcd_1');
    });

    it('suggests free keys from state ids and texts', () => {
        expect(suggestParamKey('hm-rpc.0.ABC.1.TEMPERATURE', [])).to.equal('TEMPERATURE');
        expect(suggestParamKey('Living room', [])).to.equal('Living_room');
        expect(suggestParamKey('', [])).to.equal('param');
        expect(suggestParamKey('1st', [])).to.equal('param1st');
        expect(suggestParamKey('name', template().params)).to.equal('name2');
        expect(suggestParamKey('{{param.temp}}', template().params)).to.equal('temp2');
    });

    it('checks values against the types like instantiate', () => {
        expect(fitsParamType('number', '1.5')).to.equal(true);
        expect(fitsParamType('number', 'x')).to.equal(false);
        expect(fitsParamType('state', 'a.0.b')).to.equal(true);
        expect(fitsParamType('state', 'a')).to.equal(false);
        expect(fitsParamType('color', '#00ff00')).to.equal(true);
        expect(fitsParamType('color', 'Red')).to.equal(true);
        expect(fitsParamType('color', 'violet')).to.equal(false);
        expect(fitsParamType('symbol', 'weather-sunny')).to.equal(true);
        expect(fitsParamType('symbol', 'a b')).to.equal(false);
        expect(fitsParamType(undefined, 'x')).to.equal(true);
        expect(fitsParamType('string', true)).to.equal(false);
    });

    it('creates a parameter for a field with the current value as default', () => {
        expect(paramForField('state', 'a.0.temperature', [])).to.deep.equal({
            key: 'temperature',
            type: 'state',
            default: 'a.0.temperature',
        });
        expect(paramForField('state', '', [], 'sensor')).to.deep.equal({ key: 'sensor', type: 'state' });
        expect(paramForField('string', 'Kitchen', template().params)).to.deep.equal({
            key: 'Kitchen',
            type: 'string',
            default: 'Kitchen',
        });
        expect(paramForField('number', '12', [], 'limit')).to.deep.equal({ key: 'limit', type: 'number', default: 12 });
        expect(paramForField('state', '{{param.temp}}', template().params)).to.deep.equal({
            key: 'temp2',
            type: 'state',
        });
    });

    it('parses defaults by type', () => {
        expect(parseParamDefault('number', '2.5')).to.equal(2.5);
        expect(parseParamDefault('number', 'x')).to.equal(undefined);
        expect(parseParamDefault('string', ' a ')).to.equal(' a ');
        expect(parseParamDefault('state', ' a.0.b ')).to.equal('a.0.b');
        expect(parseParamDefault('color', '')).to.equal(undefined);
    });

    it('lists undeclared, unused, duplicate and bad parameters', () => {
        const layout = template();
        layout.params = [
            { key: 'name', type: 'string' },
            { key: 'name', type: 'number', default: 'x' },
            { key: 'spare', type: 'string' },
            { key: '', type: 'string' },
        ];
        expect(paramListIssues(layout)).to.deep.equal({
            undeclared: ['temp', 'icon'],
            unused: ['spare'],
            duplicate: ['name'],
            badDefault: ['name'],
            emptyKeys: [3],
        });
        expect(paramListIssues(template())).to.deep.equal({
            undeclared: [],
            unused: [],
            duplicate: [],
            badDefault: [],
            emptyKeys: [],
        });
    });

    it('takes the preview parameters from the test values', () => {
        expect(previewParams({ 'param.a': 1, 'param.b': '', 'param.c': null, 'x.0.y': 5 })).to.deep.equal({ a: 1 });
        expect(previewParams(undefined)).to.deep.equal({});
    });

    it('fills in parameters for the preview and keeps placeholders of missing ones', () => {
        const full = instantiateForPreview(template(), { temp: 'a.0.t', icon: 'sofa' }, symbols);
        expect(full.problems).to.deep.equal([]);
        expect(full.layout.elements[0]).to.include({ text: 'Room' });
        expect(full.layout.elements[1]).to.deep.include({ source: { state: 'a.0.t' } });
        expect(full.layout.elements[2]).to.include({ symbol: 'sofa', code: 0xe002 });

        const partial = instantiateForPreview(template(), { name: 'Bath', icon: 'nope' }, symbols);
        expect(partial.problems.map(problem => problem.key).sort()).to.deep.equal(['icon', 'temp']);
        expect(partial.layout.elements[0]).to.include({ text: 'Bath' });
        expect(partial.layout.elements[1]).to.deep.include({ source: { state: '{{param.temp}}' } });
    });

    it('reports symbol problems only when the other values fit', () => {
        const result = instantiateForPreview(template(), { temp: 'a.0.t', icon: 'nope' }, symbols);
        expect(result.problems).to.deep.equal([{ key: 'icon', reason: 'symbol' }]);
        expect(result.layout.elements[1]).to.deep.include({ source: { state: 'a.0.t' } });
        expect(result.layout.elements[2]).to.include({ symbol: 'unresolved', code: 0 });
    });
});

describe('preview of a copied template with example values (UA-02)', () => {
    const library = (file: string): Layout =>
        JSON.parse(
            fs.readFileSync(
                path.join(__dirname, '..', '..', '..', '..', 'test', 'fixtures', 'library-0.6.1', file),
                'utf8',
            ),
        ) as Layout;
    const saved = (): Layout => ({
        ...library('field2-384x168.json'),
        testValues: { 'param.value1': 21.4, 'param.value2': 54 },
    });
    const withDefaults = (layout: Layout): Layout => ({
        ...layout,
        params: (layout.params ?? []).map(def =>
            def.key === 'value1'
                ? { ...def, default: '0_userdata.0.x' }
                : def.key === 'value2'
                  ? { ...def, default: '0_userdata.0.y' }
                  : def,
        ),
    });
    const sourceOf = (elements: Layout['elements'], id: string): unknown => {
        for (const element of elements) {
            if (element.type === 'group') {
                const inner = sourceOf(element.elements, id);
                if (inner !== undefined) {
                    return inner;
                }
            } else if (element.type === 'value' && element.id === id) {
                return 'state' in element.source ? element.source.state : undefined;
            }
        }
        return undefined;
    };

    it('takes no example value as state id', () => {
        expect(previewParams(saved().testValues, saved().params)).to.not.have.property('value1');
    });

    it('resolves the default in live mode and reports nothing', () => {
        const layout = withDefaults(saved());
        const params = previewParams(layout.testValues, layout.params);
        const instance = instantiateForPreview(layout, params);
        expect(sourceOf(instance.layout.elements, 'value1')).to.equal('0_userdata.0.x');
        const values = previewTestValues(layout.testValues, layout.params, params);
        expect(previewProblems(instance.problems, 'live', values, layout.params)).to.deep.equal([]);
    });

    it('shows the example value of the placeholder in test mode and reports nothing', () => {
        const layout = saved();
        const params = previewParams(layout.testValues, layout.params);
        const instance = instantiateForPreview(layout, params);
        const values = previewTestValues(layout.testValues, layout.params, params);
        expect(values['{{param.value1}}']).to.equal(21.4);
        expect(previewProblems(instance.problems, 'test', values, layout.params)).to.deep.equal([]);
        expect(previewProblems(instance.problems, 'live', values, layout.params).map(p => p.key)).to.deep.equal([
            'value1',
            'value2',
        ]);
    });

    it('uses the example value for the default state in test mode', () => {
        const layout = withDefaults(saved());
        const params = previewParams(layout.testValues, layout.params);
        const values = previewTestValues(layout.testValues, layout.params, params);
        expect(values['0_userdata.0.x']).to.equal(21.4);
        expect(values['0_userdata.0.y']).to.equal(54);
    });
});

describe('help texts of the test value table (UA-02)', () => {
    const defs = [
        { key: 'value1', type: 'state' as const },
        { key: 'title', type: 'string' as const },
    ];

    it('explains state id and value of a state parameter, nothing for other fields', () => {
        expect(testValueHelp('param.value1', defs)).to.equal('State for the preview (complete state id)');
        expect(testValueHelp('{{param.value1}}', defs)).to.equal('Value of the placeholder in the preview');
        expect(testValueHelp('param.title', defs)).to.equal(undefined);
        expect(testValueHelp('0_userdata.0.x', defs)).to.equal(undefined);
    });
});

describe('colour names in the UI language (UA-32)', () => {
    const t = (key: string): string => `T:${key}`;

    it('translates the palette colours and keeps unknown names', () => {
        expect(colorLabel(t, 'black')).to.equal('T:Black');
        expect(colorLabel(t, 'yellow')).to.equal('T:Yellow');
        expect(colorLabel(t, '#123456')).to.equal('#123456');
        expect(colorLabel(t, 'accent')).to.equal('T:Accent');
    });

    it('offers "accent" besides the palette and shows it in the colour it stands for', () => {
        expect(colorChoices(['white', 'black'])).to.deep.equal(['white', 'black', 'accent']);
        expect(colorChoices(['white', 'black', 'accent'])).to.deep.equal(['white', 'black', 'accent']);
        expect(swatchColor('accent', ['white', 'black', 'red', 'yellow'])).to.equal('red');
        expect(swatchColor('accent', ['white', 'black', 'yellow'])).to.equal('yellow');
        expect(swatchColor('accent', ['white', 'black'])).to.equal('black');
        expect(swatchColor('red', ['white', 'black'])).to.equal('red');
    });
});

describe('parameter values of the size estimate', () => {
    it('sends the parameters also with live values, but no values of states', () => {
        const testValues = { 'param.ssid': 'Guests', 'a.0.b': 5, '{{param.level}}': 7 };
        expect(sizeEstimateValues('live', testValues, { 'a.0.b': 9 })).to.deep.equal({ 'param.ssid': 'Guests' });
        expect(sizeEstimateValues('live', undefined, {})).to.deep.equal({});
        expect(sizeEstimateValues('test', testValues, { 'a.0.b': 9 })).to.deep.equal({ 'a.0.b': 9 });
    });
});

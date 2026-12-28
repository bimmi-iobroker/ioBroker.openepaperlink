import { expect } from 'chai';
import { describe, it } from 'mocha';
import type { Layout } from '../../../../packages/render/src/model';
import { createTile } from './tiles';
import {
    copyLayout,
    isValidLayoutId,
    LAYOUT_ERROR_KEYS,
    newLayout,
    suggestCopyId,
    validateLayout,
    type LayoutIssue,
} from './layout-io';

const MIXED = 'x{{param.pass}}';
const PARAM_PASS = '{{param.pass}}';

const valid = (): Layout => ({
    schema: 1,
    id: 'living_room-1',
    name: 'Living room',
    size: { w: 296, h: 128 },
    background: 'white',
    elements: [
        { type: 'text', id: 't', x: 1, y: 2, text: 'Hi', font: 'Signika-SB.ttf', size: 16, color: '#ff0000' },
        {
            type: 'value',
            id: 'v',
            x: 1,
            y: 20,
            font: 'Signika-SB.ttf',
            size: 20,
            source: { state: 'test.0.temperature' },
            thresholds: [{ op: '>', value: 25, color: 'red' }],
        },
        { type: 'box', id: 'b', x: 0, y: 0, w: 10, h: 10, fill: 'Black' },
        { type: 'line', id: 'l', x1: 0, y1: 0, x2: 5, y2: 5, width: 2 },
        { type: 'circle', id: 'c', x: 5, y: 5, r: 3 },
        {
            type: 'polygon',
            id: 'p',
            points: [
                [0, 0],
                [5, 0],
                [2, 4],
            ],
        },
        { type: 'symbol', id: 's', x: 0, y: 0, font: 'mdi.ttf', symbol: 'home', code: 0xf2dc, size: 24 },
        { type: 'trend', id: 'tr', x: 0, y: 0, w: 8, h: 8, source: { state: '' }, mode: 'previous', style: 'diamond' },
        { type: 'bar', id: 'ba', x: 0, y: 0, w: 50, h: 6, source: { value: null }, min: 0, max: 100 },
        { type: 'image', id: 'i', x: 0, y: 0, w: 10, h: 10, adapter: 'test.0', path: 'pic.jpg' },
        { type: 'group', id: 'g', x: 0, y: 0, elements: [{ type: 'box', id: 'gb', x: 0, y: 0, w: 1, h: 1 }] },
        {
            type: 'chart',
            id: 'ch',
            x: 0,
            y: 0,
            w: 100,
            h: 40,
            series: [
                { source: { state: 'test.0.a' }, color: 'red', width: 2, style: 'step' },
                { source: { state: '{{param.b}}' } },
            ],
            hours: 24,
            aggregate: 'minmax',
            min: 0,
            grid: { lines: 3, color: 'black' },
            labels: { font: 'Signika-SB.ttf', size: 10, decimals: 1 },
            instance: 'history.0',
        },
        {
            type: 'trend',
            id: 'th',
            x: 0,
            y: 0,
            w: 8,
            h: 8,
            source: { state: 'test.0.a' },
            mode: 'history',
            windowMin: 30,
            instance: 'influxdb.0',
            style: 'arrow',
        },
    ],
});

const keys = (issues: LayoutIssue[]): string[] => issues.map(issue => issue.key);

describe('editor layout check', () => {
    it('accepts a valid layout with all element types and tiles', () => {
        expect(validateLayout(valid())).to.deep.equal([]);
        const tiles = valid();
        tiles.elements = [
            createTile('field4', { width: 296, height: 128, font: 'f.ttf', palette: ['white', 'black', 'red'] }),
        ];
        expect(validateLayout(tiles)).to.deep.equal([]);
        expect(validateLayout({ ...valid(), size: 'tag' })).to.deep.equal([]);
    });

    it('rejects non objects, wrong schema and missing elements', () => {
        expect(keys(validateLayout(null))).to.deep.equal(['editor_error_not_object']);
        expect(keys(validateLayout([]))).to.deep.equal(['editor_error_not_object']);
        expect(keys(validateLayout({ ...valid(), schema: 2 }))).to.deep.equal(['editor_error_bad_schema']);
        expect(keys(validateLayout({ ...valid(), elements: undefined }))).to.deep.equal(['editor_error_no_elements']);
        expect(keys(validateLayout({ ...valid(), name: 5 }))).to.deep.equal(['editor_error_bad_name']);
    });

    it('checks the layout id', () => {
        expect(isValidLayoutId('a')).to.equal(true);
        expect(isValidLayoutId('a'.repeat(40))).to.equal(true);
        expect(isValidLayoutId('a'.repeat(41))).to.equal(false);
        expect(isValidLayoutId('')).to.equal(false);
        expect(isValidLayoutId('Upper')).to.equal(false);
        expect(isValidLayoutId('with space')).to.equal(false);
        expect(isValidLayoutId('umlaut-ä')).to.equal(false);
        expect(keys(validateLayout({ ...valid(), id: 'Bad.Id' }))).to.deep.equal(['editor_error_bad_id']);
        expect(keys(validateLayout({ ...valid(), id: undefined }))).to.deep.equal(['editor_error_bad_id']);
    });

    it('checks the size', () => {
        expect(keys(validateLayout({ ...valid(), size: { w: 0, h: 10 } }))).to.deep.equal(['editor_error_bad_size']);
        expect(keys(validateLayout({ ...valid(), size: { w: 1.5, h: 10 } }))).to.deep.equal(['editor_error_bad_size']);
        expect(keys(validateLayout({ ...valid(), size: 'big' }))).to.deep.equal(['editor_error_bad_size']);
    });

    it('rejects unknown types and bad elements with a path', () => {
        const layout = { ...valid(), elements: [{ type: 'pie', x: 0 }, 5] };
        expect(validateLayout(layout)).to.deep.equal([
            { key: 'editor_error_unknown_type', path: 'elements[0].type' },
            { key: 'editor_error_bad_element', path: 'elements[1]' },
        ]);
    });

    it('rejects numbers that are not finite and missing required fields', () => {
        const layout = valid();
        layout.elements = [
            { type: 'box', x: Number.NaN, y: 0, w: Infinity, h: 1 },
            { type: 'text', x: 0, y: 0, size: 10, font: 'f.ttf' } as never,
            { type: 'circle', x: 0, y: 0 },
            { type: 'line', x1: 0, y1: 0, x2: '5', y2: 0 } as never,
        ];
        expect(validateLayout(layout)).to.deep.equal([
            { key: 'editor_error_bad_number', path: 'elements[0].x' },
            { key: 'editor_error_bad_number', path: 'elements[0].w' },
            { key: 'editor_error_missing_field', path: 'elements[1].text' },
            { key: 'editor_error_missing_field', path: 'elements[2].r' },
            { key: 'editor_error_bad_number', path: 'elements[3].x2' },
        ]);
    });

    it('checks numbers inside nested values and groups', () => {
        const layout = valid();
        layout.elements = [
            {
                type: 'group',
                x: 0,
                y: 0,
                elements: [
                    {
                        type: 'polygon',
                        points: [
                            [0, 0],
                            [1, Number.NaN],
                        ],
                    },
                ],
            },
        ];
        expect(keys(validateLayout(layout))).to.deep.equal(['editor_error_bad_number', 'editor_error_bad_points']);
        expect(validateLayout(layout)[0].path).to.equal('elements[0].elements[0].points[1][1]');
    });

    it('accepts colours as palette name or #rrggbb only', () => {
        const layout = valid();
        layout.background = 'transparent';
        layout.elements = [
            { type: 'box', x: 0, y: 0, w: 1, h: 1, fill: '#12345', border: 'rgb(0,0,0)' },
            { type: 'text', x: 0, y: 0, text: 'x', font: 'f.ttf', size: 8, color: 'magenta' },
            {
                type: 'bar',
                x: 0,
                y: 0,
                w: 1,
                h: 1,
                min: 0,
                max: 1,
                source: { value: 1 },
                thresholds: [{ op: '<', value: 1, color: 'nope' }],
            },
        ];
        expect(validateLayout(layout).map(issue => issue.path)).to.deep.equal([
            'background',
            'elements[0].fill',
            'elements[0].border',
            'elements[1].color',
            'elements[2].thresholds[0].color',
        ]);
        expect(
            validateLayout(layout, { colorNames: ['transparent', 'magenta', 'nope', 'rgb(0,0,0)', '#12345'] }),
        ).to.deep.equal([]);
    });

    it('rejects duplicate element ids, bad options and bad sources', () => {
        const layout = valid();
        layout.elements = [
            { type: 'box', id: 'x', x: 0, y: 0, w: 1, h: 1 },
            { type: 'group', x: 0, y: 0, elements: [{ type: 'box', id: 'x', x: 0, y: 0, w: 1, h: 1 }] },
            { type: 'text', x: 0, y: 0, text: 'x', font: 'f.ttf', size: 8, align: 'middle' } as never,
            { type: 'trend', x: 0, y: 0, w: 1, h: 1, source: { value: 1 }, mode: 'bool', style: 'arrow' } as never,
        ];
        expect(keys(validateLayout(layout))).to.deep.equal([
            'editor_error_duplicate_element_id',
            'editor_error_bad_option',
            'editor_error_missing_field',
        ]);
    });

    it('checks AI pictures: id, rules, source and switches', () => {
        const ai = (extra: Record<string, unknown>, id = 'p'): Layout => ({
            ...valid(),
            elements: [
                {
                    type: 'image',
                    ...(id ? { id } : {}),
                    x: 0,
                    y: 0,
                    w: 10,
                    h: 10,
                    adapter: 'openepaperlink.0',
                    path: 'ai/x-p.png',
                    ai: { rules: [{ prompt: 'A cat.' }] },
                    ...extra,
                } as never,
            ],
        });
        expect(validateLayout(ai({}))).to.deep.equal([]);
        expect(validateLayout(ai({ dither: true, ai: { rules: [{ prompt: 'x' }], reuse: true } }))).to.deep.equal([]);
        expect(validateLayout(ai({}, ''))).to.deep.equal([
            { key: 'editor_error_missing_field', path: 'elements[0].id' },
        ]);
        expect(keys(validateLayout(ai({ dither: 'yes' })))).to.deep.equal(['editor_error_bad_option']);
        expect(keys(validateLayout(ai({ ai: { rules: [] } })))).to.deep.equal(['editor_error_missing_field']);
        expect(keys(validateLayout(ai({ ai: { rules: [{ prompt: 'x'.repeat(4001) }] } })))).to.deep.equal([
            'editor_error_bad_element',
        ]);
        expect(keys(validateLayout(ai({ ai: { rules: [{ words: 7, prompt: 'x' }] } })))).to.deep.equal([
            'editor_error_bad_element',
        ]);
        expect(
            keys(validateLayout(ai({ ai: { rules: Array.from({ length: 21 }, () => ({ prompt: 'x' })) } }))),
        ).to.deep.equal(['editor_error_bad_element']);
        expect(
            keys(validateLayout(ai({ ai: { rules: [{ prompt: 'x' }], source: { state: 'a.0.b', use: 'ts' } } }))),
        ).to.deep.equal(['editor_error_bad_option']);
        expect(keys(validateLayout(ai({ ai: { rules: [{ prompt: 'x' }], reuse: 1 } })))).to.deep.equal([
            'editor_error_bad_option',
        ]);
    });

    it('checks the fields of a chart', () => {
        const chart = (patch: Record<string, unknown>): Layout => ({
            ...valid(),
            elements: [{ ...valid().elements[11], ...patch }],
        });
        expect(validateLayout(chart({}))).to.deep.equal([]);
        expect(validateLayout(chart({ hours: undefined }))).to.deep.equal([
            { key: 'editor_error_missing_field', path: 'elements[0].hours' },
        ]);
        expect(keys(validateLayout(chart({ hours: 0 })))).to.deep.equal(['editor_error_bad_number']);
        expect(keys(validateLayout(chart({ aggregate: 'median' })))).to.deep.equal(['editor_error_bad_option']);
        expect(keys(validateLayout(chart({ aggregate: undefined })))).to.deep.equal(['editor_error_missing_field']);
        expect(validateLayout(chart({ series: [] }))).to.deep.equal([
            { key: 'editor_error_bad_element', path: 'elements[0].series' },
        ]);
        const three = { source: { state: 'a.0.b' } };
        expect(keys(validateLayout(chart({ series: [three, three, three] })))).to.deep.equal([
            'editor_error_bad_element',
        ]);
        expect(
            validateLayout(
                chart({
                    series: [{ source: {}, color: 'violet', width: 4, style: 'curve' }],
                }),
            ),
        ).to.deep.equal([
            { key: 'editor_error_missing_field', path: 'elements[0].series[0].source' },
            { key: 'editor_error_bad_color', path: 'elements[0].series[0].color' },
            { key: 'editor_error_bad_option', path: 'elements[0].series[0].width' },
            { key: 'editor_error_bad_option', path: 'elements[0].series[0].style' },
        ]);
        expect(validateLayout(chart({ min: 10, max: 5 }))).to.deep.equal([
            { key: 'editor_error_bad_number', path: 'elements[0].max' },
        ]);
        expect(validateLayout(chart({ grid: { color: 'violet' } }))).to.deep.equal([
            { key: 'editor_error_missing_field', path: 'elements[0].grid.lines' },
            { key: 'editor_error_bad_color', path: 'elements[0].grid.color' },
        ]);
        expect(validateLayout(chart({ labels: { size: 10, color: 'violet' } }))).to.deep.equal([
            { key: 'editor_error_missing_field', path: 'elements[0].labels.font' },
            { key: 'editor_error_bad_color', path: 'elements[0].labels.color' },
        ]);
        expect(keys(validateLayout(chart({ instance: 5 })))).to.deep.equal(['editor_error_bad_option']);
    });

    it('accepts a trend from the history and checks its window', () => {
        const trend = (patch: Record<string, unknown>): Layout => ({
            ...valid(),
            elements: [{ ...valid().elements[12], ...patch }],
        });
        expect(validateLayout(trend({}))).to.deep.equal([]);
        expect(validateLayout(trend({ windowMin: 0 }))).to.deep.equal([
            { key: 'editor_error_bad_number', path: 'elements[0].windowMin' },
        ]);
        expect(keys(validateLayout(trend({ mode: 'later' })))).to.deep.equal(['editor_error_bad_option']);
        expect(keys(validateLayout(trend({ instance: '' })))).to.deep.equal(['editor_error_bad_option']);
    });

    it('reports parameters of a wrong type instead of throwing', () => {
        for (const params of ['x', [null], { key: 'a' }]) {
            expect(() => validateLayout({ schema: 1, id: 'a', elements: [], params })).to.not.throw();
        }
    });

    it('checks the fields of a QR code and takes no password in plain text', () => {
        const check = (qr: unknown, more: object[] = []): string[] =>
            validateLayout({
                schema: 1,
                id: 'guest',
                elements: [{ type: 'image', x: 0, y: 0, w: 120, h: 120, adapter: 'a', path: '', qr }, ...more],
            }).map(issue => `${issue.path}: ${issue.key}`);
        for (const password of ['{{param.pass}}', '{{state:a.0.b}}', '{{state:{{param.pass}}}}', '']) {
            expect(check({ kind: 'wifi', ssid: 'Guest', password })).to.deep.equal([]);
        }
        expect(check({ kind: 'text', text: 'https://example.org' })).to.deep.equal([]);
        expect(check({ kind: 'wifi', password: MIXED })).to.deep.equal([
            'elements[0].qr.password: editor_error_plain_password',
        ]);
        expect(check({ kind: 'other', text: 5, hidden: 'yes' })).to.deep.equal([
            'elements[0].qr.kind: editor_error_bad_option',
            'elements[0].qr.text: editor_error_bad_element',
            'elements[0].qr.hidden: editor_error_bad_option',
        ]);
        expect(check(null)).to.deep.equal(['elements[0].qr: editor_error_bad_element']);
        const text = { type: 'text', x: 0, y: 0, size: 9, font: 'F', text: '{{param.pass}}' };
        expect(check({ kind: 'wifi', ssid: 'Guest', password: PARAM_PASS }, [text])).to.deep.equal([
            'elements: editor_error_password_outside',
        ]);
    });

    it('exports all used translation keys', () => {
        expect(LAYOUT_ERROR_KEYS).to.include('editor_error_bad_id');
        expect(new Set(LAYOUT_ERROR_KEYS).size).to.equal(LAYOUT_ERROR_KEYS.length);
        expect(LAYOUT_ERROR_KEYS.every(key => /^editor_error_[a-z_]+$/.test(key))).to.equal(true);
    });
});

describe('editor layout files', () => {
    it('creates new empty layouts', () => {
        expect(newLayout('kitchen', 'Kitchen', { w: 152, h: 152 })).to.deep.equal({
            schema: 1,
            id: 'kitchen',
            name: 'Kitchen',
            size: { w: 152, h: 152 },
            elements: [],
        });
        expect(newLayout('k', 'K', 'tag').size).to.equal('tag');
        expect(validateLayout(newLayout('kitchen', 'Kitchen', 'tag'))).to.deep.equal([]);
    });

    it('copies deeply with a new id and without version', () => {
        const original = { ...valid(), version: 4 };
        const copy = copyLayout(original, 'copy_1');
        expect(copy.id).to.equal('copy_1');
        expect(copy.name).to.equal('Living room');
        expect(copy).to.not.have.property('version');
        expect(copy.elements).to.deep.equal(original.elements);
        expect(copy.elements[0]).to.not.equal(original.elements[0]);
        expect(original.version).to.equal(4);
        expect(copyLayout(original, 'c', 'Other').name).to.equal('Other');
    });

    it('suggests a free copy id of at most 40 characters', () => {
        expect(suggestCopyId('main', [])).to.equal('main_copy');
        expect(suggestCopyId('main', ['main_copy', 'main_copy2'])).to.equal('main_copy3');
        const long = suggestCopyId('a'.repeat(40), []);
        expect(long).to.have.length(40);
        expect(isValidLayoutId(long)).to.equal(true);
    });
});

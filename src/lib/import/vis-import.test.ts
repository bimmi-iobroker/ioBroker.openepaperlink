import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { LayoutElement } from '../../../packages/render/src/model';
import { importVisView, parseVisCss, parseVisHtml, visColor, visLayoutId, type VisView } from './vis-import';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'vis');
const views = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'vis-views.json'), 'utf8')) as Record<string, VisView>;
const css = parseVisCss(fs.readFileSync(path.join(FIXTURES, 'vis-user.css'), 'utf8'));
const FONTS = { regular: 'Barlow-Regular.ttf', bold: 'Barlow-SemiBold.ttf' };
const measure = (text: string, _font: string, size: number): number => text.length * size * 0.5;

function run(name: string): ReturnType<typeof importVisView> {
    return importVisView(views[name], {
        id: visLayoutId('demo', name),
        name,
        fonts: FONTS,
        css,
        measure,
        imageTarget: { adapter: 'openepaperlink.0.images', prefix: 'vis-demo' },
    });
}

function byId(elements: LayoutElement[], id: string): LayoutElement {
    const found = elements.find(element => element.id === id);
    expect(found, `element ${id}`).to.not.equal(undefined);
    return found!;
}

describe('VIS importer', () => {
    describe('helpers', () => {
        it('reads plain class rules of the project CSS', () => {
            expect(css.headline).to.deep.equal({ 'font-weight': 'bold', color: '#ffffff' });
            expect(css.middle).to.deep.include({ 'align-items': 'center' });
            expect(css.other).to.deep.equal({ 'font-size': '40px' });
        });

        it('maps CSS colours to palette names or hex', () => {
            expect(visColor('#FFFFFF')).to.deep.equal({ color: 'white', exact: true });
            expect(visColor('#f00')).to.deep.equal({ color: 'red', exact: true });
            expect(visColor('rgb(0, 0, 0)')).to.deep.equal({ color: 'black', exact: true });
            expect(visColor('#808080')).to.deep.equal({ color: '#808080', exact: false });
            expect(visColor('transparent')).to.deep.equal({ exact: true });
        });

        it('splits HTML into lines with bold parts and bindings', () => {
            expect(parseVisHtml('A<br>B</br>C<br/>D')).to.have.length(4);
            expect(parseVisHtml('x: <b>{a.0.b}</b> &amp; {c.0.d;*2}')).to.deep.equal([
                [
                    { text: 'x: ', bold: false },
                    { state: 'a.0.b', formula: undefined, bold: true },
                    { text: ' & ', bold: false },
                    { state: 'c.0.d', formula: '*2', bold: false },
                ],
            ]);
        });

        it('builds ASCII layout ids', () => {
            expect(visLayoutId('Demo', 'Haus Tür')).to.equal('vis-demo-haus-tuer');
            expect(visLayoutId('p', 'x'.repeat(60))).to.have.length(40);
        });
    });

    describe('widget kinds (3.16)', () => {
        it('tplHtml: text with background box, class font and z order', () => {
            const { layout } = run('Weather');
            const ids = layout.elements.map(element => element.id);
            expect(ids.indexOf('w00001_1')).to.be.greaterThan(ids.indexOf('w00002'));
            expect(byId(layout.elements, 'w00001_1')).to.deep.include({
                type: 'box',
                x: 0,
                y: 0,
                w: 296,
                h: 28,
                fill: 'black',
            });
            expect(byId(layout.elements, 'w00001_2')).to.deep.include({
                type: 'text',
                text: 'OUTSIDE',
                font: FONTS.bold,
                size: 24,
                color: 'white',
                align: 'center',
                x: 148,
            });
        });

        it('tplValueFloat: decimals, comma, plural suffix, bold, colour', () => {
            const { layout } = run('Weather');
            expect(byId(layout.elements, 'w00002')).to.deep.include({
                type: 'value',
                font: FONTS.bold,
                size: 48,
                color: 'red',
                align: 'center',
                x: 160,
                source: { state: 'example.0.outside.temperature' },
                format: { decimals: 1, decimalSeparator: ',', unit: ' °C' },
            });
        });

        it('tplValueTimestamp: date of the value time stamp with prefix and suffix', () => {
            const { layout } = run('Weather');
            const value = byId(layout.elements, 'w00003_2');
            expect(value).to.deep.include({
                type: 'value',
                prefix: 'As of: ',
                source: { state: 'example.0.outside.temperature', use: 'ts' },
                format: { date: 'DD.MM.YYYY hh:mm', unit: ' h' },
                size: 18,
                color: 'white',
            });
            expect(byId(layout.elements, 'w00003_1')).to.deep.include({ type: 'box', fill: 'black', y: 106 });
        });

        it('tplImage: copied to the own storage, visibility as condition, border', () => {
            const { layout, images } = run('Weather');
            const image = byId(layout.elements, 'w00004_1');
            expect(image).to.deep.include({
                type: 'image',
                x: 6,
                y: 38,
                w: 48,
                h: 48,
                adapter: 'openepaperlink.0.images',
                path: 'vis-demo/demo/images/arrows/up.png',
                visibleIf: { source: { state: 'example.0.outside.rising' }, op: '==', value: true },
            });
            expect(byId(layout.elements, 'w00004_2')).to.deep.include({ type: 'box', border: 'black', borderWidth: 2 });
            expect(images).to.deep.equal([
                {
                    fromAdapter: 'vis.0',
                    fromPath: 'demo/images/arrows/up.png',
                    toAdapter: 'openepaperlink.0.images',
                    toPath: 'vis-demo/demo/images/arrows/up.png',
                },
            ]);
        });

        it('tplShapes: VIS squares are diamonds, rotated by 45 degrees an upright box; circle', () => {
            const square = byId(run('Weather').layout.elements, 'w00005');
            expect(square).to.deep.include({
                type: 'box',
                x: 246,
                y: 46,
                w: 28,
                h: 28,
                fill: 'white',
                border: 'black',
            });
            const view: VisView = {
                settings: { sizex: 100, sizey: 100 },
                widgets: {
                    d: {
                        tpl: 'tplShapes',
                        data: { svgType: 'square', fill: '#000000' },
                        style: { left: '0px', top: '0px', width: '40px', height: '40px' },
                    },
                    t: {
                        tpl: 'tplShapes',
                        data: { svgType: 'triangle', fill: '#000000' },
                        style: { left: '50px', top: '0px', width: '40px', height: '40px' },
                    },
                },
            };
            const shapes = importVisView(view, { id: 'x', name: 'x', fonts: FONTS }).layout.elements;
            expect((byId(shapes, 'd') as { points: number[][] }).points).to.deep.equal([
                [20, 0],
                [40, 20],
                [20, 40],
                [0, 20],
            ]);
            expect((byId(shapes, 't') as { points: number[][] }).points).to.deep.equal([
                [70, 0],
                [87, 30],
                [53, 30],
            ]);
            const circle = byId(run('Garden').layout.elements, 'w00014');
            expect(circle).to.deep.include({ type: 'circle', x: 265, y: 105, r: 15, fill: '#808080' });
        });

        it('places bindings with mixed fonts side by side by the width of their current values', () => {
            const view: VisView = {
                settings: { sizex: 296, sizey: 128 },
                widgets: {
                    m: {
                        tpl: 'tplHtml',
                        data: { html: 'A {a.0.x} <b>B</b> {a.0.y}' },
                        style: { left: '10px', top: '10px', width: '200px', height: '20px', 'font-size': '20px' },
                    },
                },
            };
            const parts = importVisView(view, {
                id: 'g',
                name: 'g',
                fonts: FONTS,
                measure,
                sample: (state: string) => (state === 'a.0.x' ? 123 : 4),
            }).layout.elements;
            expect(parts.map(element => element.type)).to.deep.equal([
                'text',
                'value',
                'text',
                'text',
                'text',
                'value',
            ]);
            const xs = parts.map(element => (element as { x: number }).x);
            expect(xs[2] - xs[1]).to.equal(Math.round(3 * 20 * 0.5));
            expect((parts[3] as { font: string }).font).to.equal(FONTS.bold);
        });

        it('tplValueString: one binding with prefix, two bindings side by side', () => {
            const { layout } = run('Garden');
            expect(byId(layout.elements, 'w00011')).to.deep.include({
                type: 'value',
                prefix: 'Plant: ',
                source: { state: 'example.0.bed.plant' },
                size: 13,
                font: FONTS.regular,
            });
            expect(byId(layout.elements, 'w00010')).to.deep.include({
                type: 'text',
                text: 'pH: {{state:example.0.bed.phMin}} to {{state:example.0.bed.phMax}}',
                x: 15,
            });
        });

        it('tplHtml with line break, bold binding and vertical centre from the class', () => {
            const { layout } = run('Garden');
            const first = byId(layout.elements, 'w00012_1');
            const second = byId(layout.elements, 'w00012_2');
            expect(first).to.deep.include({ type: 'text', text: 'Artist:', font: FONTS.regular });
            expect(second).to.deep.include({
                type: 'value',
                source: { state: 'example.0.player.artist' },
                font: FONTS.bold,
            });
            expect((first as { y: number }).y).to.be.greaterThan(10);
            expect((second as { y: number }).y).to.be.greaterThan((first as { y: number }).y);
        });
    });

    describe('notes and limits', () => {
        it('drops widgets outside the view and unknown kinds with a note', () => {
            const weather = run('Weather');
            expect(weather.layout.elements.some(element => element.id?.startsWith('w00006'))).to.equal(false);
            expect(weather.layout.importNotes).to.include('w00006 (tplHtml): outside the view, not imported');
            const garden = run('Garden');
            expect(garden.layout.importNotes).to.include('w00015 (tplGauge): widget kind not supported, not imported');
            expect(garden.layout.importNotes.some(note => note.includes('external image'))).to.equal(true);
        });

        it('notes the time stamp source, unused data and colours outside the palette', () => {
            const notes = run('Weather').layout.importNotes;
            expect(notes).to.include('w00003 (tplValueTimestamp): time stamp taken from the time of the value (ts)');
            expect(notes.some(note => note.startsWith('w00014') || note.includes('#808080'))).to.equal(false);
            const garden = run('Garden').layout.importNotes;
            expect(garden.some(note => note.startsWith('w00014') && note.includes('palette'))).to.equal(true);
        });

        it('creates a layout the size of the view with valid ids', () => {
            const { layout } = run('Weather');
            expect(layout).to.deep.include({ schema: 1, id: 'vis-demo-weather', size: { w: 296, h: 128 } });
            for (const element of layout.elements) {
                expect(element.id).to.match(/^[A-Za-z0-9_-]+$/);
            }
        });
    });

    describe('robustness', () => {
        const frame = { left: '0px', top: '0px', width: '20px', height: '20px' };
        const run1 = (widgets: Record<string, unknown>): ReturnType<typeof importVisView> =>
            importVisView({ settings: { sizex: 100, sizey: 100 }, widgets } as VisView, {
                id: 'r',
                name: 'r',
                fonts: FONTS,
                imageTarget: { adapter: 'x.0.images', prefix: 'vis-r' },
            });

        it('refuses image paths outside the VIS storage and broken encodings', () => {
            for (const src of ['/vis.0/../admin/x.png', '/vis.0/a/%2e%2e/b.png', '/admin.0/x.png', '/vis.0/a%zz.png']) {
                const result = run1({ i: { tpl: 'tplImage', data: { src }, style: frame } });
                expect(result.images, src).to.deep.equal([]);
                expect(result.layout.elements, src).to.deep.equal([]);
                expect(result.layout.importNotes.length, src).to.equal(1);
            }
        });

        it('treats nothing_selected like an empty object selection', () => {
            const result = run1({
                v: {
                    tpl: 'tplValueString',
                    data: { oid: 'nothing_selected', html_prepend: 'A', 'visibility-oid': 'nothing_selected' },
                    style: frame,
                },
            });
            expect(result.layout.elements[0]).to.deep.include({ type: 'text', text: 'A' });
            expect(result.layout.elements[0]).to.not.have.property('visibleIf');
        });

        it('skips entries that are no widgets', () => {
            const result = run1({ n: null, s: 'x', h: { tpl: 'tplHtml', data: { html: 'ok' }, style: frame } });
            expect(result.layout.elements.map(element => element.type)).to.deep.equal(['text']);
            expect(result.layout.importNotes).to.include.members([
                'n: not a widget, not imported',
                's: not a widget, not imported',
            ]);
        });

        it('ignores inherited keys as font size and condition', () => {
            const result = run1({
                h: {
                    tpl: 'tplHtml',
                    data: { html: 'x', 'visibility-oid': 'a.0.b', 'visibility-cond': 'constructor' },
                    style: { ...frame, 'font-size': 'constructor' },
                },
            });
            expect(result.layout.elements[0]).to.deep.include({ size: 16 });
            expect(result.layout.elements[0]).to.not.have.property('visibleIf');
        });
    });
});

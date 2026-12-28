import { expect } from 'chai';
import { checkLayout, LayoutApi, type LayoutHost } from './layout-api';

const PARAM_PASS = '{{param.pass}}';
const PLAIN = 'Example-4711';

function fakeHost(assigned: Record<string, string> = {}): LayoutHost & { files: Map<string, string> } {
    const files = new Map<string, string>();
    return {
        namespace: 'openepaperlink.0',
        files,
        readFileAsync: (adapter, path) => {
            const content = files.get(`${adapter}/${path}`);
            return content === undefined ? Promise.reject(new Error('Not exists')) : Promise.resolve({ file: content });
        },
        writeFileAsync: (adapter, path, data) => {
            files.set(`${adapter}/${path}`, data.toString());
            return Promise.resolve();
        },
        delFileAsync: (adapter, path) =>
            files.delete(`${adapter}/${path}`) ? Promise.resolve() : Promise.reject(new Error('Not exists')),
        getStatesAsync: () =>
            Promise.resolve(
                Object.fromEntries(
                    Object.entries(assigned).map(([mac, layout]) => [
                        `openepaperlink.0.tags.${mac}.content.layout`,
                        { val: layout, ack: true, ts: 0, lc: 0, from: '' },
                    ]),
                ),
            ),
    };
}

const layout = {
    schema: 1,
    id: 'kitchen',
    name: 'Kitchen',
    size: { w: 296, h: 128 },
    elements: [
        { type: 'box', x: 0, y: 0, w: 296, h: 30, fill: 'black' },
        {
            type: 'group',
            x: 10,
            y: 40,
            elements: [{ type: 'text', x: 0, y: 0, text: 'A', font: 'Signika-SB.ttf', size: 20 }],
        },
    ],
};

describe('layout commands', () => {
    it('accepts charts and history trends and names their problems', () => {
        const chart = {
            type: 'chart',
            id: 'c',
            x: 0,
            y: 0,
            w: 100,
            h: 40,
            hours: 24,
            aggregate: 'average',
            series: [{ source: { state: 'test.0.a' }, width: 2, style: 'step' }],
            grid: { lines: 3 },
            labels: { font: 'Signika-SB.ttf', size: 12 },
        };
        const trend = {
            type: 'trend',
            id: 't',
            x: 0,
            y: 0,
            w: 10,
            h: 10,
            source: { state: 'test.0.a' },
            mode: 'history',
            windowMin: 30,
            style: 'arrow',
        };
        expect(checkLayout({ ...layout, elements: [chart, trend] })).to.deep.equal([]);
        expect(checkLayout({ ...layout, elements: [{ type: 'group', x: 0, y: 0, elements: [chart] }] })).to.deep.equal(
            [],
        );
        expect(
            checkLayout({ ...layout, elements: [{ ...chart, series: [], hours: 0, aggregate: 'sum' }] }),
        ).to.deep.equal([
            'elements[0].hours must be above 0',
            'elements[0].aggregate must be average, minmax or last',
            'elements[0].series must have 1 or 2 entries',
        ]);
        expect(checkLayout({ ...layout, elements: [{ ...chart, series: [{}] }] })).to.deep.equal([
            'elements[0].series[0].source needs a state',
        ]);
        for (const instance of ['history.0', 'influxdb.12', 'sql.1']) {
            expect(
                checkLayout({
                    ...layout,
                    elements: [
                        { ...chart, instance },
                        { ...trend, instance },
                    ],
                }),
            ).to.deep.equal([]);
        }
        for (const instance of ['admin.0', 'history', 'history.0.x', 'system.adapter.history.0', 'javascript.0', 5]) {
            expect(
                checkLayout({
                    ...layout,
                    elements: [
                        { ...chart, instance },
                        { ...trend, instance },
                    ],
                }),
                String(instance),
            ).to.deep.equal([
                'elements[0].instance must be history.N, influxdb.N or sql.N',
                'elements[1].instance must be history.N, influxdb.N or sql.N',
            ]);
        }
        expect(checkLayout({ ...layout, elements: [{ ...trend, mode: 'later', windowMin: 0 }] })).to.deep.equal([
            'elements[0].mode must be bool, previous or history',
            'elements[0].windowMin must be above 0',
        ]);
    });

    it('accepts a valid layout and names the problems of invalid ones', () => {
        expect(checkLayout(layout)).to.deep.equal([]);
        expect(checkLayout({ ...layout, schema: 2 })).to.include('schema must be 1');
        expect(checkLayout({ ...layout, id: 'Bad Id' })[0]).to.match(/^id must be/);
        expect(checkLayout({ ...layout, elements: [{ type: 'video' }] })).to.deep.equal([
            'elements[0] has an unknown type',
        ]);
        expect(
            checkLayout({ ...layout, elements: [{ type: 'group', x: 0, y: 0, elements: [{ type: 'x' }] }] }),
        ).to.deep.equal(['elements[0].elements[0] has an unknown type']);
        expect(checkLayout({ ...layout, elements: [{ type: 'box', x: Number.NaN, y: 0, w: 1, h: 1 }] })).to.deep.equal([
            'elements[0].x is not a finite number',
        ]);
    });

    it('stores, reads and counts versions', async () => {
        const host = fakeHost();
        const api = new LayoutApi(host);
        const first = await api.handle('saveLayout', { layout, create: true });
        expect(first).to.include({ ok: true, version: 1 });
        const read = await api.handle('getLayout', { id: 'kitchen' });
        expect(read?.ok).to.equal(true);
        expect((read?.layout as { version: number }).version).to.equal(1);
        const second = await api.handle('saveLayout', { layout: { ...layout, name: 'K2' }, expectedVersion: 1 });
        expect(second).to.include({ ok: true, version: 2 });
    });

    it('stores no password of a QR code', async () => {
        const host = fakeHost();
        const code = {
            type: 'image',
            x: 0,
            y: 0,
            w: 120,
            h: 120,
            adapter: 'openepaperlink.0',
            path: '',
            qr: { kind: 'wifi', ssid: 'Guest', password: PARAM_PASS },
        };
        const guest = {
            ...layout,
            params: [{ key: 'pass', type: 'string', default: 'Example-4711' }],
            testValues: { 'param.pass': 'Example-4711' },
            elements: [code],
        };
        const answer = await new LayoutApi(host).handle('saveLayout', { layout: guest, create: true });
        expect(answer).to.include({ ok: true });
        const stored = [...host.files.values()].join('');
        expect(stored).to.contain('"secret": true').and.not.to.contain('Example-4711');
        const plain = { ...guest, elements: [{ ...code, qr: { ...code.qr, password: PLAIN } }] };
        const refused = await new LayoutApi(host).handle('saveLayout', { layout: { ...plain, id: 'b' }, create: true });
        expect(refused).to.include({ ok: false, code: 'invalid' });
        expect(JSON.stringify(refused)).not.to.contain('Example-4711');
    });

    it('refuses to overwrite a layout changed elsewhere', async () => {
        const host = fakeHost();
        const api = new LayoutApi(host);
        await api.handle('saveLayout', { layout, create: true });
        await api.handle('saveLayout', { layout, expectedVersion: 1 });
        const stale = await api.handle('saveLayout', { layout, expectedVersion: 1 });
        expect(stale).to.include({ ok: false, code: 'conflict', version: 2 });
    });

    it('rejects invalid layouts and ids without writing', async () => {
        const host = fakeHost();
        const api = new LayoutApi(host);
        expect(await api.handle('saveLayout', { layout: { ...layout, id: '../x' } })).to.include({
            ok: false,
            code: 'invalid',
        });
        expect(await api.handle('getLayout', { id: '../x' })).to.include({ ok: false, code: 'invalid' });
        expect(await api.handle('copyLayout', { id: '../secret', newId: 'copy' })).to.include({ code: 'invalid' });
        expect(await api.read('../secret')).to.equal(undefined);
        expect(host.files.size).to.equal(0);
    });

    it('copies a layout under a new id and keeps the source', async () => {
        const host = fakeHost();
        const api = new LayoutApi(host);
        await api.handle('saveLayout', { layout, create: true });
        const copy = await api.handle('copyLayout', { id: 'kitchen', newId: 'kitchen-2', name: 'Copy' });
        expect(copy).to.include({ ok: true, version: 1 });
        expect(await api.handle('copyLayout', { id: 'kitchen', newId: 'kitchen-2' })).to.include({ code: 'exists' });
        expect([...host.files.keys()].sort()).to.deep.equal([
            'openepaperlink.0.layouts/kitchen-2.json',
            'openepaperlink.0.layouts/kitchen.json',
        ]);
    });

    it('deletes an assigned layout only after confirmation', async () => {
        const host = fakeHost({ AAAA000000000001: 'kitchen', AAAA000000000002: 'other' });
        const api = new LayoutApi(host);
        await api.handle('saveLayout', { layout, create: true });
        const refused = await api.handle('deleteLayout', { id: 'kitchen' });
        expect(refused).to.deep.include({ ok: false, code: 'inUse', users: ['AAAA000000000001'] });
        expect(host.files.size).to.equal(1);
        expect(await api.handle('deleteLayout', { id: 'kitchen', confirmed: true })).to.include({ ok: true });
        expect(host.files.size).to.equal(0);
    });

    it('ignores other commands', async () => {
        expect(await new LayoutApi(fakeHost()).handle('getTags', {})).to.equal(undefined);
    });

    it('needs create or the expected version, and reports layouts deleted or unreadable elsewhere', async () => {
        const host = fakeHost();
        const api = new LayoutApi(host);
        expect(await api.handle('saveLayout', { layout })).to.include({ ok: false, code: 'invalid' });
        expect(await api.handle('saveLayout', { layout, create: true })).to.include({ ok: true, version: 1 });
        expect(await api.handle('saveLayout', { layout, create: true })).to.include({ ok: false, code: 'exists' });
        host.files.set(
            'openepaperlink.0.layouts/old.json',
            JSON.stringify({ ...layout, id: 'old', version: undefined }),
        );
        expect(await api.handle('saveLayout', { layout: { ...layout, id: 'old' }, create: true })).to.include({
            code: 'exists',
        });
        expect(await api.handle('saveLayout', { layout: { ...layout, id: 'gone' }, expectedVersion: 3 })).to.include({
            code: 'deleted',
        });
        host.files.set('openepaperlink.0.layouts/broken.json', '{ not json');
        expect(await api.handle('saveLayout', { layout: { ...layout, id: 'broken' }, expectedVersion: 0 })).to.include({
            code: 'unreadable',
        });
        expect(host.files.get('openepaperlink.0.layouts/broken.json')).to.equal('{ not json');
    });

    it('serialises saves of the same layout', async () => {
        const api = new LayoutApi(fakeHost());
        await api.handle('saveLayout', { layout, create: true });
        const [a, b] = await Promise.all([
            api.handle('saveLayout', { layout, expectedVersion: 1 }),
            api.handle('saveLayout', { layout, expectedVersion: 1 }),
        ]);
        expect([a?.code, b?.code].filter(code => code === 'conflict')).to.have.length(1);
    });

    it('rejects sizes, coordinates and element counts that could block the adapter', () => {
        expect(checkLayout({ ...layout, size: { w: 20000, h: 20000 } }).join()).to.match(/size must be/);
        expect(checkLayout({ ...layout, elements: [{ type: 'box', x: 0, y: 0, w: 100000, h: 1 }] }).join()).to.match(
            /outside/,
        );
        expect(checkLayout({ ...layout, elements: [{ type: 'line', x1: 0, y1: 0, x2: 5000, y2: 0 }] }).join()).to.match(
            /outside/,
        );
        const many = Array.from({ length: 2001 }, () => ({ type: 'box', x: 0, y: 0, w: 1, h: 1 }));
        expect(checkLayout({ ...layout, elements: many }).join()).to.match(/more than 2000/);
    });

    it('accepts symbol codes and value ranges above the pixel limit', () => {
        const symbol = { type: 'symbol', x: 4, y: 4, font: 'oepl-mdi.ttf', symbol: 'sprout', code: 0xe042, size: 32 };
        const bar = { type: 'bar', x: 0, y: 40, w: 100, h: 10, source: { value: 2500 }, min: 0, max: 5000 };
        expect(checkLayout({ ...layout, elements: [symbol, bar] })).to.deep.equal([]);
    });
});

describe('layout commands with AI pictures', () => {
    const aiLayout = (id: string): Record<string, unknown> => ({
        schema: 1,
        id,
        size: { w: 296, h: 128 },
        elements: [
            {
                type: 'image',
                id: 'picture',
                x: 0,
                y: 0,
                w: 296,
                h: 128,
                adapter: '0_userdata.0',
                path: 'other.png',
                ai: { rules: [{ prompt: 'A cat.' }] },
            },
        ],
    });

    it('stores an AI picture with the file derived from layout and element id, also for a copy', async () => {
        const host = fakeHost();
        const api = new LayoutApi(host);
        const saved = await api.handle('saveLayout', { layout: aiLayout('weather'), create: true });
        expect(saved?.ok).to.equal(true);
        const stored = JSON.parse(host.files.get('openepaperlink.0.layouts/weather.json')!) as {
            elements: { adapter: string; path: string }[];
        };
        expect(stored.elements[0]).to.include({ adapter: 'openepaperlink.0', path: 'ai/weather-picture.png' });
        await api.handle('copyLayout', { id: 'weather', newId: 'weather2' });
        const copy = JSON.parse(host.files.get('openepaperlink.0.layouts/weather2.json')!) as {
            elements: { path: string }[];
        };
        expect(copy.elements[0].path).to.equal('ai/weather2-picture.png');
    });
});

describe('layout commands report changes (UA-10)', () => {
    it('calls layoutsChanged after save, copy and delete, not after a refused command', async () => {
        let changes = 0;
        const host = Object.assign(fakeHost(), { layoutsChanged: (): void => void changes++ });
        const api = new LayoutApi(host);
        expect((await api.handle('saveLayout', { layout, create: true }))?.ok).to.equal(true);
        expect(changes).to.equal(1);
        expect((await api.handle('copyLayout', { id: 'kitchen', newId: 'kitchen2' }))?.ok).to.equal(true);
        expect(changes).to.equal(2);
        expect((await api.handle('deleteLayout', { id: 'kitchen2' }))?.ok).to.equal(true);
        expect(changes).to.equal(3);
        expect((await api.handle('saveLayout', { layout, create: true }))?.ok).to.equal(false);
        expect((await api.handle('deleteLayout', { id: 'nothing' }))?.ok).to.equal(false);
        expect(changes).to.equal(3);
    });
});

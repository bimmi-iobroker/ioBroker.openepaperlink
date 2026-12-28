import { expect } from 'chai';
import { ParamError } from '../../../packages/render/src/params';
import { BARLOW_JSON_APPROVED } from './font-policy';
import { UiApi, type UiHost } from './ui-api';

const MAC = '0000AA000000000E';

function fakeHost(): { host: UiHost; states: Map<string, ioBroker.StateValue>; sends: string[] } {
    const states = new Map<string, ioBroker.StateValue>();
    const sends: string[] = [];
    const host = {
        namespace: 'openepaperlink.0',
        registry: { get: (mac: string) => (mac === MAC ? { mac, isApDisplay: false } : undefined) },
        content: {
            sendAssigned: (mac: string) => {
                sends.push(mac);
                return Promise.resolve({ ok: true });
            },
        },
        setState: (id: string, value: ioBroker.StateValue) => {
            states.set(id, value);
        },
    } as unknown as UiHost;
    return { host, states, sends };
}

describe('UI API: assignment and trigger', () => {
    it('setAssignment stores a checked and normalized trigger (object or JSON text) without sending', async () => {
        const { host, states, sends } = fakeHost();
        const api = new UiApi(host);
        const answer = await api.handle('setAssignment', {
            mac: MAC,
            layout: 'main',
            trigger: { mode: 'change', debounceSec: 5, timeOnly: false },
        });
        expect(answer?.ok, answer?.error).to.equal(true);
        expect(states.get(`tags.${MAC}.content.trigger`)).to.equal('{"mode":"change","debounceSec":5}');
        expect(states.get(`tags.${MAC}.content.layout`)).to.equal('main');
        await api.handle('setAssignment', { mac: MAC, trigger: '{"mode":"interval","cron":"0 * * * *"}' });
        expect(states.get(`tags.${MAC}.content.trigger`)).to.equal('{"mode":"interval","cron":"0 * * * *"}');
        expect(sends).to.deep.equal([]);
    });

    it('rejects an invalid trigger and then writes nothing', async () => {
        const { host, states } = fakeHost();
        const answer = await new UiApi(host).handle('setAssignment', {
            mac: MAC,
            layout: 'main',
            trigger: { mode: 'interval' },
        });
        expect(answer).to.include({ ok: false, code: 'invalid' });
        expect(answer?.error).to.include('trigger');
        expect(states.size).to.equal(0);
    });

    it('setLayout takes a layout object or id, parameters and trigger, and does not send', async () => {
        const { host, states, sends } = fakeHost();
        const api = new UiApi(host);
        const layout = { schema: 1, elements: [] };
        const answer = await api.handle('setLayout', {
            mac: MAC.toLowerCase(),
            layout,
            params: { room: 'Kitchen' },
            trigger: { mode: 'command' },
        });
        expect(answer?.ok, answer?.error).to.equal(true);
        expect(JSON.parse(String(states.get(`tags.${MAC}.content.layout`)))).to.deep.equal(layout);
        expect(states.get(`tags.${MAC}.content.params`)).to.equal('{"room":"Kitchen"}');
        expect(states.get(`tags.${MAC}.content.trigger`)).to.equal('{"mode":"command"}');
        expect((await api.handle('setLayout', { mac: MAC, layout: { elements: 'x' } }))?.ok).to.equal(false);
        const invalid = await api.handle('setLayout', {
            mac: MAC,
            layout: { schema: 1, elements: [{ type: 'rocket', x: 0, y: 0 }] },
        });
        expect(invalid).to.include({ ok: false, code: 'invalid' });
        expect(invalid?.error).to.include('unknown type');
        const badSize = await api.handle('setLayout', { mac: MAC, layout: { schema: 2, elements: [] } });
        expect(badSize).to.include({ ok: false, code: 'invalid' });
        expect(JSON.parse(String(states.get(`tags.${MAC}.content.layout`)))).to.deep.equal(layout);
        expect((await api.handle('setLayout', { mac: 'FFFF', layout: 'main' }))?.code).to.equal('unknown');
        expect(sends).to.deep.equal([]);
    });
});

describe('UI API: library, export/import and chart data', () => {
    function libraryHost(): {
        host: UiHost;
        files: Map<string, string>;
        chartCalls: unknown[];
    } {
        const files = new Map<string, string>();
        const chartCalls: unknown[] = [];
        const host = {
            namespace: 'openepaperlink.0',
            readFileAsync: (adapter: string, file: string) => {
                const content = files.get(`${adapter}/${file}`);
                return content === undefined
                    ? Promise.reject(new Error('Not exists'))
                    : Promise.resolve({ file: content });
            },
            writeFileAsync: (adapter: string, file: string, data: string | Buffer) => {
                files.set(`${adapter}/${file}`, data.toString());
                return Promise.resolve();
            },
            fontsOnAllAps: () => Promise.resolve(['Barlow-SemiBold.ttf', 'Signika-SB.ttf']),
            content: {
                chartData: (input: { layout: unknown; params?: Record<string, unknown> }) => {
                    chartCalls.push(input);
                    if ((input.params as { fail?: boolean } | undefined)?.fail) {
                        return Promise.reject(new ParamError([{ key: 'src', reason: 'missing' }]));
                    }
                    return Promise.resolve({
                        now: 5,
                        series: { c: [[{ ts: 1, val: 2 }]] },
                        historyValues: { t: null },
                        errors: { x: 'timeout' },
                    });
                },
            },
        } as unknown as UiHost;
        return { host, files, chartCalls };
    }

    it('getLibrary lists the shipped templates', async () => {
        const { host } = libraryHost();
        const answer = await new UiApi(host).handle('getLibrary', {});
        expect(answer?.ok, answer?.error).to.equal(true);
        expect((answer?.items as unknown[]).length).to.be.greaterThan(10);
    });

    it('copyFromLibrary takes the fonts of all APs from the adapter and Barlow only when approved', async () => {
        const { host, files } = libraryHost();
        const answer = await new UiApi(host).handle('copyFromLibrary', {
            libraryId: 'date-296x128',
            fontsOnAllAps: [],
            barlowApproved: true,
        });
        expect(answer?.ok, answer?.error).to.equal(true);
        expect(answer?.font).to.equal(BARLOW_JSON_APPROVED ? 'Barlow-SemiBold.ttf' : 'Signika-SB.ttf');
        expect(files.has(`openepaperlink.0.layouts/${String(answer?.id)}.json`)).to.equal(true);
    });

    it('exportLayout and importLayout go through the library commands', async () => {
        const { host } = libraryHost();
        const api = new UiApi(host);
        const copied = await api.handle('copyFromLibrary', { libraryId: 'date-296x128', id: 'own' });
        expect(copied?.ok, copied?.error).to.equal(true);
        const exported = await api.handle('exportLayout', { id: 'own' });
        expect(exported?.ok, exported?.error).to.equal(true);
        const imported = await api.handle('importLayout', { file: exported?.file });
        expect(imported).to.include({ ok: true, renamed: true });
    });

    it('getChartData answers the history data of the content service', async () => {
        const { host, chartCalls } = libraryHost();
        const api = new UiApi(host);
        const answer = await api.handle('getChartData', { layout: 'main', params: { src: 'a.b' } });
        expect(answer).to.deep.equal({
            ok: true,
            now: 5,
            series: { c: [[{ ts: 1, val: 2 }]] },
            historyValues: { t: null },
            errors: { x: 'timeout' },
        });
        expect(chartCalls).to.deep.equal([{ layout: 'main', params: { src: 'a.b' } }]);
        await api.handle('getChartData', { layout: { schema: 1, elements: [] } });
        expect(chartCalls[1]).to.deep.equal({ layout: { schema: 1, elements: [] }, params: undefined });
    });

    it('getChartData reports parameter errors and a missing layout', async () => {
        const { host } = libraryHost();
        const api = new UiApi(host);
        const failed = await api.handle('getChartData', { layout: 'main', params: { fail: true } });
        expect(failed).to.include({ ok: false, code: 'params' });
        expect(failed?.problems).to.deep.equal([{ key: 'src', reason: 'missing' }]);
        expect(await api.handle('getChartData', {})).to.include({ ok: false, code: 'invalid' });
        expect(await api.handle('getChartData', { layout: 'x', params: 'y' })).to.include({
            ok: false,
            code: 'invalid',
        });
        for (const id of ['../secret', 'Main', 'a/b', 'x'.repeat(41)]) {
            expect(await api.handle('getChartData', { layout: id }), id).to.include({ ok: false, code: 'invalid' });
        }
        expect((await api.handle('getChartData', { layout: '{"schema":1,"elements":[]}' }))?.ok).to.equal(true);
    });
});

describe('UI API: checkQr', () => {
    const codes = [{ id: 'wifi', kind: 'wifi', size: 29, scale: 3 }];
    const setup = (): { api: UiApi; calls: unknown[] } => {
        const calls: unknown[] = [];
        const { host } = fakeHost();
        const checkCodes = (input: { params?: Record<string, unknown> }): Promise<unknown> => {
            calls.push(input);
            if (input.params?.fail) {
                throw new ParamError([{ key: 'src', reason: 'missing' }]);
            }
            return Promise.resolve(codes);
        };
        Object.assign(host.content, { checkCodes });
        return { api: new UiApi(host), calls };
    };

    it('answers modules, pixels and reason of the codes for the tag', async () => {
        const { api, calls } = setup();
        const params = { ssid: 'Beispiel-Gast' };
        expect(await api.handle('checkQr', { mac: MAC, layout: 'main', params })).to.deep.equal({ ok: true, codes });
        expect(calls).to.deep.equal([{ mac: MAC, layout: 'main', params }]);
    });

    it('rejects an unusable layout, unusable parameters and an unknown tag', async () => {
        const { api } = setup();
        expect(await api.handle('checkQr', { mac: MAC })).to.include({ ok: false, code: 'invalid' });
        expect(await api.handle('checkQr', { mac: MAC, layout: '../x' })).to.include({ ok: false, code: 'invalid' });
        expect(await api.handle('checkQr', { mac: MAC, layout: 'a', params: 'x' })).to.include({ code: 'invalid' });
        expect(await api.handle('checkQr', { mac: MAC, layout: 'a', params: { fail: 1 } })).to.include({
            ok: false,
            code: 'params',
        });
        expect(await api.handle('checkQr', { mac: '0000021EAABBCCDD', layout: 'a' })).to.include({ code: 'unknown' });
    });
});

describe('UI API: AP views (UA-12)', () => {
    it('gives the number of watched tags of an AP to the card', async () => {
        const ns = 'openepaperlink.0';
        const host = {
            namespace: ns,
            config: {},
            clients: new Map([['ap1', { key: 'ap1', address: '127.0.0.1', isOnline: true }]]),
            registry: { tags: () => [], get: () => undefined },
            getStatesAsync: (pattern: string) =>
                Promise.resolve(
                    pattern === 'aps.*'
                        ? {
                              [`${ns}.aps.ap1.health.noCheckin`]: { val: true },
                              [`${ns}.aps.ap1.health.watchedTags`]: { val: 3 },
                          }
                        : {},
                ),
            getDevicesAsync: () => Promise.resolve([]),
            getForeignObjectsAsync: () => Promise.resolve({}),
            readDirAsync: () => Promise.resolve([]),
            contentModeNames: () => ({}),
        } as unknown as UiHost;
        const answer = (await new UiApi(host).handle('getTags', {})) as unknown as { aps: object[] };
        expect(answer.aps[0]).to.include({ noCheckin: true, watchedTags: 3 });
    });
});

describe('UI API: tag views (UA-08)', () => {
    const tagsWith = async (
        tagStates: Record<string, ioBroker.State | { val: unknown; ts?: number }>,
    ): Promise<object> => {
        const ns = 'openepaperlink.0';
        const host = {
            namespace: ns,
            config: {},
            clients: new Map(),
            registry: {
                tags: () => [{ mac: MAC }],
                get: () => ({
                    mac: MAC,
                    alias: '',
                    isApDisplay: false,
                    entries: new Map(),
                    settings: { contentMode: 0 },
                    measurement: { hwType: 0 },
                }),
            },
            getStatesAsync: (pattern: string) =>
                Promise.resolve(
                    pattern === 'tags.*'
                        ? Object.fromEntries(
                              Object.entries(tagStates).map(([id, state]) => [`${ns}.tags.${MAC}.${id}`, state]),
                          )
                        : {},
                ),
            getDevicesAsync: () => Promise.resolve([]),
            getForeignObjectsAsync: () => Promise.resolve({}),
            readDirAsync: () => Promise.resolve([]),
            contentModeNames: () => ({}),
        } as unknown as UiHost;
        const answer = (await new UiApi(host).handle('getTags', {})) as unknown as { tags: object[] };
        return answer.tags[0];
    };

    it('gives automatic sends of today to the dialog and null without a value of today', async () => {
        const now = Date.now();
        const old = now - 2 * 86_400_000;
        const today = { 'content.sendsToday': { val: 7, ts: now } };
        expect(await tagsWith({ ...today, 'content.sendsTodayAuto': { val: 5, ts: now } })).to.include({
            sendsToday: 7,
            sendsTodayAuto: 5,
        });
        expect(await tagsWith(today)).to.include({ sendsToday: 7, sendsTodayAuto: null });
        expect(await tagsWith({ ...today, 'content.sendsTodayAuto': { val: null, ts: now } })).to.include({
            sendsTodayAuto: null,
        });
        expect(await tagsWith({ ...today, 'content.sendsTodayAuto': { val: 5, ts: old } })).to.include({
            sendsTodayAuto: null,
        });
        expect(
            await tagsWith({
                'content.sendsToday': { val: 7, ts: old },
                'content.sendsTodayAuto': { val: 5, ts: old },
            }),
        ).to.include({ sendsToday: 0, sendsTodayAuto: 0 });
    });

    it('gives content.warning of a tag to the dialog', async () => {
        const ns = 'openepaperlink.0';
        const host = {
            namespace: ns,
            config: {},
            clients: new Map(),
            registry: {
                tags: () => [{ mac: MAC }],
                get: () => ({
                    mac: MAC,
                    alias: '',
                    isApDisplay: false,
                    entries: new Map(),
                    settings: { contentMode: 0 },
                    measurement: { hwType: 0 },
                }),
            },
            getStatesAsync: (pattern: string) =>
                Promise.resolve(
                    pattern === 'tags.*'
                        ? { [`${ns}.tags.${MAC}.content.warning`]: { val: 'noValue: test.0.empty' } }
                        : {},
                ),
            getDevicesAsync: () => Promise.resolve([]),
            getForeignObjectsAsync: () => Promise.resolve({}),
            readDirAsync: () => Promise.resolve([]),
            contentModeNames: () => ({}),
        } as unknown as UiHost;
        const answer = (await new UiApi(host).handle('getTags', {})) as unknown as { tags: object[] };
        expect(answer.tags[0]).to.include({ contentWarning: 'noValue: test.0.empty' });
    });
});

describe('UI API: objects with settings of other adapters stay (common.custom)', () => {
    const ns = 'openepaperlink.0';
    const base = `${ns}.tags.${MAC}`;

    function objectStore(): Map<string, ioBroker.Object> {
        const object = (id: string, type: string, custom?: Record<string, unknown>): [string, ioBroker.Object] => [
            id,
            { _id: id, type, common: { name: id, ...(custom ? { custom } : {}) }, native: {} } as ioBroker.Object,
        ];
        return new Map([
            object(base, 'device'),
            object(`${base}.status`, 'channel'),
            object(`${base}.status.battery`, 'state', { 'influxdb.0': { enabled: true } }),
            object(`${base}.status.lastSeen`, 'state'),
            object(`${base}.status.rssi`, 'state', { 'history.0': null }),
            object(`${base}.content`, 'channel'),
            object(`${base}.content.layout`, 'state'),
        ]);
    }

    function removalHost(store: Map<string, ioBroker.Object>, options: { known: boolean }): UiHost {
        let known = options.known;
        const pattern = (text: string): RegExp =>
            new RegExp(`^${text.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
        const merged = {
            mac: MAC,
            alias: '',
            isApDisplay: false,
            linkAp: 'ap1',
            entries: new Map(),
            settings: { contentMode: 0 },
            measurement: { hwType: 0 },
        };
        return {
            namespace: ns,
            config: { ghostDays: 30 },
            log: { info: () => undefined, warn: () => undefined, debug: () => undefined },
            clients: new Map([
                [
                    'ap1',
                    {
                        deleteTag: () => {
                            known = false;
                            return Promise.resolve();
                        },
                        getDbAll: () => Promise.resolve([]),
                    },
                ],
            ]),
            registry: {
                get: (mac: string) => (known && mac === MAC ? merged : undefined),
                tags: () => (known ? [merged] : []),
                displays: () => [],
            },
            writeTarget: () => 'ap1',
            tagType: () => Promise.resolve(undefined),
            onFullSync: () => Promise.resolve(),
            forgetTag: () => undefined,
            getStateAsync: () => Promise.resolve(null),
            getStatesAsync: () => Promise.resolve({}),
            getDevicesAsync: () =>
                Promise.resolve([...store.values()].filter(o => o.type === 'device') as ioBroker.DeviceObject[]),
            getForeignObjectsAsync: (text: string, type?: string) =>
                Promise.resolve(
                    Object.fromEntries(
                        [...store.entries()].filter(
                            ([id, o]) => pattern(text).test(id) && o.type === (type ?? 'state'),
                        ),
                    ),
                ),
            delObjectAsync: (id: string, options: { recursive: boolean }) => {
                const full = `${ns}.${id}`;
                for (const key of [...store.keys()]) {
                    if (key === full || (options.recursive && key.startsWith(`${full}.`))) {
                        store.delete(key);
                    }
                }
                return Promise.resolve();
            },
            readDirAsync: () => Promise.resolve([]),
            contentModeNames: () => ({}),
        } as unknown as UiHost;
    }

    it('deleting a tag keeps data points with own settings and names them', async () => {
        const store = objectStore();
        const answer = await new UiApi(removalHost(store, { known: true })).handle('tagCommand', {
            mac: MAC,
            cmd: 'del',
            confirm: true,
        });
        expect(answer?.ok, answer?.error).to.equal(true);
        expect(answer?.keptStates).to.deep.equal([`tags.${MAC}.status.battery`]);
        expect([...store.keys()].sort()).to.deep.equal([base, `${base}.status`, `${base}.status.battery`]);
    });

    it('deleting a tag with deleteCustom removes everything', async () => {
        const store = objectStore();
        const answer = await new UiApi(removalHost(store, { known: true })).handle('tagCommand', {
            mac: MAC,
            cmd: 'del',
            confirm: true,
            deleteCustom: true,
        });
        expect(answer?.ok, answer?.error).to.equal(true);
        expect(answer?.keptStates).to.deep.equal([]);
        expect(store.size).to.equal(0);
    });

    it('the tag dialog gets the data points with own settings before deleting', async () => {
        const answer = await new UiApi(removalHost(objectStore(), { known: true })).handle('getTag', { mac: MAC });
        expect(answer?.ok, answer?.error).to.equal(true);
        expect(answer?.customStates).to.deep.equal([`tags.${MAC}.status.battery`]);
    });

    it('tells the tag dialog that the assigned layout is for a tag mounted turned by 90 degrees', async () => {
        const turnedWith = async (layout: string, source: string): Promise<unknown> => {
            const host = Object.assign(removalHost(objectStore(), { known: true }), {
                tagType: () => Promise.resolve({ width: 296, height: 128 }),
                getStateAsync: (id: string) =>
                    Promise.resolve(id.endsWith('content.layout') ? ({ val: layout } as ioBroker.State) : null),
                getStatesAsync: () =>
                    Promise.resolve({ [`${base}.content.source`]: { val: source } as ioBroker.State }),
                readFileAsync: (_dir: string, file: string) =>
                    file === 'tall.json'
                        ? Promise.resolve({ file: JSON.stringify({ size: { w: 128, h: 296 } }) })
                        : Promise.reject(new Error('Not exists')),
            }) as unknown as UiHost;
            return (await new UiApi(host).handle('getTag', { mac: MAC }))?.turned;
        };
        expect(await turnedWith('tall', 'layout')).to.equal(true);
        expect(await turnedWith('{"size":{"w":128,"h":296},"elements":[]}', 'layout')).to.equal(true);
        expect(await turnedWith('tall', 'ap')).to.equal(false);
        expect(await turnedWith('missing', 'layout')).to.equal(false);
        expect(await turnedWith('{"size":"tag","elements":[]}', 'layout')).to.equal(false);
    });

    it('the ghost list names them, removing ghosts keeps them unless deleteCustom is set', async () => {
        const store = objectStore();
        const api = new UiApi(removalHost(store, { known: false }));
        const ghosts = (await api.handle('getGhosts', {})) as unknown as { objects: { customStates: string[] }[] };
        expect(ghosts.objects[0].customStates).to.deep.equal([`tags.${MAC}.status.battery`]);
        const kept = await api.handle('removeGhosts', { confirm: true, objects: [MAC] });
        expect(kept?.ok, kept?.error).to.equal(true);
        expect(kept?.keptStates).to.deep.equal([`tags.${MAC}.status.battery`]);
        expect(store.has(`${base}.status.battery`)).to.equal(true);
        expect(store.has(`${base}.content.layout`)).to.equal(false);
        expect(store.has(`${base}.content`)).to.equal(false);
        const all = await api.handle('removeGhosts', { confirm: true, objects: [MAC], deleteCustom: true });
        expect(all?.ok, all?.error).to.equal(true);
        expect(store.size).to.equal(0);
    });
});

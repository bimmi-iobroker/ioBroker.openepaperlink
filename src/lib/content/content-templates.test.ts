import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { HistoryRequest } from '../../../packages/render/src/chart';
import type { ChartPoint, Layout } from '../../../packages/render/src/model';
import type { ApClient } from '../ap/ap-client';
import type { TagRecord, TagType } from '../ap/types';
import { buildTemplate, parseLibraryId } from '../library/catalog';
import { TagRegistry, type MergedTag } from '../tags/tag-registry';
import { replaceLibraryFont } from '../ui/library-api';
import { ContentService, type HistorySource } from './content-service';

const ROOT = path.join(__dirname, '..', '..', '..');
const FONT = 'Signika-SB.ttf';
const FONT_BYTES = fs.readFileSync(path.join(ROOT, 'fonts', 'signika', FONT));
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const MACS = ['0000AA00000000A1', '0000AA00000000A2', '0000AA00000000A3', '0000AA00000000A4'];

function libraryTemplate(file: string): Layout {
    const parsed = parseLibraryId(file.replace(/\.json$/, ''));
    const built = parsed?.size ? buildTemplate(parsed.info.kind, parsed.size) : undefined;
    if (!built?.available) {
        throw new Error(`library template ${file} not available`);
    }
    return replaceLibraryFont(built.layout, FONT);
}

function record(mac: string): TagRecord {
    return {
        mac,
        hash: '0',
        lastseen: Math.floor(NOW / 1000) - 10,
        nextupdate: 0,
        nextcheckin: Math.floor(NOW / 1000) + 60,
        pending: 0,
        alias: '',
        contentMode: 19,
        LQI: 70,
        RSSI: -50,
        temperature: 20,
        batteryMv: 2900,
        hwType: 0x33,
        wakeupReason: 0,
        capabilities: 0,
        modecfgjson: '{}',
        isexternal: false,
        apip: '0.0.0.0',
        rotate: 0,
        lut: 0,
        invert: 0,
        updatecount: 0,
        updatelast: 0,
        ch: 11,
        ver: 0,
    };
}

class FakeClient {
    public readonly uploads: { mac: string; json: string }[] = [];
    public readonly lastApConfig = {};

    public constructor(public readonly key: string) {}

    public jsonUpload(mac: string, json: string): Promise<void> {
        this.uploads.push({ mac, json });
        return Promise.resolve();
    }

    public imgUpload(): Promise<void> {
        return Promise.reject(new Error('image way not expected'));
    }

    public getTag(mac: string): Promise<TagRecord> {
        return Promise.resolve(record(mac));
    }

    public getFile(file: string): Promise<Buffer> {
        return file === `/fonts/${FONT}` ? Promise.resolve(FONT_BYTES) : Promise.reject(new Error('not found'));
    }

    public json(mac: string): string {
        const found = this.uploads.filter(upload => upload.mac === mac);
        return found[found.length - 1]?.json ?? '';
    }
}

class FakeHistory implements HistorySource {
    public readonly charts: { request: HistoryRequest; now: number }[] = [];
    public readonly before: { stateId: string; endMs: number; instance?: string }[] = [];
    public points: ChartPoint[][] = [];
    public value: number | null = null;
    public failure?: string;

    public readChart(request: HistoryRequest, now: number): Promise<ChartPoint[][]> {
        this.charts.push({ request, now });
        return this.failure ? Promise.reject(new Error(this.failure)) : Promise.resolve(this.points);
    }

    public readValueBefore(stateId: string, endMs: number, instance?: string): Promise<number | null> {
        this.before.push({ stateId, endMs, instance });
        return this.failure ? Promise.reject(new Error(this.failure)) : Promise.resolve(this.value);
    }
}

class FakeHost {
    public readonly namespace = 'openepaperlink.0';
    public readonly states = new Map<string, ioBroker.StateValue>();
    public readonly files = new Map<string, string | Buffer>();
    public readonly logs: string[] = [];
    public readonly client = new FakeClient('ap1');
    public readonly clients = new Map<string, ApClient>([['ap1', this.client as unknown as ApClient]]);
    public readonly registry = new TagRegistry(['ap1']);
    public readonly config = {
        maxSendsPerDay: 48,
        maxJsonBytes: 32768,
        maxJsonElements: 1200,
        maxRenderSeconds: 4.8,
    } as unknown as ioBroker.AdapterConfig;
    public readonly log = {
        silly: (m: string) => this.logs.push(m),
        debug: (m: string) => this.logs.push(m),
        info: (m: string) => this.logs.push(m),
        warn: (m: string) => this.logs.push(`WARN ${m}`),
        error: (m: string) => this.logs.push(`ERROR ${m}`),
        level: 'debug',
    } as unknown as ioBroker.Logger;
    public readonly history = new FakeHistory();
    public readonly content: ContentService;

    public constructor() {
        this.content = new ContentService(this, { now: () => NOW, history: this.history });
        this.states.set('aps.ap1.info.fonts', JSON.stringify([{ name: FONT }]));
        for (const mac of MACS) {
            this.registry.update('ap1', record(mac), NOW);
        }
    }

    public setState(id: string, value: ioBroker.StateValue): void {
        this.states.set(id, value);
    }

    public getStateAsync(id: string): Promise<ioBroker.State | null> {
        return Promise.resolve(this.states.has(id) ? ({ val: this.states.get(id), ts: NOW } as ioBroker.State) : null);
    }

    public getForeignStateAsync(id: string): Promise<ioBroker.State | null> {
        return Promise.resolve(
            this.states.has(id) ? ({ val: this.states.get(id), ts: NOW, lc: NOW } as ioBroker.State) : null,
        );
    }

    public readFileAsync(_adapter: string, file: string): Promise<{ file: string | Buffer }> {
        const data = this.files.get(file);
        return data ? Promise.resolve({ file: data }) : Promise.reject(new Error('not found'));
    }

    public writeFileAsync(_adapter: string, file: string, data: Buffer | string): Promise<void> {
        this.files.set(file, data);
        return Promise.resolve();
    }

    public tagType(hwType: number): Promise<TagType | undefined> {
        const file = path.join(
            ROOT,
            'test',
            'fixtures',
            'tagtypes',
            `${hwType.toString(16).toUpperCase().padStart(2, '0')}.json`,
        );
        return Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8')) as TagType);
    }

    public writeTarget(merged: MergedTag): string | undefined {
        return merged.drawingAp ?? merged.linkAp;
    }

    public assign(mac: string, layoutId: string, params: Record<string, unknown>): void {
        this.states.set(`tags.${mac}.content.layout`, layoutId);
        this.states.set(`tags.${mac}.content.params`, JSON.stringify(params));
    }
}

function firmwareTexts(json: string): string[] {
    return (JSON.parse(json) as Record<string, unknown[]>[])
        .filter(element => Array.isArray(element.text))
        .map(element => String(element.text[2]));
}

function lineCount(json: string): number {
    return (JSON.parse(json) as Record<string, unknown>[]).filter(element => 'line' in element).length;
}

describe('ContentService with templates and history', () => {
    let host: FakeHost;

    beforeEach(() => {
        host = new FakeHost();
    });

    describe('one template, four parameter sets (acceptance 1)', () => {
        const sets = [
            { title: 'Kitchen', label: 'North', value: 'test.0.room.a', unit: ' °C' },
            { title: 'Bath', label: 'East', value: 'test.0.room.b', unit: ' °C' },
            { title: 'Office', label: 'South', value: 'test.0.room.c', unit: ' %' },
            { title: 'Garage', label: 'West', value: 'test.0.room.d', unit: ' bar' },
        ];
        const values = [21.5, 19.25, 48, 1.75];

        beforeEach(() => {
            host.files.set('value-trend.json', JSON.stringify(libraryTemplate('value-trend-384x168.json')));
            sets.forEach((set, index) => {
                host.states.set(set.value, values[index]);
                host.assign(MACS[index], 'value-trend', set);
            });
        });

        it('sends four different firmware JSON, each with its own texts and value', async () => {
            for (const mac of MACS) {
                const answer = await host.content.sendAssigned(mac);
                expect(answer.ok, answer.error).to.equal(true);
                expect(answer.path).to.equal('json');
            }
            const jsons = MACS.map(mac => host.client.json(mac));
            expect(new Set(jsons).size).to.equal(4);
            const expected = [
                ['Kitchen', 'North', '21.5 °C'],
                ['Bath', 'East', '19.3 °C'],
                ['Office', 'South', '48.0 %'],
                ['Garage', 'West', '1.8 bar'],
            ];
            jsons.forEach((json, index) => {
                expect(json).to.not.include('{{param.');
                expect(firmwareTexts(json)).to.include.members(expected[index]);
            });
        });

        it('fails with a clear parameter error when a required parameter is missing', async () => {
            host.assign(MACS[0], 'value-trend', { title: 'Kitchen' });
            const answer = await host.content.sendAssigned(MACS[0]);
            expect(answer.ok).to.equal(false);
            expect(answer.error).to.match(/parameters not usable: parameter value: value is missing/);
            expect(host.states.get(`tags.${MACS[0]}.content.lastError`)).to.equal(answer.error);
            expect(host.client.uploads).to.have.length(0);
        });

        it('rejects a parameter of the wrong type', async () => {
            host.assign(MACS[0], 'value-trend', { value: 'no state id' });
            const answer = await host.content.sendAssigned(MACS[0]);
            expect(answer.ok).to.equal(false);
            expect(answer.error).to.include('parameter value: value does not fit the type');
        });
    });

    describe('charts and trends from the history', () => {
        const chart = (): Layout => libraryTemplate('chart-384x168.json');

        it('reads the chart series and sends them as firmware lines', async () => {
            host.history.points = [
                Array.from({ length: 50 }, (_, i) => ({ ts: NOW - (50 - i) * 600_000, val: 10 + Math.sin(i / 4) * 5 })),
            ];
            const answer = await host.content.render(MACS[0], { layout: chart(), params: { value: 'test.0.level' } });
            expect(answer.ok, answer.error).to.equal(true);
            expect(host.history.charts).to.have.length(1);
            expect(host.history.charts[0].now).to.equal(NOW);
            expect(host.history.charts[0].request).to.include({ id: 'chart', kind: 'chart', hours: 24 });
            expect(host.history.charts[0].request.stateIds).to.deep.equal(['test.0.level']);
            expect(lineCount(host.client.json(MACS[0]))).to.be.greaterThan(20);
        });

        it('leaves the chart without data when the reader fails and warns once per error and tag', async () => {
            host.history.failure = 'history instance history.0 did not answer within 20 s (test.0.level)';
            const first = await host.content.render(MACS[0], { layout: chart(), params: { value: 'test.0.level' } });
            expect(first.ok, first.error).to.equal(true);
            expect(first.level).to.equal('yellow');
            await host.content.render(MACS[0], {
                layout: chart(),
                params: { value: 'test.0.level' },
                force: true,
            });
            expect(host.logs.filter(line => line.startsWith('WARN') && line.includes('did not answer'))).to.have.length(
                1,
            );
        });

        it('compares a history trend with the value before the window', async () => {
            const layout: Layout = {
                schema: 1,
                size: 'tag',
                elements: [
                    {
                        id: 'tr',
                        type: 'trend',
                        x: 10,
                        y: 10,
                        w: 40,
                        h: 40,
                        source: { state: 'test.0.temp' },
                        mode: 'history',
                        windowMin: 30,
                        instance: 'history.1',
                        style: 'arrow',
                    },
                ],
            };
            host.states.set('test.0.temp', 25);
            host.history.value = 20;
            await host.content.render(MACS[0], { layout });
            const rising = host.client.json(MACS[0]);
            expect(host.history.before[0]).to.deep.equal({
                stateId: 'test.0.temp',
                endMs: NOW - 30 * 60_000,
                instance: 'history.1',
            });
            host.history.value = 30;
            await host.content.render(MACS[0], { layout });
            const falling = host.client.json(MACS[0]);
            host.history.value = null;
            await host.content.render(MACS[0], { layout });
            const steady = host.client.json(MACS[0]);
            expect(new Set([rising, falling, steady]).size).to.equal(3);
        });
    });

    describe('chartData (getChartData)', () => {
        it('answers series, old values and errors by element id, with test values as parameters', async () => {
            const layout = chart2();
            host.history.points = [[{ ts: NOW - 1000, val: 1 }]];
            host.history.value = 7;
            const data = await host.content.chartData({ layout });
            expect(data.now).to.equal(NOW);
            expect(data.series).to.deep.equal({ c: [[{ ts: NOW - 1000, val: 1 }]] });
            expect(data.historyValues).to.deep.equal({ t: 7 });
            expect(data.errors).to.deep.equal({});
            expect(host.history.charts[0].request.stateIds).to.deep.equal(['test.0.from-test-values']);
        });

        it('reports reader errors per element id', async () => {
            host.history.failure = 'no history instance';
            const data = await host.content.chartData({ layout: chart2(), params: { src: 'test.0.given' } });
            expect(data.series).to.deep.equal({});
            expect(data.errors).to.deep.equal({ c: 'no history instance', t: 'no history instance' });
            expect(host.history.before[0].stateId).to.equal('test.0.given');
        });

        it('throws a parameter error when a required parameter has no value', async () => {
            const layout = { ...chart2(), testValues: {} };
            let error: Error | undefined;
            try {
                await host.content.chartData({ layout });
            } catch (caught) {
                error = caught as Error;
            }
            expect(error?.name).to.equal('ParamError');
        });

        function chart2(): Layout {
            return {
                schema: 1,
                size: 'tag',
                params: [{ key: 'src', type: 'state' }],
                elements: [
                    {
                        id: 'c',
                        type: 'chart',
                        x: 0,
                        y: 0,
                        w: 100,
                        h: 50,
                        series: [{ source: { state: '{{param.src}}' } }],
                        hours: 2,
                        aggregate: 'average',
                    },
                    {
                        id: 't',
                        type: 'trend',
                        x: 0,
                        y: 60,
                        w: 20,
                        h: 20,
                        source: { state: '{{param.src}}' },
                        mode: 'history',
                        style: 'arrow',
                    },
                ],
                testValues: { 'param.src': 'test.0.from-test-values' },
            };
        }
    });

    describe('templates copied with example values of state parameters (UA-02)', () => {
        const copy = (file: string, defaults: Record<string, string>, testValues: Layout['testValues']): Layout => {
            const layout = libraryTemplate(file);
            return {
                ...layout,
                params: (layout.params ?? []).map(def =>
                    defaults[def.key] !== undefined ? { ...def, default: defaults[def.key] } : def,
                ),
                testValues,
            };
        };

        it('previews with the defaults instead of taking the example values as state ids', async () => {
            const layout = copy(
                'field2-384x168.json',
                { value1: 'test.0.a', value2: 'test.0.b' },
                { 'param.value1': 21.4, 'param.value2': 54 },
            );
            const result = await host.content.preview({ layout, mac: MACS[0], values: layout.testValues });
            expect(result.result.json).to.be.a('string');
        });

        it('reads the chart data of the default state', async () => {
            const layout = copy('chart-384x168.json', { value: 'test.0.level' }, { 'param.value': 21.4 });
            await host.content.chartData({ layout });
            expect(host.history.charts[0].request.stateIds).to.deep.equal(['test.0.level']);
        });

        it('gives the input of the AI picture', async () => {
            const layout = copy(
                'ai-weather-384x168.json',
                { weather: 'test.0.weather', temperature: 'test.0.temperature' },
                { 'param.weather': 'Leichter Regen', 'param.temperature': 7 },
            );
            const input = await host.content.aiInput({
                layout,
                element: 'picture',
                values: { ...layout.testValues, 'test.0.weather': 'Leichter Regen' },
            });
            expect(input.states['test.0.weather']?.val).to.equal('Leichter Regen');
        });
    });

    describe('templates copied without defaults, previewed with the example values (UA-02)', () => {
        it('previews a state parameter without default with the example value of its placeholder', async () => {
            const layout = libraryTemplate('field2-384x168.json');
            const result = await host.content.preview({
                layout,
                mac: MACS[0],
                values: { '{{param.value1}}': 21.4, '{{param.value2}}': 54 },
            });
            expect(firmwareTexts(result.result.json).join(' ')).to.match(/21[.,]4/);
        });

        it('gives the input of the AI picture without defaults', async () => {
            const layout = libraryTemplate('ai-weather-384x168.json');
            const input = await host.content.aiInput({
                layout,
                element: 'picture',
                values: { '{{param.weather}}': 'Leichter Regen', '{{param.temperature}}': 7 },
            });
            expect(input.states['{{param.weather}}']?.val).to.equal('Leichter Regen');
        });

        it('still throws when a missing parameter has no example value', async () => {
            let error: Error | undefined;
            try {
                await host.content.preview({
                    layout: libraryTemplate('field2-384x168.json'),
                    mac: MACS[0],
                    values: { '{{param.value1}}': 21.4 },
                });
            } catch (caught) {
                error = caught as Error;
            }
            expect(error?.name).to.equal('ParamError');
        });
    });

    describe('preview', () => {
        it('fills in parameters from the test values and reads the history', async () => {
            host.history.points = [[{ ts: NOW - 60_000, val: 3 }]];
            const layout = libraryTemplate('chart-384x168.json');
            const result = await host.content.preview({
                layout,
                mac: MACS[0],
                values: { 'param.value': 'test.0.level', 'param.title': 'Preview title' },
            });
            expect(firmwareTexts(result.result.json)).to.include('Preview title');
            expect(host.history.charts[0].request.stateIds).to.deep.equal(['test.0.level']);
        });

        it('throws a parameter error for missing values', async () => {
            let error: Error | undefined;
            try {
                await host.content.preview({ layout: libraryTemplate('chart-384x168.json'), mac: MACS[0] });
            } catch (caught) {
                error = caught as Error;
            }
            expect(error?.name).to.equal('ParamError');
        });
    });
});

import { expect } from 'chai';
import { build } from 'esbuild';
import jsQR from 'jsqr';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { rasterToRgb, type Condition, type ImageElement, type Layout } from '../../../packages/render/src/index';
import { decodePng, encodePng } from '../../../packages/render/src/node/png';
import type * as EditorPreview from '../../../src-admin/components/editor/preview';
import { renderMockJson } from '../../../test/mock-ap/json-renderer';
import { FIXTURES, startMockPair, type MockAp, type MockNetwork } from '../../../test/mock-ap/mock-ap';
import { turnTimers, waitFor } from '../../../test/turn-timers';
import { AiApi } from '../ai/ai-api';
import { AiService } from '../ai/ai-service';
import { ApClient } from '../ap/ap-client';
import type { EngineChoice } from '../ap/firmware';
import type { TagType } from '../ap/types';
import { createWriteGuard, type WriteGuard } from '../ap/write-guard';
import { buildTemplate } from '../library/catalog';
import { loadSymbolCatalog } from '../ui/editor-api';
import { replaceLibraryFont } from '../ui/library-api';
import { PreviewService } from '../preview/preview-service';
import { decodePreview, rotateClockwise, type DecodedImage } from '../preview/raw-decoder';
import { TagRegistry, type MergedTag } from '../tags/tag-registry';
import { ManualClock } from '../trigger/clock';
import { TriggerScheduler } from '../trigger/trigger-scheduler';
import { NoticeService } from '../notice/notice-service';
import { ContentService, type HeldPress } from './content-service';
import { PixelVlwFiles } from './pixel-vlw-files';
import { resolveTemplate } from './template';

const GIVEN_BY_PARAM = '{{param.password}}';
const STATE_GUEST = '{{state:0_userdata.0.guest}}';

const TAG = '0000AA000000000E';
const FAST = { timeoutMs: 500, backoffMs: [10, 20, 40], uploadGapMs: 10 };

const SHAPES: Layout = {
    schema: 1,
    size: 'tag',
    elements: [
        { type: 'box', x: 0, y: 0, w: 384, h: 30, fill: 'black' },
        { type: 'circle', x: 60, y: 100, r: 30, fill: 'red' },
        { type: 'line', x1: 120, y1: 50, x2: 370, y2: 160, color: 'black', width: 2 },
        { type: 'box', x: 200, y: 60, w: 80, h: 50, fill: 'white', border: 'red', borderWidth: 3, radius: 8 },
    ],
};

function variant(n: number): Layout {
    return {
        ...SHAPES,
        elements: [...SHAPES.elements, { type: 'box', x: 300 + n * 5, y: 130, w: 4, h: 4, fill: 'black' }],
    };
}

const delay = turnTimers.delay;

function registryType(harness: { registry: TagRegistry }): number {
    return harness.registry.get(TAG)!.measurement.hwType;
}

class Harness {
    public readonly namespace = 'openepaperlink.0';
    public readonly states = new Map<string, ioBroker.StateValue>();
    public readonly files = new Map<string, Buffer | string>();
    public readonly logs: string[] = [];
    public readonly deferred: { mac: string; at: number; why: string }[] = [];
    public readonly held: HeldPress[] = [];
    public sentNotes = 0;
    public readonly shownPages: { page: number; key: string | undefined }[] = [];
    public pressLimit = 20;
    public readonly delays: number[] = [];
    public afterSent?: () => Promise<void>;
    public beforeDelayEnds?: () => Promise<void>;
    public readonly clients = new Map<string, ApClient>();
    public readonly registry = new TagRegistry(['ap1', 'ap2']);
    public readonly config = {
        maxSendsPerDay: 48,
        offlineGraceMin: 10,
        maxJsonBytes: 32768,
        maxJsonElements: 1200,
        maxRenderSeconds: 4.8,
        retriggerStuckPending: true,
    } as unknown as ioBroker.AdapterConfig;
    public offset = 0;
    public notices?: NoticeService;
    public readonly areaFiles = new Map<string, string>();
    public areaFilesFail = false;
    public readonly privateFiles = {
        read: (mac: string): Promise<string | undefined> => Promise.resolve(this.areaFiles.get(mac)),
        write: (mac: string, text: string): Promise<void> => {
            if (this.areaFilesFail) {
                return Promise.reject(new Error('disk full'));
            }
            this.areaFiles.set(mac, text);
            return Promise.resolve();
        },
        hashKey: (): Promise<Buffer> => Promise.resolve(Buffer.alloc(32, 7)),
    };

    public avoidMidnight(): void {
        const now = new Date(Date.now() + this.offset);
        if (now.getHours() === 23 && now.getMinutes() >= 30) {
            this.offset -= 45 * 60_000;
        }
    }
    public readonly content: ContentService;
    public readonly previews: PreviewService;
    public readonly log = {
        silly: (m: string) => this.logs.push(m),
        debug: (m: string) => this.logs.push(m),
        info: (m: string) => this.logs.push(`INFO ${m}`),
        warn: (m: string) => this.logs.push(`WARN ${m}`),
        error: (m: string) => this.logs.push(`ERROR ${m}`),
        level: 'debug',
    } as unknown as ioBroker.Logger;

    public constructor(
        public readonly ap1: MockAp,
        public readonly ap2: MockAp,
        guard?: WriteGuard,
    ) {
        this.content = new ContentService(this, {
            now: () => Date.now() + this.offset,
            deferTrigger: (mac, at, why) => this.deferred.push({ mac, at, why }),
            pressLimit: () => this.pressLimit,
            onPressHeld: (_mac, held) => Promise.resolve(void this.held.push(held)),
            onSent: () => Promise.resolve(void this.sentNotes++),
            pageShown: (_mac, page, key) => Promise.resolve(void this.shownPages.push({ page, key })),
            notices: () => this.notices,
            timers: {
                ...turnTimers,
                delay: async ms => {
                    this.delays.push(ms);
                    await this.beforeDelayEnds?.();
                },
            },
        });
        this.previews = new PreviewService(this);
        for (const [key, ap] of [
            ['ap1', ap1],
            ['ap2', ap2],
        ] as const) {
            const client = new ApClient(key, ap.address, {
                timing: FAST,
                timers: turnTimers,
                reconnectMinMs: 50,
                guard,
                onAttempt: attempt => this.content.onAttempt(key, attempt),
            });
            client.on('fullSync', tags => {
                for (const tag of tags) {
                    this.registry.update(key, tag);
                }
            });
            client.on('tag', tag => void this.onTag(key, tag.mac, tag));
            client.on('log', text => void this.onLog(key, text));
            client.on('apError', text => void this.content.onApError(key, text));
            this.clients.set(key, client);
            this.states.set(`aps.${key}.info.fonts`, JSON.stringify([]));
        }
    }

    public async start(): Promise<void> {
        for (const client of this.clients.values()) {
            client.start();
        }
        await waitFor(() => [...this.clients.values()].every(c => c.isOnline) && !!this.registry.get(TAG)?.linkAp);
    }

    public stop(): void {
        for (const client of this.clients.values()) {
            client.stop();
        }
    }

    private async onTag(key: string, _mac: string, tag: Parameters<TagRegistry['update']>[1]): Promise<void> {
        this.content.noteTagMessage(key, tag.mac);
        const merged = this.registry.update(key, tag);
        await this.content.onTagUpdate(merged, key, tag);
    }

    private async onLog(key: string, text: string): Promise<void> {
        await this.content.onApLog(key, text);
        const match = /^([0-9A-F]{16}) reports xfer complete/.exec(text);
        if (match && this.registry.get(match[1])?.linkAp === key) {
            await this.previews.onTransferComplete(match[1]);
        }
    }

    public setState(id: string, value: ioBroker.StateValue): void {
        this.states.set(id, value);
    }

    public getStateAsync(id: string): Promise<ioBroker.State | null> {
        return Promise.resolve(
            this.states.has(id) ? ({ val: this.states.get(id), ts: Date.now() } as ioBroker.State) : null,
        );
    }

    public getForeignStateAsync(id: string): Promise<ioBroker.State | null> {
        return this.getStateAsync(id);
    }

    public readonly objects = new Set<string>();

    public getForeignObjectAsync(id: string): Promise<ioBroker.Object | null> {
        return Promise.resolve(
            this.objects.has(id) || this.states.has(id) ? ({ _id: id, type: 'state' } as ioBroker.Object) : null,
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
        const file = path.join(FIXTURES, 'tagtypes', `${hwType.toString(16).toUpperCase().padStart(2, '0')}.json`);
        return Promise.resolve(
            fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as TagType) : undefined,
        );
    }

    public async afterContentSent(_mac: string, _target: string): Promise<void> {
        await this.afterSent?.();
    }

    public writeTarget(merged: MergedTag): string | undefined {
        return merged.drawingAp ?? merged.linkAp;
    }

    public readonly engines: Record<string, EngineChoice> = {};
    public pixelVlw: PixelVlwFiles | undefined;
    public firmwareVersions: Record<string, string | undefined> | undefined;

    public get firmwareVersionOf(): ((apKey: string) => Promise<string | undefined>) | undefined {
        const versions = this.firmwareVersions;
        return versions ? apKey => Promise.resolve(versions[apKey]) : undefined;
    }

    public textEngineOf(apKey: string | undefined): Promise<EngineChoice> {
        return Promise.resolve((apKey && this.engines[apKey]) || { engine: 'classic' });
    }

    public showsTurned(mac: string): Promise<boolean> {
        return this.content.showsTurned(mac);
    }

    public coverCodes(mac: string, image: DecodedImage): Promise<DecodedImage> {
        return this.content.coverCodes(mac, image);
    }

    public async onPreviewDecoded(
        mac: string,
        result: { image?: { width: number; height: number; rgb: Uint8Array }; error?: string },
    ): Promise<void> {
        await this.content.onPreview(mac, result);
    }

    public setTimeout(callback: () => void, ms: number): ioBroker.Timeout | undefined {
        return turnTimers.setTimeout(callback, ms) as ioBroker.Timeout;
    }

    public state(id: string): ioBroker.StateValue | undefined {
        return this.states.get(`tags.${TAG}.${id}`);
    }

    /** Check-in one second after the test clock, so it counts as later than anything before. */
    public checkIn(network: MockNetwork, wakeupReason = 0): void {
        this.offset += 1000;
        network.checkIn(TAG, this.ap2, wakeupReason, Math.floor((Date.now() + this.offset) / 1000));
    }

    /** The tag has fetched everything, at the APs and in the messages the adapter has received from them. */
    public drained(): boolean {
        const known = [...(this.registry.get(TAG)?.entries.values() ?? [])];
        const atAps = [this.ap1, this.ap2].map(ap => ap.tags.get(TAG));
        return [...known, ...atAps].every(entry => (entry?.pending ?? 0) === 0);
    }

    public count(text: string): number {
        return this.logs.filter(line => line.includes(text)).length;
    }

    /** Check-in at the connecting AP, then the clock moves past the tolerance and the minute tick runs. */
    public async checkInAndWait(network: MockNetwork, extraMs = 61_000): Promise<void> {
        this.checkIn(network);
        await delay(80);
        this.offset += extraMs;
        await this.content.tick();
        await delay(120);
    }
}

const CANARY = 'Kanarienvogel-4711';

function guestLayout(qr: Partial<NonNullable<ImageElement['qr']>> = {}, more: Layout['elements'] = []): Layout {
    return {
        schema: 1,
        size: 'tag',
        params: [
            { key: 'ssid', type: 'string', default: 'Beispiel-Gast' },
            { key: 'password', type: 'string', secret: true },
        ],
        elements: [
            { type: 'box', x: 0, y: 0, w: 384, h: 20, fill: 'black' },
            {
                id: 'wifi',
                type: 'image',
                x: 200,
                y: 30,
                w: 130,
                h: 130,
                adapter: 'openepaperlink.0',
                path: '',
                qr: { kind: 'wifi', ssid: '{{param.ssid}}', password: GIVEN_BY_PARAM, ...qr },
            },
            ...more,
        ],
    };
}

function scanCode(image: { width: number; height: number; rgb: Uint8Array }): string | undefined {
    const data = new Uint8ClampedArray(image.width * image.height * 4).fill(255);
    for (let i = 0; i < image.width * image.height; i++) {
        data.set(image.rgb.subarray(i * 3, i * 3 + 3), i * 4);
    }
    return jsQR(data, image.width, image.height)?.data;
}

describe('ContentService with QR codes', function () {
    this.timeout(60_000);
    let ap1: MockAp;
    let ap2: MockAp;
    let network: MockNetwork;
    let h: Harness;

    beforeEach(async () => {
        ({ ap1, ap2, network } = await startMockPair(20));
        h = new Harness(ap1, ap2);
        await h.start();
        h.states.set(`tags.${TAG}.content.source`, 'layout');
    });

    afterEach(async () => {
        h.stop();
        await ap1.stop();
        await ap2.stop();
    });

    const pngs = (): string[] => [...h.files.keys()].filter(name => name.endsWith('.png'));

    const expectNoTrace = (answers: unknown[] = []): void => {
        const all = [
            ...h.logs,
            JSON.stringify([...h.states]),
            JSON.stringify(answers),
            JSON.stringify([...h.areaFiles]),
            ...[...h.files].filter(([name]) => !name.endsWith('.png')).map(([, data]) => data.toString()),
        ];
        expect(all.filter(text => text.includes(CANARY))).to.deep.equal([]);
        for (const name of pngs()) {
            expect(scanCode(decodePng(h.files.get(name) as Buffer)), name).to.equal(undefined);
        }
    };

    const rawOfAp = async (): Promise<string | undefined> => {
        const read = await h.previews.read(TAG);
        return read?.ok ? scanCode(read.image) : undefined;
    };

    it('sends the password to the AP and shows it nowhere else', async () => {
        const answer = await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        expect(answer.ok, answer.error).to.equal(true);
        expect(answer.path).to.equal('image');
        await waitFor(() => h.state('preview.pixelMatch') === true);
        expect(await rawOfAp()).to.contain(CANARY);
        expect(pngs()).to.have.members([`${TAG}.png`, `${TAG}-ap.png`]);
        expect(scanCode(h.previews.lastImage(TAG)!.image)).to.equal(undefined);
        expectNoTrace([answer]);
        expect(h.count('WARN')).to.equal(0);
    });

    it('takes the password from a state', async () => {
        h.states.set('0_userdata.0.guest', CANARY);
        const text = {
            type: 'text',
            x: 5,
            y: 40,
            font: 'Signika-SB.ttf',
            size: 20,
            text: '{{state:0_userdata.0.guest}}',
        };
        const layout = guestLayout({ password: STATE_GUEST }, [text as Layout['elements'][0]]);
        const answer = await h.content.render(TAG, { layout, params: {} });
        expect(answer.warning).to.equal('qr: password used outside the code');
        await waitFor(() => h.state('preview.pixelMatch') === true);
        expect(await rawOfAp()).to.contain(CANARY);
        h.states.delete('0_userdata.0.guest');
        expectNoTrace([answer]);
        expect(h.content.knownSecrets()).to.deep.equal([CANARY]);
    });

    it('covers the old code while the AP still shows it, also after a restart', async () => {
        await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        await waitFor(() => h.state('preview.pixelMatch') === true);
        const later = new Harness(ap1, ap2);
        await later.start();
        for (const [mac, text] of h.areaFiles) {
            later.areaFiles.set(mac, text);
        }
        later.states.set(`tags.${TAG}.content.layout`, JSON.stringify(SHAPES));
        await later.previews.update(TAG);
        expect(scanCode(decodePng(later.files.get(`${TAG}-ap.png`) as Buffer))).to.equal(undefined);
        later.stop();
    });

    it('covers the code after the memory was lost', async () => {
        await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        await waitFor(() => h.state('preview.pixelMatch') === true);
        const backup = Buffer.from('{"key":"0123456789abcdef0123456789abcdef01234567","neutral":null}');
        for (const key of [h.files.get(`${TAG}.key`), backup, undefined]) {
            const later = new Harness(ap1, ap2);
            await later.start();
            if (key) {
                later.files.set(`${TAG}.key`, key);
            }
            await later.previews.update(TAG);
            expect(scanCode(decodePng(later.files.get(`${TAG}-ap.png`) as Buffer)), String(key)).to.equal(undefined);
            later.stop();
        }
    });

    it('covers the stored picture of the adapter also when something hides the corners of the code', async () => {
        const corners = [200, 270].flatMap(x => [30, 100].map(y => ({ x, y, w: 60, h: 60, fill: 'black' })));
        const layout = guestLayout(
            {},
            corners.map(corner => ({ type: 'box' as const, ...corner })),
        );
        await h.content.render(TAG, { layout, params: { password: CANARY } });
        const { rgb, width } = decodePng(h.files.get(`${TAG}.png`) as Buffer);
        const inside = (60 * width + 225) * 3;
        expect([...rgb.subarray(inside, inside + 3)]).to.deep.equal([255, 255, 255]);
    });

    it('covers a code at an unknown place next to a known one', async () => {
        const second = guestLayout();
        const code = second.elements[1] as ImageElement;
        second.elements[0] = { ...code, id: 'left', x: 10 };
        await h.content.render(TAG, { layout: second, params: { password: CANARY } });
        await waitFor(() => h.state('preview.pixelMatch') === true);
        const { areas } = JSON.parse(h.areaFiles.get(TAG)!) as { areas: unknown[] };
        expect(areas).to.have.length(2);
        for (const known of areas) {
            const later = new Harness(ap1, ap2);
            await later.start();
            later.areaFiles.set(TAG, JSON.stringify({ areas: [known], search: true }));
            await later.previews.update(TAG);
            expect(scanCode(decodePng(later.files.get(`${TAG}-ap.png`) as Buffer))).to.equal(undefined);
            later.stop();
        }
    });

    it('covers every code in the picture of the AP, but shows a link in the own one', async () => {
        const layout = guestLayout({ kind: 'text', text: 'https://example.org/guest', password: undefined });
        await h.content.render(TAG, { layout, params: {} });
        await waitFor(() => h.state('preview.pixelMatch') === true);
        expect(scanCode(decodePng(h.files.get(`${TAG}-ap.png`) as Buffer))).to.equal(undefined);
        expect(scanCode(decodePng(h.files.get(`${TAG}.png`) as Buffer))).to.equal('https://example.org/guest');
        expect(h.areaFiles.size).to.equal(0);
    });

    it('sends no Wi-Fi code when its place cannot be stored, but everything else', async () => {
        h.areaFilesFail = true;
        const answer = await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        expect(answer).to.include({ ok: false });
        expect(answer.error).to.contain('place of the Wi-Fi code');
        expect(ap1.callsTo('/imgupload')).to.have.length(0);
        expectNoTrace([answer]);
        const other = await h.content.render(TAG, { layout: SHAPES, forceImage: true });
        expect(other.ok, other.error).to.equal(true);
        expect(ap1.callsTo('/imgupload')).to.have.length(1);
    });

    it('counts as sending while the place of the code is stored', async () => {
        const write = h.privateFiles.write;
        let second: Promise<{ ok: boolean; skipped?: string }> | undefined;
        h.privateFiles.write = async (mac, text) => {
            second = h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await delay(150);
            expect(ap1.callsTo('/imgupload')).to.have.length(0);
            await write(mac, text);
        };
        const first = await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        expect(first.ok, first.error).to.equal(true);
        await second;
    });

    it('stores comparison keys that say nothing about the password', async () => {
        await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        const stored = JSON.parse(String(h.files.get(`${TAG}.key`))) as {
            key: string;
            neutral: string;
        };
        expect(stored.key).to.match(/^hmac:[0-9a-f]{64}$/);
        expect(stored.neutral).to.match(/^hmac:/);
        const again = await h.content.render(TAG, { layout: guestLayout(), params: { password: CANARY } });
        expect(again.skipped).to.equal('unchanged');
        await waitFor(() => h.state('preview.pixelMatch') === true);
        h.checkIn(network);
        await h.content.render(TAG, { layout: SHAPES, forceImage: true });
        await waitFor(() => ap1.callsTo('/imgupload').length === 2);
        await waitFor(() => /"key":"[0-9a-f]{40}"/.test(String(h.files.get(`${TAG}.key`))));
    });

    it('sends the rest and names the reason when the password is missing', async () => {
        const answer = await h.content.render(TAG, { layout: guestLayout(), params: {} });
        expect(answer.ok, answer.error).to.equal(true);
        expect(ap1.callsTo('/imgupload')).to.have.length(1);
        expect(answer.warning).to.equal('qr: password missing');
        expect(h.state('content.warning')).to.equal('qr: password missing');
        expect(h.count('WARN Tag')).to.equal(1);
        await h.content.render(TAG, { layout: guestLayout(), params: {} });
        expect(h.count('WARN Tag')).to.equal(1);
        await h.content.render(TAG, { layout: SHAPES });
        expect(h.state('content.warning')).to.equal('');
    });

    it('warns once per reason, also when the content changes in between', async () => {
        for (let turn = 0; turn < 3; turn++) {
            await h.content.render(TAG, { layout: guestLayout(), params: {} });
            await h.content.render(TAG, { layout: SHAPES });
        }
        expect(h.count('WARN Tag')).to.equal(1);
        await h.content.render(TAG, { layout: guestLayout({ ssid: '' }), params: { password: CANARY } });
        expect(h.count('WARN Tag')).to.equal(2);
    });

    it('names the reason also when a script sends to the tag for the first time', async () => {
        h.states.set(`tags.${TAG}.content.source`, 'ap');
        const answer = await h.content.render(TAG, { layout: guestLayout(), params: {} });
        expect(answer.ok, answer.error).to.equal(true);
        expect(h.state('content.warning')).to.equal('qr: password missing');
        expect(h.count('WARN Tag')).to.equal(1);
    });

    it('reports a broken layout instead of throwing', async () => {
        for (const elements of [[null], [{ type: 'group', x: 0, y: 0 }], 'x']) {
            const answer = await h.content.render(TAG, { layout: { ...SHAPES, elements }, params: {} });
            expect(answer.ok, JSON.stringify(elements)).to.equal(false);
            expect(h.state('content.lastError')).to.equal(answer.error);
        }
    });

    it('waits for the stored comparison key also when two readers come at the same time', async () => {
        await h.content.render(TAG, { layout: SHAPES, forceImage: true });
        await waitFor(() => h.state('preview.pixelMatch') === true);
        const later = new Harness(ap1, ap2);
        await later.start();
        later.states.set(`tags.${TAG}.content.source`, 'layout');
        later.files.set(`${TAG}.key`, h.files.get(`${TAG}.key`)!);
        const read = later.readFileAsync.bind(later);
        later.readFileAsync = async (adapter, name) => {
            await delay(name.endsWith('.key') ? 60 : 0);
            return read(adapter, name);
        };
        const first = later.content.lastKeyOf(TAG);
        const second = await later.content.render(TAG, { layout: SHAPES, forceImage: true });
        await first;
        expect(second.skipped).to.equal('unchanged');
        later.stop();
    });

    it('draws the preview with an example password, also when the real one comes along', async () => {
        h.states.set('0_userdata.0.guest', CANARY);
        const layout = guestLayout({ password: STATE_GUEST });
        const given: Record<string, string>[] = [{}, { '0_userdata.0.guest': CANARY }, { 'param.password': CANARY }];
        for (const values of given) {
            for (const used of [layout, guestLayout()]) {
                const result = await h.content.preview({ layout: used, mac: TAG, values });
                const raster = result.raster!;
                const text = scanCode({ width: raster.width, height: raster.height, rgb: rasterToRgb(raster) });
                expect(text).to.contain('S:Beispiel-Gast;P:Beispiel-1234567;');
                expect(JSON.stringify({ ...result, raster: undefined })).to.not.contain(CANARY);
            }
        }
    });

    it('gives nothing of the password to an AI picture', async () => {
        h.states.set('0_userdata.0.guest', CANARY);
        const picture: ImageElement = {
            id: 'ai',
            type: 'image',
            x: 0,
            y: 0,
            w: 50,
            h: 50,
            adapter: 'openepaperlink.0',
            path: '',
            ai: { source: { state: '0_userdata.0.guest' }, rules: [{ prompt: 'a {{state:0_userdata.0.guest}} b' }] },
        };
        const layout = guestLayout({ password: STATE_GUEST }, [picture]);
        const input = await h.content.aiInput({ layout, element: 'ai', mac: TAG });
        expect(JSON.stringify(input)).to.not.contain(CANARY);
    });

    it('checks codes with the real values and answers only with sizes', async () => {
        const long = guestLayout();
        const good = await h.content.checkCodes({ mac: TAG, layout: long, params: { password: CANARY } });
        expect(good).to.deep.equal([{ id: 'wifi', kind: 'wifi', size: 33, scale: 3 }]);
        const bad = await h.content.checkCodes({ mac: TAG, layout: long, params: { password: 'x'.repeat(63) } });
        expect(bad).to.deep.equal([{ id: 'wifi', kind: 'wifi', size: 41, scale: 2, reason: 'hard to read' }]);
        expect(JSON.stringify(good)).to.not.contain(CANARY);
    });

    it('knows layouts with secrets', async () => {
        expect(await h.content.hasSecrets(guestLayout())).to.equal(true);
        expect(await h.content.hasSecrets(SHAPES)).to.equal(false);
        expect(await h.content.hasSecrets('missing')).to.equal(true);
        for (const password of [12345678, ['12345678'], { value: '12345678' }, true, null]) {
            const layout = { ...guestLayout({ password: password as unknown as string }), params: [] };
            expect(await h.content.hasSecrets(layout), JSON.stringify(password)).to.equal(true);
        }
    });
});

describe('ContentService against mock APs (image way, stuck pending, re-send)', function () {
    this.timeout(60_000);
    let ap1: MockAp;
    let ap2: MockAp;
    let network: MockNetwork;
    let h: Harness;

    beforeEach(async () => {
        ({ ap1, ap2, network } = await startMockPair(20));
        h = new Harness(ap1, ap2);
        await h.start();
    });

    afterEach(async function () {
        if (process.env.DEBUG_HARNESS && this.currentTest?.state === 'failed') {
            console.log(h.logs.join('\n'));
            console.log('ap1', JSON.stringify(ap1.calls.map(c => [c.path, c.form.cmd ?? ''])));
        }
        h.stop();
        await ap1.stop();
        await ap2.stop();
    });

    describe('image way and self test', () => {
        it('sends an image with "mac" before the file and dither 0, and the AP preview matches', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            const answer = await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            expect(answer.ok, answer.error).to.equal(true);
            expect(answer.path).to.equal('image');
            expect(ap1.callsTo('/imgupload')).to.have.length(1);
            expect(ap1.callsTo('/imgupload')[0].form).to.include({ mac: TAG, dither: '0' });
            expect(ap1.callsTo('/imgupload')[0].form).to.not.have.any.keys('rotate', 'lut', 'invert', 'alias');
            expect(ap1.tags.get(TAG)?.contentMode).to.equal(24);
            await waitFor(() => h.state('preview.pixelMatch') === true);
            expect(h.state('content.path')).to.equal('image');
            expect(h.state('preview.url')).to.equal(`/files/openepaperlink.0.previews/${TAG}.png`);
            expect(h.files.has(`${TAG}.png`)).to.equal(true);
        });

        it('goes the image way by itself when a limit is exceeded', async () => {
            (h.config as unknown as Record<string, number>).maxJsonElements = 3;
            const answer = await h.content.render(TAG, { layout: SHAPES });
            expect(answer.path).to.equal('image');
            expect(ap1.callsTo('/imgupload')).to.have.length(1);
            expect(ap1.callsTo('/jsonupload')).to.have.length(0);
        });

        it('keeps the JSON way when everything is green and leaves pixelMatch empty', async () => {
            const answer = await h.content.render(TAG, { layout: SHAPES });
            expect(answer.path).to.equal('json');
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            await waitFor(() => h.state('content.state') === 'shown');
            expect(h.state('preview.pixelMatch')).to.equal(undefined);
        });

        it('reports false when the AP falls back to 1 bpp ("low on memory")', async () => {
            ap1.lowMemoryNext = true;
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.state('preview.pixelMatch') === false);
            expect(h.count('low memory')).to.be.greaterThan(0);
        });

        it('does not compare the picture of the previous transfer with an image that is still on its way', async () => {
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.state('preview.pixelMatch') === true);
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
            h.states.delete(`tags.${TAG}.preview.pixelMatch`);
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1), forceImage: true });
            expect(h.state('content.state')).to.equal('sent');
            await h.previews.update(TAG);
            expect(h.state('preview.pixelMatch')).to.equal(undefined);
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.state('preview.pixelMatch') === true);
            expect(h.count('differs from the own image')).to.equal(0);
        });

        it('does not evaluate the preview when older entries were waiting at the drawing AP', async () => {
            network.autoTransfer = false;
            network.dropNotifications = 1;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => (h.registry.get(TAG)?.entries.get('ap1')?.pending ?? 0) === 1);
            (h.content as unknown as { blocked: () => boolean }).blocked = () => false;
            network.autoTransfer = true;
            await h.content.render(TAG, { layout: variant(2), forceImage: true });
            await waitFor(() => h.count('pixel match not evaluated') === 1);
            expect(h.state('preview.pixelMatch')).to.equal(null);
        });
    });

    describe('layouts for a tag mounted turned by 90 degrees and the rotation of the AP', () => {
        const UPRIGHT: Layout = {
            schema: 1,
            size: { w: 168, h: 384 },
            elements: [
                { type: 'box', x: 0, y: 0, w: 168, h: 40, fill: 'black' },
                { type: 'box', x: 8, y: 60, w: 50, h: 30, fill: 'red' },
                { type: 'line', x1: 20, y1: 120, x2: 150, y2: 370, color: 'black', width: 3 },
            ],
        };

        const useType = (change: Partial<TagType>): TagType => {
            const type = { ...(ap1.tagTypes.get(registryType(h)) as TagType), ...change };
            ap1.tagTypes.set(registryType(h), type);
            ap2.tagTypes.set(registryType(h), type);
            h.tagType = () => Promise.resolve(type);
            return type;
        };
        const rotateAtAp = async (rotate: number, ap = 'ap1'): Promise<void> => {
            await h.clients.get(ap)!.saveCfg(TAG, { rotate });
            await waitFor(() => h.registry.get(TAG)?.entries.get(ap)?.rotate === rotate);
        };
        const shownOnPanel = (type: TagType): DecodedImage =>
            decodePreview(ap2.previews.get(TAG)!, {
                tagType: type,
                tagFirmware: Number(h.registry.get(TAG)!.measurement.ver ?? 0),
                rotate: 0,
                invert: false,
            });
        const pixels = (image: { width: number; height: number; rgb: Uint8Array }): string =>
            `${image.width}x${image.height} ${Buffer.from(image.rgb).toString('base64')}`;
        const ownPng = (name = `${TAG}.png`): { width: number; height: number; rgb: Uint8Array } => {
            const png = decodePng(h.files.get(name) as Buffer);
            return { width: png.width, height: png.height, rgb: png.rgb };
        };
        const uploads = (ap = ap1): number => ap.callsTo('/imgupload').length;
        const shown = (): Promise<void> => waitFor(() => h.state('content.state') === 'shown');

        const idle = (): Promise<void> =>
            waitFor(() => [...h.registry.get(TAG)!.entries.values()].every(entry => (entry.pending ?? 0) === 0));

        beforeEach(async () => {
            h.avoidMidnight();
            await rotateAtAp(0);
            await idle();
            h.states.set(`tags.${TAG}.content.source`, 'layout');
        });

        for (const rotatebuffer of [0, 1, 2, 3]) {
            for (const rotate of [0, 2]) {
                it(`shows the layout upright with rotatebuffer ${rotatebuffer} and rotate ${rotate}`, async () => {
                    const type = useType({ width: 384, height: 168, rotatebuffer });
                    await rotateAtAp(rotate);
                    const answer = await h.content.render(TAG, { layout: UPRIGHT });
                    expect(answer.path).to.equal('image');
                    expect(answer.level).to.equal('green');
                    await waitFor(() => h.state('preview.pixelMatch') === true);
                    const own = ownPng();
                    expect([own.width, own.height]).to.deep.equal([168, 384]);
                    const panel = shownOnPanel(type);
                    expect([panel.width, panel.height]).to.deep.equal([384, 168]);
                    const mounted = rotate === 0 ? 3 : 1;
                    expect(pixels(rotateClockwise(panel, mounted))).to.equal(pixels(own));
                    expect(pixels(rotateClockwise(panel, (mounted + 2) % 4))).to.not.equal(pixels(own));
                    expect(h.state('content.turned')).to.equal(true);
                    expect(pixels(ownPng(`${TAG}-ap.png`))).to.equal(pixels(own));
                });
            }
        }

        for (const rotate of [0, 1, 2, 3]) {
            for (const forceImage of [false, true]) {
                it(`keeps ${forceImage ? 'the image' : 'the JSON'} way of a square tag with rotate ${rotate}`, async () => {
                    const type = useType({ width: 168, height: 168 });
                    network.jsonRenderer = (json, tagType, drawing) => renderMockJson(json, tagType, drawing.files);
                    await rotateAtAp(rotate);
                    const layout: Layout = { ...UPRIGHT, size: { w: 168, h: 168 } };
                    const answer = await h.content.render(TAG, { layout, forceImage });
                    expect(answer.path).to.equal(forceImage ? 'image' : 'json');
                    await waitFor(() => h.files.has(`${TAG}-ap.png`));
                    expect(pixels(ownPng(`${TAG}-ap.png`))).to.equal(pixels(ownPng()));
                    expect(pixels(rotateClockwise(shownOnPanel(type), rotate))).to.equal(pixels(ownPng()));
                    expect(h.state('content.turned')).to.equal(false);
                });
            }
        }

        const storedKey = (): string => (JSON.parse(String(h.files.get(`${TAG}.key`))) as { key: string }).key;

        it('keeps the key 0.8.0 stored for layouts that are not turned, so an update sends nothing', async () => {
            const layout: Layout = { ...UPRIGHT, size: { w: 384, h: 168 } };
            await h.content.render(TAG, { layout, forceImage: true });
            expect(storedKey()).to.equal('31f3aeb406890e424c85a0e90cd82c500279a3c9');
            await idle();
            await h.content.render(TAG, { layout });
            await waitFor(() => storedKey() === '0c474a7332aac3bca16ba07f84d1df5307fa4fd2');
        });

        it('marks a layout in another size red and does not turn it', async () => {
            const answer = await h.content.render(TAG, { layout: { ...UPRIGHT, size: { w: 200, h: 200 } } });
            expect(storedKey()).to.equal('31f3aeb406890e424c85a0e90cd82c500279a3c9');
            expect(answer.level).to.equal('red');
            expect(answer.reasons?.join()).to.include('layout size 200x200 differs from tag 384x168');
            expect(h.state('content.turned')).to.equal(false);
        });

        it('shows the editor preview upright in the size of the layout', async () => {
            const preview = await h.content.preview({ layout: UPRIGHT, mac: TAG });
            expect([preview.width, preview.height]).to.deep.equal([168, 384]);
            expect([preview.raster?.width, preview.raster?.height]).to.deep.equal([168, 384]);
            expect(preview.result.pathReason).to.equal('turned');
            const { setup } = await h.content.previewSetup({ layout: UPRIGHT, mac: TAG });
            expect(setup).to.include({ width: 168, height: 384, turned: true });
        });

        for (const preview of [true, false]) {
            it(`sends the image once after the rotation changed (${preview ? 'old .raw kept' : 'Not found'})`, async () => {
                await h.content.render(TAG, { layout: UPRIGHT });
                await waitFor(() => h.state('preview.pixelMatch') === true);
                const before = h.state('content.sendsToday');
                h.states.delete(`tags.${TAG}.preview.pixelMatch`);
                if (!preview) {
                    ap1.previews.clear();
                    ap2.previews.clear();
                }
                await rotateAtAp(2);
                await waitFor(() => uploads() === 2);
                await waitFor(() => h.state('preview.pixelMatch') === true);
                expect(pixels(rotateClockwise(shownOnPanel(useType({})), 1))).to.equal(pixels(ownPng()));
                for (let i = 0; i < 3; i++) {
                    h.offset += 120_000;
                    h.checkIn(network);
                    await delay(40);
                    await h.content.tick();
                }
                expect(uploads()).to.equal(2);
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
                if (preview) {
                    expect(h.state('content.sendsToday')).to.equal(Number(before) + 1);
                }
            });
        }

        it('sends no "refresh" with a command after the rotation changed, the AP would show the old image', async () => {
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.state('preview.pixelMatch') === true);
            h.states.set(`tags.${TAG}.content.source`, 'ap');
            await rotateAtAp(2);
            await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
            await waitFor(() => uploads() === 2);
            await shown();
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
            expect(pixels(rotateClockwise(shownOnPanel(useType({})), 2))).to.equal(pixels(ownPng()));
        });

        it('catches up after a restart and in the polling mode, with the rotation stored in the key file', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            const stored = JSON.parse(String(h.files.get(`${TAG}.key`))) as Record<string, unknown>;
            expect(stored).to.deep.include({ rotation: { ap: 'ap1', rotate: 0 }, turned: true });
            h.files.set('turned.json', JSON.stringify({ ...UPRIGHT, id: 'turned' }));
            h.states.set(`tags.${TAG}.content.layout`, 'turned');
            h.states.set(`tags.${TAG}.content.source`, 'ap');
            await rotateAtAp(2);
            await delay(60);
            expect(uploads()).to.equal(1);
            h.content.stop();
            expect(await h.content.showsTurned(TAG)).to.equal(true);
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            await h.content.tick();
            expect(uploads()).to.equal(2);
        });

        it('does not send when the rotation of the last upload is unknown (versions up to 0.8.0)', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            const { key, neutral } = JSON.parse(String(h.files.get(`${TAG}.key`))) as Record<string, unknown>;
            h.files.set(`${TAG}.key`, JSON.stringify({ key, neutral }));
            h.content.stop();
            await rotateAtAp(2);
            await h.content.tick();
            expect(uploads()).to.equal(1);
            expect(await h.content.showsTurned(TAG)).to.equal(false);
        });

        it('leaves a content of the AP alone that was chosen together with the rotation', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1, rotate: 2 });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.rotate === 2);
            await h.content.tick();
            await delay(60);
            expect(uploads()).to.equal(1);
            expect(await h.content.showsTurned(TAG)).to.equal(false);
        });

        it('waits during the sleep time of the AP and while settings are written, without an error', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            const client = h.clients.get('ap1')!;
            const hour = new Date(Date.now() + h.offset).getHours();
            client.lastApConfig = { sleeptime1: hour, sleeptime2: (hour + 2) % 24 };
            await rotateAtAp(2);
            await h.content.tick();
            expect(uploads()).to.equal(1);
            expect(h.state('content.state')).to.equal('shown');
            client.lastApConfig = { sleeptime1: 0, sleeptime2: 0 };
            const writing = h as unknown as { isWritingTag?: () => boolean };
            writing.isWritingTag = () => true;
            await h.content.tick();
            expect(uploads()).to.equal(1);
            writing.isWritingTag = () => false;
            await h.content.tick();
            expect(uploads()).to.equal(2);
        });

        it('stops after three automatic sends a day', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            for (let i = 1; i <= 5; i++) {
                await rotateAtAp(i % 2 === 1 ? 2 : 0);
                await delay(120);
                await h.content.tick();
                await delay(60);
            }
            expect(uploads()).to.equal(4);
        });

        it('passes the rotation on to another AP only when that one does not draw the tag yet', async () => {
            await rotateAtAp(2);
            (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
            await h.content.render(TAG, { layout: UPRIGHT });
            expect(uploads(ap2)).to.equal(1);
            expect(ap2.callsTo('/imgupload')[0].form.rotate).to.equal('2');
            await waitFor(() => h.registry.get(TAG)?.drawingAp === 'ap2');
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap2')?.pending === 0);
            await h.content.render(TAG, { layout: { ...UPRIGHT, background: 'red' } });
            expect(uploads(ap2)).to.equal(2);
            expect(ap2.callsTo('/imgupload')[1].form).to.not.have.property('rotate');
            await h.content.tick();
            expect(uploads(ap1) + uploads(ap2)).to.equal(2);
        });

        describe('when another AP takes over the drawing', () => {
            const WIDE: Layout = { ...UPRIGHT, size: { w: 384, h: 168 } };
            const settingsOf = (ap: MockAp): number[] => {
                const { rotate, lut, invert } = ap.tags.get(TAG)!;
                return [rotate, lut, invert];
            };
            const posts = (ap: MockAp, from: number): string[] =>
                ap.calls
                    .slice(from)
                    .filter(call => call.method === 'POST')
                    .map(call => call.path);

            beforeEach(async () => {
                network.jsonRenderer = (json, type, drawing) => renderMockJson(json, type, drawing.files);
                await h.clients.get('ap1')!.saveCfg(TAG, { rotate: 2, lut: 1, invert: 0 });
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.lut === 1);
                await idle();
            });

            it('keeps rotation, look-up table and inversion on the JSON way', async () => {
                (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
                const from = ap2.calls.length;
                const answer = await h.content.render(TAG, { layout: WIDE });
                expect(answer.ok, answer.error).to.equal(true);
                expect(answer.path).to.equal('json');
                expect(posts(ap2, from)).to.deep.equal(['/save_cfg', '/jsonupload']);
                expect(ap2.callsTo('/save_cfg')[0].form).to.include({
                    contentmode: '12',
                    rotate: '2',
                    lut: '1',
                    invert: '0',
                });
                await shown();
                expect(settingsOf(ap2)).to.deep.equal([2, 1, 0]);
                expect(pixels(rotateClockwise(shownOnPanel(useType({})), 2))).to.equal(pixels(ownPng()));
                await h.content.render(TAG, { layout: { ...WIDE, background: 'red' } });
                expect(ap2.callsTo('/save_cfg')).to.have.length(1);
            });

            it('keeps look-up table and inversion on the image way', async () => {
                (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
                const answer = await h.content.render(TAG, { layout: WIDE, forceImage: true });
                expect(answer.path).to.equal('image');
                await shown();
                expect(settingsOf(ap2)).to.deep.equal([2, 1, 0]);
                expect(pixels(rotateClockwise(shownOnPanel(useType({})), 2))).to.equal(pixels(ownPng()));
            });

            const drawnByAp2 = async (): Promise<string> => {
                (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
                await h.content.render(TAG, { layout: WIDE });
                await waitFor(() => h.registry.get(TAG)?.drawingAp === 'ap2');
                await shown();
                await idle();
                return String(await h.content.lastSentJson(TAG));
            };

            it('draws exactly once at an AP that still had an own content mode', async () => {
                const json = await drawnByAp2();
                Object.assign(ap1.tags.get(TAG)!, { contentMode: 1, rotate: 0, lut: 0 });
                ap1.emitTag(TAG);
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.contentMode === 1);
                expect(h.registry.get(TAG)?.drawingAp).to.equal('ap2');
                const drawn: string[] = [];
                h.clients.get('ap1')!.on('log', text => drawn.push(text));
                await h.content.uploadTo(TAG, 'ap1', json);
                await waitFor(() => drawn.some(text => text.startsWith('new image')));
                expect(drawn.filter(text => text === `Updating ${TAG}`)).to.have.length(1);
                expect(settingsOf(ap1)).to.deep.equal([2, 1, 0]);
            });

            it('does not upload and leaves the drawing AP when the AP did not take the settings', async () => {
                ap2.ignoredConfigFields.add('rotate');
                (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
                const sends = Number(h.state('content.sendsToday') ?? 0);
                const answer = await h.content.render(TAG, { layout: WIDE });
                expect(answer.ok).to.equal(false);
                expect(answer.error).to.contain('did not take over');
                expect(ap2.callsTo('/jsonupload')).to.have.length(0);
                expect(ap1.tags.get(TAG)?.contentMode).to.not.equal(12);
                expect(Number(h.state('content.sendsToday') ?? 0)).to.equal(sends);
                let failed = '';
                await h.content.uploadTo(TAG, 'ap2', '[]').catch((error: Error) => (failed = error.message));
                expect(failed).to.contain('did not take over');
                expect(ap2.callsTo('/jsonupload')).to.have.length(0);
            });

            it('uploads also when the AP leaves the content runner alone until the next check-in', async () => {
                ap2.holdRemoteContent = true;
                (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
                h.delays.length = 0;
                const answer = await h.content.render(TAG, { layout: WIDE });
                expect(answer.ok, answer.error).to.equal(true);
                expect(h.delays.reduce((sum, ms) => sum + ms, 0)).to.be.within(5_000, 10_000);
                await shown();
                expect(settingsOf(ap2)).to.deep.equal([2, 1, 0]);
            });
        });

        it('notices a change of the rotation also at the AP that took over the drawing', async () => {
            (h as unknown as { contentTarget: () => string }).contentTarget = () => 'ap2';
            await h.content.render(TAG, { layout: UPRIGHT });
            await waitFor(() => h.registry.get(TAG)?.drawingAp === 'ap2');
            await shown();
            await idle();
            const key = JSON.parse(String(h.files.get(`${TAG}.key`))) as Record<string, unknown>;
            h.files.set(`${TAG}.key`, JSON.stringify({ ...key, rotation: { ap: 'ap1', rotate: 0 } }));
            h.files.set('turned.json', JSON.stringify({ ...UPRIGHT, id: 'turned' }));
            h.states.set(`tags.${TAG}.content.layout`, 'turned');
            h.content.stop();
            await rotateAtAp(2, 'ap2');
            await h.content.tick();
            expect(uploads(ap2)).to.equal(1);
            await h.content.moveRotation(TAG, 'ap2');
            expect(JSON.parse(String(h.files.get(`${TAG}.key`)))).to.deep.include({
                rotation: { ap: 'ap2', rotate: 0 },
            });
            await h.content.tick();
            expect(uploads(ap2)).to.equal(2);
            expect(uploads(ap1)).to.equal(0);
        });

        it('leaves the rotation to a newer result that waits for sending', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            const writing = h as unknown as { isWritingTag?: () => boolean };
            writing.isWritingTag = () => true;
            await rotateAtAp(2);
            await delay(60);
            const internal = h.content as unknown as { content(mac: string): { queued?: unknown } };
            internal.content(TAG).queued = {};
            writing.isWritingTag = () => false;
            await h.content.checkRotation(h.registry.get(TAG)!);
            internal.content(TAG).queued = undefined;
            expect(uploads()).to.equal(1);
            await h.content.checkRotation(h.registry.get(TAG)!);
            expect(uploads()).to.equal(2);
        });

        it('says so when it cannot send the image again after a restart', async () => {
            await h.content.render(TAG, { layout: UPRIGHT });
            await shown();
            h.content.stop();
            h.states.delete(`tags.${TAG}.content.layout`);
            await rotateAtAp(2);
            await h.content.tick();
            expect(uploads()).to.equal(1);
            expect(h.logs.filter(line => line.includes('image sent again'))).to.have.length(0);
            expect(h.logs.filter(line => line.includes('image not sent again: no layout assigned'))).to.not.have.length(
                0,
            );
        });

        it('warns once when the AP has a rotation that breaks the image', async () => {
            await rotateAtAp(1);
            await idle();
            await h.content.render(TAG, { layout: UPRIGHT });
            expect(h.logs.filter(line => line.startsWith('WARN') && line.includes('needs 0° or 180°'))).to.have.length(
                1,
            );
        });
    });

    describe('re-send of images the AP deleted', () => {
        beforeEach(() => {
            h.states.set(`tags.${TAG}.content.source`, 'layout');
        });

        it('re-sends after "refresh" ("Not found" at the drawing AP, preview off)', async () => {
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.state('preview.pixelMatch') === true);
            h.states.delete(`tags.${TAG}.preview.pixelMatch`);
            ap1.previews.clear();
            ap2.previews.clear();
            await h.clients.get('ap1')!.tagCmd(TAG, 'refresh');
            await waitFor(() => ap1.callsTo('/imgupload').length === 2);
            expect(h.count('re-sending the image')).to.equal(1);
            await waitFor(() => h.state('preview.pixelMatch') === true);
        });

        it('re-sends once after a tag restart (hash reset), not twice', async () => {
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.state('content.state') === 'shown');
            network.checkIn(TAG, ap2, 0xe0);
            await waitFor(() => ap1.callsTo('/imgupload').length === 2);
            await delay(300);
            expect(ap1.callsTo('/imgupload')).to.have.length(2);
        });

        it('stops after three re-sends a day with an error', async () => {
            h.avoidMidnight();
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.state('content.state') === 'shown');
            for (let i = 0; i < 4; i++) {
                h.offset += 120_000;
                h.checkIn(network);
                await delay(60);
                ap1.previews.clear();
                ap2.previews.clear();
                await h.clients.get('ap1')!.tagCmd(TAG, 'refresh');
                await delay(250);
            }
            expect(ap1.callsTo('/imgupload')).to.have.length(4);
            expect(h.state('content.state')).to.equal('error');
            expect(String(h.state('content.lastError'))).to.include('re-sent 3 times');
        });

        describe('unchanged image drawn by the AP after the upload answer', () => {
            beforeEach(() => {
                h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
            });

            const sendUnchangedImageWithLateDraw = async (): Promise<void> => {
                h.avoidMidnight();
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                ap1.deferRender = true;
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                expect(h.state('content.state')).to.equal('sent');
                h.offset += 15_000;
                ap1.deferRender = false;
                ap1.drawDeferred();
            };

            const afterShownGrace = async (): Promise<void> => {
                h.offset += 10 * 60_000;
                await h.content.tick();
            };

            it('makes the tag draw it again with "refresh" when the AP keeps /current/<MAC>.raw', async () => {
                await sendUnchangedImageWithLateDraw();
                await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                await waitFor(() => h.state('content.state') === 'shown');
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('shown');
                expect(h.state('content.lastError')).to.equal('');
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                expect(ap1.callsTo('/imgupload')).to.have.length(2);
                expect(network.transfers).to.have.length(2);
            });

            it('sends "refresh" right after the upload, before the AP draws, without waiting', async () => {
                h.avoidMidnight();
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                ap1.deferRender = true;
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                ap1.deferRender = false;
                ap1.drawDeferred();
                await waitFor(() => h.state('content.state') === 'shown');
                expect(h.delays).to.deep.equal([]);
                expect(h.count('kept the old image')).to.equal(0);
                expect(network.transfers).to.have.length(2);
            });

            it('sends "refresh" again when the AP drew the content before the first "refresh" took effect', async () => {
                h.avoidMidnight();
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                ap1.firmwareRunner = true;
                ap1.holdDrawTail = true;
                ap1.beforeRequest = path => {
                    if (path === '/tag_cmd') {
                        ap1.beforeRequest = undefined;
                        ap1.drawDeferred();
                    }
                };
                h.beforeDelayEnds = () => {
                    ap1.releaseDrawTail();
                    return Promise.resolve();
                };
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                await waitFor(() => ap1.callsTo('/tag_cmd').length === 2);
                expect(h.delays).to.deep.equal([5_000]);
                ap1.drawDeferred();
                await waitFor(() => network.transfers.length === 2);
                await waitFor(() => h.state('content.state') === 'shown');
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('shown');
                expect(h.state('content.lastError')).to.equal('');
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh', 'refresh']);
            });

            it('sends no "refresh" and no second upload without /current/<MAC>.raw when the AP draws at once', async () => {
                h.avoidMidnight();
                h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                ap1.previews.delete(TAG);
                ap2.previews.delete(TAG);
                ap1.firmwareRunner = true;
                ap1.beforeRequest = path => {
                    if (path === `/current/${TAG}.raw`) {
                        ap1.beforeRequest = undefined;
                        ap1.drawDeferred();
                    }
                };
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('shown');
                expect(h.state('content.lastError')).to.equal('');
                expect(h.count('the tag shows this content')).to.equal(1);
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
                expect(ap1.callsTo('/imgupload')).to.have.length(2);
                expect(network.transfers).to.have.length(1);
            });

            it('sends no second "refresh" when the AP drew the content again after the first one', async () => {
                h.avoidMidnight();
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                network.autoTransfer = false;
                ap1.firmwareRunner = true;
                ap1.beforeRequest = path => {
                    if (path === '/tag_cmd') {
                        ap1.beforeRequest = undefined;
                        ap1.drawDeferred();
                    }
                };
                h.beforeDelayEnds = async () => {
                    await delay(30);
                    ap1.drawDeferred();
                    await waitFor(() => (h.registry.get(TAG)?.entries.get('ap1')?.pending ?? 0) === 1);
                };
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                await waitFor(() => h.delays.length === 1);
                await delay(100);
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
            });

            it('reports an unchanged image without /current/<MAC>.raw as shown when the AP draws it later', async () => {
                h.avoidMidnight();
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                ap1.previews.delete(TAG);
                ap2.previews.delete(TAG);
                ap1.deferRender = true;
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                h.offset += 15_000;
                ap1.deferRender = false;
                ap1.drawDeferred();
                await waitFor(() => h.state('content.state') === 'shown');
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('shown');
                expect(h.state('content.lastError')).to.equal('');
                expect(h.count('no /current/')).to.equal(1);
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
                expect(network.transfers).to.have.length(1);
            });

            it('still reports "not shown in time" when the tag does not fetch the image after "refresh"', async () => {
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                network.autoTransfer = false;
                ap1.deferRender = true;
                await h.content.render(TAG, { layout: SHAPES, forceImage: true, force: true });
                h.offset += 15_000;
                ap1.deferRender = false;
                ap1.drawDeferred();
                await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('error');
                expect(String(h.state('content.lastError'))).to.include('not shown in time');
            });
        });

        it('does not re-send JSON contents', async () => {
            await h.content.render(TAG, { layout: SHAPES });
            await waitFor(() => h.state('content.state') === 'shown');
            await h.clients.get('ap1')!.tagCmd(TAG, 'refresh');
            await delay(300);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            expect(ap1.callsTo('/imgupload')).to.have.length(0);
        });
    });

    describe('stuck pending at the drawing AP', () => {
        it('does nothing in the normal flow, also with the pending copied to the connecting AP', async () => {
            await h.content.render(TAG, { layout: SHAPES });
            await waitFor(() => h.state('content.state') === 'shown');
            await h.checkInAndWait(network);
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
        });

        it('re-triggers an AP content (date) with clear and refresh after a check-in plus tolerance', async () => {
            network.dropNotifications = 1;
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
            await waitFor(() => (h.registry.get(TAG)?.entries.get('ap1')?.pending ?? 0) === 1);
            expect(ap2.tags.get(TAG)?.pending).to.equal(1);
            h.checkIn(network);
            await delay(80);
            h.offset += 30_000;
            await h.content.tick();
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
            h.offset += 31_000;
            await h.content.tick();
            await waitFor(() => ap1.callsTo('/tag_cmd').length === 2);
            expect(ap1.callsTo('/tag_cmd').map(c => c.form.cmd)).to.deep.equal(['clear', 'refresh']);
            await waitFor(() => h.drained());
            expect(network.transfers.length).to.be.greaterThan(0);
        });

        it('does not re-trigger before a check-in', async () => {
            network.dropNotifications = 1;
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            h.offset += 3_600_000;
            await h.content.tick();
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
        });

        it('cleans up a remainder found at start', async () => {
            network.dropNotifications = 1;
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            h.stop();
            const fresh = new Harness(ap1, ap2);
            await fresh.start();
            try {
                fresh.checkIn(network);
                await delay(80);
                await fresh.checkInAndWait(network);
                await waitFor(() => ap1.callsTo('/tag_cmd').length === 2);
            } finally {
                fresh.stop();
            }
        });

        it('sends a held back newer result with clear and upload', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            network.dropNotifications = 1;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const held = await h.content.render(TAG, { layout: variant(2) });
            expect(held.queued).to.equal(true);
            await h.checkInAndWait(network);
            await waitFor(() => ap1.callsTo('/jsonupload').length === 2);
            expect(ap1.callsTo('/tag_cmd').map(c => c.form.cmd)).to.deep.equal(['clear']);
            expect(ap1.files.get(`/current/${TAG}.json`)?.toString()).to.include('310');
            await waitFor(() => h.drained());
        });

        it('reports the content as shown when the AP keeps the old image after the re-trigger', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.state('content.state') === 'shown');
            network.dropNotifications = 1;
            await h.content.render(TAG, { layout: variant(2) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const held = await h.content.render(TAG, { layout: variant(1) });
            expect(held.queued).to.equal(true);
            const transfers = network.transfers.length;
            await h.checkInAndWait(network);
            await waitFor(() => h.count('kept the old image (same image), the tag shows this content') === 1);
            await waitFor(() => h.state('content.state') === 'shown');
            expect(ap1.callsTo('/tag_cmd').map(c => c.form.cmd)).to.deep.equal(['clear']);
            expect(network.transfers).to.have.length(transfers);
        });

        it('ignores "same image" while a re-trigger runs', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            network.dropNotifications = 1;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            expect(h.state('content.state')).to.equal('sent');
            ap1.hangPaths.add('/tag_cmd');
            h.checkIn(network);
            await delay(80);
            h.offset += 61_000;
            const ticking = h.content.tick();
            await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
            await h.content.onApLog('ap1', `Updating ${TAG}`);
            await h.content.onApLog('ap1', 'new image is the same as current image. not updating tag.');
            ap1.hangPaths.delete('/tag_cmd');
            await ticking;
            expect(h.count('kept the old image')).to.equal(0);
            expect(h.state('content.state')).to.not.equal('shown');
        });

        it('re-sends the own image with clear and the JPEG', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            network.dropNotifications = 1;
            await h.content.render(TAG, { layout: SHAPES, forceImage: true });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            await h.checkInAndWait(network);
            await waitFor(() => ap1.callsTo('/imgupload').length === 2);
            expect(ap1.callsTo('/tag_cmd').map(c => c.form.cmd)).to.deep.equal(['clear']);
        });

        it('leaves image contents of the AP alone', async () => {
            network.dropNotifications = 1;
            ap1.files.set(`/temp/${TAG}_1.jpg`, Buffer.from('x'));
            await h.clients.get('ap1')!.saveCfg(TAG, {
                contentmode: 24,
                modecfgjson: JSON.stringify({ filename: `/temp/${TAG}_1.jpg` }),
            });
            ap1.tags.get(TAG)!.pending = 1;
            ap1.emitTag(TAG);
            await delay(50);
            await h.checkInAndWait(network);
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
        });

        it('allows one re-trigger per check-in and three a day, then reports an error', async () => {
            h.avoidMidnight();
            network.dropNotifications = -1;
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            await h.checkInAndWait(network);
            await waitFor(() => ap1.callsTo('/tag_cmd').length === 2);
            h.offset += 60_000;
            await h.content.tick();
            await delay(100);
            expect(ap1.callsTo('/tag_cmd')).to.have.length(2);
            await h.checkInAndWait(network);
            await waitFor(() => ap1.callsTo('/tag_cmd').length === 4);
            await h.checkInAndWait(network);
            await waitFor(() => ap1.callsTo('/tag_cmd').length === 6);
            await h.checkInAndWait(network);
            await h.checkInAndWait(network);
            expect(ap1.callsTo('/tag_cmd')).to.have.length(6);
            expect(h.state('content.state')).to.equal('error');
            expect(String(h.state('content.lastError'))).to.include('re-triggered 3 times today');
        });

        it('does nothing when the option is off', async () => {
            (h.config as unknown as Record<string, boolean>).retriggerStuckPending = false;
            network.dropNotifications = 1;
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            await h.checkInAndWait(network);
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
        });

        it('does nothing for a tag drawn by the AP it talks to', async () => {
            const local = '0000AA0000000004';
            network.dropNotifications = 1;
            await h.clients.get('ap2')!.saveCfg(local, { contentmode: 1 });
            network.autoTransfer = false;
            await delay(100);
            network.checkIn(local, ap2);
            h.offset += 61_000;
            await h.content.tick();
            expect(ap2.callsTo('/tag_cmd')).to.have.length(0);
        });

        it('starts again after a reconnect instead of re-triggering', async () => {
            network.dropNotifications = 1;
            await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            h.checkIn(network);
            await delay(80);
            h.content.onReconnect();
            h.offset += 61_000;
            await h.content.tick();
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
        });

        it('sends nothing to a tag outside the write guard', async () => {
            h.stop();
            const guarded = new Harness(ap1, ap2, createWriteGuard({ OEPL_WRITE_ALLOWLIST: '0000AA0000000009' }));
            await guarded.start();
            try {
                network.dropNotifications = 1;
                await guarded.clients
                    .get('ap1')!
                    .saveCfg(TAG, { contentmode: 1 })
                    .catch(() => undefined);
                ap1.tags.get(TAG)!.pending = 1;
                ap1.emitTag(TAG);
                guarded.checkIn(network);
                await delay(80);
                await guarded.checkInAndWait(network);
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
                expect(guarded.count('"clear" failed')).to.equal(1);
            } finally {
                guarded.stop();
            }
        });

        describe('exceptions and limits of the rules', () => {
            async function stuckDate(): Promise<void> {
                network.dropNotifications = 1;
                await h.clients.get('ap1')!.saveCfg(TAG, { contentmode: 1 });
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            }

            it('clears only, without a new transfer, when the "xfer complete" report to the drawing AP got lost', async () => {
                network.dropTransferReports = 1;
                await h.content.render(TAG, { layout: SHAPES });
                await waitFor(() => network.transfers.length === 1);
                await delay(100);
                expect(ap1.tags.get(TAG)?.pending).to.equal(1);
                const transfers = network.transfers.length;
                h.offset += 61_000;
                await h.content.tick();
                await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                await delay(150);
                expect(ap1.callsTo('/tag_cmd').map(c => c.form.cmd)).to.deep.equal(['clear']);
                expect(network.transfers.length).to.equal(transfers);
                expect(ap1.tags.get(TAG)?.pending).to.equal(0);
                expect(h.count('report lost')).to.equal(1);
            });

            it('does not re-trigger a tag in deep sleep', async () => {
                await stuckDate();
                h.checkIn(network);
                await delay(60);
                ap2.tags.get(TAG)!.nextcheckin = 3216153600;
                ap2.emitTag(TAG);
                await delay(60);
                h.offset += 61_000;
                await h.content.tick();
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
            });

            it('does not re-trigger an offline tag', async () => {
                await stuckDate();
                h.checkIn(network);
                await delay(60);
                h.offset += 2 * 3_600_000;
                await h.content.tick();
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
            });

            it('does not re-trigger while the drawing AP is not running, sleeps or lacks space', async () => {
                await stuckDate();
                const hour = new Date(Date.now() + h.offset).getHours();
                for (const block of ['runstate', 'sleeptime', 'littlefsfree'] as const) {
                    if (block === 'runstate') {
                        ap1.send({ sys: { runstate: 1 } });
                    } else if (block === 'sleeptime') {
                        ap1.send({ sys: { runstate: 2 } });
                        ap1.apConfig.sleeptime1 = hour;
                        ap1.apConfig.sleeptime2 = (hour + 2) % 24;
                        await h.clients.get('ap1')!.refreshApConfig();
                    } else {
                        ap1.apConfig.sleeptime1 = 0;
                        ap1.apConfig.sleeptime2 = 0;
                        await h.clients.get('ap1')!.refreshApConfig();
                        ap1.send({ sys: { littlefsfree: 1000 } });
                    }
                    await delay(60);
                    await h.checkInAndWait(network);
                    expect(ap1.callsTo('/tag_cmd'), block).to.have.length(0);
                }
            });

            it('sends nothing after a failed "clear"', async () => {
                await stuckDate();
                ap1.hangPaths.add('/tag_cmd');
                await h.checkInAndWait(network);
                await waitFor(() => h.count('"clear" failed') === 1, 3000);
                expect(ap1.callsTo('/tag_cmd')).to.have.length(1);
                expect(ap1.callsTo('/jsonupload')).to.have.length(0);
            });

            it('drops a held back result when the conflict rule switches to the AP content', async () => {
                network.autoTransfer = false;
                await h.content.render(TAG, { layout: variant(1) });
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
                const held = await h.content.render(TAG, { layout: variant(2) });
                expect(held.queued).to.equal(true);
                h.content.dropQueued(TAG);
                network.autoTransfer = true;
                network.completeTransfer(ap1, TAG);
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                await h.content.tick();
                await delay(150);
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            });

            it('does not re-send an image when the content source is the AP', async () => {
                h.states.set(`tags.${TAG}.content.source`, 'layout');
                await h.content.render(TAG, { layout: SHAPES, forceImage: true });
                await waitFor(() => h.state('content.state') === 'shown');
                h.states.set(`tags.${TAG}.content.source`, 'ap');
                await h.clients.get('ap1')!.tagCmd(TAG, 'refresh');
                await delay(300);
                expect(ap1.callsTo('/imgupload')).to.have.length(1);
            });

            it('leaves pixelMatch empty for tags with G5 previews', async () => {
                const g5 = '0000AA000000000D';
                ap1.tags.get(g5)!.pending = 0;
                ap1.emitTag(g5);
                await waitFor(() => h.registry.get(g5)?.entries.get('ap1')?.pending === 0);
                await h.content.render(g5, {
                    layout: { schema: 1, elements: SHAPES.elements.slice(0, 2) },
                    forceImage: true,
                });
                await waitFor(() => h.count('pixel match not evaluated') === 1);
                expect(h.states.get(`tags.${g5}.preview.pixelMatch`)).to.equal(null);
            });

            it('refuses the image way when a font is not available as TrueType', async () => {
                const answer = await h.content.render(TAG, {
                    layout: {
                        schema: 1,
                        elements: [{ type: 'text', x: 4, y: 4, text: 'Hello', font: 'Missing.ttf', size: 20 }],
                    },
                });
                expect(answer.ok).to.equal(false);
                expect(answer.error).to.include('not available as TrueType');
                expect(ap1.callsTo('/imgupload')).to.have.length(0);
            });
        });
    });

    describe('path rule for small text and editor preview', () => {
        const SIGNIKA = fs.readFileSync(path.join(FIXTURES, 'fonts', 'signika', 'Signika-SB.ttf'));
        const small = (size: number): Layout => ({
            schema: 1,
            size: 'tag',
            elements: [
                { type: 'box', x: 0, y: 0, w: 384, h: 30, fill: 'black' },
                { type: 'text', x: 4, y: 40, text: 'Feuchte 48 %', font: 'Signika-SB.ttf', size },
            ],
        });

        beforeEach(() => {
            for (const [key, ap] of [
                ['ap1', ap1],
                ['ap2', ap2],
            ] as const) {
                ap.files.set('/fonts/Signika-SB.ttf', SIGNIKA);
                h.states.set(
                    `aps.${key}.info.fonts`,
                    JSON.stringify([{ name: 'Signika-SB.ttf', size: SIGNIKA.length }]),
                );
            }
        });

        it('sends a layout with TrueType text below 14 px as sharp image and keeps 14 px as JSON', async () => {
            const sharp = await h.content.render(TAG, { layout: small(13) });
            expect(sharp.ok, sharp.error).to.equal(true);
            expect(sharp.path).to.equal('image');
            expect(ap1.callsTo('/imgupload')).to.have.length(1);
            expect(sharp.level).to.equal('green');
            await waitFor(() => h.state('content.state') === 'shown' || h.state('content.state') === 'sent');
            const preview = await h.content.preview({ layout: small(14), mac: TAG });
            expect(preview.path).to.equal('json');
            expect(preview.result.pathReason).to.equal('json');
        });

        it('keeps the JSON way for small text when the threshold is 0', async () => {
            (h.config as unknown as Record<string, number>).sharpTextBelowPx = 0;
            const preview = await h.content.preview({ layout: small(10), mac: TAG });
            expect(preview.path).to.equal('json');
        });

        it('draws an image the VIS import copied below the own "images" folder', async () => {
            const red = new Uint8Array(40 * 20 * 3);
            for (let i = 0; i < red.length; i += 3) {
                red[i] = 255;
            }
            h.files.set('vis-main/img/red.png', encodePng({ width: 40, height: 20, rgb: red }));
            const layout: Layout = {
                schema: 1,
                size: 'tag',
                elements: [
                    {
                        type: 'image',
                        x: 0,
                        y: 0,
                        w: 40,
                        h: 20,
                        adapter: 'openepaperlink.0.images',
                        path: 'vis-main/img/red.png',
                    },
                ],
            };
            const preview = await h.content.preview({ layout, mac: TAG, forceImage: true });
            expect(h.count('not allowed')).to.equal(0);
            const rgb = rasterToRgb(preview.raster!);
            expect([rgb[0], rgb[1], rgb[2]]).to.deep.equal([255, 0, 0]);
        });

        const pictureAt = (adapter: string, path: string): Layout => ({
            schema: 1,
            size: 'tag',
            elements: [{ type: 'image', x: 0, y: 0, w: 40, h: 20, adapter, path }],
        });

        it('skips an image element without a path and does not warn', async () => {
            for (const path of ['', '   ']) {
                const preview = await h.content.preview({
                    layout: pictureAt('0_userdata.0', path),
                    mac: TAG,
                    forceImage: true,
                });
                expect(preview.raster).to.not.equal(undefined);
            }
            expect(h.count('not allowed')).to.equal(0);
        });

        it('warns for an image path that is not allowed', async () => {
            const rejected = [
                pictureAt('admin.0', 'img/red.png'),
                pictureAt('0_userdata.0', 'img/red.txt'),
                pictureAt('0_userdata.0', '../red.png'),
            ];
            for (const layout of rejected) {
                await h.content.preview({ layout, mac: TAG, forceImage: true });
            }
            expect(h.logs.filter(line => line.startsWith('WARN ') && line.includes('not allowed'))).to.have.length(3);
        });

        it('renders the editor preview from the same fonts and values as a send', async () => {
            const layout: Layout = {
                schema: 1,
                size: 'tag',
                elements: [
                    {
                        type: 'value',
                        x: 10,
                        y: 40,
                        font: 'Signika-SB.ttf',
                        size: 30,
                        source: { state: 'test.0.level' },
                        format: { decimals: 1, unit: ' m' },
                    },
                ],
            };
            h.states.set('test.0.level', 3.9);
            const sent = await h.content.render(TAG, { layout, forceImage: true });
            expect(sent.path).to.equal('image');
            h.states.set('test.0.level', 1);
            const preview = await h.content.preview({
                layout,
                mac: TAG,
                values: { 'test.0.level': 3.9 },
                forceImage: true,
            });
            expect(preview.fonts).to.deep.equal({ 'Signika-SB.ttf': 'ap:ap1' });
            const own = h.files.get(`${TAG}.png`) as Buffer;
            expect(Buffer.from(rasterToRgb(preview.raster!)).equals(Buffer.from(decodePng(own).rgb))).to.equal(true);
        });

        it('renders the same raster in the editor bundle (browser build) as in the adapter, JSON and sharp image', async () => {
            const bundle = await build({
                entryPoints: [path.join(__dirname, '../../../src-admin/components/editor/preview.ts')],
                bundle: true,
                platform: 'browser',
                format: 'cjs',
                write: false,
                logLevel: 'silent',
            });
            const loaded = { exports: {} as Record<string, unknown> };
            const noNode = (name: string): never => {
                throw new Error(`browser bundle requires ${name}`);
            };
            new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(loaded, loaded.exports, noNode);
            const editor = loaded.exports as unknown as typeof EditorPreview;
            const fixture = JSON.parse(
                fs.readFileSync(path.join(FIXTURES, 'render', 'probe-like-384x168.json'), 'utf8'),
            ) as Layout;
            for (const [size, expectedPath] of [
                [22, 'json'],
                [12, 'image'],
            ] as const) {
                const layout: Layout = {
                    ...fixture,
                    elements: [
                        ...fixture.elements,
                        { type: 'text', x: 200, y: 110, text: 'Stand 48 %', font: 'Signika-SB.ttf', size },
                    ],
                };
                const values = { 'test.0.level': 3.904, 'test.0.rising': true };
                const adapter = await h.content.preview({ layout, mac: TAG, values });
                expect(adapter.path).to.equal(expectedPath);
                const setup = await h.content.previewSetup({ layout, mac: TAG });
                const images: Record<string, { width: number; height: number; rgb: string }> = {};
                const fonts = await new editor.FontCache(async (name, source) => {
                    expect(source).to.equal(setup.fontSources[name]);
                    return (await h.content.fontFile(name, 'ap1'))?.data;
                }).fontsFor(setup.fontSources);
                const own = editor.renderEditorPreview(
                    layout,
                    { ok: true, setup: setup.setup, fontSources: setup.fontSources, images },
                    fonts,
                    Object.fromEntries(Object.entries(values).map(([key, val]) => [key, { val }])),
                );
                expect(own.compile.path).to.equal(expectedPath);
                expect(own.compile.json).to.equal(adapter.result.json);
                expect(Buffer.from(own.raster.indices).equals(Buffer.from(adapter.raster!.indices))).to.equal(true);
            }
        });

        it('uses the shipped font for the image way when no AP has it', async () => {
            const layout: Layout = {
                schema: 1,
                size: 'tag',
                elements: [{ type: 'text', x: 4, y: 40, text: 'Barlow', font: 'Barlow-SemiBold.ttf', size: 20 }],
            };
            const preview = await h.content.preview({ layout, mac: TAG });
            expect(preview.path).to.equal('image');
            expect(preview.result.pathReason).to.equal('red');
            expect(preview.fonts).to.deep.equal({ 'Barlow-SemiBold.ttf': 'shipped' });
            expect(preview.missingFonts).to.deep.equal([]);
            expect(preview.raster!.textMask.some(v => v === 1)).to.equal(true);
        });

        it('sends a symbol of the third symbol font as image until the APs have it, then as JSON', async () => {
            const font = 'oepl-mdi-3.ttf';
            const code = (await loadSymbolCatalog())[font].cat;
            const layout: Layout = {
                schema: 1,
                size: 'tag',
                elements: [{ type: 'symbol', x: 4, y: 4, font, symbol: 'cat', code, size: 48 }],
            };
            const before = await h.content.preview({ layout, mac: TAG });
            expect(before.path).to.equal('image');
            expect(before.fonts).to.deep.equal({ [font]: 'shipped' });
            const data = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'fonts', 'mdi', font));
            for (const [key, ap] of [
                ['ap1', ap1],
                ['ap2', ap2],
            ] as const) {
                ap.files.set(`/fonts/${font}`, data);
                h.states.set(`aps.${key}.info.fonts`, JSON.stringify([{ name: font, size: data.length }]));
                h.content.clearFonts(key);
            }
            const after = await h.content.preview({ layout, mac: TAG });
            expect(after.path).to.equal('json');
            expect(after.result.json).to.contain(String.fromCodePoint(code));
            expect(after.raster!.indices.some(index => index !== after.raster!.indices[0])).to.equal(true);
        });

        it('takes a new symbol as parameter in the third symbol font and refuses it in the first one', async () => {
            const layout = (font: string): Layout => ({
                schema: 1,
                size: 'tag',
                params: [{ key: 'icon', type: 'symbol', default: 'home' }],
                elements: [{ type: 'symbol', x: 4, y: 4, font, symbol: '{{param.icon}}', code: 0xe000, size: 48 }],
            });
            const symbols = await loadSymbolCatalog();
            const [element] = resolveTemplate(layout('oepl-mdi-3.ttf'), { icon: 'cat' }, symbols).elements;
            expect(element).to.include({ symbol: 'cat', code: symbols['oepl-mdi-3.ttf'].cat });
            expect(() => resolveTemplate(layout('oepl-mdi.ttf'), { icon: 'cat' }, symbols)).to.throw(/icon/);
        });
    });

    describe('text engine and VLW fonts of the drawing AP', () => {
        const SIGNIKA = fs.readFileSync(path.join(FIXTURES, 'fonts', 'signika', 'Signika-SB.ttf'));
        const PROBE = fs.readFileSync(path.join(FIXTURES, 'fonts', 'barlow-pixel-probe', 'BarlowPx-SB-16.vlw.gz'));
        const spaced: Layout = {
            schema: 1,
            size: 'tag',
            elements: [{ type: 'text', x: 4, y: 40, text: 'a b c d e f', font: 'Signika-SB.ttf', size: 24 }],
        };

        beforeEach(() => {
            for (const [key, ap] of [
                ['ap1', ap1],
                ['ap2', ap2],
            ] as const) {
                ap.files.set('/fonts/Signika-SB.ttf', SIGNIKA);
                ap.files.set('/fonts/BarlowPx-SB-16.vlw.gz', PROBE);
                h.states.set(
                    `aps.${key}.info.fonts`,
                    JSON.stringify([
                        { name: 'Signika-SB.ttf', size: SIGNIKA.length },
                        { name: 'BarlowPx-SB-16.vlw.gz', size: PROBE.length },
                    ]),
                );
            }
        });

        afterEach(() => {
            for (const key of Object.keys(h.engines)) {
                delete h.engines[key];
            }
        });

        it('renders the JSON way with the engine of the drawing AP and notes a guess', async () => {
            const classic = await h.content.preview({ layout: spaced, mac: TAG });
            h.engines.ap1 = { engine: 'tinyttf' };
            h.engines.ap2 = { engine: 'tinyttf' };
            const tinyttf = await h.content.preview({ layout: spaced, mac: TAG });
            expect(tinyttf.path).to.equal('json');
            expect(tinyttf.result.json).to.equal(classic.result.json);
            expect(Buffer.from(tinyttf.raster!.indices).equals(Buffer.from(classic.raster!.indices))).to.equal(false);
            expect(tinyttf.result.notes).to.equal(undefined);
            h.engines.ap1 = { engine: 'tinyttf', note: 'firmware of AP ap1 unknown, text set as from firmware 2.95' };
            h.engines.ap2 = { engine: 'classic' };
            const mixed = await h.content.preview({ layout: spaced, mac: TAG });
            expect(mixed.result.notes).to.have.length(2);
            expect(mixed.result.notes![1]).to.contain('set text differently');
        });

        it('reads a VLW font as .vlw.gz from the drawing AP and previews it', async () => {
            const layout: Layout = {
                schema: 1,
                size: 'tag',
                elements: [{ type: 'text', x: 4, y: 40, text: 'Hamburg 0123', font: 'BarlowPx-SB-16.vlw', size: 16 }],
            };
            const preview = await h.content.preview({ layout, mac: TAG });
            expect(preview.path).to.equal('json');
            expect(preview.result.level).to.equal('green');
            expect(preview.raster!.indices.some(v => v !== 0)).to.equal(true);
            expect(ap1.callsTo('/fonts/BarlowPx-SB-16.vlw.gz').length).to.be.at.most(1);
            const missing = await h.content.preview({
                layout: {
                    ...layout,
                    elements: [{ ...layout.elements[0], text: 'Hamburg ✓' } as Layout['elements'][0]],
                },
                mac: TAG,
            });
            expect(missing.result.level).to.equal('yellow');
            expect(missing.result.reports[0].reasons[0]).to.contain('has no glyph for ✓');
        });
    });

    describe('pixel fonts on the JSON way (VLW files on the APs)', () => {
        const pixelLayout: Layout = {
            schema: 1,
            size: 'tag',
            elements: [
                { type: 'text', x: 2, y: 10, text: 'Grüße 21,5 °C', font: 'BarlowPixel-SemiBold', size: 16 },
                {
                    type: 'text',
                    x: 192,
                    y: 60,
                    text: 'µg 48 % ÄÖ',
                    font: 'BarlowPixel-Regular',
                    size: 24,
                    align: 'center',
                },
                {
                    type: 'text',
                    x: 382,
                    y: 120,
                    text: 'Wärme 100 %',
                    font: 'BarlowPixel-SemiBold',
                    size: 16,
                    align: 'right',
                },
            ],
        };
        const FILES = ['BarlowPx1-SB-16.vlw.gz', 'BarlowPx1-R-24.vlw.gz'];

        const place = async (
            ap: MockAp,
            key: string,
            files: string[],
            data?: (name: string) => Buffer,
        ): Promise<void> => {
            for (const name of files) {
                const source = (await h.pixelVlw!.source(name))!;
                ap.files.set(`/fonts/${name}`, data ? data(name) : source.data);
            }
            h.states.set(
                `aps.${key}.info.fonts`,
                JSON.stringify(
                    [...ap.files.entries()]
                        .filter(([file]) => file.startsWith('/fonts/'))
                        .map(([file, content]) => ({ name: file.slice(7), size: content.length })),
                ),
            );
        };

        const differenceOf = (a: Uint8Array, b: Uint8Array): number =>
            a.reduce((sum, v, i) => sum + (v !== b[i] ? 1 : 0), 0);

        beforeEach(async () => {
            h.pixelVlw = new PixelVlwFiles();
            h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
            network.jsonRenderer = (json, type, drawing) => renderMockJson(json, type, drawing.files);
            await place(ap1, 'ap1', FILES);
            await place(ap2, 'ap2', FILES);
        });

        afterEach(() => {
            h.pixelVlw = undefined;
            h.firmwareVersions = undefined;
            network.jsonRenderer = undefined;
        });

        it('sends the layout as JSON with the VLW names and the mock AP draws it like the image way', async () => {
            const answer = await h.content.render(TAG, { layout: pixelLayout });
            expect(answer.ok, answer.error).to.equal(true);
            expect(answer.path).to.equal('json');
            const upload = ap1.callsTo('/jsonupload')[0] ?? ap2.callsTo('/jsonupload')[0];
            const json = upload.form.json;
            expect(json).to.contain('"BarlowPx1-SB-16"');
            expect(json).to.contain('"BarlowPx1-R-24"');
            expect(ap1.callsTo('/check_file').length + ap2.callsTo('/check_file').length).to.be.at.least(4);
            const type = await h.tagType(registryType(h));
            const log = { unloaded: [] as string[], fontBytes: 0 };
            const drawn = renderMockJson(json, type, ap1.files, log)!;
            expect(log.unloaded).to.deep.equal([]);
            const preview = await h.content.preview({ layout: pixelLayout, mac: TAG });
            expect(preview.path).to.equal('json');
            expect(differenceOf(drawn, preview.raster!.indices)).to.equal(0);
            h.pixelVlw = undefined;
            const image = await h.content.preview({ layout: pixelLayout, mac: TAG });
            expect(image.path).to.equal('image');
            expect(differenceOf(drawn, image.raster!.indices)).to.equal(0);
        });

        it('goes the image way when a file is missing on one AP and names it per AP for the editor', async () => {
            ap2.files.delete('/fonts/BarlowPx1-R-24.vlw.gz');
            await place(ap2, 'ap2', []);
            const setup = await h.content.previewSetup({ layout: pixelLayout, mac: TAG });
            expect(setup.setup.pixelJson?.available).to.deep.equal(['BarlowPx1-SB-16']);
            expect(setup.setup.pixelJson?.missing).to.deep.equal({ 'BarlowPx1-R-24.vlw.gz': ['ap2'] });
            const answer = await h.content.render(TAG, { layout: pixelLayout });
            expect(answer.path).to.equal('image');
            expect(answer.level).to.equal('green');
            expect((answer.reports ?? []).flatMap(report => report.reasons).join('|')).to.contain(
                'BarlowPx1-R-24.vlw.gz missing on AP ap2',
            );
        });

        it('takes a file with the same unpacked content and refuses one with other content', async () => {
            const { gzipSync } = await import('node:zlib');
            const sb16 = (await h.pixelVlw!.source('BarlowPx1-SB-16.vlw.gz'))!;
            ap1.files.set('/fonts/BarlowPx1-SB-16.vlw.gz', gzipSync(sb16.raw, { level: 1 }));
            const same = await h.content.render(TAG, { layout: pixelLayout });
            expect(same.path).to.equal('json');
            const reads = ap1.callsTo('/edit?download').length;
            expect(reads).to.equal(1);
            await h.content.render(TAG, { layout: { ...pixelLayout, elements: [...pixelLayout.elements].reverse() } });
            expect(ap1.callsTo('/edit?download').length).to.equal(reads);
            const other = Buffer.from(sb16.raw);
            other[other.length - 1] ^= 0xff;
            ap1.files.set('/fonts/BarlowPx1-SB-16.vlw.gz', gzipSync(other));
            const differs = await h.content.render(TAG, { layout: pixelLayout });
            expect(differs.path).to.equal('image');
            expect((differs.reports ?? []).flatMap(report => report.reasons).join('|')).to.contain(
                'BarlowPx1-SB-16.vlw.gz differs on AP ap1',
            );
        });

        it('goes the image way for an old or unknown firmware and for a .vlw beside the file', async () => {
            h.firmwareVersions = { ap1: '3.01', ap2: '2.92' };
            const old = await h.content.render(TAG, { layout: pixelLayout });
            expect(old.path).to.equal('image');
            expect((old.reports ?? []).flatMap(report => report.reasons).join('|')).to.contain(
                'firmware of AP ap2 unknown or below 3.01',
            );
            h.firmwareVersions = { ap1: '3.01', ap2: undefined };
            expect((await h.content.preview({ layout: pixelLayout, mac: TAG })).path).to.equal('image');
            h.firmwareVersions = { ap1: '3.02', ap2: '3.01' };
            expect((await h.content.preview({ layout: pixelLayout, mac: TAG })).path).to.equal('json');
            ap2.files.set('/fonts/BarlowPx1-SB-16.vlw', Buffer.from('x'));
            await place(ap2, 'ap2', []);
            const beside = await h.content.render(TAG, { layout: pixelLayout });
            expect(beside.path).to.equal('image');
            expect((beside.reports ?? []).flatMap(report => report.reasons).join('|')).to.contain(
                'BarlowPx1-SB-16.vlw lies beside',
            );
        });
    });

    describe('AI pictures', () => {
        const ai = {
            calls: [] as { mayGenerate?: boolean; writeFile?: boolean; hasStates: boolean; palette: string[] }[],
            scopes: [] as (string | undefined)[],
            elements: [] as string[],
            imageFor(input: {
                element: { id?: string };
                palette: Record<string, unknown>;
                states?: Record<string, unknown>;
                mayGenerate?: boolean;
                writeFile?: boolean;
                scope?: string;
            }): Promise<{ image?: { width: number; height: number; rgb: Uint8Array } }> {
                this.calls.push({
                    mayGenerate: input.mayGenerate,
                    writeFile: input.writeFile,
                    hasStates: input.states !== undefined,
                    palette: Object.keys(input.palette),
                });
                this.scopes.push(input.scope);
                this.elements.push(String(input.element.id));
                return Promise.resolve({ image: { width: 384, height: 40, rgb: new Uint8Array(384 * 40 * 3) } });
            },
        };
        const layout = (n: number): Layout => ({
            schema: 1,
            id: 'weather',
            size: 'tag',
            elements: [
                {
                    type: 'image',
                    id: 'picture',
                    x: 0,
                    y: 0,
                    w: 384,
                    h: 40,
                    adapter: '0_userdata.0',
                    path: 'elsewhere.png',
                    ai: { source: { state: 'test.0.weather' }, rules: [{ prompt: 'A cat.' }] },
                },
                { type: 'box', x: 300 + n * 5, y: 130, w: 4, h: 4, fill: 'black' },
            ],
        });
        let service: ContentService;

        beforeEach(() => {
            ai.calls = [];
            ai.scopes = [];
            ai.elements = [];
            service = new ContentService(h, { now: () => Date.now() + h.offset, ai });
            h.states.set('test.0.weather', 'Sonnig');
            h.states.set(`tags.${TAG}.content.source`, 'layout');
        });

        it('lets a command and a trigger that may send ask for a picture, the time-neutral render never', async () => {
            const sent = await service.render(TAG, { layout: layout(1) });
            expect(sent.ok, sent.error).to.equal(true);
            expect(sent.path).to.equal('image');
            expect(ai.calls[0]).to.deep.equal({
                mayGenerate: true,
                writeFile: true,
                hasStates: true,
                palette: ['white', 'black', 'red'],
            });
            expect(h.count('not allowed')).to.equal(0);
        });

        it('does not let a trigger ask for a picture at the daily limit of the tag', async () => {
            h.avoidMidnight();
            h.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'change', maxPerDay: 1 }));
            expect((await service.render(TAG, { layout: layout(1), origin: 'trigger' })).ok).to.equal(true);
            await waitFor(() => h.state('content.state') === 'shown' || h.state('content.state') === 'sent');
            await waitFor(() => h.drained());
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
            ai.calls = [];
            const over = await service.render(TAG, { layout: layout(2), origin: 'trigger' });
            expect(over.skipped).to.equal('dailyLimit');
            expect(ai.calls.map(call => call.mayGenerate)).to.deep.equal([false]);
        });

        it('does not let a trigger ask when the content source is the AP', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'ap');
            await service.render(TAG, { layout: layout(1), origin: 'trigger' });
            expect(ai.calls.map(call => call.mayGenerate)).to.deep.equal([false]);
        });

        it('shows only the stored picture in the editor preview, without states and without writing', async () => {
            await service.preview({ layout: layout(1), mac: TAG, forceImage: true });
            await service.previewSetup({ layout: layout(1), mac: TAG });
            expect(ai.calls.map(call => [call.mayGenerate, call.writeFile, call.hasStates])).to.deep.equal([
                [false, false, false],
                [false, false, false],
            ]);
        });

        it('names the tag for every picture, so each tag keeps its own shown picture', async () => {
            await service.render(TAG, { layout: layout(1) });
            await service.preview({ layout: layout(2), mac: TAG, forceImage: true });
            await service.previewSetup({ layout: layout(3), mac: TAG });
            expect(ai.scopes).to.deep.equal([TAG, TAG, TAG]);
        });

        it('never lets a hidden AI picture ask, neither by its own condition nor by its group', async () => {
            const base = layout(1).elements[0] as ImageElement;
            const night: Condition = { source: { state: 'test.0.weather' }, op: '==', value: 'Nacht' };
            const hidden: Layout = {
                ...layout(1),
                params: [{ key: 'night', type: 'string', default: 'no' }],
                elements: [
                    { ...base, visibleIf: night },
                    {
                        type: 'group',
                        id: 'g',
                        x: 0,
                        y: 0,
                        visibleIf: { source: { param: 'night' }, op: '==', value: 'yes' },
                        elements: [{ ...base, id: 'moon', path: 'moon.png' }],
                    },
                    { ...base, id: 'sun', path: 'sun.png' },
                ],
            };
            await service.render(TAG, { layout: hidden });
            const asked = ai.elements.filter((_id, index) => ai.calls[index].mayGenerate);
            expect(asked).to.deep.equal(['sun']);
        });

        it('sends the picture of the editor button to a tag with the same values, without a second request', async () => {
            const files = new Map<string, Buffer | string>();
            let requests = 0;
            const real = new AiService(
                {
                    namespace: 'openepaperlink.0',
                    config: { aiGeminiKey: ['AI', 'za', 'k'.repeat(35)].join('') },
                    log: { warn: () => undefined, info: () => undefined, debug: () => undefined },
                    getStateAsync: id => h.getStateAsync(id),
                    setState: (id, value) => h.setState(id, value),
                    readFileAsync: (adapter, file) => {
                        const data = files.get(`${adapter}/${file}`);
                        return data === undefined
                            ? Promise.reject(new Error('not found'))
                            : Promise.resolve({ file: data });
                    },
                    writeFileAsync: (adapter, file, data) => {
                        files.set(`${adapter}/${file}`, data);
                        return Promise.resolve();
                    },
                    delFileAsync: (adapter, file) => {
                        files.delete(`${adapter}/${file}`);
                        return Promise.resolve();
                    },
                },
                {
                    generate: () => {
                        requests++;
                        return Promise.resolve({
                            image: { width: 64, height: 8, rgb: new Uint8Array(64 * 8 * 3).fill(requests * 40) },
                        });
                    },
                },
            );
            await real.start();
            service = new ContentService(h, { now: () => Date.now() + h.offset, ai: real });
            const api = new AiApi({ ai: real, aiInput: input => service.aiInput(input) });
            const made = await api.handle('aiGenerate', { layout: layout(1), element: 'picture' });
            expect(made?.ok, String(made?.error)).to.equal(true);
            const sent = await service.render(TAG, { layout: layout(1) });
            expect(sent.ok, sent.error).to.equal(true);
            expect(requests).to.equal(1);
        });

        it('gives element, palette and states of an AI picture of a draft', async () => {
            const input = await service.aiInput({
                layout: layout(1),
                element: 'picture',
                mac: TAG,
                values: { 'test.0.weather': 'Regen' },
            });
            expect(input.element.path).to.equal('ai/weather-picture.png');
            expect(input.element.adapter).to.equal('openepaperlink.0');
            expect(input.states['test.0.weather']?.val).to.equal('Regen');
            expect(Object.keys(input.palette)).to.deep.equal(['white', 'black', 'red']);
            let failed = '';
            await service
                .aiInput({ layout: layout(1), element: 'nope' })
                .catch((error: Error) => (failed = error.message));
            expect(failed).to.contain('no AI picture element');
        });
    });

    describe('renders after a button press (origin "press")', () => {
        const limit = (value: number): void => {
            (h.config as unknown as Record<string, number>).maxSendsPerDay = value;
        };
        const press = (n: number): ReturnType<ContentService['render']> =>
            h.content.render(TAG, { layout: variant(n), origin: 'press' });
        const settled = async (): Promise<void> => {
            await waitFor(() => h.state('content.state') === 'shown');
            await waitFor(() => h.drained());
        };
        const sends = (): number => ap1.callsTo('/jsonupload').length;

        beforeEach(() => {
            h.avoidMidnight();
            h.states.set(`tags.${TAG}.content.source`, 'layout');
        });

        it('counts below the daily limit like any send, but neither as automatic nor above the limit', async () => {
            expect((await press(1)).skipped).to.equal(undefined);
            await settled();
            expect((await press(1)).skipped).to.equal('unchanged');
            expect(sends()).to.equal(1);
            expect(h.state('content.sendsToday')).to.equal(1);
            expect(h.state('content.sendsTodayAuto')).to.equal(0);
            expect(h.state('content.sendsTodayPress')).to.equal(undefined);
            expect(h.sentNotes).to.equal(1);
        });

        it('sends above the daily limit up to the own limit, then holds the image back until tomorrow', async () => {
            limit(1);
            h.pressLimit = 2;
            for (const n of [1, 2, 3]) {
                expect((await press(n)).skipped, String(n)).to.equal(undefined);
                await settled();
            }
            expect(h.state('content.sendsTodayPress')).to.equal(2);
            expect(h.state('content.sendsToday')).to.equal(3);
            expect((await press(4)).skipped).to.equal('pressLimit');
            expect((await press(5)).skipped).to.equal('pressLimit');
            expect(sends()).to.equal(3);
            const now = new Date(Date.now() + h.offset);
            const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
            expect(h.held.map(({ at, quiet }) => ({ at, quiet }))).to.deep.equal([
                { at: tomorrow, quiet: true },
                { at: tomorrow, quiet: true },
            ]);
            expect(
                h.logs.filter(line => line.startsWith('INFO') && line.includes('after a button press above')),
            ).to.have.length(1);
            expect(h.state('content.state')).to.equal('shown');
            expect((await h.content.render(TAG, { layout: variant(6), origin: 'trigger' })).skipped).to.equal(
                'dailyLimit',
            );
            expect((await h.content.render(TAG, { layout: variant(6) })).skipped).to.equal(undefined);
            expect(h.state('content.sendsTodayPress')).to.equal(2);
        });

        it('returns to the plan page above the limit of images after a press, without counting there (pages)', async () => {
            limit(1);
            h.pressLimit = 1;
            for (const n of [1, 2]) {
                expect((await press(n)).skipped, String(n)).to.equal(undefined);
                await settled();
            }
            expect((await press(3)).skipped).to.equal('pressLimit');
            h.held.length = 0;
            const home = await h.content.render(TAG, { layout: variant(4), origin: 'press' }, { home: true, page: 1 });
            expect(home.skipped).to.equal(undefined);
            await settled();
            expect(h.state('content.sendsTodayPress')).to.equal(1);
            expect(h.state('content.sendsToday')).to.equal(3);
            expect(h.held).to.deep.equal([]);
            expect(h.shownPages.map(entry => entry.page)).to.deep.equal([1]);
            expect(h.shownPages[0].key).to.be.a('string');
            const again = await h.content.render(TAG, { layout: variant(4), origin: 'trigger' }, { page: 1 });
            expect(again.skipped).to.equal('unchanged');
            expect(h.shownPages.map(entry => entry.page)).to.deep.equal([1, 1]);
            expect(
                (await h.content.render(TAG, { layout: variant(5), origin: 'press', home: true, page: 3 })).skipped,
                'page and home of a message are not taken over',
            ).to.equal('pressLimit');
            expect(h.shownPages.map(entry => entry.page)).to.deep.equal([1, 1]);
            expect((await h.content.render(TAG, { layout: variant(5), home: true })).skipped).to.equal(undefined);
            expect(h.state('content.sendsTodayPress')).to.equal(1);
        });

        it('starts a new day with the first press after midnight, before the minute tick', async () => {
            limit(1);
            h.pressLimit = 1;
            for (const n of [1, 2]) {
                await press(n);
                await settled();
            }
            expect((await press(3)).skipped).to.equal('pressLimit');
            h.offset += 24 * 60 * 60_000;
            expect((await press(3)).skipped).to.equal(undefined);
            expect(h.state('content.sendsToday')).to.equal(1);
            expect(h.state('content.sendsTodayPress')).to.equal(0);
        });

        it('knows the counter again after a restart on the same day', async () => {
            limit(1);
            h.pressLimit = 3;
            h.states.set(`tags.${TAG}.content.sendsToday`, 4);
            h.states.set(`tags.${TAG}.content.sendsTodayPress`, 3);
            expect((await press(1)).skipped).to.equal('pressLimit');
            expect(sends()).to.equal(0);
        });

        it('holds the image back during the sleep time of the AP and leaves the source AP alone', async () => {
            const hour = new Date(Date.now() + h.offset).getHours();
            const config = h.clients.get('ap1')!.lastApConfig as unknown as Record<string, unknown>;
            Object.assign(config, { sleeptime1: hour, sleeptime2: (hour + 2) % 24 });
            const answer = await press(1);
            expect(answer.skipped).to.equal('apSleep');
            expect(h.held).to.have.length(1);
            expect(h.held[0]).to.include({ at: answer.until, quiet: false });
            Object.assign(config, { sleeptime1: 0, sleeptime2: 0 });
            h.states.set(`tags.${TAG}.content.source`, 'ap');
            expect((await press(2)).skipped).to.equal('sourceAp');
            expect(sends()).to.equal(0);
        });

        it('waits for an open transfer; a later trigger result keeps the rank of the press', async () => {
            limit(1);
            network.autoTransfer = false;
            await press(1);
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            expect((await press(2)).queued).to.equal(true);
            expect((await h.content.render(TAG, { layout: variant(3), origin: 'trigger' })).queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.state('content.sendsToday') === 2);
            expect(sends()).to.equal(2);
            expect(h.state('content.sendsTodayPress')).to.equal(1);
        });

        it('goes back to "shown" when a second press undoes the first while an LED command is open', async () => {
            await press(1);
            await settled();
            expect(h.state('content.state')).to.equal('shown');
            const led: { hold: 'wait' | undefined } = { hold: 'wait' };
            Object.assign(h, { ledHold: () => led.hold });
            expect((await press(2)).queued).to.equal(true);
            expect(h.content.isTransferOpen(TAG)).to.equal(true);
            expect((await press(1)).skipped).to.equal('unchanged');
            expect(h.state('content.state')).to.equal('shown');
            expect(h.content.isTransferOpen(TAG)).to.equal(false);
            expect((await press(2)).queued).to.equal(true);
            led.hold = undefined;
            const handedOut = h.content.afterLed(TAG);
            expect(h.content.isTransferOpen(TAG)).to.equal(true);
            await handedOut;
            expect(sends()).to.equal(2);
        });

        it('drops a waiting older result when a press leads back to the content on its way', async () => {
            network.autoTransfer = false;
            await press(1);
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            expect((await press(2)).queued).to.equal(true);
            expect((await press(1)).skipped).to.equal('unchanged');
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await settled();
            await h.content.tick();
            expect(sends()).to.equal(1);
        });
    });

    describe('notices (hold, end by a command, re-send, return)', () => {
        let clock: ManualClock;
        let returns: number;
        const imageSends = (): number => ap1.callsTo('/imgupload').length;

        beforeEach(() => {
            h.avoidMidnight();
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(variant(1)));
            clock = new ManualClock(Date.now() + h.offset);
            returns = 0;
            h.notices = new NoticeService(
                {
                    log: h.log,
                    getState: id => h.getStateAsync(id),
                    setState: (id, value) => Promise.resolve(h.setState(id, value)),
                    readMemory: mac => Promise.resolve(h.files.get(`${mac}.notice`) as string | undefined),
                    writeMemory: (mac, text) => h.writeFileAsync('', `${mac}.notice`, text),
                    deleteMemory: mac => Promise.resolve(void h.files.delete(`${mac}.notice`)),
                    tagsWithNotice: () => Promise.resolve([]),
                    tagMacs: () => [TAG],
                    maxPerDay: () => undefined,
                    language: () => 'en',
                    target: mac => h.content.noticeTarget(mac),
                    quietUntil: mac => h.content.quietUntil(mac),
                    render: (mac, message, inner) => h.content.render(mac, message, inner),
                    returnTo: mac => {
                        returns++;
                        return h.content.sendAssigned(mac, { origin: 'command', force: true, noticeReturn: true });
                    },
                    noticeOnAp: mac => h.content.noticeOnAp(mac),
                    flash: () => Promise.resolve({ ok: true }),
                    dropLed: () => undefined,
                },
                clock,
            );
        });

        afterEach(() => h.notices?.stop());

        it('sends the notice as image, holds triggers and presses, shows it and returns to the assignment', async () => {
            const answer = await h.notices!.show(TAG, {
                text: 'Parcel at the door',
                icon: 'package-variant',
                seconds: 30,
            });
            expect(answer.ok, answer.error).to.equal(true);
            expect(answer.path).to.equal('image');
            expect(imageSends()).to.equal(1);
            expect(h.content.noticeOnAp(TAG)).to.equal(true);
            expect(await h.content.sendAssigned(TAG, { origin: 'trigger' })).to.deep.equal({
                ok: true,
                skipped: 'notice',
            });
            expect(await h.content.sendAssigned(TAG, { origin: 'press' })).to.deep.equal({
                ok: true,
                skipped: 'notice',
            });
            await waitFor(() => h.notices!.memoryOf(TAG)?.state === 'showing');
            await waitFor(() => h.drained());
            const sendsBefore = ap1.callsTo('/jsonupload').length;
            await clock.advance(30_000);
            await waitFor(() => h.notices!.memoryOf(TAG) === undefined);
            expect(returns).to.equal(1);
            expect(ap1.callsTo('/jsonupload').length).to.equal(sendsBefore + 1);
            expect(h.content.noticeOnAp(TAG)).to.equal(false);
            expect(h.state('content.notice')).to.equal('');
            expect(h.state('content.noticesToday')).to.equal(1);
        });

        it('counts the notice as on the AP after a restart while no other content went out', async () => {
            expect(h.content.noticeOnAp(TAG)).to.equal(true);
            await h.content.sendAssigned(TAG, { origin: 'command', force: true });
            await waitFor(() => h.drained());
            expect(h.content.noticeOnAp(TAG)).to.equal(false);
        });

        it('ends the notice by cmd.send without a return of its own', async () => {
            await h.notices!.show(TAG, { text: 'Doorbell' });
            await waitFor(() => h.drained());
            const answer = await h.content.sendByCommand(TAG);
            expect(answer.ok, answer.error).to.equal(true);
            expect(h.notices!.memoryOf(TAG)).to.equal(undefined);
            expect(returns).to.equal(0);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
        });

        it('sends the notice image again when the AP lost it, not the assignment', async () => {
            await h.notices!.show(TAG, { text: 'Doorbell' });
            await waitFor(() => h.drained());
            const answer = await h.content.sendAssigned(TAG, { force: true, forceImage: true, resend: true });
            expect(answer.ok, answer.error).to.equal(true);
            expect(imageSends()).to.equal(2);
            expect(ap1.callsTo('/jsonupload')).to.have.length(0);
            expect(h.notices!.held(TAG)).to.equal(true);
        });

        it('reads the image of the tag at the AP for getTagImage without touching preview.*', async () => {
            await h.notices!.show(TAG, { text: 'Doorbell' });
            await waitFor(() => h.drained());
            h.states.set(`tags.${TAG}.preview.apUrl`, 'before');
            const read = await h.previews.read(TAG);
            expect(read?.ok, read && !read.ok ? read.error : '').to.equal(true);
            expect(h.state('preview.apUrl')).to.equal('before');
            expect(h.previews.lastImage(TAG)?.image.width).to.be.greaterThan(0);
        });

        it('refuses a notice when the tag has no layout to return to', async () => {
            h.states.set(`tags.${TAG}.content.layout`, 'gone-layout');
            const missing = await h.notices!.show(TAG, { text: 'Doorbell' });
            expect(missing).to.include({ ok: false, error: 'assigned layout gone-layout does not exist' });
            h.states.set(`tags.${TAG}.content.layout`, '');
            const none = await h.notices!.show(TAG, { text: 'Doorbell' });
            expect(none).to.include({ ok: false, error: 'notice needs an assigned layout to return to' });
            expect(imageSends()).to.equal(0);
            expect(h.notices!.memoryOf(TAG)).to.equal(undefined);
        });

        it('refuses a notice while the AP sleeps and leaves the tag alone', async () => {
            const hour = new Date(Date.now() + h.offset).getHours();
            const config = h.clients.get('ap1')!.lastApConfig as unknown as Record<string, unknown>;
            Object.assign(config, { sleeptime1: hour, sleeptime2: (hour + 2) % 24 });
            const answer = await h.notices!.show(TAG, { text: 'Doorbell' });
            expect(answer.ok).to.equal(false);
            expect(answer.error).to.match(/^AP sleep time until \d\d:00$/);
            Object.assign(config, { sleeptime1: 0, sleeptime2: 0 });
            expect(imageSends()).to.equal(0);
        });
    });

    describe('renders of the trigger scheduler (origin "trigger")', () => {
        const SIGNIKA = fs.readFileSync(path.join(FIXTURES, 'fonts', 'signika', 'Signika-SB.ttf'));
        const STAMPED: Layout = {
            schema: 1,
            size: 'tag',
            elements: [
                { type: 'value', x: 10, y: 20, font: 'Signika-SB.ttf', size: 20, source: { state: 'test.0.level' } },
                {
                    type: 'value',
                    x: 10,
                    y: 80,
                    font: 'Signika-SB.ttf',
                    size: 20,
                    source: { state: 'test.0.stamp' },
                    format: { date: 'hh:mm' },
                },
            ],
        };
        const trigger = { layout: STAMPED, origin: 'trigger' };

        beforeEach(() => {
            for (const [key, ap] of [
                ['ap1', ap1],
                ['ap2', ap2],
            ] as const) {
                ap.files.set('/fonts/Signika-SB.ttf', SIGNIKA);
                h.states.set(
                    `aps.${key}.info.fonts`,
                    JSON.stringify([{ name: 'Signika-SB.ttf', size: SIGNIKA.length }]),
                );
            }
            h.states.set('test.0.level', 3.5);
            h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 0).getTime());
            h.states.set(`tags.${TAG}.content.source`, 'layout');
        });

        const pad = (n: number): string => String(n).padStart(2, '0');

        it('drops a waiting older result when a trigger leads back to the content on its way', async () => {
            network.autoTransfer = false;
            expect((await h.content.render(TAG, trigger)).ok).to.equal(true);
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            h.states.set('test.0.level', 7.5);
            expect((await h.content.render(TAG, trigger)).queued).to.equal(true);
            h.states.set('test.0.level', 3.5);
            expect((await h.content.render(TAG, trigger)).skipped).to.equal('unchanged');
            expect(h.state('content.state')).to.equal('sent');
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.state('content.state') === 'shown');
            await delay(100);
            await h.content.tick();
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
        });

        const uploaded = (): string => ap1.files.get(`/current/${TAG}.json`)?.toString() ?? '';

        const firstOnItsWay = async (): Promise<void> => {
            network.autoTransfer = false;
            expect((await h.content.render(TAG, trigger)).ok).to.equal(true);
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
        };

        it('sends a waiting command with the content of now when a trigger leads back to the content on its way', async () => {
            await firstOnItsWay();
            h.states.set('test.0.level', 7.5);
            expect((await h.content.render(TAG, { layout: STAMPED, force: true })).queued).to.equal(true);
            h.states.set('test.0.level', 3.5);
            expect((await h.content.render(TAG, trigger)).skipped).to.equal('unchanged');
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => ap1.callsTo('/jsonupload').length === 2);
            expect(uploaded()).to.include('3.5').and.not.include('7.5');
        });

        it('keeps a waiting press with a newer time when a trigger equals the content on its way without times', async () => {
            await firstOnItsWay();
            h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 5).getTime());
            expect((await h.content.render(TAG, { layout: STAMPED, origin: 'press' })).queued).to.equal(true);
            expect((await h.content.render(TAG, trigger)).skipped).to.equal('unchanged');
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => ap1.callsTo('/jsonupload').length === 2);
            expect(uploaded()).to.include('10:05');
        });

        it('leaves "shown" when the waiting result is dropped after the transfer was reported', async () => {
            await firstOnItsWay();
            h.states.set('test.0.level', 7.5);
            expect((await h.content.render(TAG, trigger)).queued).to.equal(true);
            await h.content.onTransferComplete(TAG, 'ap2');
            expect(h.state('content.state')).to.equal('shown');
            h.states.set('test.0.level', 3.5);
            expect((await h.content.render(TAG, trigger)).skipped).to.equal('unchanged');
            expect(h.state('content.state')).to.equal('shown');
        });

        it('library template "date": a new date sends by trigger', async () => {
            const built = buildTemplate('date', { w: 384, h: 168 });
            if (!built.available) {
                throw new Error('date 384x168 not available');
            }
            const template = replaceLibraryFont(built.layout, 'Signika-SB.ttf');
            const message = { layout: template, params: { value: 'test.0.day' }, origin: 'trigger' };
            h.states.set('test.0.day', new Date(2026, 11, 1, 10, 0).getTime());
            const first = await h.content.render(TAG, message);
            expect(first.ok, first.error).to.equal(true);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            await waitFor(() => h.state('content.state') === 'shown');
            h.states.set('test.0.day', new Date(2026, 11, 2, 10, 0).getTime());
            const next = await h.content.render(TAG, message);
            expect(next.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(2);
        });

        it('does not send a trigger render when history data could not be read; commands still send', async () => {
            const failure = (): Promise<never> =>
                Promise.reject(new Error('history instance history.0 is not running'));
            const service = new ContentService(h, {
                now: () => Date.now() + h.offset,
                history: { readChart: failure, readValueBefore: failure },
            });
            const chart: Layout = {
                schema: 1,
                size: 'tag',
                elements: [
                    {
                        id: 'curve',
                        type: 'chart',
                        x: 10,
                        y: 10,
                        w: 100,
                        h: 50,
                        hours: 1,
                        aggregate: 'average',
                        series: [{ source: { state: 'test.0.level' } }],
                    },
                ],
            };
            const trend: Layout = {
                schema: 1,
                size: 'tag',
                elements: [
                    {
                        id: 'arrow',
                        type: 'trend',
                        x: 10,
                        y: 10,
                        w: 20,
                        h: 20,
                        source: { state: 'test.0.level' },
                        mode: 'history',
                        windowMin: 30,
                        style: 'arrow',
                    },
                ],
            };
            for (const layout of [chart, trend]) {
                const answer = await service.render(TAG, { layout, origin: 'trigger' });
                expect(answer, JSON.stringify(layout.elements[0])).to.include({ ok: true, skipped: 'historyError' });
            }
            expect(ap1.callsTo('/jsonupload')).to.have.length(0);
            expect(h.logs.some(line => line.startsWith('WARN') && line.includes('history'))).to.equal(true);
            const command = await service.render(TAG, { layout: chart });
            expect(command.ok, command.error).to.equal(true);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
        });

        it('answers "apSleep" with the end time to a trigger inside the AP sleep time; a command fails', async () => {
            const now = new Date(Date.now() + h.offset);
            const hour = now.getHours();
            ap1.apConfig.sleeptime1 = hour;
            ap1.apConfig.sleeptime2 = (hour + 2) % 24;
            await h.clients.get('ap1')!.refreshApConfig();
            const answer = await h.content.render(TAG, trigger);
            expect(answer).to.include({ ok: true, skipped: 'apSleep' });
            const end = new Date(now);
            end.setHours(hour + 2, 0, 0, 0);
            expect(answer.until).to.equal(end.getTime());
            expect(ap1.callsTo('/jsonupload')).to.have.length(0);
            const command = await h.content.render(TAG, { layout: STAMPED });
            expect(command.ok).to.equal(false);
            expect(command.error).to.include('sleeptime');
        });

        it('does not send a trigger render when the content source is no longer "layout"', async () => {
            h.states.set(`tags.${TAG}.content.source`, 'ap');
            const answer = await h.content.render(TAG, trigger);
            expect(answer).to.include({ ok: true, skipped: 'sourceAp' });
            expect(ap1.callsTo('/jsonupload')).to.have.length(0);
            const command = await h.content.render(TAG, { layout: STAMPED });
            expect(command.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
        });

        it('keeps the origin "command" of a held back result when a trigger result replaces it', async () => {
            (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            expect((await h.content.render(TAG, { layout: variant(2) })).queued).to.equal(true);
            expect((await h.content.render(TAG, { layout: variant(3), origin: 'trigger' })).queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => ap1.callsTo('/jsonupload').length === 2);
            expect(h.count('sending anyway (command)')).to.equal(1);
        });

        it('leaves a held back trigger result inside the quiet time of the tag to the scheduler', async () => {
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const now = new Date(Date.now() + h.offset);
            const hour = now.getHours();
            h.states.set(
                `tags.${TAG}.content.trigger`,
                JSON.stringify({
                    mode: 'change',
                    quiet: { from: `${pad(hour)}:00`, to: `${pad((hour + 2) % 24)}:00` },
                }),
            );
            expect((await h.content.render(TAG, { layout: variant(2), origin: 'trigger' })).queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.deferred.length === 1);
            await delay(150);
            await h.content.tick();
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            const end = new Date(now);
            end.setHours(hour + 2, 0, 0, 0);
            expect(h.deferred[0]).to.include({ mac: TAG, at: end.getTime() });
        });

        it('does not send when only a time value changed, except with timeOnly or by command', async () => {
            expect((await h.content.render(TAG, trigger)).ok).to.equal(true);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            await waitFor(() => h.state('content.state') === 'shown');
            h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 5).getTime());
            const same = await h.content.render(TAG, trigger);
            expect(same.skipped).to.equal('unchanged');
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            const timeOnly = await h.content.render(TAG, { ...trigger, timeOnly: true });
            expect(timeOnly.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(2);
            await waitFor(() => h.state('content.state') === 'shown');
            h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 10).getTime());
            await waitFor(() => h.state('content.state') === 'shown');
            const command = await h.content.render(TAG, { layout: STAMPED });
            expect(command.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(3);
            await waitFor(() => h.state('content.state') === 'shown');
            h.states.set('test.0.level', 3.6);
            h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 15).getTime());
            const changed = await h.content.render(TAG, trigger);
            expect(changed.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(4);
        });

        it('keeps the comparison key over a restart: same result, no send', async () => {
            expect((await h.content.render(TAG, trigger)).ok).to.equal(true);
            await waitFor(() => h.state('content.state') === 'shown');
            expect(h.files.has(`${TAG}.key`)).to.equal(true);
            h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 5).getTime());
            const restarted = new ContentService(h, { now: () => Date.now() + h.offset });
            const same = await restarted.render(TAG, trigger);
            expect(same.skipped).to.equal('unchanged');
            const command = await restarted.render(TAG, { layout: STAMPED });
            expect(command.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(2);
            await waitFor(() => h.drained());
            const again = new ContentService(h, { now: () => Date.now() + h.offset });
            expect((await again.render(TAG, { layout: STAMPED })).skipped).to.equal('unchanged');
            expect(ap1.callsTo('/jsonupload')).to.have.length(2);
        });

        it('mode "interval" with the scheduler: a changed time alone sends nothing, a changed value does', async () => {
            const clock = new ManualClock(Date.now());
            h.states.set(`tags.${TAG}.content.source`, 'layout');
            h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(STAMPED));
            h.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'interval', intervalMin: 1 }));
            const scheduler = new TriggerScheduler(
                {
                    namespace: h.namespace,
                    log: h.log,
                    config: h.config,
                    getStateAsync: id => h.getStateAsync(id),
                    getStatesAsync: () => Promise.resolve({}),
                    setState: (id, value) => h.setState(id, value),
                    getForeignStateAsync: id => h.getForeignStateAsync(id),
                    subscribeForeignStatesAsync: () => Promise.resolve(),
                    unsubscribeForeignStatesAsync: () => Promise.resolve(),
                    loadLayout: input => h.content.loadLayout(input),
                    sendAssigned: (mac, extra) => h.content.sendAssigned(mac, extra),
                    maxSleepMin: () => 0,
                    nextCheckin: () => undefined,
                },
                { clock },
            );
            await scheduler.refresh(TAG);
            try {
                await clock.advance(61_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
                await waitFor(() => h.state('content.state') === 'shown');
                h.states.set('test.0.stamp', new Date(2026, 11, 1, 10, 7).getTime());
                await clock.advance(60_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
                h.states.set('test.0.level', 4.2);
                await clock.advance(60_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(2);
            } finally {
                scheduler.stop();
            }
        });

        describe('assigned layout that does not exist (UA-10)', () => {
            const check = (): Promise<void> => h.content.checkAssignments();
            const missingWarnings = (): string[] =>
                h.logs.filter(line => line.startsWith('WARN') && line.includes('layout gone does not exist'));

            beforeEach(() => {
                h.states.set(`tags.${TAG}.content.source`, 'layout');
                h.states.set(`tags.${TAG}.content.layout`, 'gone');
                h.states.set(`tags.${TAG}.content.warning`, 'noValue: test.0.empty');
            });

            it('names it in content.warning next to the states part and warns once', async () => {
                await check();
                await check();
                expect(h.state('content.warning')).to.equal('layoutMissing: gone; noValue: test.0.empty');
                expect(missingWarnings()).to.have.length(1);
                h.files.set('gone.json', JSON.stringify({ ...variant(1), id: 'gone' }));
                await check();
                expect(h.state('content.warning')).to.equal('noValue: test.0.empty');
            });

            it('stays quiet for the content source AP and for a layout given as JSON', async () => {
                h.states.set(`tags.${TAG}.content.source`, 'ap');
                await check();
                h.states.set(`tags.${TAG}.content.source`, 'layout');
                h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(variant(1)));
                await check();
                expect(h.state('content.warning')).to.equal('noValue: test.0.empty');
                expect(missingWarnings()).to.have.length(0);
            });
        });

        describe('command cmd.send', () => {
            beforeEach(() => {
                h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(variant(1)));
            });

            it('sends the assigned layout', async () => {
                const answer = await h.content.sendByCommand(TAG);
                expect(answer.ok, answer.error).to.equal(true);
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            });

            it('reports a missing assignment as warning and in content.lastError', async () => {
                h.states.delete(`tags.${TAG}.content.layout`);
                const answer = await h.content.sendByCommand(TAG);
                expect(answer.ok).to.equal(false);
                expect(h.count('command send failed: no layout assigned')).to.equal(1);
                expect(String(h.state('content.lastError'))).to.include('no layout assigned');
            });

            it('sends again without a change of the content (UA-03)', async () => {
                expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.drained());
                const again = await h.content.sendByCommand(TAG);
                expect(again.skipped).to.equal(undefined);
                expect(ap1.callsTo('/jsonupload')).to.have.length(2);
            });

            it('makes the AP draw an unchanged content again with "refresh" (UA-03)', async () => {
                expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                expect((await h.content.sendByCommand(TAG)).skipped).to.equal(undefined);
                await waitFor(() => ap1.callsTo('/tag_cmd').some(call => call.form.cmd === 'refresh'));
                await waitFor(() => h.state('content.state') === 'shown');
                await delay(150);
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                expect(h.count('content unchanged, sending "refresh"')).to.equal(1);
                expect(network.transfers).to.have.length(2);
            });

            const sendUnchangedWithLateDraw = async (): Promise<void> => {
                h.avoidMidnight();
                expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                ap1.deferRender = true;
                expect((await h.content.sendByCommand(TAG)).skipped).to.equal(undefined);
                expect(h.state('content.state')).to.equal('sent');
                h.offset += 15_000;
                ap1.deferRender = false;
                ap1.drawDeferred();
            };

            const afterShownGrace = async (): Promise<void> => {
                h.offset += 10 * 60_000;
                await h.content.tick();
            };

            it('shows an unchanged content again when the AP draws it after the upload answer', async () => {
                await sendUnchangedWithLateDraw();
                await waitFor(() => h.state('content.state') === 'shown');
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('shown');
                expect(h.state('content.lastError')).to.equal('');
                expect(network.transfers).to.have.length(2);
            });

            it('sends "refresh" once for an unchanged content, also when the AP reports "same image" later', async () => {
                await sendUnchangedWithLateDraw();
                await waitFor(() => h.state('content.state') === 'shown');
                ap1.log('new image is the same as current image. not updating tag.');
                await delay(150);
                await afterShownGrace();
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                expect(network.transfers).to.have.length(2);
            });

            it('still reports "not shown in time" for an unchanged content when the tag does not fetch it', async () => {
                await sendUnchangedWithLateDraw();
                network.autoTransfer = false;
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
                await afterShownGrace();
                expect(h.state('content.state')).to.equal('error');
                expect(String(h.state('content.lastError'))).to.include('not shown in time');
            });

            it('sends no "refresh" for a changed content', async () => {
                expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                await waitFor(() => h.state('content.state') === 'shown');
                h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(variant(2)));
                expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                await waitFor(() => h.state('content.state') === 'shown');
                expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
            });

            describe('changed JSON that the AP draws like the shown image', () => {
                const covered = (n: number): Layout => ({
                    ...SHAPES,
                    elements: [...SHAPES.elements, { type: 'box', x: 300 + n * 5, y: 10, w: 4, h: 4, fill: 'black' }],
                });

                beforeEach(() => {
                    network.jsonRenderer = (json, type, drawing) => renderMockJson(json, type, drawing.files);
                    ap1.hashPixels = true;
                    ap2.hashPixels = true;
                    h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
                });

                afterEach(() => {
                    network.jsonRenderer = undefined;
                });

                const sendCoveredChange = async (origin: 'command' | 'trigger'): Promise<void> => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    const first =
                        origin === 'command'
                            ? (h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(1))),
                              await h.content.sendByCommand(TAG))
                            : await h.content.render(TAG, { layout: covered(1), origin: 'trigger' });
                    expect(first.ok, first.error).to.equal(true);
                    expect(first.path).to.equal('json');
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    ap1.deferRender = true;
                    const second =
                        origin === 'command'
                            ? (h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(2))),
                              await h.content.sendByCommand(TAG))
                            : await h.content.render(TAG, { layout: covered(2), origin: 'trigger' });
                    expect(second.skipped).to.equal(undefined);
                    expect(h.state('content.state')).to.equal('sent');
                    h.offset += 15_000;
                    ap1.deferRender = false;
                    ap1.drawDeferred();
                };

                const afterShownGrace = async (): Promise<void> => {
                    h.offset += 10 * 60_000;
                    await h.content.tick();
                };

                it('makes the tag draw it again with "refresh" after cmd.send', async () => {
                    await sendCoveredChange('command');
                    await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await afterShownGrace();
                    expect(h.state('content.state')).to.equal('shown');
                    expect(h.state('content.lastError')).to.equal('');
                    expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                    expect(network.transfers).to.have.length(2);
                });

                it('keeps the redraw when "refresh" comes while the AP still finishes the draw that found the same image', async () => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(1)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    ap1.firmwareRunner = true;
                    ap1.holdDrawTail = true;
                    h.beforeDelayEnds = () => {
                        ap1.releaseDrawTail();
                        return Promise.resolve();
                    };
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(2)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    h.offset += 15_000;
                    ap1.drawDeferred();
                    await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                    ap1.releaseDrawTail();
                    await delay(50);
                    ap1.drawDeferred();
                    await delay(300);
                    await afterShownGrace();
                    expect(h.state('content.lastError')).to.equal('');
                    expect(h.state('content.state')).to.equal('shown');
                    expect(network.transfers).to.have.length(2);
                });

                it('still reports "not shown in time" after "refresh" when the tag does not fetch, until a late transfer', async () => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(1)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    network.autoTransfer = false;
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(2)));
                    ap1.deferRender = true;
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    h.offset += 15_000;
                    ap1.deferRender = false;
                    ap1.drawDeferred();
                    await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
                    await afterShownGrace();
                    expect(h.state('content.state')).to.equal('error');
                    expect(String(h.state('content.lastError'))).to.include('not shown in time');
                    network.autoTransfer = true;
                    network.completeTransfer(ap1, TAG);
                    await waitFor(() => h.state('content.state') === 'shown');
                    expect(h.state('content.lastError')).to.equal('');
                });

                it('sends "refresh" and does not report "shown" when the hash of the drawing AP is outdated', async () => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    await h.content.render(TAG, { layout: covered(1), origin: 'trigger' });
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    network.dropTransferReports = 1;
                    await h.content.render(TAG, { layout: variant(3), origin: 'trigger' });
                    await waitFor(() => network.transfers.length === 2);
                    await delay(100);
                    h.offset += 61_000;
                    await h.content.tick();
                    await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    ap1.deferRender = true;
                    const back = await h.content.render(TAG, { layout: covered(1), origin: 'trigger' });
                    expect(back.skipped).to.equal(undefined);
                    h.offset += 15_000;
                    ap1.deferRender = false;
                    ap1.drawDeferred();
                    await waitFor(() => ap1.callsTo('/tag_cmd').length === 2);
                    expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['clear', 'refresh']);
                    await waitFor(() => network.transfers.length === 3);
                    expect(h.count('the tag shows this content')).to.equal(0);
                });

                it('reports it as shown without "refresh" after an automatic send', async () => {
                    await sendCoveredChange('trigger');
                    await waitFor(() => h.count('kept the old image (same image)') === 1);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await afterShownGrace();
                    expect(h.state('content.state')).to.equal('shown');
                    expect(h.state('content.lastError')).to.equal('');
                    expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
                    expect(network.transfers).to.have.length(1);
                });

                it('handles "same image" that arrives while the upload request is still open', async () => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(1)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(2)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    await waitFor(() => network.transfers.length === 2);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await afterShownGrace();
                    expect(h.state('content.state')).to.equal('shown');
                    expect(h.count('kept the old image (same image)')).to.equal(1);
                    expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                });

                it('handles "same image" between the upload answer and the state "sent"', async () => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(1)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    ap1.deferRender = true;
                    h.afterSent = async () => {
                        h.afterSent = undefined;
                        ap1.deferRender = false;
                        ap1.drawDeferred();
                        await delay(150);
                    };
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(covered(2)));
                    expect((await h.content.sendByCommand(TAG)).ok).to.equal(true);
                    await waitFor(() => network.transfers.length === 2);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await afterShownGrace();
                    expect(h.state('content.state')).to.equal('shown');
                    expect(h.state('content.lastError')).to.equal('');
                    expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
                });

                it('reports "xfer complete" between the upload answer and the state "sent" as shown', async () => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    network.autoTransfer = false;
                    h.afterSent = async () => {
                        h.afterSent = undefined;
                        await h.content.onTransferComplete(TAG, 'ap1');
                    };
                    await h.content.render(TAG, { layout: covered(1), origin: 'trigger' });
                    await delay(50);
                    expect(h.state('content.state')).to.equal('shown');
                    expect(h.state('content.lastShown')).to.be.a('number');
                });

                describe('"same image" without MAC (assignment to the last "Updating")', () => {
                    const OTHER = '0000AA00000000FF';
                    const SAME = 'new image is the same as current image. not updating tag.';

                    const sentAndWaiting = async (): Promise<void> => {
                        h.avoidMidnight();
                        h.states.set(`tags.${TAG}.content.source`, 'layout');
                        await h.content.render(TAG, { layout: covered(1), origin: 'trigger' });
                        await waitFor(() => h.state('content.state') === 'shown');
                        await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                        ap1.deferRender = true;
                        await h.content.render(TAG, { layout: covered(2), origin: 'trigger' });
                        expect(h.state('content.state')).to.equal('sent');
                        h.offset += 15_000;
                    };

                    it('counts "same image" only after the tag message of the same tag (firmware 3.01)', async () => {
                        h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
                        await sentAndWaiting();
                        await h.content.onApLog('ap1', `Updating ${TAG}`);
                        const handled = h.content.onApLog('ap1', SAME);
                        await delay(100);
                        expect(h.state('content.state')).to.equal('sent');
                        h.content.noteTagMessage('ap1', TAG);
                        await handled;
                        expect(h.count('kept the old image (same image)')).to.equal(1);
                        expect(h.state('content.state')).to.equal('shown');
                    });

                    it('drops "same image" when only the tag message of another tag follows (lost "Updating")', async () => {
                        h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
                        await sentAndWaiting();
                        await h.content.onApLog('ap1', `Updating ${TAG}`);
                        const handled = h.content.onApLog('ap1', SAME);
                        h.content.noteTagMessage('ap1', OTHER);
                        await handled;
                        expect(h.count('kept the old image')).to.equal(0);
                        expect(h.count('not confirmed by a tag message')).to.equal(1);
                        expect(h.state('content.state')).to.equal('sent');
                    });

                    it('drops "same image" when the next tag message of the AP names another tag, also if one of the tag follows', async () => {
                        h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
                        await sentAndWaiting();
                        await h.content.onApLog('ap1', `Updating ${TAG}`);
                        const handled = h.content.onApLog('ap1', SAME);
                        h.content.noteTagMessage('ap1', OTHER);
                        await delay(100);
                        h.content.noteTagMessage('ap1', TAG);
                        await handled;
                        expect(h.count('kept the old image')).to.equal(0);
                        expect(h.count('not confirmed by a tag message')).to.equal(1);
                        expect(h.state('content.state')).to.equal('sent');
                    });

                    it('keeps the assignment to the last "Updating" for a firmware before 3.01', async () => {
                        h.firmwareVersions = { ap1: '2.85', ap2: '2.85' };
                        await sentAndWaiting();
                        await h.content.onApLog('ap1', `Updating ${TAG}`);
                        await h.content.onApLog('ap1', SAME);
                        expect(h.count('kept the old image (same image)')).to.equal(1);
                        expect(h.state('content.state')).to.equal('shown');
                    });

                    it('ignores "same image" of an AP that does not draw the tag', async () => {
                        await sentAndWaiting();
                        await h.content.onApLog('ap2', `Updating ${TAG}`);
                        await h.content.onApLog('ap2', SAME);
                        expect(h.count('kept the old image')).to.equal(0);
                        expect(h.state('content.state')).to.equal('sent');
                    });

                    it('ignores "same image" after "Updating" of another tag', async () => {
                        await sentAndWaiting();
                        await h.content.onApLog('ap1', `Updating ${OTHER}`);
                        await h.content.onApLog('ap1', SAME);
                        expect(h.count('kept the old image')).to.equal(0);
                        expect(h.state('content.state')).to.equal('sent');
                    });

                    it('reports a drawn "same image" as shown with the tag message of the mock AP (firmware 3.01)', async () => {
                        h.firmwareVersions = { ap1: '3.01', ap2: '3.01' };
                        await sendCoveredChange('trigger');
                        await waitFor(() => h.state('content.state') === 'shown');
                        expect(h.count('kept the old image (same image)')).to.equal(1);
                        expect(network.transfers).to.have.length(1);
                    });
                });
            });

            describe('"xfer complete" during a send', () => {
                const second: Layout = {
                    ...SHAPES,
                    elements: [...SHAPES.elements, { type: 'box', x: 10, y: 10, w: 40, h: 40, fill: 'black' }],
                };

                const firstShown = async (forceImage = false): Promise<void> => {
                    h.avoidMidnight();
                    h.states.set(`tags.${TAG}.content.source`, 'layout');
                    network.autoTransfer = false;
                    network.holdTransferReports = true;
                    await h.content.render(TAG, { layout: SHAPES, origin: 'trigger', forceImage });
                    network.completeTransfer(ap1, TAG);
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 0);
                    network.holdTransferReports = false;
                };

                const atRequest = (path: string, action: () => void): void => {
                    ap1.beforeRequest = next => {
                        if (next === path) {
                            ap1.beforeRequest = undefined;
                            action();
                        }
                    };
                };

                const afterUpload = (upload: string, action: () => void): void => {
                    atRequest(upload, () => atRequest('/get_db', action));
                };

                const thenShown = async (): Promise<void> => {
                    network.completeTransfer(ap1, TAG);
                    await waitFor(() => h.state('content.state') === 'shown');
                };

                it('does not take the late report of the previous image before the upload answer as shown', async () => {
                    await firstShown();
                    atRequest('/jsonupload', () => network.releaseTransferReports());
                    await h.content.render(TAG, { layout: second, origin: 'trigger' });
                    await delay(50);
                    expect(h.state('content.state')).to.equal('sent');
                    await thenShown();
                });

                it('does not take the late report of the previous image after a fast upload answer as shown', async () => {
                    await firstShown();
                    afterUpload('/jsonupload', () => network.releaseTransferReports());
                    await h.content.render(TAG, { layout: second, origin: 'trigger' });
                    await delay(50);
                    expect(h.state('content.state')).to.equal('sent');
                    await thenShown();
                });

                it('takes the transfer of the new image right after the upload answer as shown', async () => {
                    await firstShown();
                    network.releaseTransferReports();
                    h.offset += 5_000;
                    afterUpload('/jsonupload', () => network.completeTransfer(ap1, TAG));
                    await h.content.render(TAG, { layout: second, origin: 'trigger' });
                    await delay(50);
                    expect(h.state('content.state')).to.equal('shown');
                });

                it('does not take the late report of the previous image as shown on the image way', async () => {
                    await firstShown(true);
                    atRequest('/imgupload', () => network.releaseTransferReports());
                    await h.content.render(TAG, { layout: second, origin: 'trigger', forceImage: true });
                    await delay(50);
                    expect(h.state('content.state')).to.equal('sent');
                    await thenShown();
                });
            });

            it('sends a command given during a transfer after "xfer complete", also without a change (UA-03)', async () => {
                network.autoTransfer = false;
                await h.content.sendByCommand(TAG);
                await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
                const held = await h.content.sendByCommand(TAG);
                expect(held.queued).to.equal(true);
                network.autoTransfer = true;
                network.completeTransfer(ap1, TAG);
                await waitFor(() => ap1.callsTo('/jsonupload').length === 2);
                await waitFor(() => ap1.callsTo('/tag_cmd').length === 1);
                expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['refresh']);
            });

            it('counts sends without a change against the daily limit, with one info line a day (UA-03)', async () => {
                h.avoidMidnight();
                (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
                await h.content.sendByCommand(TAG);
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.drained());
                const over = await h.content.sendByCommand(TAG);
                expect(over.skipped).to.equal('dailyLimit');
                const again = await h.content.sendByCommand(TAG);
                expect(again.skipped).to.equal('dailyLimit');
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
                expect(h.logs.filter(line => line.startsWith('INFO') && line.includes('unchanged'))).to.have.length(1);
            });

            it('sends a changed content above the daily limit with one warning a day (UA-03)', async () => {
                h.avoidMidnight();
                (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
                await h.content.sendByCommand(TAG);
                for (const n of [2, 3]) {
                    await waitFor(() => h.state('content.state') === 'shown');
                    await waitFor(() => h.drained());
                    h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(variant(n)));
                    expect((await h.content.sendByCommand(TAG)).skipped).to.equal(undefined);
                }
                expect(ap1.callsTo('/jsonupload')).to.have.length(3);
                const warnings = h.logs.filter(
                    line => line.startsWith('WARN') && line.includes('sending anyway (command)'),
                );
                expect(warnings).to.have.length(1);
            });
        });

        describe('states without object or value (UA-08)', () => {
            const value = (id: string, y: number): Layout['elements'][number] => ({
                type: 'value',
                x: 10,
                y,
                font: 'Signika-SB.ttf',
                size: 20,
                source: { state: id },
                fallback: '--',
            });
            const LAYOUT: Layout = {
                schema: 1,
                size: 'tag',
                elements: [value('test.0.level', 20), value('test.0.gone', 60), value('test.0.empty', 100)],
            };
            const warnings = (id: string): string[] =>
                h.logs.filter(line => line.startsWith('WARN') && line.includes(` ${id} `));
            let sends = 0;
            const sendAgain = async (): Promise<void> => {
                await waitFor(() => h.state('content.state') === 'shown');
                await waitFor(() => h.drained());
                sends++;
                const moved: Layout = {
                    ...LAYOUT,
                    elements: [
                        ...LAYOUT.elements,
                        { type: 'box', x: 300 + sends * 5, y: 130, w: 4, h: 4, fill: 'black' },
                    ],
                };
                const answer = await h.content.render(TAG, { layout: moved });
                expect(answer.skipped, answer.error).to.equal(undefined);
            };

            beforeEach(() => {
                h.objects.add('test.0.empty');
            });

            it('takes an event of a tag without value as "never", not as an issue', async () => {
                const done = `${h.namespace}.tags.${TAG}.events.acknowledged`;
                h.objects.add(done);
                const answer = await h.content.render(TAG, {
                    layout: { schema: 1, size: 'tag', elements: [value('test.0.level', 20), value(done, 60)] },
                });
                expect(answer.ok).to.equal(true);
                expect(h.state('content.warning') ?? '').to.equal('');
                expect(warnings(done)).to.have.length(0);
            });

            it('names them in content.warning and warns once per state and run', async () => {
                expect((await h.content.render(TAG, { layout: LAYOUT })).ok).to.equal(true);
                expect(h.state('content.warning')).to.equal('missing: test.0.gone; noValue: test.0.empty');
                expect(warnings('test.0.gone')).to.have.length(1);
                expect(warnings('test.0.gone')[0]).to.include('does not exist');
                expect(warnings('test.0.empty')).to.have.length(1);
                expect(warnings('test.0.empty')[0]).to.include('has no value yet');
                await sendAgain();
                expect(warnings('test.0.gone')).to.have.length(1);
                h.states.set('test.0.empty', 5);
                await sendAgain();
                expect(h.state('content.warning')).to.equal('missing: test.0.gone');
                expect(h.logs.filter(line => line.startsWith('INFO') && line.includes('test.0.empty'))).to.have.length(
                    1,
                );
                h.states.set('test.0.empty', null);
                await sendAgain();
                expect(h.state('content.warning')).to.equal('missing: test.0.gone; noValue: test.0.empty');
                expect(warnings('test.0.empty')).to.have.length(1);
            });

            it('gives the warning in the answer of a probe of the assigned layout', async () => {
                h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(LAYOUT));
                const answer = await h.content.sendAssigned(TAG);
                expect(answer.ok, answer.error).to.equal(true);
                expect(answer.warning).to.equal('missing: test.0.gone; noValue: test.0.empty');
            });

            it('lists a state of a layout with time values once', async () => {
                const timed: Layout = { ...STAMPED, elements: [...STAMPED.elements, value('test.0.gone', 120)] };
                expect((await h.content.render(TAG, { layout: timed })).ok).to.equal(true);
                expect(h.state('content.warning')).to.equal('missing: test.0.gone');
                expect(warnings('test.0.gone')).to.have.length(1);
            });

            it('clears the warning of an earlier run when all states have values, quiet for the content source AP', async () => {
                h.states.set(`tags.${TAG}.content.warning`, 'noValue: test.0.gone');
                h.states.set('test.0.gone', 1);
                h.states.set('test.0.empty', 2);
                expect((await h.content.render(TAG, { layout: LAYOUT })).ok).to.equal(true);
                expect(h.state('content.warning')).to.equal('');
                h.states.set(`tags.${TAG}.content.source`, 'ap');
                h.states.delete('test.0.gone');
                await sendAgain();
                expect(h.state('content.warning')).to.equal('');
                expect(warnings('test.0.gone')).to.have.length(0);
            });
        });

        it('stops trigger sends at the daily limit with one warning a day, commands still send', async () => {
            (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
            expect((await h.content.render(TAG, { layout: variant(1), origin: 'trigger' })).ok).to.equal(true);
            await waitFor(() => h.state('content.state') === 'shown');
            const over = await h.content.render(TAG, { layout: variant(2), origin: 'trigger' });
            expect(over.skipped).to.equal('dailyLimit');
            const again = await h.content.render(TAG, { layout: variant(3), origin: 'trigger' });
            expect(again.skipped).to.equal('dailyLimit');
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            expect(h.logs.filter(line => line.startsWith('WARN') && line.includes('daily limit'))).to.have.length(1);
            expect(String(h.state('content.lastError'))).to.include('daily limit');
            expect(h.state('content.state')).to.equal('shown');
            const command = await h.content.render(TAG, { layout: variant(4) });
            expect(command.ok).to.equal(true);
            expect(ap1.callsTo('/jsonupload')).to.have.length(2);
            expect(h.count('sending anyway (command)')).to.equal(1);
        });

        it('writes the automatic sends of today also with a send by hand', async () => {
            h.avoidMidnight();
            expect((await h.content.render(TAG, { layout: variant(1) })).ok).to.equal(true);
            expect(h.state('content.sendsToday')).to.equal(1);
            expect(h.state('content.sendsTodayAuto')).to.equal(0);
        });

        it('stops trigger sends at the own daily limit of the tag, commands still send, the next day sends again', async () => {
            h.avoidMidnight();
            h.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'change', maxPerDay: 1 }));
            expect((await h.content.render(TAG, { layout: variant(1), origin: 'trigger' })).ok).to.equal(true);
            await waitFor(() => h.state('content.state') === 'shown');
            const over = await h.content.render(TAG, { layout: variant(2), origin: 'trigger' });
            expect(over.skipped).to.equal('dailyLimit');
            expect(String(h.state('content.lastError'))).to.include('daily limit of 1 sends of this tag');
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            const command = await h.content.render(TAG, { layout: variant(3) });
            expect(command.ok).to.equal(true);
            expect(ap1.callsTo('/jsonupload')).to.have.length(2);
            expect(h.state('content.sendsToday')).to.equal(2);
            expect(h.state('content.sendsTodayAuto')).to.equal(1);
            await waitFor(() => h.state('content.state') === 'shown');
            await waitFor(() => h.drained());
            h.offset += 24 * 60 * 60_000;
            await h.content.tick();
            expect(h.state('content.sendsToday')).to.equal(0);
            expect(h.state('content.sendsTodayAuto')).to.equal(0);
            const tomorrow = await h.content.render(TAG, { layout: variant(4), origin: 'trigger' });
            expect(tomorrow.skipped).to.equal(undefined);
            expect(ap1.callsTo('/jsonupload')).to.have.length(3);
        });

        it('takes the instance value when the own daily limit is not below it', async () => {
            (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
            h.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'change', maxPerDay: 5 }));
            expect((await h.content.render(TAG, { layout: variant(1), origin: 'trigger' })).ok).to.equal(true);
            await waitFor(() => h.state('content.state') === 'shown');
            const over = await h.content.render(TAG, { layout: variant(2), origin: 'trigger' });
            expect(over.skipped).to.equal('dailyLimit');
            expect(String(h.state('content.lastError'))).to.include('daily limit of 1 sends reached');
        });

        it('applies the own daily limit to a held back trigger result after "xfer complete"', async () => {
            h.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'change', maxPerDay: 1 }));
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const held = await h.content.render(TAG, { layout: variant(2), origin: 'trigger' });
            expect(held.queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.state('content.state') === 'shown');
            await waitFor(() => h.drained());
            await delay(150);
            await h.content.tick();
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            expect(h.count('of this tag')).to.be.greaterThan(0);
        });

        it('defers a held back trigger result into the quiet time without counting it against the own limit', async () => {
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const now = new Date(Date.now() + h.offset);
            const hour = now.getHours();
            h.states.set(
                `tags.${TAG}.content.trigger`,
                JSON.stringify({
                    mode: 'change',
                    maxPerDay: 2,
                    quiet: { from: `${pad(hour)}:00`, to: `${pad((hour + 2) % 24)}:00` },
                }),
            );
            expect((await h.content.render(TAG, { layout: variant(2), origin: 'trigger' })).queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.deferred.length === 1);
            expect(h.state('content.sendsToday')).to.equal(1);
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
        });

        it('with the scheduler: minimum interval first, then the own daily limit', async () => {
            h.avoidMidnight();
            const clock = new ManualClock(Date.now() + h.offset);
            h.states.set(`tags.${TAG}.content.layout`, JSON.stringify(STAMPED));
            h.states.set(
                `tags.${TAG}.content.trigger`,
                JSON.stringify({ mode: 'interval', intervalMin: 1, minIntervalMin: 2, maxPerDay: 2 }),
            );
            const scheduler = new TriggerScheduler(
                {
                    namespace: h.namespace,
                    log: h.log,
                    config: h.config,
                    getStateAsync: id => h.getStateAsync(id),
                    getStatesAsync: () => Promise.resolve({}),
                    setState: (id, value) => h.setState(id, value),
                    getForeignStateAsync: id => h.getForeignStateAsync(id),
                    subscribeForeignStatesAsync: () => Promise.resolve(),
                    unsubscribeForeignStatesAsync: () => Promise.resolve(),
                    loadLayout: input => h.content.loadLayout(input),
                    sendAssigned: (mac, extra) => h.content.sendAssigned(mac, extra),
                    maxSleepMin: () => 0,
                    nextCheckin: () => undefined,
                },
                { clock },
            );
            await scheduler.refresh(TAG);
            try {
                await clock.advance(61_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
                await waitFor(() => h.state('content.state') === 'shown');
                h.states.set('test.0.level', 4.2);
                await clock.advance(60_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
                await clock.advance(120_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(2);
                await waitFor(() => h.state('content.state') === 'shown');
                h.states.set('test.0.level', 4.9);
                await clock.advance(180_000);
                expect(ap1.callsTo('/jsonupload')).to.have.length(2);
                expect(String(h.state('content.lastError'))).to.include('daily limit of 2 sends of this tag');
            } finally {
                scheduler.stop();
            }
        });

        it('keeps the origin of a held back result: a trigger result respects the daily limit after "xfer complete"', async () => {
            (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const held = await h.content.render(TAG, { layout: variant(2), origin: 'trigger' });
            expect(held.queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => h.state('content.state') === 'shown');
            await waitFor(() => h.drained());
            await delay(150);
            await h.content.tick();
            expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            expect(h.count('daily limit')).to.be.greaterThan(0);
        });

        it('sends a held back command result after "xfer complete" also above the daily limit', async () => {
            (h.config as unknown as Record<string, number>).maxSendsPerDay = 1;
            network.autoTransfer = false;
            await h.content.render(TAG, { layout: variant(1) });
            await waitFor(() => h.registry.get(TAG)?.entries.get('ap1')?.pending === 1);
            const held = await h.content.render(TAG, { layout: variant(2) });
            expect(held.queued).to.equal(true);
            network.autoTransfer = true;
            network.completeTransfer(ap1, TAG);
            await waitFor(() => ap1.callsTo('/jsonupload').length === 2);
        });
    });
});

import { expect } from 'chai';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { startMockPair, type MockAp } from '../../../test/mock-ap/mock-ap';
import { ApClient } from '../ap/ap-client';
import { createWriteGuard, type WriteGuard } from '../ap/write-guard';
import { gzipSync } from 'node:zlib';
import type { Layout } from '../../../packages/render/src/index';
import { PixelVlwFiles } from '../content/pixel-vlw-files';
import { FontApi, type FontHost } from './font-api';
import type { GetFontsAnswer, PlanFontUploadAnswer, UploadFontAnswer } from './ui-types';

const FAST = { timeoutMs: 300, backoffMs: [10, 20, 40], uploadGapMs: 10 };
const FONTS_DIR = path.join(__dirname, '..', '..', '..', 'fonts');
const FONT = 'oepl-mdi.ttf';
const FONT_PATH = `/fonts/${FONT}`;
const FONT_DATA = fs.readFileSync(path.join(FONTS_DIR, 'mdi', FONT));
const FONT_MD5 = createHash('md5').update(FONT_DATA).digest('hex');
const SIGNIKA = fs.readFileSync(path.join(FONTS_DIR, 'signika', 'Signika-SB.ttf'));

function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const tick = (): void => {
            if (check()) {
                resolve();
            } else if (Date.now() - start > timeoutMs) {
                reject(new Error('timeout waiting for condition'));
            } else {
                setTimeout(tick, 10);
            }
        };
        tick();
    });
}

class Host implements FontHost {
    public pixelVlw: PixelVlwFiles | undefined;
    public layouts: Layout[] = [];
    public readonly clients = new Map<string, ApClient>();
    public readonly states = new Map<string, ioBroker.StateValue>();
    public readonly logs: string[] = [];
    public readonly refreshed: string[] = [];
    public readonly log = {
        silly: (m: string) => this.logs.push(m),
        debug: (m: string) => this.logs.push(m),
        info: (m: string) => this.logs.push(m),
        warn: (m: string) => this.logs.push(`WARN ${m}`),
        error: (m: string) => this.logs.push(`ERROR ${m}`),
        level: 'debug',
    } as unknown as ioBroker.Logger;

    public constructor(
        aps: MockAp[],
        public readonly guard: WriteGuard,
    ) {
        aps.forEach((ap, i) => {
            const key = `ap${i + 1}`;
            const client = new ApClient(key, ap.address, { timing: FAST, reconnectMinMs: 50, guard });
            client.on('info', text => this.log.info(text));
            this.clients.set(key, client);
        });
    }

    public async start(): Promise<void> {
        for (const [key, client] of this.clients) {
            client.start();
            await this.refreshApFonts(key);
        }
        await waitFor(() => [...this.clients.values()].every(client => client.isOnline && client.writable));
    }

    public stop(): void {
        for (const client of this.clients.values()) {
            client.stop();
        }
    }

    public getStateAsync(id: string): Promise<ioBroker.State | null | undefined> {
        const val = this.states.get(id);
        return Promise.resolve(val === undefined ? null : ({ val, ack: true } as ioBroker.State));
    }

    public async refreshApFonts(apKey: string): Promise<void> {
        this.refreshed.push(apKey);
        const files = await this.clients.get(apKey)!.listFiles('/fonts');
        this.states.set(
            `aps.${apKey}.info.fonts`,
            JSON.stringify(files.filter(f => f.type === 'file').map(f => ({ name: f.name, size: f.size }))),
        );
    }

    public storedLayouts(): Promise<Layout[]> {
        return Promise.resolve(this.layouts);
    }

    public uploadLogLines(): string[] {
        return this.logs.filter(line => line.startsWith('File upload attempt'));
    }
}

async function confirmed(api: FontApi, name: string): Promise<Record<string, unknown>> {
    const plan = (await api.handle('planFontUpload', { name })) as { token?: string };
    return { name, token: plan.token ?? 'none' };
}

describe('font API with two mock APs', () => {
    let ap1: MockAp;
    let ap2: MockAp;
    let host: Host | undefined;

    beforeEach(async () => {
        ({ ap1, ap2 } = await startMockPair(5));
        for (const ap of [ap1, ap2]) {
            ap.files.set('/fonts/Signika-SB.ttf', SIGNIKA);
        }
    });

    afterEach(async () => {
        host?.stop();
        host = undefined;
        await ap1.stop();
        await ap2.stop();
    });

    async function start(env: NodeJS.ProcessEnv = {}): Promise<FontApi> {
        host = new Host([ap1, ap2], createWriteGuard(env));
        await host.start();
        return new FontApi(host, { fontsDir: FONTS_DIR });
    }

    it('lists the fonts per AP, on all APs and the bundled fonts with their licenses', async () => {
        ap1.files.set('/fonts/extra.ttf', Buffer.from('only on ap1'));
        const api = await start();
        const answer = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
        expect(answer.ok).to.equal(true);
        expect(answer.aps.map(ap => ap.apKey)).to.deep.equal(['ap1', 'ap2']);
        expect(answer.aps[0].fonts.map(font => font.name).sort()).to.deep.equal(['Signika-SB.ttf', 'extra.ttf']);
        expect(answer.aps[0].fsFree).to.equal(5_000_000);
        expect(answer.onAllAps).to.deep.equal(['Signika-SB.ttf']);
        const mdi = answer.bundled.find(font => font.name === FONT)!;
        expect(mdi).to.deep.include({ bytes: FONT_DATA.length, md5: FONT_MD5, licenseDir: 'fonts/mdi' });
        expect(mdi.licenseFiles).to.include.members(['LICENSE', 'NOTICE']);
        expect(mdi.missingOn).to.deep.equal(['ap1', 'ap2']);
        const signika = answer.bundled.find(font => font.name === 'Signika-SB.ttf')!;
        expect(signika.missingOn).to.deep.equal([]);
        expect(signika.differentOn).to.deep.equal([]);
        expect(signika.licenseFiles).to.include('OFL.txt');
        expect(answer.bundled.map(font => font.name)).to.include.members([
            'Barlow-Regular.ttf',
            'Barlow-SemiBold.ttf',
            'weathericons.ttf',
        ]);
    });

    it('plans an upload with bytes, MD5, free space and conflicts per AP', async () => {
        ap2.files.set(FONT_PATH, Buffer.from('another font'));
        const api = await start();
        const plan = (await api.handle('planFontUpload', { name: FONT })) as unknown as PlanFontUploadAnswer;
        expect(plan).to.deep.include({ ok: true, path: FONT_PATH, bytes: FONT_DATA.length, md5: FONT_MD5 });
        expect(plan.minFreeAfter).to.equal(512 * 1024);
        expect(plan.aps[0]).to.deep.include({
            apKey: 'ap1',
            fsFree: 5_000_000,
            fsFreeAfter: 5_000_000 - FONT_DATA.length,
            existing: null,
            state: 'upload',
        });
        expect(plan.aps[1].state).to.equal('conflict');
        const present = (await api.handle('planFontUpload', {
            name: 'Signika-SB.ttf',
        })) as unknown as PlanFontUploadAnswer;
        expect(present.aps.map(ap => ap.state)).to.deep.equal(['present', 'present']);
        expect(ap1.putRequests + ap2.putRequests).to.equal(0);
    });

    it('refuses to plan or upload while an AP is not running', async () => {
        const api = await start();
        host!.clients.get('ap2')!.runstate = 0;
        expect(await api.handle('planFontUpload', { name: FONT })).to.deep.include({ ok: false });
        const answer = await api.handle('uploadFont', await confirmed(api, FONT));
        expect(answer).to.deep.include({ ok: false });
        expect(answer?.error).to.match(/ap2/);
        expect(ap1.putRequests + ap2.putRequests).to.equal(0);
    });

    it('(a) blocks every AP while the guard is active without a release', async () => {
        const api = await start({ OEPL_FILE_ALLOW_FILE: path.join(__dirname, 'missing-release-file.txt') });
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.ok).to.equal(false);
        expect(answer.code).to.equal('blocked');
        expect(answer.results.map(entry => entry.result)).to.deep.equal(['blocked', 'blocked']);
        expect(ap1.putRequests).to.equal(0);
        expect(ap2.putRequests).to.equal(0);
        expect(host!.uploadLogLines()).to.deep.equal([]);
    });

    it('(b) writes nothing while only some APs are released for this path', async () => {
        const api = await start({ OEPL_FILE_ALLOW: `ap1:${FONT_PATH}` });
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.ok).to.equal(false);
        expect(answer.results).to.deep.equal([
            { apKey: 'ap1', result: 'skipped', message: 'not written: not every AP can take the font' },
            { apKey: 'ap2', result: 'blocked', message: `${FONT_PATH} blocked by write guard` },
        ]);
        expect(ap1.files.has(FONT_PATH)).to.equal(false);
        expect(ap1.putRequests + ap2.putRequests).to.equal(0);
        expect(host!.uploadLogLines()).to.deep.equal([]);
    });

    it('(b2) uploads to every AP when each one is released for this path', async () => {
        const api = await start({ OEPL_FILE_ALLOW: `ap1:${FONT_PATH},ap2:${FONT_PATH}` });
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.results.map(entry => entry.result)).to.deep.equal(['uploaded', 'uploaded']);
        expect(host!.uploadLogLines()).to.deep.equal([
            `File upload attempt ${FONT_PATH} (${FONT_DATA.length} bytes) to AP ap1`,
            `File upload attempt ${FONT_PATH} (${FONT_DATA.length} bytes) to AP ap2`,
        ]);
    });

    it('(c) rejects names outside the bundled fonts or with a wrong path without a request', async () => {
        const api = await start();
        for (const name of ['../config.json', 'sub/oepl-mdi.ttf', 'Arial.ttf', 'OFL.txt', '']) {
            const answer = await api.handle('uploadFont', { name, token: 'x' });
            expect(answer, name).to.deep.include({ ok: false, code: 'invalid' });
        }
        expect(await api.handle('planFontUpload', { name: '../x.ttf' })).to.deep.include({ ok: false });
        expect(ap1.calls.length + ap2.calls.length).to.be.greaterThan(0);
        expect(ap1.putRequests + ap2.putRequests).to.equal(0);
        expect(ap1.callsTo('/check_file').length + ap2.callsTo('/check_file').length).to.equal(0);
    });

    it('(d) reports a wrong MD5 after the upload as error', async () => {
        ap1.md5Overrides.set(FONT_PATH, '0'.repeat(32));
        const api = await start();
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.ok).to.equal(false);
        expect(answer.code).to.equal('failed');
        expect(answer.results[0].result).to.equal('error');
        expect(answer.results[0].message).to.match(/check failed/);
        expect(answer.results[1].result).to.equal('uploaded');
        expect(host!.refreshed.filter(key => key === 'ap1')).to.have.length(1);
    });

    it('(e) reports a full file system (507) as error', async () => {
        ap2.putStatus = 507;
        const api = await start();
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.ok).to.equal(false);
        expect(answer.results[0].result).to.equal('uploaded');
        expect(answer.results[1]).to.deep.include({ apKey: 'ap2', result: 'error' });
        expect(answer.results[1].message).to.match(/disk full/);
        expect(ap2.putRequests).to.equal(1);
    });

    it('(f) never overwrites a different file of the same name and then writes nowhere', async () => {
        const other = Buffer.from('a different font with the same name');
        ap1.files.set(FONT_PATH, other);
        const api = await start();
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.results[0].result).to.equal('conflict');
        expect(answer.results[0].message).to.match(/incomplete/);
        expect(answer.results[1].result).to.equal('skipped');
        expect(ap1.files.get(FONT_PATH)?.equals(other)).to.equal(true);
        expect(ap1.putRequests + ap2.putRequests).to.equal(0);
    });

    it('(g) refuses when less than 512 KiB would stay free and accepts exactly 512 KiB', async () => {
        ap1.fsFree = 512 * 1024 + FONT_DATA.length - 1;
        const api = await start();
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer.results[0].result).to.equal('noSpace');
        expect(answer.results[1].result).to.equal('skipped');
        expect(ap1.putRequests + ap2.putRequests).to.equal(0);
        const plan = (await api.handle('planFontUpload', { name: FONT })) as unknown as PlanFontUploadAnswer;
        expect(plan.aps[0].state).to.equal('noSpace');
    });

    it('(g2) accepts exactly 512 KiB free afterwards', async () => {
        ap1.fsFree = 512 * 1024 + FONT_DATA.length;
        const api = await start();
        const exact = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(exact.results.map(entry => entry.result)).to.deep.equal(['uploaded', 'uploaded']);
    });

    it('(g3) counts an upload the AP has not reported yet against its free space', async () => {
        const second = 'oepl-mdi-2.ttf';
        ap1.reportSpaceAfterUpload = false;
        ap1.fsFree = 512 * 1024 + FONT_DATA.length + 1000;
        const api = await start();
        const reported = host!.clients.get('ap1')!.lastSys?.littlefsfree;
        const tokens = [await confirmed(api, FONT), await confirmed(api, second)];
        expect(((await api.handle('uploadFont', tokens[0])) as unknown as UploadFontAnswer).ok).to.equal(true);
        expect(host!.clients.get('ap1')!.lastSys?.littlefsfree).to.equal(reported);
        const answer = (await api.handle('uploadFont', tokens[1])) as unknown as UploadFontAnswer;
        expect(answer.results.map(entry => entry.result)).to.deep.equal(['noSpace', 'skipped']);
        ap1.sendSys();
        await waitFor(() => host!.clients.get('ap1')!.lastSys?.littlefsfree !== reported);
        const fonts = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
        expect(fonts.aps[0].fsFree).to.equal(ap1.fsFree);
    });

    it('(g3b) keeps counting an upload while the AP repeats an old measurement or reports a small change', async () => {
        ap1.reportSpaceAfterUpload = false;
        ap1.fsFree = 512 * 1024 + FONT_DATA.length + 1000;
        const api = await start();
        const reported = ap1.fsFree;
        expect(await api.handle('uploadFont', await confirmed(api, FONT))).to.deep.include({ ok: true });
        const realNow = Date.now;
        const free = async (): Promise<number | null> =>
            ((await api.handle('getFonts', {})) as unknown as GetFontsAnswer).aps[0].fsFree;
        try {
            Date.now = () => realNow() + 60_000;
            expect(await free()).to.equal(reported - FONT_DATA.length);
            host!.clients.get('ap1')!.lastSys!.littlefsfree = reported - 4096;
            expect(await free()).to.equal(reported - FONT_DATA.length);
            const plan = (await api.handle('planFontUpload', { name: 'oepl-mdi-2.ttf' })) as unknown as {
                aps: { apKey: string; state: string }[];
            };
            expect(plan.aps.find(entry => entry.apKey === 'ap1')?.state).to.equal('noSpace');
            Date.now = () => realNow() + 7 * 60_000;
            expect(await free()).to.equal(reported - 4096);
        } finally {
            Date.now = realNow;
        }
    });

    it('(g3c) counts an upload once when the AP reports it at once', async () => {
        const api = await start();
        const before = ap1.fsFree;
        expect(await api.handle('uploadFont', await confirmed(api, FONT))).to.deep.include({ ok: true });
        await waitFor(() => host!.clients.get('ap1')!.lastSys?.littlefsfree === ap1.fsFree);
        const fonts = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
        expect(fonts.aps[0].fsFree).to.equal(before - FONT_DATA.length);
    });

    it('(g4) adds the overview of all fonts and marks an AP without font list', async () => {
        ap1.files.set(FONT_PATH, FONT_DATA);
        const api = await start();
        host!.states.delete('aps.ap2.info.fonts');
        const fonts = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
        expect(fonts.aps.map(entry => entry.known)).to.deep.equal([true, false]);
        const row = fonts.overview?.find(entry => entry.name === FONT);
        expect(row?.aps.map(entry => entry.state)).to.deep.equal(['ok', 'unknown']);
        expect(fonts.overview?.filter(entry => entry.kind === 'bundled').map(entry => entry.name)).to.deep.equal(
            fonts.bundled.map(entry => entry.name),
        );
    });

    it('(h) refuses an upload without a fresh token of a plan for the same font', async () => {
        const api = await start();
        expect(await api.handle('uploadFont', { name: FONT })).to.deep.include({ ok: false, code: 'confirm' });
        expect(await api.handle('uploadFont', { name: FONT, confirmed: true })).to.deep.include({
            ok: false,
            code: 'confirm',
        });
        expect(await api.handle('uploadFont', { name: FONT, token: 'made-up' })).to.deep.include({ code: 'confirm' });
        const other = (await api.handle('planFontUpload', { name: 'Signika-SB.ttf' })) as { token?: string };
        expect(await api.handle('uploadFont', { name: FONT, token: other.token })).to.deep.include({ code: 'confirm' });
        const plan = (await api.handle('planFontUpload', { name: FONT })) as { token?: string };
        expect(await api.handle('uploadFont', { name: FONT, token: plan.token })).to.deep.include({ ok: true });
        expect(await api.handle('uploadFont', { name: FONT, token: plan.token })).to.deep.include({ code: 'confirm' });
        expect(ap1.putRequests + ap2.putRequests).to.equal(2);
    });

    it('(i) uploads to every AP, checks size and MD5 and refreshes the font lists', async () => {
        const api = await start();
        const answer = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(answer).to.deep.include({ ok: true, bytes: FONT_DATA.length, md5: FONT_MD5, path: FONT_PATH });
        expect(answer.results).to.deep.equal([
            { apKey: 'ap1', result: 'uploaded' },
            { apKey: 'ap2', result: 'uploaded' },
        ]);
        for (const ap of [ap1, ap2]) {
            expect(ap.files.get(FONT_PATH)?.equals(FONT_DATA)).to.equal(true);
            expect(ap.fsFree).to.equal(5_000_000 - FONT_DATA.length);
            expect(ap.putRequests).to.equal(1);
        }
        await waitFor(() => host!.clients.get('ap1')!.lastSys?.littlefsfree === 5_000_000 - FONT_DATA.length);
        const fonts = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
        expect(fonts.onAllAps).to.deep.equal([FONT, 'Signika-SB.ttf'].sort());
        expect(fonts.bundled.find(font => font.name === FONT)?.missingOn).to.deep.equal([]);
        expect(fonts.aps[0].fsFree).to.equal(5_000_000 - FONT_DATA.length);
        const again = (await api.handle('uploadFont', await confirmed(api, FONT))) as unknown as UploadFontAnswer;
        expect(again.ok).to.equal(true);
        expect(again.results.map(entry => entry.result)).to.deep.equal(['present', 'present']);
        expect(again.results[0].message).to.equal('already present');
        expect(ap1.putRequests + ap2.putRequests).to.equal(2);
    });

    it('replaces only an earlier Barlow version shipped by the adapter: delete, upload, check', async () => {
        const earlier = fs.readFileSync(
            path.join(
                __dirname,
                '..',
                '..',
                '..',
                'test',
                'fixtures',
                'fonts',
                'barlow-original',
                'Barlow-SemiBold.ttf',
            ),
        );
        const name = 'Barlow-SemiBold.ttf';
        const target = `/fonts/${name}`;
        const current = fs.readFileSync(path.join(FONTS_DIR, 'barlow', name));
        ap1.files.set(target, earlier);
        ap2.files.set(target, earlier);
        const api = await start();
        const plan = (await api.handle('planFontUpload', { name })) as unknown as PlanFontUploadAnswer;
        expect(plan.aps.map(ap => ap.state)).to.deep.equal(['replace', 'replace']);
        const answer = (await api.handle('uploadFont', { name, token: plan.token })) as unknown as UploadFontAnswer;
        expect(answer.ok).to.equal(true);
        expect(answer.results).to.deep.equal([
            { apKey: 'ap1', result: 'uploaded', replaced: true },
            { apKey: 'ap2', result: 'uploaded', replaced: true },
        ]);
        for (const ap of [ap1, ap2]) {
            expect(ap.files.get(target)?.equals(current)).to.equal(true);
            expect(ap.calls.filter(call => call.method === 'DELETE')).to.have.length(1);
            expect(ap.calls.find(call => call.method === 'DELETE')?.form.path).to.equal(`fonts/${name}`);
        }
    });

    it('never replaces a foreign file of the same name and deletes nothing without release', async () => {
        const name = 'Barlow-SemiBold.ttf';
        const target = `/fonts/${name}`;
        const foreign = Buffer.from('a font of somebody else, same name');
        ap1.files.set(target, foreign);
        const earlier = fs.readFileSync(
            path.join(
                __dirname,
                '..',
                '..',
                '..',
                'test',
                'fixtures',
                'fonts',
                'barlow-original',
                'Barlow-SemiBold.ttf',
            ),
        );
        ap2.files.set(target, earlier);
        const api = await start({ OEPL_FILE_ALLOW: `ap2:${target}` });
        const plan = (await api.handle('planFontUpload', { name })) as unknown as PlanFontUploadAnswer;
        expect(plan.aps.map(ap => ap.state)).to.deep.equal(['conflict', 'replace']);
        const answer = (await api.handle('uploadFont', { name, token: plan.token })) as unknown as UploadFontAnswer;
        expect(answer.ok).to.equal(false);
        expect(ap1.files.get(target)?.equals(foreign)).to.equal(true);
        expect(ap2.files.get(target)?.equals(earlier)).to.equal(true);
        expect([...ap1.calls, ...ap2.calls].filter(call => call.method === 'DELETE')).to.have.length(0);
    });

    it('ignores other commands', async () => {
        const api = await start();
        expect(await api.handle('getTags', {})).to.equal(undefined);
    });

    describe('pixel font VLW files', () => {
        const NAME = 'BarlowPx1-SB-16.vlw.gz';
        const layout: Layout = {
            id: 'pixel-one',
            schema: 1,
            size: 'tag',
            elements: [
                { type: 'text', x: 2, y: 2, text: 'a', font: 'BarlowPixel-SemiBold', size: 16 },
                { type: 'text', x: 2, y: 40, text: 'b', font: 'BarlowPixel-SemiBold', size: 60 },
            ],
        };

        async function startPixel(): Promise<{ api: FontApi; pixel: PixelVlwFiles }> {
            const api = await start();
            const pixel = new PixelVlwFiles();
            host!.pixelVlw = pixel;
            host!.layouts = [layout];
            return { api, pixel };
        }

        it('uploads a pixel file to every AP after confirmation and lists it for the layouts that need it', async () => {
            const { api, pixel } = await startPixel();
            const source = (await pixel.source(NAME))!;
            const before = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
            expect(before.pixelFiles).to.deep.equal([
                {
                    name: NAME,
                    font: 'BarlowPixel-SemiBold',
                    size: 16,
                    outdated: false,
                    bytes: source.data.length,
                    unpackedBytes: source.raw.length,
                    neededBy: ['pixel-one'],
                    presentOn: [],
                    missingOn: ['ap1', 'ap2'],
                },
            ]);
            const plan = (await api.handle('planFontUpload', { name: NAME })) as unknown as PlanFontUploadAnswer;
            expect(plan).to.deep.include({
                ok: true,
                bytes: source.data.length,
                md5: source.md5,
                path: `/fonts/${NAME}`,
            });
            expect(plan.aps.map(entry => entry.state)).to.deep.equal(['upload', 'upload']);
            const answer = (await api.handle('uploadFont', {
                name: NAME,
                token: plan.token,
            })) as unknown as UploadFontAnswer;
            expect(answer.results.map(entry => entry.result)).to.deep.equal(['uploaded', 'uploaded']);
            for (const ap of [ap1, ap2]) {
                expect(ap.files.get(`/fonts/${NAME}`)?.equals(source.data)).to.equal(true);
            }
            const after = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
            expect(after.pixelFiles?.[0].missingOn).to.deep.equal([]);
            expect(after.onAllAps).not.to.include(NAME);
        });

        it('counts a file with the same unpacked content as present and never overwrites other content', async () => {
            const { api, pixel } = await startPixel();
            const source = (await pixel.source(NAME))!;
            ap1.files.set(`/fonts/${NAME}`, gzipSync(source.raw, { level: 1 }));
            const other = Buffer.from(source.raw);
            other[other.length - 1] ^= 0xff;
            ap2.files.set(`/fonts/${NAME}`, gzipSync(other));
            const plan = (await api.handle('planFontUpload', { name: NAME })) as unknown as PlanFontUploadAnswer;
            expect(plan.aps.map(entry => entry.state)).to.deep.equal(['present', 'conflict']);
            const answer = (await api.handle('uploadFont', {
                name: NAME,
                token: plan.token,
            })) as unknown as UploadFontAnswer;
            expect(answer.ok).to.equal(false);
            expect(answer.results.map(entry => entry.result)).to.deep.equal(['skipped', 'conflict']);
            expect(ap1.putRequests + ap2.putRequests).to.equal(0);
        });

        it('refuses other names and versions and shows older versions on the AP as outdated', async () => {
            const { api } = await startPixel();
            for (const name of [
                'BarlowPx2-SB-16.vlw.gz',
                'BarlowPx1-SB-41.vlw.gz',
                'BarlowPx1-SB-16.vlw',
                'BarlowPx1-SBS-13.vlw.gz',
            ]) {
                const plan = (await api.handle('planFontUpload', { name })) as unknown as PlanFontUploadAnswer;
                expect(plan.ok, name).to.equal(false);
            }
            ap1.files.set('/fonts/BarlowPx2-R-13.vlw.gz', Buffer.from('older'));
            await host!.refreshApFonts('ap1');
            const fonts = (await api.handle('getFonts', {})) as unknown as GetFontsAnswer;
            expect(fonts.pixelFiles?.find(file => file.name === 'BarlowPx2-R-13.vlw.gz')).to.deep.include({
                outdated: true,
                presentOn: ['ap1'],
                neededBy: [],
            });
            expect(ap1.putRequests + ap2.putRequests).to.equal(0);
        });

        it('keeps a content check per AP and MD5 until the AP is forgotten', async () => {
            const { pixel } = await startPixel();
            const source = (await pixel.source(NAME))!;
            ap1.files.set(`/fonts/${NAME}`, gzipSync(source.raw, { level: 1 }));
            const client = host!.clients.get('ap1')!;
            expect(await pixel.check('ap1', client, NAME)).to.equal('same');
            expect(await pixel.check('ap1', client, NAME)).to.equal('same');
            const downloads = (): number => ap1.callsTo('/edit?download').length;
            expect(downloads()).to.equal(1);
            pixel.forget('ap1');
            expect(await pixel.check('ap1', client, NAME)).to.equal('same');
            expect(downloads()).to.equal(2);
            ap1.files.delete(`/fonts/${NAME}`);
            expect(await pixel.check('ap1', client, NAME)).to.equal('missing');
        });
    });
});

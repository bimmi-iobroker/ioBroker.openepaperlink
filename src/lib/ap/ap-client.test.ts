import { expect } from 'chai';
import { createHash } from 'node:crypto';
import * as net from 'node:net';
import { startMockPair, type MockAp, type MockNetwork } from '../../../test/mock-ap/mock-ap';
import { ApClient, WriteBlockedError, isAllowedApFilePath } from './ap-client';
import type { RequestAttempt } from './http-queue';
import { httpRequest } from './http';
import { createWriteGuard } from './write-guard';

const FAST = { timeoutMs: 300, backoffMs: [10, 20, 40], uploadGapMs: 10 };

function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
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

describe('ApClient against mock AP', () => {
    let ap1: MockAp;
    let ap2: MockAp;
    let network: MockNetwork;
    let client: ApClient;
    let attempts: RequestAttempt[];

    beforeEach(async () => {
        ({ ap1, ap2, network } = await startMockPair(5));
        attempts = [];
        client = new ApClient('ap1', ap1.address, {
            timing: FAST,
            reconnectMinMs: 50,
            reconnectMaxMs: 200,
            onAttempt: attempt => attempts.push(attempt),
        });
        await client.getApConfig();
        attempts = [];
    });

    afterEach(async () => {
        client.stop();
        await ap1.stop();
        await ap2.stop();
    });

    it('reads all tags over several pages', async () => {
        const tags = await client.getDbAll();
        expect(tags).to.have.length(ap1.tags.size);
        expect(ap1.callsTo('/get_db?pos=').length).to.be.greaterThan(3);
    });

    it('checks /current/<MAC>.raw from the headers only', async () => {
        ap1.previews.set('0000AA000000000E', Buffer.alloc(4096, 1));
        expect(await client.hasPreviewRaw('0000AA000000000E')).to.equal(true);
        expect(await client.hasPreviewRaw('0000AA00000000FF')).to.equal(false);
        ap1.previews.set('0000AA000000000E', Buffer.alloc(0));
        expect(await client.hasPreviewRaw('0000AA000000000E')).to.equal(false);
    });

    it('reads one tag and an unknown tag', async () => {
        const known = await client.getTag('0000AA000000000E');
        expect(known?.hwType).to.equal(51);
        expect(await client.getTag('0000AA00000000FF')).to.equal(undefined);
    });

    it('decodes the gzip encoded content cards', async () => {
        const cards = await client.getContentCards();
        expect(cards.find(card => card.id === 19)?.name).to.equal('Json template');
    });

    it('reads tag types from the AP', async () => {
        const type = await client.getTagType(0x33);
        expect(type?.width).to.equal(384);
    });

    it('falls back to the public repository for unknown tag types', async () => {
        const fallback = new ApClient('ap1', ap1.address, {
            timing: FAST,
            fetchFallback: url => Promise.resolve({ width: 1, height: 2, url }),
        });
        const type = await fallback.getTagType(0x99);
        expect(type?.url).to.match(/resources\/tagtypes\/99\.json$/);
    });

    it('accepts the doubled answer of /save_cfg', async () => {
        const answer = await client.saveCfg('0000AA000000000E', { alias: 'Renamed' });
        expect(answer).to.equal('Ok, saved');
        expect(ap1.tags.get('0000AA000000000E')?.alias).to.equal('Renamed');
        expect(ap1.callsTo('/save_cfg')[0].form).to.deep.equal({ mac: '0000AA000000000E', alias: 'Renamed' });
    });

    it('retries GET after 409 and after a timeout', async () => {
        ap1.conflicts.set('/sysinfo', 2);
        const info = await client.getSysInfo();
        expect(info.buildversion).to.equal('2.85');
        expect(attempts.filter(a => a.path === '/sysinfo').map(a => a.outcome)).to.deep.equal([
            'conflict',
            'conflict',
            'ok',
        ]);
    });

    it('does not repeat a POST after a timeout', async () => {
        ap1.hangPaths.add('/tag_cmd');
        await expect(client.tagCmd('0000AA000000000E', 'refresh')).to.be.rejectedWith(/timed out/);
        expect(ap1.callsTo('/tag_cmd')).to.have.length(1);
    });

    it('repeats an upload at most once after 409 and reports every attempt', async () => {
        ap1.conflicts.set('/jsonupload', 5);
        await expect(client.jsonUpload('0000AA000000000E', '[]')).to.be.rejected;
        expect(ap1.callsTo('/jsonupload')).to.have.length(2);
        expect(attempts.filter(a => a.upload)).to.have.length(2);
    });

    it('rejects forbidden AP settings and lone sleeptime1', async () => {
        await expect(client.saveApCfg({ channel: 0 })).to.be.rejectedWith(WriteBlockedError);
        await expect(client.saveApCfg({ subghzchannel: 0 })).to.be.rejectedWith(WriteBlockedError);
        await expect(client.saveApCfg({ discovery: 0 })).to.be.rejectedWith(WriteBlockedError);
        await expect(client.saveApCfg({ wifipower: 8 })).to.be.rejectedWith(WriteBlockedError);
        await expect(client.saveApCfg({ sleeptime1: 1 })).to.be.rejectedWith(WriteBlockedError);
        expect(ap1.callsTo('/save_apcfg')).to.have.length(0);
    });

    it('sends only the given AP settings', async () => {
        await client.saveApCfg({ stopsleep: 0, maxsleep: 10 });
        expect(ap1.callsTo('/save_apcfg')[0].form).to.deep.equal({ stopsleep: '0', maxsleep: '10' });
    });

    it('never sends del or purge', async () => {
        await expect(client.tagCmd('0000AA000000000E', 'del' as never)).to.be.rejectedWith(WriteBlockedError);
        expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
    });

    it('blocks writes outside the development allow list', async () => {
        const guarded = new ApClient('ap1', ap1.address, {
            timing: FAST,
            guard: createWriteGuard({
                OEPL_WRITE_ALLOWLIST: '0000AA000000000E',
                OEPL_APCFG_ALLOW: 'stopsleep,maxsleep',
            }),
        });
        await guarded.getApConfig();
        await expect(guarded.saveCfg('0000AA0000000002', { alias: 'x' })).to.be.rejectedWith(WriteBlockedError);
        await expect(guarded.saveApCfg({ led: 0 })).to.be.rejectedWith(WriteBlockedError);
        await guarded.saveCfg('0000AA000000000E', { alias: 'ok' });
        expect(ap1.callsTo('/save_cfg')).to.have.length(1);
    });

    describe('writes from the admin dialogs', () => {
        it('writes radio fields only from the dialog path, with sleep times together', async () => {
            await client.saveApCfgUi({ channel: 15, wifipower: 78 });
            expect(ap1.callsTo('/save_apcfg')[0].form).to.deep.equal({ channel: '15', wifipower: '78' });
            await expect(client.saveApCfgUi({ sleeptime2: 5 })).to.be.rejectedWith(WriteBlockedError);
            await expect(client.saveApCfgUi({ repo: 'x/y' })).to.be.rejectedWith(WriteBlockedError);
            await expect(client.saveApCfgUi({ env: 'x' })).to.be.rejectedWith(WriteBlockedError);
            expect(ap1.callsTo('/save_apcfg')).to.have.length(1);
        });

        it('refuses every AP setting when OEPL_APCFG_ALLOW is set and empty', async () => {
            const guarded = new ApClient('ap1', ap1.address, {
                timing: FAST,
                guard: createWriteGuard({ OEPL_WRITE_ALLOWLIST: '0000AA000000000E', OEPL_APCFG_ALLOW: '' }),
            });
            await guarded.getApConfig();
            await expect(guarded.saveApCfgUi({ alias: 'x' })).to.be.rejectedWith(WriteBlockedError);
            await expect(guarded.rebootAp()).to.be.rejectedWith(WriteBlockedError);
            expect(ap1.callsTo('/save_apcfg')).to.have.length(0);
            expect(ap1.callsTo('/reboot')).to.have.length(0);
        });

        it('reboots the AP', async () => {
            await client.rebootAp();
            expect(ap1.callsTo('/reboot')).to.have.length(1);
            expect(ap1.reboots).to.equal(1);
        });

        it('deletes a tag only with confirmation and the AP removes it on all APs', async () => {
            await expect(client.deleteTag('0000AA000000000F', { confirmed: false })).to.be.rejectedWith(
                WriteBlockedError,
            );
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
            await client.deleteTag('0000AA0000000002', { confirmed: true });
            expect(ap1.callsTo('/tag_cmd')[0].form).to.deep.equal({ mac: '0000AA0000000002', cmd: 'del' });
            expect(ap1.tags.has('0000AA0000000002')).to.equal(false);
            expect(ap2.tags.has('0000AA0000000002')).to.equal(false);
        });

        it('sends reset only with confirmation, LED commands without, never purge', async () => {
            await expect(client.tagCmdUi('0000AA000000000E', 'reset', { confirmed: false })).to.be.rejectedWith(
                WriteBlockedError,
            );
            await client.tagCmdUi('0000AA000000000E', 'reset', { confirmed: true });
            await client.tagCmdUi('0000AA000000000E', 'ledflash', { confirmed: false });
            await expect(client.tagCmdUi('0000AA000000000E', 'purge' as never, { confirmed: true })).to.be.rejectedWith(
                WriteBlockedError,
            );
            await expect(client.tagCmdUi('0000AA000000000E', 'del' as never, { confirmed: true })).to.be.rejectedWith(
                WriteBlockedError,
            );
            expect(ap1.callsTo('/tag_cmd').map(call => call.form.cmd)).to.deep.equal(['reset', 'ledflash']);
        });

        it('applies the tag allow list to delete and dialog commands', async () => {
            const guarded = new ApClient('ap1', ap1.address, {
                timing: FAST,
                guard: createWriteGuard({ OEPL_WRITE_ALLOWLIST: '0000AA000000000E', OEPL_APCFG_ALLOW: '' }),
            });
            await guarded.getApConfig();
            await expect(guarded.deleteTag('0000AA0000000002', { confirmed: true })).to.be.rejectedWith(
                WriteBlockedError,
            );
            await expect(guarded.tagCmdUi('0000AA0000000002', 'reset', { confirmed: true })).to.be.rejectedWith(
                WriteBlockedError,
            );
            expect(ap1.callsTo('/tag_cmd')).to.have.length(0);
        });
    });

    describe('font files', () => {
        const font = Buffer.from('font data for the test');

        it('uploads with the path before the file and verifies with check_file', async () => {
            const infos: string[] = [];
            client.on('info', text => infos.push(text));
            const freeBefore = ap1.fsFree;
            await client.putFile('/fonts/test-font.ttf', font);
            expect(ap1.putRequests).to.equal(1);
            expect(ap1.files.get('/fonts/test-font.ttf')?.equals(font)).to.equal(true);
            expect(ap1.fsFree).to.equal(freeBefore - font.length);
            expect(infos).to.deep.equal([`File upload attempt /fonts/test-font.ttf (${font.length} bytes) to AP ap1`]);
            const check = await client.checkFile('/fonts/test-font.ttf');
            expect(check).to.deep.equal({ filesize: font.length, md5: createHash('md5').update(font).digest('hex') });
            expect(await client.checkFile('/fonts/missing.ttf')).to.deep.equal({ filesize: 0, md5: '' });
            const listed = await client.listFiles('/fonts');
            expect(listed).to.deep.include({ type: 'file', name: 'test-font.ttf', size: font.length });
        });

        it('rejects other paths without a request', async () => {
            for (const bad of [
                '/fonts/../config.json',
                '/config.ttf',
                '/fonts/a-name-that-is-far-too-long.ttf',
                '/fonts/abcdefghijklmnopqrstu.ttf',
                '/fonts/x.vlw',
                '/fonts/sub/x.ttf',
            ]) {
                await expect(client.putFile(bad, font)).to.be.rejectedWith(WriteBlockedError);
                await expect(client.checkFile(bad)).to.be.rejectedWith(WriteBlockedError);
            }
            expect(ap1.putRequests).to.equal(0);
            expect(ap1.callsTo('/check_file')).to.have.length(0);
        });

        it('accepts a file name of exactly 24 characters (path 31 of 32)', () => {
            expect(isAllowedApFilePath('/fonts/abcdefghijklmnopqrst.ttf')).to.equal(true);
            expect(isAllowedApFilePath('/fonts/abcdefghijklmnopqrstu.ttf')).to.equal(false);
            expect(isAllowedApFilePath('/fonts/BarlowPx1-SBS-40.vlw.gz')).to.equal(true);
            expect(isAllowedApFilePath('/fonts/BarlowPxz-R-10.vlw.gz')).to.equal(true);
            for (const name of ['BarlowPx1-SB-41', 'BarlowPx1-SB-9', 'BarlowPx0-SB-16', 'BarlowPx1-X-16', 'Other-16']) {
                expect(isAllowedApFilePath(`/fonts/${name}.vlw.gz`), name).to.equal(false);
            }
            expect(isAllowedApFilePath('/fonts/BarlowPx1-SB-16.vlw')).to.equal(false);
        });

        it('reports a full file system (507) and does not repeat the request', async () => {
            ap1.putStatus = 507;
            await expect(client.putFile('/fonts/test-font.ttf', font)).to.be.rejectedWith(/disk full/);
            expect(ap1.putRequests).to.equal(1);
        });

        it('does not repeat after a timeout', async () => {
            ap1.hangPaths.add('/littlefs_put');
            await expect(client.putFile('/fonts/test-font.ttf', font)).to.be.rejectedWith(/timed out/);
            expect(ap1.putRequests).to.equal(1);
        });

        it('honours the file guard and the run state', async () => {
            const guarded = new ApClient('ap1', ap1.address, {
                timing: FAST,
                guard: createWriteGuard({ OEPL_FILE_ALLOW: 'ap2:/fonts/test-font.ttf' }),
            });
            await guarded.getApConfig();
            await expect(guarded.putFile('/fonts/test-font.ttf', font)).to.be.rejectedWith(/blocked by write guard/);
            client.runstate = 0;
            await expect(client.putFile('/fonts/test-font.ttf', font)).to.be.rejectedWith(WriteBlockedError);
            expect(ap1.putRequests).to.equal(0);
        });
    });

    it('blocks writes while the AP is not running or its state is unknown', async () => {
        client.runstate = 0;
        await expect(client.saveCfg('0000AA000000000E', { alias: 'x' })).to.be.rejectedWith(WriteBlockedError);
        const fresh = new ApClient('ap1', ap1.address, { timing: FAST });
        await expect(fresh.saveCfg('0000AA000000000E', { alias: 'x' })).to.be.rejectedWith(/state unknown/);
        expect(ap1.callsTo('/save_cfg')).to.have.length(0);
    });

    it('reconnects when the WebSocket stays silent', async () => {
        const quiet = new ApClient('ap1', ap1.address, {
            timing: FAST,
            reconnectMinMs: 20,
            silenceMs: 150,
        });
        let syncs = 0;
        quiet.on('fullSync', () => syncs++);
        quiet.start();
        await waitFor(() => syncs >= 2, 3000);
        quiet.stop();
    });

    it('connects the WebSocket, resyncs after a reconnect and emits tag updates', async () => {
        let syncs = 0;
        const seen: string[] = [];
        client.on('fullSync', () => syncs++);
        client.on('tag', tag => seen.push(tag.mac));
        client.start();
        await waitFor(() => syncs === 1 && client.isOnline);
        network.checkIn('0000AA000000000E', ap2);
        await waitFor(() => seen.includes('0000AA000000000E'));
        ap1.dropClients();
        await waitFor(() => syncs === 2);
        expect(client.runstate).to.equal(2);
    });

    it('ignores tags with an unexpected MAC format and warns once per value', async () => {
        const template = [...ap1.tags.values()][0];
        ap1.tags.set('BAD1', { ...template, mac: '0000AA00.000000F' });
        ap1.tags.set('BAD2', { ...template, mac: '0000aa000000000f' });
        const warnings: string[] = [];
        client.on('warning', text => warnings.push(text));
        const tags = await client.getDbAll();
        expect(tags.map(tag => tag.mac)).to.include('0000AA000000000F');
        expect(tags.map(tag => tag.mac)).not.to.include('0000AA00.000000F');
        expect(tags.every(tag => /^[0-9A-F]{16}$/.test(tag.mac))).to.equal(true);

        const seen: string[] = [];
        client.on('tag', tag => seen.push(tag.mac));
        client.start();
        await waitFor(() => client.isOnline);
        ap1.send({
            tags: [
                { ...template, mac: 'x y' },
                { ...template, mac: 42 },
                { ...template, mac: '0000aa000000000f' },
            ],
        });
        await waitFor(() => seen.includes('0000AA000000000F'));
        expect(seen.every(mac => /^[0-9A-F]{16}$/.test(mac))).to.equal(true);
        await client.getDbAll();
        expect(warnings.filter(text => text.includes('unexpected MAC format'))).to.have.length(3);
    });

    it('polls when WebSocket is not used', async () => {
        const poller = new ApClient('ap1', ap1.address, { timing: FAST, mode: 'poll', pollIntervalMs: 50 });
        let syncs = 0;
        poller.on('fullSync', () => syncs++);
        poller.start();
        await waitFor(() => syncs >= 2);
        poller.stop();
        expect(ap1.wsClientCount).to.equal(0);
    });
});

describe('ApClient connection attempts (D25)', () => {
    it('tries again after a failed connection attempt and connects once the AP is up', async () => {
        const probe = net.createServer();
        await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
        const port = (probe.address() as net.AddressInfo).port;
        await new Promise<void>(resolve => probe.close(() => resolve()));
        const { ap1, ap2 } = await startMockPair(3);
        const late = new ApClient('ap1', `127.0.0.1:${port}`, { timing: FAST, reconnectMinMs: 20, reconnectMaxMs: 40 });
        late.start();
        let running = false;
        try {
            await new Promise(resolve => setTimeout(resolve, 150));
            await ap1.stop();
            await ap1.start(port);
            running = true;
            await waitFor(() => late.isOnline, 3000);
        } finally {
            late.stop();
            if (running) {
                await ap1.stop();
            }
            await ap2.stop();
        }
    });
});

describe('ApClient reachability warnings (UA-04)', () => {
    async function freePort(): Promise<number> {
        const server = net.createServer();
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const port = (server.address() as net.AddressInfo).port;
        await new Promise<void>(resolve => server.close(() => resolve()));
        return port;
    }

    function collect(client: ApClient): { warnings: string[]; infos: string[] } {
        const seen = { warnings: [] as string[], infos: [] as string[] };
        client.on('warning', text => seen.warnings.push(text));
        client.on('info', text => seen.infos.push(text));
        return seen;
    }

    it('warns once when an AP is not reachable after the start', async () => {
        const port = await freePort();
        const client = new ApClient('ap9', `127.0.0.1:${port}`, {
            timing: FAST,
            reconnectMinMs: 20,
            reconnectMaxMs: 40,
        });
        const seen = collect(client);
        client.start();
        try {
            await new Promise(resolve => setTimeout(resolve, 500));
        } finally {
            client.stop();
        }
        expect(seen.warnings).to.deep.equal([`AP ap9 (127.0.0.1:${port}) not reachable: no connection; retrying`]);
    });

    it('warns once in polling mode as well', async () => {
        const port = await freePort();
        const client = new ApClient('ap9', `127.0.0.1:${port}`, { timing: FAST, mode: 'poll', pollIntervalMs: 30 });
        const seen = collect(client);
        client.start();
        try {
            await new Promise(resolve => setTimeout(resolve, 400));
        } finally {
            client.stop();
        }
        expect(seen.warnings).to.have.length(1);
        expect(seen.warnings[0]).to.match(
            new RegExp(`^AP ap9 \\(127\\.0\\.0\\.1:${port}\\) not reachable: .+; retrying$`),
        );
    });

    it('stays quiet during a short loss, warns after the limit and reports the return', async () => {
        const { ap1, ap2 } = await startMockPair(3);
        const options = { timing: FAST, reconnectMinMs: 20, reconnectMaxMs: 40, unreachableWarnMs: 400 };
        const client = new ApClient('ap1', ap1.address, options);
        const seen = collect(client);
        let running = true;
        client.start();
        try {
            await waitFor(() => client.isOnline);
            const port = ap1.port;
            await ap1.stop();
            running = false;
            await new Promise(resolve => setTimeout(resolve, 200));
            expect(seen.warnings).to.deep.equal([]);
            await waitFor(() => seen.warnings.length > 0, 2000);
            expect(seen.warnings[0]).to.match(/^AP ap1 \(127\.0\.0\.1:\d+\) not reachable for 1 min: .+; retrying$/);
            await ap1.start(port);
            running = true;
            await waitFor(() => client.isOnline, 3000);
            expect(seen.infos.filter(text => text.startsWith('AP ap1 reachable again after'))).to.have.length(1);
            expect(seen.warnings).to.have.length(1);
        } finally {
            client.stop();
            if (running) {
                await ap1.stop();
            }
            await ap2.stop();
        }
    });
});

describe('httpRequest with headersOnly', () => {
    it('ends after the headers without waiting for the body', async () => {
        let closed = false;
        const server = net.createServer(socket => {
            socket.once('data', () => {
                socket.write(
                    'HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: 100000\r\n\r\n',
                );
                socket.write(Buffer.alloc(10));
            });
            socket.on('close', () => {
                closed = true;
            });
            socket.on('error', () => undefined);
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const port = (server.address() as net.AddressInfo).port;
        try {
            const response = await httpRequest(`127.0.0.1:${port}`, {
                method: 'GET',
                path: '/current/0000AA000000000E.raw',
                timeoutMs: 2_000,
                headersOnly: true,
            });
            expect(response.status).to.equal(200);
            expect(response.headers['content-length']).to.equal('100000');
            expect(response.body).to.have.length(0);
            for (let i = 0; i < 50 && !closed; i++) {
                await new Promise(resolve => setTimeout(resolve, 10));
            }
            expect(closed).to.equal(true);
        } finally {
            server.close();
        }
    });
});

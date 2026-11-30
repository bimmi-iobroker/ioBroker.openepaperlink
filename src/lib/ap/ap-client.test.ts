import { expect } from 'chai';
import { startMockPair, type MockAp, type MockNetwork } from '../../../test/mock-ap/mock-ap';
import { ApClient, WriteBlockedError } from './ap-client';
import type { RequestAttempt } from './http-queue';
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

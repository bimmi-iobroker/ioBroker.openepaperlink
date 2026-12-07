import { expect } from 'chai';
import type { ApClient } from '../ap/ap-client';
import type { TagRecord, TagType } from '../ap/types';
import { TagRegistry } from '../tags/tag-registry';
import { PreviewService, type PreviewHost } from './preview-service';

const TAG = '0000AA0000000042';
const BWR = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] } as TagType['colortable'];
const G5_TYPE: TagType = { width: 16, height: 8, rotatebuffer: 0, bpp: 2, g5_compression: '29', colortable: BWR };

function record(overrides: Partial<TagRecord>): TagRecord {
    return {
        mac: TAG,
        hash: '00',
        lastseen: 1000,
        nextupdate: 0,
        nextcheckin: 2000,
        pending: 0,
        alias: 'Test',
        contentMode: 24,
        LQI: 100,
        RSSI: -60,
        temperature: 20,
        batteryMv: 2900,
        hwType: 1,
        wakeupReason: 0,
        capabilities: 0,
        modecfgjson: '{}',
        isexternal: false,
        apip: '0.0.0.0',
        rotate: 0,
        lut: 0,
        invert: 0,
        updatecount: 1,
        updatelast: 0,
        ch: 11,
        ver: 41,
        ...overrides,
    };
}

function setup(
    answers: (Buffer | Error)[],
    overrides: Partial<TagRecord> = {},
): {
    service: PreviewService;
    states: Map<string, ioBroker.StateValue>;
    warnings: string[];
    debugs: string[];
    decoded: { error?: string; ok: boolean }[];
} {
    const registry = new TagRegistry(['ap1']);
    registry.replaceAll('ap1', [record(overrides)]);
    const states = new Map<string, ioBroker.StateValue>();
    const warnings: string[] = [];
    const debugs: string[] = [];
    const decoded: { error?: string; ok: boolean }[] = [];
    const client = {
        getPreviewRaw: (): Promise<Buffer> => {
            const answer = answers.shift() ?? new Error('HTTP 404');
            return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
        },
    } as unknown as ApClient;
    const host: PreviewHost = {
        namespace: 'openepaperlink.0',
        log: {
            warn: (text: string) => warnings.push(text),
            debug: (text: string) => debugs.push(text),
            info: () => undefined,
            error: () => undefined,
            silly: () => undefined,
            level: 'info',
        },
        clients: new Map([['ap1', client]]),
        registry,
        setState: (id, value) => states.set(id, value),
        writeFileAsync: () => Promise.resolve(),
        tagType: () => Promise.resolve(G5_TYPE),
        setTimeout: () => undefined,
        onPreviewDecoded: (_mac, result) => {
            decoded.push({ error: result.error, ok: !!result.image });
            return Promise.resolve();
        },
    };
    return { service: new PreviewService(host), states, warnings, debugs, decoded };
}

const G5_WHITE = Buffer.from([6, 16, 0, 8, 0, 1, 0x28, 0x87, 0xff, 0xe0, 0x00]);

describe('Preview service', () => {
    it('stores a decoded G5 preview and clears the reason', async () => {
        const { service, states, warnings, decoded } = setup([G5_WHITE]);
        const url = await service.update(TAG);
        expect(url).to.equal(`/files/openepaperlink.0.previews/${TAG}-ap.png`);
        expect(states.get(`tags.${TAG}.preview.apUrl`)).to.equal(url);
        expect(states.get(`tags.${TAG}.preview.apError`)).to.equal('');
        expect(warnings).to.deep.equal([]);
        expect(decoded).to.deep.equal([{ error: undefined, ok: true }]);
    });

    it('writes the reason, clears the old picture and warns once per tag and reason', async () => {
        const broken = Buffer.from([6, 99, 0, 8, 0, 1, 0x00]);
        const { service, states, warnings } = setup([G5_WHITE, broken, broken, new Error('HTTP 404')]);
        await service.update(TAG);
        await service.update(TAG);
        expect(states.get(`tags.${TAG}.preview.apUrl`)).to.equal('');
        expect(String(states.get(`tags.${TAG}.preview.apError`))).to.match(/not decoded \(AP ap1\): G5 header 99x8/);
        await service.update(TAG);
        expect(warnings).to.have.length(1);
        await service.update(TAG);
        expect(states.get(`tags.${TAG}.preview.apError`)).to.equal('not readable (ap1: HTTP 404)');
        expect(warnings).to.have.length(2);
    });

    it('warns again after a success and a new failure', async () => {
        const { service, warnings } = setup([new Error('HTTP 404'), G5_WHITE, new Error('HTTP 404')]);
        await service.update(TAG);
        await service.update(TAG);
        await service.update(TAG);
        expect(warnings).to.have.length(2);
    });

    it('names the alias in the warning of a tag with a drawing AP', async () => {
        const { service, warnings } = setup([new Error('HTTP 404')]);
        await service.update(TAG);
        expect(warnings).to.deep.equal([`Tag "Test" (${TAG}): AP preview not readable (ap1: HTTP 404)`]);
    });

    it('logs only on debug when a tag without drawing AP has no preview at any AP (HTTP 404)', async () => {
        const { service, states, warnings, debugs } = setup([new Error('HTTP 404')], { contentMode: 0 });
        await service.update(TAG);
        expect(warnings).to.deep.equal([]);
        expect(debugs.some(line => line.includes('AP preview not readable (ap1: HTTP 404)'))).to.equal(true);
        expect(states.get(`tags.${TAG}.preview.apError`)).to.equal('not readable (ap1: HTTP 404)');
    });

    it('still warns for a tag without drawing AP when the AP fails otherwise', async () => {
        const { service, warnings } = setup([new Error('timeout')], { contentMode: 0 });
        await service.update(TAG);
        expect(warnings).to.have.length(1);
    });

    it('reads all tags one after the other', async () => {
        const { service, states } = setup([G5_WHITE]);
        await service.updateAll([TAG, '0000AA00000000FF']);
        expect(states.get(`tags.${TAG}.preview.apUrl`))
            .to.be.a('string')
            .and.not.equal('');
    });
});

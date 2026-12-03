import { expect } from 'chai';
import {
    CHECK_INTERVAL_MS,
    FirmwareHints,
    githubTestBases,
    type HintHost,
    checkFirmware,
    chooseRelease,
    hwTypeHex,
    isNewerVersion,
    nextCheckDelay,
    radioJsonPath,
    radioVersionOf,
    tagFirmwareOf,
    type GithubRelease,
} from './firmware-hints';

const ENV = 'DEMO_ENV';
const FULL = [{ name: 'binaries.json' }, { name: 'filesystem.json' }, { name: `${ENV}.bin` }];

function release(tag: string, extra: Partial<GithubRelease> = {}): GithubRelease {
    return { tag_name: tag, html_url: `https://example.invalid/releases/${tag}`, assets: FULL, ...extra };
}

describe('Firmware hints: choice and comparison', () => {
    it('compares major and minor as integers and ignores suffixes', () => {
        expect(isNewerVersion('2.100', '2.95')).to.equal(true);
        expect(isNewerVersion('3.1', '3.01')).to.equal(false);
        expect(isNewerVersion('v3.02', '3.01')).to.equal(true);
        expect(isNewerVersion('3.02-beta', '3.01')).to.equal(true);
        expect(isNewerVersion('3.01-beta', '3.01')).to.equal(false);
        expect(isNewerVersion('4.0', '3.99')).to.equal(true);
        expect(isNewerVersion('latest', '3.01')).to.equal(false);
        expect(isNewerVersion('3.02', '')).to.equal(false);
    });

    it('skips drafts, pre-releases, unreadable tags and releases without the needed files', () => {
        const list = [
            release('9.00', { draft: true }),
            release('8.00', { prerelease: true }),
            release('nightly'),
            release('7.00', { assets: [{ name: 'binaries.json' }, { name: `${ENV}.bin` }] }),
            release('6.00', {
                assets: [{ name: 'binaries.json' }, { name: 'filesystem.json' }, { name: 'OTHER.bin' }],
            }),
            release('5.00'),
            release('4.00'),
        ];
        expect(chooseRelease(list, ENV)).to.deep.equal({ tag: '5.00', url: 'https://example.invalid/releases/5.00' });
        expect(chooseRelease([], ENV)).to.equal(undefined);
    });

    it('takes the radio list like the AP interface: H2 before C6, none without radio', () => {
        expect(radioJsonPath({ C6: 1 })).to.equal('binaries/ESP32-C6/firmware_C6.json');
        expect(radioJsonPath({ C6: 1, H2: '1' })).to.equal('binaries/ESP32-H2/firmware_H2.json');
        expect(radioJsonPath({ C6: 0 })).to.equal(undefined);
        expect(radioJsonPath(undefined)).to.equal(undefined);
        expect(radioVersionOf([{}, {}, { version: '002A' }])).to.equal(42);
        expect(radioVersionOf([{}, {}])).to.equal(undefined);
        expect(radioVersionOf({})).to.equal(undefined);
    });

    it('reads the tag firmware by type, with four digits above 0xFF and the chroma variant', () => {
        const list = [
            {
                '01': { type: 'demo_a', version: '0010' },
                '0102': { type: 'demo_b', version: '0020' },
                33: { type: 'chroma_demo', version: '0005', type_1: 'chroma_demo_v1', version_1: '0007' },
            },
        ];
        expect(hwTypeHex(1)).to.equal('01');
        expect(hwTypeHex(0x102)).to.equal('0102');
        expect(tagFirmwareOf(list, 1, '0000AA0000000001')).to.equal(16);
        expect(tagFirmwareOf(list, 0x102, '0000AA0000000001')).to.equal(32);
        expect(tagFirmwareOf(list, 0x33, '0000000000000001')).to.equal(5);
        expect(tagFirmwareOf(list, 0x33, '0000200000000001')).to.equal(7);
        expect(tagFirmwareOf(list, 0x44, '0000AA0000000001')).to.equal(undefined);
        expect(tagFirmwareOf(undefined, 1, '0000AA0000000001')).to.equal(undefined);
    });

    it('waits 2 to 10 min after the start and 24 h after the last check', () => {
        const now = 1_000_000_000;
        expect(nextCheckDelay(undefined, now, 0)).to.equal(120_000);
        expect(nextCheckDelay(undefined, now, 0.999_999)).to.be.within(599_000, 600_000);
        expect(nextCheckDelay(now - 3_600_000, now, 0)).to.equal(CHECK_INTERVAL_MS - 3_600_000);
        expect(nextCheckDelay(now - 2 * CHECK_INTERVAL_MS, now, 0)).to.equal(120_000);
    });
});

describe('Firmware hints: requests', () => {
    it('asks three times for one repository, once per URL, and nothing else', async () => {
        const asked: string[] = [];
        const answers: Record<string, unknown> = {
            'https://api.example.invalid/repos/demo/fw/releases?per_page=10': [release('5.00')],
            'https://raw.example.invalid/demo/fw/5.00/binaries/ESP32-C6/firmware_C6.json': [
                {},
                {},
                { version: '0030' },
            ],
            'https://raw.example.invalid/demo/fw/master/binaries/Tag/tagotaversions.json': [
                { '01': { type: 'x', version: '0001' } },
            ],
        };
        const result = await checkFirmware(
            [
                { apKey: 'ap1', repo: 'demo/fw', env: ENV, radioJson: 'binaries/ESP32-C6/firmware_C6.json' },
                { apKey: 'ap2', repo: 'demo/fw', env: ENV, radioJson: 'binaries/ESP32-C6/firmware_C6.json' },
            ],
            {
                apiBase: 'https://api.example.invalid',
                rawBase: 'https://raw.example.invalid',
                getJson: url => {
                    asked.push(url);
                    return Promise.resolve(answers[url]);
                },
            },
        );
        expect(asked).to.have.length(3);
        expect(result.aps.map(ap => [ap.apKey, ap.release?.tag, ap.radioVersion])).to.deep.equal([
            ['ap1', '5.00', 48],
            ['ap2', '5.00', 48],
        ]);
        expect(result.tagLists.get('demo/fw')).to.deep.equal(answers[asked[2]]);
        expect(result.errors).to.deep.equal([]);
    });

    it('keeps going on 403 and 429 and reports them without a release', async () => {
        const result = await checkFirmware([{ apKey: 'ap1', repo: 'demo/fw', env: ENV }], {
            getJson: url => Promise.reject(new Error(url.includes('releases') ? 'HTTP 403' : 'HTTP 429')),
        });
        expect(result.aps[0].release).to.equal(undefined);
        expect(result.tagLists.size).to.equal(0);
        expect(result.errors).to.have.length(2);
        expect(result.errors[0]).to.contain('HTTP 403');
    });
});

describe('Firmware hints: service', () => {
    function makeHost(now: number): {
        host: HintHost & { random: () => number };
        states: Map<string, ioBroker.StateValue>;
        asked: string[];
        timers: { ms: number; callback: () => void }[];
        infos: string[];
    } {
        const states = new Map<string, ioBroker.StateValue>();
        const asked: string[] = [];
        const timers: { ms: number; callback: () => void }[] = [];
        const infos: string[] = [];
        const host = {
            log: { info: (text: string) => infos.push(text), debug: () => undefined },
            getState: (id: string) => Promise.resolve(states.get(id)),
            setState: (id: string, value: ioBroker.StateValue) => {
                states.set(id, value);
                return Promise.resolve();
            },
            aps: () => [
                {
                    apKey: 'ap1',
                    repo: 'demo/fw',
                    env: ENV,
                    radioJson: 'binaries/ESP32-C6/firmware_C6.json',
                    version: '3.01',
                    radioVersion: 37,
                },
            ],
            tags: () => [{ mac: '0000AA0000000001', hwType: 1, ver: 15, repo: 'demo/fw' }],
            hintedTags: () => Promise.resolve(['0000AA0000000002']),
            getJson: (url: string) => {
                asked.push(url);
                if (url.includes('releases')) {
                    return Promise.resolve([release('3.02')]);
                }
                if (url.includes('firmware_C6')) {
                    return Promise.resolve([{}, {}, { version: '0026' }]);
                }
                return Promise.resolve([{ '01': { type: 'demo', version: '0010' } }]);
            },
            setTimeout: (callback: () => void, ms: number) => timers.push({ ms, callback }),
            clearTimeout: () => undefined,
            now: () => now,
            random: () => 0,
        };
        return { host, states, asked, timers, infos };
    }

    it('asks nothing and clears the hints when switched off', async () => {
        const { host, states, asked, timers } = makeHost(1_000_000);
        states.set('aps.ap1.update.firmware', '3.02');
        await new FirmwareHints(host).start(false);
        expect(asked).to.deep.equal([]);
        expect(timers).to.deep.equal([]);
        expect(states.get('aps.ap1.update.firmware')).to.equal('');
        expect(states.get('tags.0000AA0000000001.info.firmwareUpdate')).to.equal(false);
        expect(states.get('tags.0000AA0000000002.info.firmwareLatest')).to.equal(null);
    });

    it('stores the time of a failed check too, so a restart does not ask again, and plans nothing after stop', async () => {
        const { host, states, timers } = makeHost(5_000_000);
        host.getJson = () => Promise.reject(new Error('HTTP 429'));
        const hints = new FirmwareHints(host);
        await hints.start(true);
        await hints.run();
        expect(states.get('aps.ap1.update.checked')).to.equal(5_000_000);
        expect(states.get('aps.ap1.update.firmware')).to.equal(undefined);
        const planned = timers.length;
        hints.stop();
        await hints.run();
        expect(timers).to.have.length(planned);
    });

    it('checks 2 min after the start, sets the hints and plans the next check in 24 h', async () => {
        const { host, states, asked, timers, infos } = makeHost(1_000_000);
        const hints = new FirmwareHints(host);
        await hints.start(true);
        expect(timers[0].ms).to.equal(120_000);
        await hints.run();
        expect(asked).to.have.length(3);
        expect(states.get('aps.ap1.update.firmware')).to.equal('3.02');
        expect(states.get('aps.ap1.update.firmwareAvailable')).to.equal(true);
        expect(states.get('aps.ap1.update.radioVersion')).to.equal(38);
        expect(states.get('aps.ap1.update.radioAvailable')).to.equal(true);
        expect(states.get('aps.ap1.update.checked')).to.equal(1_000_000);
        expect(states.get('tags.0000AA0000000001.info.firmwareLatest')).to.equal(16);
        expect(states.get('tags.0000AA0000000001.info.firmwareUpdate')).to.equal(true);
        expect(timers[timers.length - 1].ms).to.equal(CHECK_INTERVAL_MS);
        expect(infos).to.have.length(2);
        await hints.apply();
        expect(infos).to.have.length(2);
    });

    it('keeps the hint of the newest firmware read when comparisons overlap', async () => {
        const { host, states } = makeHost(1_000_000);
        const hints = new FirmwareHints(host);
        await hints.start(true);
        await hints.run();
        let version = '3.01';
        const aps = host.aps;
        host.aps = () => aps().map(ap => ({ ...ap, version }));
        let release: () => void = () => undefined;
        const slow = new Promise<void>(resolve => (release = resolve));
        const getState = host.getState;
        let first = true;
        host.getState = async id => {
            if (first && id === 'aps.ap1.update.firmware') {
                first = false;
                await slow;
            }
            return getState(id);
        };
        const before = hints.apply();
        version = '3.02';
        const after = hints.apply();
        await new Promise(resolve => setImmediate(resolve));
        release();
        await Promise.all([before, after]);
        expect(states.get('aps.ap1.update.firmwareAvailable')).to.equal(false);
    });

    it('does not ask again within 24 h after an adapter restart', async () => {
        const { host, states, timers } = makeHost(10 * CHECK_INTERVAL_MS);
        states.set('aps.ap1.update.checked', 10 * CHECK_INTERVAL_MS - 3_600_000);
        await new FirmwareHints(host).start(true);
        expect(timers[0].ms).to.equal(CHECK_INTERVAL_MS - 3_600_000);
    });
});

describe('Firmware hints: local double', () => {
    it('takes only loopback addresses from the development settings', () => {
        expect(
            githubTestBases({ OEPL_GITHUB_API: 'http://127.0.0.1:4000', OEPL_GITHUB_RAW: 'http://localhost:4001' }),
        ).to.deep.equal({
            apiBase: 'http://127.0.0.1:4000',
            rawBase: 'http://localhost:4001',
        });
        expect(
            githubTestBases({ OEPL_GITHUB_API: 'http://example.invalid', OEPL_GITHUB_RAW: 'http://127.0.0.1:1' }),
        ).to.equal(undefined);
        expect(githubTestBases({ OEPL_GITHUB_API: 'http://127.0.0.1:1' })).to.equal(undefined);
        expect(githubTestBases({})).to.equal(undefined);
    });
});

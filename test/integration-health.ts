import { expect } from 'chai';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { NEVER_TIMESTAMP, type TagRecord } from '../src/lib/ap/types';
import type { MockAp } from './mock-ap/mock-ap';

/** States, mock APs and adapter control of the monitoring suite. */
export interface HealthContext {
    ap1: MockAp;
    ap2: MockAp;
    state: (id: string) => Promise<ioBroker.StateValue | undefined>;
}

/** Local double of the GitHub API and of the raw file host, with invented releases and versions. */
export class FakeGithub {
    public readonly requests: { url: string; userAgent: string }[] = [];
    private server: http.Server | undefined;
    private port = 0;

    public get base(): string {
        return `http://127.0.0.1:${this.port}`;
    }

    public async start(): Promise<void> {
        this.server = http.createServer((req, res) => {
            const url = req.url ?? '/';
            this.requests.push({ url, userAgent: String(req.headers['user-agent'] ?? '') });
            const answer = this.answer(url);
            res.writeHead(answer === undefined ? 404 : 200, { 'Content-Type': 'application/json' });
            res.end(answer === undefined ? '{}' : JSON.stringify(answer));
        });
        await new Promise<void>(resolve => this.server!.listen(0, '127.0.0.1', resolve));
        this.port = (this.server.address() as AddressInfo).port;
    }

    public async stop(): Promise<void> {
        await new Promise<void>(resolve => (this.server ? this.server.close(() => resolve()) : resolve()));
    }

    private answer(url: string): unknown {
        const files = (env: string): { name: string }[] => [
            { name: 'binaries.json' },
            { name: 'filesystem.json' },
            { name: `${env}.bin` },
        ];
        if (url.startsWith('/repos/OpenEPaperLink/OpenEPaperLink/releases')) {
            return [
                {
                    tag_name: '9.90',
                    draft: false,
                    prerelease: true,
                    html_url: 'http://127.0.0.1/9.90',
                    assets: files('ESP32_S3_16_8_YELLOW_AP'),
                },
                {
                    tag_name: '3.02',
                    draft: false,
                    prerelease: false,
                    html_url: 'http://127.0.0.1/3.02',
                    assets: files('ESP32_S3_16_8_YELLOW_AP'),
                },
            ];
        }
        if (url === '/OpenEPaperLink/OpenEPaperLink/3.02/binaries/ESP32-C6/firmware_C6.json') {
            return [{}, {}, { version: '0027' }];
        }
        if (url === '/OpenEPaperLink/OpenEPaperLink/master/binaries/Tag/tagotaversions.json') {
            return [{ '01': { type: 'demo_type', version: '0030' }, 33: { type: 'demo_other', version: '0001' } }];
        }
        return undefined;
    }
}

/** Data directory of the instance in the test installation of `@iobroker/testing`. */
export function instanceDataDir(): string {
    return path.join(os.tmpdir(), 'test-iobroker.openepaperlink', 'iobroker-data', 'openepaperlink.0');
}

/**
 * Writes the development settings that point the firmware check to the GitHub double.
 *
 * @param github - running double
 */
export function writeGithubDevSettings(github: FakeGithub): void {
    fs.mkdirSync(instanceDataDir(), { recursive: true });
    fs.writeFileSync(
        path.join(instanceDataDir(), 'dev-settings.json'),
        JSON.stringify({ OEPL_GITHUB_API: github.base, OEPL_GITHUB_RAW: github.base }),
    );
}

/** Removes the development settings again. */
export function removeDevSettings(): void {
    fs.rmSync(path.join(instanceDataDir(), 'dev-settings.json'), { force: true });
}

const TAG_A = '0000AA000000000B';
const TAG_B = '0000AA000000000D';

/** Old AP log of the first run: a crash and a start before the adapter knew the AP. */
export const OLD_LOG = [
    '2026-01-01 03:56:00 Nightly reboot',
    '2026-01-01 03:56:08 Reboot. Reason: Software',
    '2026-01-01 08:10:00 Reboot. Reason: Panic',
    '2026-01-01 08:10:00 Crash in task demo_task, PC 0x40000000, cause 1, elf 00000000',
    '2026-01-01 08:10:00 Backtrace: 0x40000000 0x40000001',
    '2026-01-01 09:00:00 Reboot request by user',
    '2026-01-01 09:00:03 Reboot. Reason: Software',
    '',
].join('\n');

/**
 * Sets the mock APs up for the monitoring suite: firmware 3.01 with radio 37, uptime in the status messages, the old
 * log at AP 1, `maxsleep` 10 like the case of 2 December. The check-ins of the fixture are months old and a silent tag
 * stays watched: the two tags of the suite get a fresh check-in, the others sleep deeply, so only the two count.
 *
 * @param ap1 - first mock AP
 * @param ap2 - second mock AP
 */
export function prepareHealthAps(ap1: MockAp, ap2: MockAp): void {
    for (const ap of [ap1, ap2]) {
        ap.reportUptime = true;
        Object.assign(ap.sysinfo, {
            buildversion: '3.01',
            sha: '0000001',
            ap_version: 37,
            resetreason: 'Software',
            crashed: false,
        });
        ap.apConfig.maxsleep = 10;
        ap.apConfig.repo = 'OpenEPaperLink/OpenEPaperLink';
        ap.apConfig.stopsleep = 0;
        for (const [mac, tag] of ap.tags) {
            if (mac !== TAG_A && mac !== TAG_B) {
                tag.nextcheckin = NEVER_TIMESTAMP;
            } else {
                tag.lastseen = ap.apTime();
                tag.nextcheckin = ap.apTime() + 3600;
            }
        }
    }
    ap1.files.set('/log.txt', Buffer.from(OLD_LOG));
    ap1.startSysTimer(2000);
    ap2.startSysTimer(2000);
    ap2.files.set(
        '/log.txt',
        Buffer.from('2026-01-01 03:56:00 Nightly reboot\n2026-01-01 03:56:08 Reboot. Reason: Software\n'),
    );
}

function waitFor(check: () => Promise<boolean>, timeoutMs = 15000, guard?: () => Promise<void>): Promise<void> {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const tick = (): void => {
            (guard ? guard() : Promise.resolve()).then(check).then(ok => {
                if (ok) {
                    resolve();
                } else if (Date.now() - start > timeoutMs) {
                    reject(new Error('timeout waiting for condition'));
                } else {
                    setTimeout(tick, 200);
                }
            }, reject);
        };
        tick();
    });
}

function local(ap: MockAp, mac: string, lastseen: number, nextcheckin: number, external = false): void {
    const tag = ap.tags.get(mac) as TagRecord;
    Object.assign(tag, { lastseen, nextcheckin, isexternal: external });
    ap.emitTag(mac);
}

let incidentStart = 0;

/**
 * Defines the tests of the monitoring suite; they build on each other and run in this order.
 *
 * @param getContext - context once the adapter runs
 * @param github - GitHub double
 */
export function defineHealthTests(getContext: () => HealthContext, github: FakeGithub): void {
    it('notes the start on the first run without reporting old crashes', async function () {
        this.timeout(60000);
        const { ap1, state } = getContext();
        await waitFor(
            async () =>
                (await state('aps.ap1.health.logMark')) !== null &&
                (await state('aps.ap1.health.logMark')) !== undefined,
            30000,
        );
        expect(await state('aps.ap1.health.logMark')).to.equal('2026-01-01 09:00:03 Reboot. Reason: Software');
        expect(await state('aps.ap1.health.crashCount')).to.equal(0);
        expect(await state('aps.ap1.health.crashed')).to.equal(false);
        expect(await state('aps.ap1.health.noCheckin')).to.equal(false);
        expect(await state('aps.ap1.health.radioDown')).to.equal(false);
        expect(Math.abs(Number(await state('aps.ap1.health.bootTime')) - ap1.bootAtMs)).to.be.below(3000);
        await waitFor(async () => typeof (await state('aps.ap1.info.radioRead')) === 'number');
        expect(await state('aps.ap1.info.radioVersion')).to.equal(37);
    });

    it('shows firmware hints from the release list and the tag versions, with three requests', async function () {
        this.timeout(30000);
        const { state } = getContext();
        await waitFor(async () => (await state('aps.ap2.update.radioAvailable')) === true, 20000);
        expect(await state('aps.ap1.update.firmware')).to.equal('3.02');
        expect(await state('aps.ap1.update.firmwareAvailable')).to.equal(true);
        expect(await state('aps.ap1.update.radioVersion')).to.equal(39);
        expect(await state('aps.ap1.update.radioAvailable')).to.equal(true);
        expect(await state('aps.ap2.update.firmware')).to.equal('3.02');
        await waitFor(async () => (await state(`tags.0000AA0000000004.info.firmwareUpdate`)) === true);
        expect(await state(`tags.0000AA0000000004.info.firmwareLatest`)).to.equal(48);
        expect(github.requests).to.have.length(3);
        expect(github.requests.every(request => request.userAgent.startsWith('ioBroker.openepaperlink/'))).to.equal(
            true,
        );
    });

    it('warns when no tag checks in, with the data of the case of 2 December', async function () {
        this.timeout(30000);
        const { ap1, state } = getContext();
        const t0 = ap1.apTime();
        incidentStart = t0;
        local(ap1, TAG_A, t0 - 554, t0 - 554 + 600);
        local(ap1, TAG_B, t0, t0 + 600);
        await waitFor(async () => (await state('aps.ap1.health.watchedTags')) === 2);
        ap1.clockOffsetSec = 24 * 60 + 50;
        ap1.sendSys();
        await new Promise(resolve => setTimeout(resolve, 1500));
        expect(await state('aps.ap1.health.noCheckin')).to.equal(false);
        ap1.clockOffsetSec = 25 * 60 + 10;
        ap1.sendSys();
        await waitFor(async () => (await state('aps.ap1.health.noCheckin')) === true);
        expect(await state('aps.ap1.health.lastCheckin')).to.equal(t0 * 1000);
        ap1.clockOffsetSec = 32 * 60;
        local(ap1, TAG_B, t0 + 32 * 60, t0 + 42 * 60);
        await waitFor(async () => (await state('aps.ap1.health.noCheckin')) === false);
    });

    it('still warns when the tags move to the other AP, and the other AP does not', async function () {
        this.timeout(30000);
        const { ap1, ap2, state } = getContext();
        const t0 = incidentStart;
        ap1.clockOffsetSec = 32 * 60;
        ap2.clockOffsetSec = 50 * 60;
        for (const mac of [TAG_A, TAG_B]) {
            local(ap1, mac, t0 + 50 * 60, t0 + 51 * 60, true);
            local(ap2, mac, t0 + 50 * 60, t0 + 60 * 60);
        }
        ap1.clockOffsetSec = 58 * 60;
        ap1.sendSys();
        ap2.sendSys();
        await waitFor(async () => (await state('aps.ap2.health.watchedTags')) === 2);
        await waitFor(async () => (await state('aps.ap1.health.noCheckin')) === true);
        expect(await state('aps.ap2.health.noCheckin')).to.equal(false);
    });

    it('reports a crash with silent connection loss once, with the crash line of the AP log', async function () {
        this.timeout(90000);
        const { ap1, state } = getContext();
        ap1.restart({
            reason: 'Panic',
            crashed: true,
            close: 'silent',
            logLines: [
                'Reboot. Reason: Panic',
                'Crash in task demo_task, PC 0x40000002, cause 1, elf 00000000',
                'Backtrace: 0x40000002 0x40000003',
            ],
        });
        await waitFor(async () => (await state('aps.ap1.health.crashCount')) === 1, 60000);
        expect(await state('aps.ap1.health.crashed')).to.equal(true);
        expect(await state('aps.ap1.health.restartReason')).to.equal('crash');
        expect(await state('aps.ap1.health.lastCrashText')).to.equal(
            'Crash in task demo_task, PC 0x40000002, cause 1, elf 00000000',
        );
    });

    it('notes a nightly restart without warning', async function () {
        this.timeout(90000);
        const { ap2, state } = getContext();
        const before = await state('aps.ap2.health.lastRestart');
        const textBefore = await state('aps.ap2.health.restartText');
        ap2.restart({ close: 'clean', logLines: ['Nightly reboot', 'Reboot. Reason: Software'] });
        await waitFor(async () => (await state('aps.ap2.health.restartText')) !== textBefore, 60000);
        expect(await state('aps.ap2.health.lastRestart')).not.to.equal(before);
        expect(await state('aps.ap2.health.restartReason')).to.equal('nightly');
        expect(await state('aps.ap2.health.crashed')).to.equal(false);
        expect(await state('aps.ap2.health.noCheckin')).to.equal(false);
    });

    it('reads the new versions after an update without connection loss', async function () {
        this.timeout(90000);
        const { ap2, state } = getContext();
        const restartAt = Date.now();
        ap2.restart({
            close: 'none',
            uptimeSec: 2,
            logLines: ['Reboot. Reason: Software'],
            sysinfo: { buildversion: '3.02', sha: '0000002', ap_version: 38 },
        });
        await waitFor(async () => Number(await state('aps.ap2.info.radioRead')) >= restartAt, 75000);
        expect(await state('aps.ap2.info.firmware')).to.equal('3.02');
        expect(await state('aps.ap2.info.sha')).to.equal('0000002');
        expect(await state('aps.ap2.info.radioVersion')).to.equal(38);
        await waitFor(async () => (await state('aps.ap2.health.restartReason')) === 'update', 30000);
        await waitFor(async () => (await state('aps.ap2.update.firmwareAvailable')) === false);
    });

    it('never writes radio version 0 while the radio starts and reads it again once online', async function () {
        this.timeout(120000);
        const { ap2, state } = getContext();
        const restartAt = Date.now();
        ap2.sysinfo.ap_version = 39;
        ap2.restart({ close: 'silent', radioDelayMs: 8000, uptimeSec: 5 });
        const guard = async (): Promise<void> => {
            expect(await state('aps.ap2.info.radioVersion')).not.to.equal(0);
        };
        await waitFor(async () => Number(await state('aps.ap2.info.radioRead')) >= restartAt, 100000, guard);
        expect(await state('aps.ap2.info.radioVersion')).to.equal(39);
        expect(await state('aps.ap2.health.radioDown')).to.equal(false);
    });

    it('uses only reading endpoints and no extra AP settings request', () => {
        const { ap1, ap2 } = getContext();
        for (const ap of [ap1, ap2]) {
            expect(ap.calls.filter(call => call.method !== 'GET')).to.deep.equal([]);
            expect(ap.callsTo('/get_ap_config')).to.have.length(ap.connects);
            expect(ap.callsTo('/edit?edit=%2Flog.txt').length).to.be.at.most(2);
        }
    });
}

/**
 * Tests of the second monitoring suite: the adapter starts after an AP crash it did not see, with the states of an
 * earlier run, and with a firmware check done an hour ago.
 *
 * @param getContext - context once the adapter runs
 * @param github - GitHub double
 */
export function defineHealthRestartTests(getContext: () => HealthContext, github: FakeGithub): void {
    it('reports a crash before its own start once, with the lines after the stored mark', async function () {
        this.timeout(90000);
        const { state } = getContext();
        await waitFor(async () => (await state('aps.ap1.health.crashCount')) === 2, 60000);
        expect(await state('aps.ap1.health.crashed')).to.equal(true);
        expect(await state('aps.ap1.health.lastCrashText')).to.contain('0x40000004');
        expect(await state('aps.ap1.health.logMark')).to.contain('Reboot. Reason: Panic');
        await waitFor(
            async () =>
                (await state('aps.ap2.health.crashCount')) === 0 && (await state('aps.ap2.health.crashed')) === false,
        );
    });

    it('does not ask GitHub again within 24 h after its own restart', async function () {
        this.timeout(20000);
        await new Promise(resolve => setTimeout(resolve, 5000));
        expect(github.requests).to.deep.equal([]);
    });
}

/**
 * States of an earlier run (crash count 1, mark on the start before the crash, firmware check an hour ago) and an AP
 * crash the adapter did not see.
 *
 * @param ap1 - first mock AP
 * @param ap2 - second mock AP
 * @param setState - writes a state of the instance
 */
export async function prepareEarlierRun(
    ap1: MockAp,
    ap2: MockAp,
    setState: (id: string, value: ioBroker.StateValue) => Promise<void>,
): Promise<void> {
    const mark = '2026-01-01 09:00:03 Reboot. Reason: Software';
    await setState('aps.ap1.health.bootTime', ap1.bootAtMs);
    await setState('aps.ap1.health.logMark', mark);
    await setState('aps.ap1.health.crashCount', 1);
    await setState('aps.ap1.health.lastCrash', ap1.bootAtMs - 86_400_000);
    await setState('aps.ap1.info.firmware', '3.01');
    await setState('aps.ap1.info.sha', '0000001');
    await setState('aps.ap2.health.bootTime', ap2.bootAtMs);
    await setState('aps.ap2.health.logMark', '2026-01-01 03:56:08 Reboot. Reason: Software');
    for (const key of ['ap1', 'ap2']) {
        await setState(`aps.${key}.update.checked`, Date.now() - 3_600_000);
    }
    ap1.restart({
        reason: 'Panic',
        crashed: true,
        close: 'silent',
        uptimeSec: 120,
        logLines: ['Reboot. Reason: Panic', 'Crash in task demo_task, PC 0x40000004, cause 1, elf 00000000'],
    });
}

import { expect } from 'chai';
import type { ApFirmware } from './firmware';
import { HealthService, RADIO_DOWN_MS, type HealthCategory, type HealthEnd, type HealthHost } from './health-service';
import type { OpenLine } from '../monitor/monitor-service';
import type { SysStatus, TagRecord } from './types';

const START = Date.UTC(2026, 0, 1, 12, 0, 0);
const AP_EPOCH = START / 1000;

class FakeHost implements HealthHost {
    public states = new Map<string, ioBroker.StateValue>();
    public notes: { category: HealthCategory; message: string; facts?: OpenLine }[] = [];
    public ends: { of: HealthEnd; apKey: string; mac?: string; durationMs?: number }[] = [];
    public resolved = (of: HealthEnd, subject: { apKey: string; mac?: string }, durationMs?: number): void => {
        this.ends.push({ of, apKey: subject.apKey, mac: subject.mac, durationMs });
    };
    public warnings: string[] = [];
    public infos: string[] = [];
    public logs: Record<string, string> = { '/log.txt': '', '/logold.txt': '' };
    public logReads: string[] = [];
    public reads: { apKey: string; at: number }[] = [];
    public setting = 0;
    public maxSleep: number | undefined = 10;
    public log = {
        info: (text: string) => this.infos.push(text),
        warn: (text: string) => this.warnings.push(text),
        debug: () => undefined,
    };
    public getState = (id: string): Promise<ioBroker.StateValue | undefined> => Promise.resolve(this.states.get(id));
    public setState = (id: string, value: ioBroker.StateValue): Promise<void> => {
        this.states.set(id, value);
        return Promise.resolve();
    };
    public prepareTag = (): Promise<boolean> => Promise.resolve(true);
    public defaults = new Set<string>();
    public confirmed: string[] = [];
    public confirmDefault = (id: string, value: ioBroker.StateValue): Promise<void> => {
        if (!this.states.has(id) || this.defaults.has(id)) {
            this.defaults.delete(id);
            this.states.set(id, value);
            this.confirmed.push(id);
        }
        return Promise.resolve();
    };
    public notify = (category: HealthCategory, message: string, facts?: OpenLine): void => {
        this.notes.push({ category, message, facts });
    };
    public readLog = (_apKey: string, file: '/log.txt' | '/logold.txt'): Promise<string> => {
        this.logReads.push(file);
        return Promise.resolve(this.logs[file]);
    };
    public requestFirmwareRead = (apKey: string, at: number): void => {
        this.reads.push({ apKey, at });
    };
    public maxSleepMin = (): number | undefined => this.maxSleep;
    public watchSetting = (): number => this.setting;
    public poll = false;
    public pollMode = (): boolean => this.poll;
    public tagName = (): string => '';
}

function firmware(readAt: number, extra: Partial<ApFirmware> = {}): ApFirmware {
    return {
        version: '3.01',
        sha: 'abc',
        radioVersion: 37,
        radioPending: false,
        resetReason: 'Software',
        crashed: false,
        readAt,
        ...extra,
    };
}

function tag(mac: string, lastseen: number, nextcheckin: number): TagRecord {
    return {
        mac,
        hash: '',
        lastseen,
        nextupdate: 0,
        nextcheckin,
        pending: 0,
        alias: '',
        contentMode: 22,
        LQI: 0,
        RSSI: 0,
        temperature: 0,
        batteryMv: 0,
        hwType: 1,
        wakeupReason: 0,
        capabilities: 0,
        modecfgjson: '',
        isexternal: false,
        apip: '',
        rotate: 0,
        lut: 0,
        invert: 0,
        updatecount: 0,
        updatelast: 0,
        ch: 11,
        ver: 1,
    };
}

async function startedService(host: FakeHost, uptimeSec = 3600): Promise<HealthService> {
    const service = new HealthService(host);
    await service.attach('ap1');
    service.onOnline('ap1', true);
    await service.onSys('ap1', { uptime: uptimeSec, apstate: 1, currtime: AP_EPOCH }, START);
    await service.onFirmwareRead('ap1', firmware(START));
    await service.onFullSync('ap1', [], START);
    return service;
}

describe('AP health service', () => {
    it('sets a baseline on the first run and reports no old crash', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = [
            '2026-01-01 10:00:00 Reboot. Reason: Panic',
            '2026-01-01 10:00:00 Crash in task demo, PC 0x0',
            '2026-01-01 11:00:00 Reboot request by user',
            '2026-01-01 11:00:05 Reboot. Reason: Software',
        ].join('\n');
        await startedService(host);
        expect(host.states.get('aps.ap1.health.logMark')).to.equal('2026-01-01 11:00:05 Reboot. Reason: Software');
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(0);
        expect(host.states.get('aps.ap1.health.bootTime')).to.equal(START - 3_600_000);
        expect(host.states.get('aps.ap1.health.crashed')).to.equal(false);
        expect(host.warnings).to.deep.equal([]);
        expect(host.notes).to.deep.equal([]);
    });

    it('counts a crash series between two connections and sends one warning and one notification', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 11:00:05 Reboot. Reason: Software';
        const service = await startedService(host);
        host.logs['/log.txt'] += [
            '',
            '2026-01-01 12:30:00 Reboot. Reason: Panic',
            '2026-01-01 12:30:00 Crash in task demo_task, PC 0x1',
            '2026-01-01 12:31:00 Reboot. Reason: Panic',
            '2026-01-01 12:31:00 Crash in task demo_task, PC 0x2',
            '2026-01-01 12:32:00 Reboot. Reason: Task Watchdog',
        ].join('\n');
        const later = START + 3 * 3_600_000;
        service.onOnline('ap1', false);
        service.onOnline('ap1', true);
        await service.onSys('ap1', { uptime: 20, apstate: 6 }, later);
        await service.onFirmwareRead('ap1', firmware(later + 5000, { resetReason: 'Task Watchdog', crashed: true }));
        expect(host.warnings).to.deep.equal([]);
        await service.onFirmwareRead('ap1', firmware(later + 30_000, { resetReason: 'Task Watchdog', crashed: true }));
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(3);
        expect(host.states.get('aps.ap1.health.crashed')).to.equal(true);
        expect(host.states.get('aps.ap1.health.lastCrashText')).to.equal('Crash in task demo_task, PC 0x2');
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('watchdog');
        expect(host.warnings).to.have.length(1);
        expect(host.notes.map(note => note.category)).to.deep.equal(['apCrash']);
        await service.onFirmwareRead('ap1', firmware(later + 90_000, { resetReason: 'Task Watchdog', crashed: true }));
        expect(host.notes).to.have.length(1);
    });

    it('reports nightly, user and update restarts without warning or notification', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 11:00:05 Reboot. Reason: Software';
        const service = await startedService(host);
        const restart = async (at: number, line: string, extra: Partial<ApFirmware> = {}): Promise<void> => {
            host.logs['/log.txt'] += `\n${line}`;
            await service.onSys('ap1', { uptime: 50, apstate: 1 }, at);
            await service.onFirmwareRead('ap1', firmware(at, extra));
        };
        service.onApError('ap1', 'REBOOTING', START + 3_600_000 - 55_000);
        await restart(
            START + 3_600_000,
            '2026-01-01 03:56:00 Nightly reboot\n2026-01-01 03:56:08 Reboot. Reason: Software',
        );
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('nightly');
        expect(host.states.get('aps.ap1.health.restartText')).to.contain('announced by the AP');
        await restart(
            START + 3 * 3_600_000,
            '2026-01-01 15:00:00 Reboot request by user\n2026-01-01 15:00:03 Reboot. Reason: Software',
        );
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('user');
        await restart(START + 5 * 3_600_000, '2026-01-01 17:00:03 Reboot. Reason: Software', { version: '3.02' });
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('update');
        expect(host.states.get('aps.ap1.health.crashed')).to.equal(false);
        expect(host.warnings).to.deep.equal([]);
        expect(host.notes).to.deep.equal([]);
        expect(host.infos).to.have.length(3);
    });

    it('reads the AP log at most twice an hour and still reports the crash', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 11:00:05 Reboot. Reason: Software';
        const service = await startedService(host);
        const readsBefore = host.logReads.length;
        for (let i = 1; i <= 4; i++) {
            const at = START + 3_600_000 + i * 120_000;
            await service.onSys('ap1', { uptime: 50, apstate: 1 }, at);
            await service.onFirmwareRead('ap1', firmware(at, { resetReason: 'Panic', crashed: true }));
        }
        const reads = host.logReads.slice(readsBefore).filter(file => file === '/log.txt');
        expect(reads).to.have.length(2);
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(4);
        expect(host.notes.filter(note => note.category === 'apCrash')).to.have.length(4);
    });

    it('does not report a crash again that was reported before the adapter restarted', async () => {
        const host = new FakeHost();
        host.states.set('aps.ap1.health.bootTime', START - 7_200_000);
        host.states.set('aps.ap1.health.logMark', 'x');
        host.states.set('aps.ap1.health.lastCrash', START - 3_600_000);
        host.states.set('aps.ap1.health.crashCount', 1);
        const service = new HealthService(host);
        await service.attach('ap1');
        service.onOnline('ap1', true);
        await service.onSys('ap1', { uptime: 3600, apstate: 1 }, START);
        await service.onFirmwareRead('ap1', firmware(START, { resetReason: 'Panic', crashed: true }));
        expect(host.states.get('aps.ap1.health.bootTime')).to.equal(START - 3_600_000);
        expect(host.notes).to.deep.equal([]);
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(1);
    });

    it('notifies once when the tags fall silent and not when they come back', async () => {
        const host = new FakeHost();
        const service = await startedService(host);
        await service.onTag('ap1', tag('0000AA0000000101', AP_EPOCH, AP_EPOCH + 600), START);
        const at = (min: number): number => START + min * 60_000;
        const sys = (min: number): SysStatus => ({
            uptime: 3600 + min * 60,
            apstate: 1,
            currtime: AP_EPOCH + min * 60,
        });
        await service.onSys('ap1', sys(24), at(24));
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(false);
        await service.onSys('ap1', sys(26), at(26));
        await service.onSys('ap1', sys(27), at(27));
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
        expect(host.states.get('aps.ap1.health.watchedTags')).to.equal(1);
        expect(host.notes.map(note => note.category)).to.deep.equal(['apNoCheckin']);
        await service.onTag('ap1', tag('0000AA0000000101', AP_EPOCH + 32 * 60, AP_EPOCH + 42 * 60), at(32));
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(false);
        expect(host.notes).to.have.length(1);
        expect(host.infos.some(text => text.includes('check in again'))).to.equal(true);
        expect(host.notes[0].facts).to.include({ kind: 'apNoCheckin', apKey: 'ap1', watched: 1 });
        expect(host.ends).to.deep.equal([{ of: 'apNoCheckin', apKey: 'ap1', mac: undefined, durationMs: 6 * 60_000 }]);
    });

    it('stays quiet with the watch off, while offline and right after an AP start', async () => {
        const host = new FakeHost();
        host.setting = -1;
        const service = await startedService(host, 30);
        await service.onTag('ap1', tag('0000AA0000000101', AP_EPOCH - 7200, AP_EPOCH - 6600), START);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(false);
        host.setting = 0;
        await service.tick(START + 60_000);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(false);
        service.onOnline('ap1', false);
        await service.tick(START + 7_200_000);
        expect(host.notes).to.deep.equal([]);
    });

    it('notifies once when the radio stays offline for 10 min', async () => {
        const host = new FakeHost();
        const service = await startedService(host);
        await service.onSys('ap1', { uptime: 3700, apstate: 2, currtime: AP_EPOCH + 100 }, START + 100_000);
        await service.tick(START + 100_000 + RADIO_DOWN_MS - 1000);
        expect(host.states.get('aps.ap1.health.radioDown')).to.equal(false);
        await service.tick(START + 100_000 + RADIO_DOWN_MS);
        await service.tick(START + 100_000 + RADIO_DOWN_MS + 60_000);
        expect(host.states.get('aps.ap1.health.radioDown')).to.equal(true);
        await service.onRadioState('ap1', 1, START + 100_000 + RADIO_DOWN_MS + 120_000);
        expect(host.states.get('aps.ap1.health.radioDown')).to.equal(false);
        expect(host.notes.map(note => note.category)).to.deep.equal(['apRadioDown']);
        expect(host.notes[0].facts).to.deep.equal({ kind: 'apRadioDown', apKey: 'ap1', sinceMs: START + 100_000 });
        expect(host.ends).to.deep.equal([
            { of: 'apRadioDown', apKey: 'ap1', mac: undefined, durationMs: RADIO_DOWN_MS + 120_000 },
        ]);
    });

    it('asks for a firmware read 45 s after the AP start', async () => {
        const host = new FakeHost();
        const service = await startedService(host);
        await service.onSys('ap1', { uptime: 10, apstate: 6 }, START + 600_000);
        expect(host.reads[host.reads.length - 1]).to.deep.equal({ apKey: 'ap1', at: START + 590_000 + 45_000 });
    });
});

describe('AP health service: findings of the review', () => {
    it('does not count an old crash again after a restart evaluated without the AP log', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 03:56:00 Nightly reboot\n2026-01-01 11:00:05 Reboot. Reason: Software';
        const service = await startedService(host);
        host.readLog = () => Promise.reject(new Error('HTTP 500'));
        const crashAt = START + 7_200_000;
        await service.onSys('ap1', { uptime: 50, apstate: 1 }, crashAt);
        await service.onFirmwareRead('ap1', firmware(crashAt, { resetReason: 'Panic', crashed: true }));
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(1);
        host.readLog = (_apKey, file) => Promise.resolve(host.logs[file]);
        host.logs['/log.txt'] += [
            '',
            '2026-01-01 13:00:00 Reboot. Reason: Panic',
            '2026-01-01 13:00:00 Crash in task demo, PC 0x1',
            '2026-01-01 15:00:00 Nightly reboot',
            '2026-01-01 15:00:08 Reboot. Reason: Software',
        ].join('\n');
        const nightlyAt = START + 4 * 3_600_000;
        await service.onSys('ap1', { uptime: 50, apstate: 1 }, nightlyAt);
        await service.onFirmwareRead('ap1', firmware(nightlyAt));
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('nightly');
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(1);
        expect(host.notes).to.have.length(1);
    });

    it('waits with the first-run baseline until the AP log can be read', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] =
            '2026-01-01 08:00:00 Reboot. Reason: Panic\n2026-01-01 09:00:00 Reboot. Reason: Software';
        const service = new HealthService(host);
        await service.attach('ap1');
        service.onOnline('ap1', true);
        (service as unknown as { aps: Map<string, { logReads: number[] }> }).aps.get('ap1')!.logReads = [START, START];
        await service.onSys('ap1', { uptime: 3600, apstate: 1 }, START);
        await service.onFirmwareRead('ap1', firmware(START));
        expect(host.states.get('aps.ap1.health.logMark')).to.equal(undefined);
        expect(host.reads[host.reads.length - 1].at).to.equal(START + 3_600_000);
        await service.onFirmwareRead('ap1', firmware(START + 3_600_000));
        expect(host.states.get('aps.ap1.health.logMark')).to.equal('2026-01-01 09:00:00 Reboot. Reason: Software');
        expect(host.notes).to.deep.equal([]);
    });

    it('keeps the version of the last start, so an update with reconnect counts as update', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 03:56:00 Nightly reboot\n2026-01-01 11:00:05 Reboot. Reason: Software';
        const service = await startedService(host);
        const at = START + 7_200_000;
        service.onOnline('ap1', false);
        service.onOnline('ap1', true);
        await service.onFirmwareRead('ap1', firmware(at, { version: '3.02' }));
        await service.onSys('ap1', { uptime: 60, apstate: 1 }, at + 100);
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('update');
    });

    it('neither clears nor repeats the silence warning before the first full sync after a start', async () => {
        const host = new FakeHost();
        host.states.set('aps.ap1.health.noCheckin', true);
        host.states.set('aps.ap1.health.bootTime', START - 3_600_000);
        host.states.set('aps.ap1.health.logMark', 'x');
        const service = new HealthService(host);
        await service.attach('ap1');
        service.onOnline('ap1', true);
        await service.onSys('ap1', { uptime: 3600, apstate: 1, currtime: AP_EPOCH }, START);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
        await service.onFullSync('ap1', [tag('0000AA0000000101', AP_EPOCH - 3600, AP_EPOCH - 3000)], START);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
        expect(host.notes).to.deep.equal([]);
        expect(host.infos.filter(text => text.includes('no tags left'))).to.deep.equal([]);
    });

    it('counts every request of the AP log against the limit and reads logold.txt only when needed', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 11:00:05 Reboot. Reason: Software';
        await startedService(host);
        expect(host.logReads).to.deep.equal(['/log.txt', '/logold.txt']);
    });

    it('notices a new crash flag in poll mode at once, after a baseline on the first read', async () => {
        const host = new FakeHost();
        host.poll = true;
        host.logs['/log.txt'] =
            '2026-01-01 08:00:00 Reboot. Reason: Panic\n2026-01-01 09:00:00 Reboot. Reason: Software';
        const service = new HealthService(host);
        await service.attach('ap1');
        service.onOnline('ap1', true);
        await service.onFirmwareRead('ap1', firmware(START));
        expect(host.states.get('aps.ap1.health.logMark')).to.equal('2026-01-01 09:00:00 Reboot. Reason: Software');
        host.logs['/log.txt'] +=
            '\n2026-01-01 14:00:00 Reboot. Reason: Panic\n2026-01-01 14:00:00 Crash in task demo, PC 0x9';
        await service.onFirmwareRead('ap1', firmware(START + 7_200_000, { resetReason: 'Panic', crashed: true }));
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(1);
        expect(host.states.get('aps.ap1.health.lastCrashText')).to.equal('Crash in task demo, PC 0x9');
    });
});

describe('AP health service: crash loop', () => {
    it('counts a second restart within 60 s by the uptime going back', async () => {
        const host = new FakeHost();
        host.logs['/log.txt'] = '2026-01-01 03:56:00 Nightly reboot\n2026-01-01 11:00:05 Reboot. Reason: Software';
        const service = await startedService(host);
        const first = START + 7_200_000;
        await service.onSys('ap1', { uptime: 50, apstate: 1 }, first);
        await service.onFirmwareRead('ap1', firmware(first, { resetReason: 'Panic', crashed: true }));
        await service.onSys('ap1', { uptime: 2, apstate: 1 }, first + 5_000);
        await service.onSys('ap1', { uptime: 50, apstate: 1 }, first + 53_000);
        await service.onFirmwareRead('ap1', firmware(first + 53_000, { resetReason: 'Panic', crashed: true }));
        expect(host.states.get('aps.ap1.health.crashCount')).to.equal(2);
    });
});

describe('status.noCheckin without the default of the js-controller (UA-30)', () => {
    const MAC = '0000021EAABBCCDD';
    const ID = `tags.${MAC}.status.noCheckin`;
    const fresh = (): TagRecord => tag(MAC, AP_EPOCH - 60, AP_EPOCH + 540);

    it('confirms false after the first full sync when only the default value is there', async () => {
        const host = new FakeHost();
        host.states.set(ID, false);
        host.defaults.add(ID);
        const service = await startedService(host);
        await service.onFullSync('ap1', [fresh()], START);
        expect(host.confirmed).to.deep.equal([ID]);
        expect(host.states.get(ID)).to.equal(false);
    });

    it('keeps a reported silence and confirms only once per run', async () => {
        const host = new FakeHost();
        host.states.set(ID, true);
        const service = await startedService(host);
        service.restoreTagSilence(MAC, (AP_EPOCH - 60) * 1000);
        await service.onFullSync('ap1', [fresh()], START);
        expect(host.states.get(ID)).to.equal(true);

        const other = new FakeHost();
        other.defaults.add(ID);
        other.states.set(ID, false);
        const second = await startedService(other);
        await second.onFullSync('ap1', [fresh()], START);
        other.defaults.add(ID);
        await second.onFullSync('ap1', [fresh()], START + 60_000);
        expect(other.confirmed).to.deep.equal([ID]);
    });
});

import { expect } from 'chai';
import type { ApFirmware } from './firmware';
import { HealthService, type HealthCategory, type HealthHost } from './health-service';
import { shortTimeText } from './health-texts';
import type { SysStatus, TagRecord } from './types';

const START = Date.UTC(2026, 0, 1, 12, 0, 0);
const AP_EPOCH = START / 1000;
const HOUR = 3_600_000;

class FakeHost implements HealthHost {
    public states = new Map<string, ioBroker.StateValue>();
    public notes: { category: HealthCategory; message: string }[] = [];
    public logs: Record<string, string> = { '/log.txt': '', '/logold.txt': '' };
    public infos: string[] = [];
    public warnings: string[] = [];
    public setting = 0;
    public log = {
        info: (text: string) => this.infos.push(text),
        warn: (text: string) => this.warnings.push(text),
        debug: () => undefined,
    };
    public getState = (id: string): Promise<ioBroker.StateValue | undefined> => Promise.resolve(this.states.get(id));
    public prepared = new Set<string>();
    public unprepared: string[] = [];
    public objectless = new Set<string>();
    public setState = (id: string, value: ioBroker.StateValue): Promise<void> => {
        const tagMac = /^tags\.([^.]+)\./.exec(id)?.[1];
        if (tagMac !== undefined && !this.prepared.has(tagMac)) {
            this.unprepared.push(id);
        }
        this.states.set(id, value);
        return Promise.resolve();
    };
    public prepareTag = (mac: string): Promise<boolean> => {
        if (this.objectless.has(mac)) {
            return Promise.resolve(false);
        }
        this.prepared.add(mac);
        return Promise.resolve(true);
    };
    public confirmDefault = (): Promise<void> => Promise.resolve();
    public notify = (category: HealthCategory, message: string): void => {
        this.notes.push({ category, message });
    };
    public readLog = (_apKey: string, file: '/log.txt' | '/logold.txt'): Promise<string> =>
        Promise.resolve(this.logs[file]);
    public requestFirmwareRead = (): void => undefined;
    public maxSleepMin = (): number | undefined => 0;
    public watchSetting = (): number => this.setting;
    public pollMode = (): boolean => false;
    public names = new Map<string, string>();
    public tagName = (mac: string): string => this.names.get(mac) ?? '';
}

function firmware(readAt: number): ApFirmware {
    return {
        version: '3.01',
        sha: 'abc',
        radioVersion: 37,
        radioPending: false,
        resetReason: 'Software',
        crashed: false,
        readAt,
    };
}

function tag(mac: string, lastseen: number, nextcheckin: number, isexternal = false): TagRecord {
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
        isexternal,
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

function sysAt(ms: number, bootMs: number): SysStatus {
    return { uptime: Math.floor((ms - bootMs) / 1000), apstate: 1, currtime: Math.floor(ms / 1000) };
}

async function started(host: FakeHost, records: TagRecord[]): Promise<HealthService> {
    host.logs['/log.txt'] = '2026-01-01 11:00:05 Reboot. Reason: Software';
    const service = new HealthService(host);
    await service.attach('ap1');
    service.onOnline('ap1', true);
    await service.onSys('ap1', sysAt(START, START - HOUR), START);
    await service.onFirmwareRead('ap1', firmware(START));
    await service.onFullSync('ap1', records, START);
    return service;
}

describe('AP health service: findings of 05.12.2026', () => {
    it('finding 1: a status message handled late is no restart and keeps the reason of the real one', async () => {
        const host = new FakeHost();
        const service = await started(host, []);
        const boot = START + 2 * HOUR;
        host.logs['/log.txt'] += '\n2026-01-01 13:59:52 Nightly reboot\n2026-01-01 14:00:00 Reboot. Reason: Software';
        await service.onSys('ap1', sysAt(boot + 10_000, boot), boot + 10_000);
        await service.onFirmwareRead('ap1', firmware(boot + 50_000));
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('nightly');
        const later = boot + 12 * HOUR;
        await service.onSys('ap1', sysAt(later + 10_000, boot), later + 10_000);
        await service.onSys('ap1', sysAt(later, boot), later + 35_000);
        await service.onFirmwareRead('ap1', firmware(later + 90_000));
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal('nightly');
        expect(host.states.get('aps.ap1.health.bootTime')).to.equal(boot);
    });

    it('finding 2: an AP whose only tag stays silent for more than 24 h stays watched and silent', async () => {
        const host = new FakeHost();
        const lastseen = AP_EPOCH;
        const service = await started(host, [tag('0000AA0000000101', lastseen, lastseen + 60)]);
        await service.tick(START + 30 * 60_000);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
        await service.tick(START + 25 * HOUR);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
        expect(host.states.get('aps.ap1.health.watchedTags')).to.equal(1);
    });

    it('finding 3: a single silent tag is reported while the other tags check in', async () => {
        const host = new FakeHost();
        const service = await started(host, [
            tag('0000AA0000000101', AP_EPOCH, AP_EPOCH + 60),
            tag('0000AA0000000102', AP_EPOCH, AP_EPOCH + 60),
        ]);
        for (let min = 1; min <= 180; min++) {
            const now = START + min * 60_000;
            const sec = AP_EPOCH + min * 60;
            await service.onTag('ap1', tag('0000AA0000000102', sec, sec + 60), now);
            await service.onSys('ap1', sysAt(now, START - HOUR), now);
        }
        const notes = host.notes.filter(note => note.message.includes('0000AA0000000101'));
        expect(notes).to.have.length(1);
    });

    it('writes the AP in the all-clear line in the same form as in the silence warning (UA-21)', async () => {
        const host = new FakeHost();
        const lastseen = AP_EPOCH;
        const service = await started(host, [tag('0000021EAABBCCDD', lastseen, lastseen + 60)]);
        await service.tick(START + 30 * 60_000);
        expect(host.notes[0].message).to.match(/^AP "ap1": /);
        const sec = (START + 31 * 60_000) / 1000;
        await service.onTag('ap1', tag('0000021EAABBCCDD', sec, sec + 60), START + 31 * 60_000);
        await service.tick(START + 32 * 60_000);
        expect(host.infos.filter(text => text.includes('check in again'))).to.have.length(1);
        expect(host.infos.find(text => text.includes('check in again'))).to.match(/^AP "ap1": tags check in again/);
    });

    it('finding 4: the AP restart that moves an overdue nextcheckin does not repeat the silence warning', async () => {
        const host = new FakeHost();
        const lastseen = AP_EPOCH;
        const service = await started(host, [tag('0000AA0000000101', lastseen, lastseen + 60)]);
        await service.tick(START + 30 * 60_000);
        expect(host.notes.map(note => note.category)).to.deep.equal(['apNoCheckin']);
        expect(host.notes[0].message).to.match(
            new RegExp(`^AP "ap1": no tag checked in since ${shortTimeText(START, START)} \\(1 watched\\)$`),
        );
        const boot = START + 5 * HOUR;
        service.onOnline('ap1', false);
        service.onOnline('ap1', true);
        await service.onSys('ap1', sysAt(boot + 10_000, boot), boot + 10_000);
        await service.onFullSync('ap1', [tag('0000AA0000000101', lastseen, boot / 1000 + 60)], boot + 10_000);
        for (let min = 1; min <= 30; min++) {
            await service.tick(boot + min * 60_000);
        }
        expect(host.notes.map(note => note.category)).to.deep.equal(['apNoCheckin']);
    });
});

const SILENT = '0000AA0000000101';
const OTHER = '0000AA0000000102';

async function attached(host: FakeHost, boot: number, now: number): Promise<HealthService> {
    host.states.set('aps.ap1.health.logMark', '2026-01-01 11:00:05 Reboot. Reason: Software');
    const service = new HealthService(host);
    await service.attach('ap1');
    service.onOnline('ap1', true);
    await service.onSys('ap1', sysAt(now, boot), now);
    return service;
}

async function minutes(
    service: HealthService,
    from: number,
    count: number,
    step: (now: number, sec: number) => Promise<void>,
): Promise<void> {
    for (let min = 1; min <= count; min++) {
        const now = from + min * 60_000;
        await step(now, Math.floor(now / 1000));
    }
    await service.tick(from + count * 60_000);
}

describe('AP health service: restart detection with the AP clock', () => {
    it('a delay of 70 s with the status messages in order is no restart', async () => {
        const host = new FakeHost();
        const service = await started(host, []);
        const later = START + 2 * HOUR;
        for (let step = 0; step < 6; step++) {
            const sent = later + step * 5_000;
            await service.onSys('ap1', sysAt(sent, START - HOUR), later + 70_000 + step * 100);
        }
        await service.onFirmwareRead('ap1', firmware(later + 120_000));
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal(undefined);
        expect(host.states.get('aps.ap1.health.bootTime')).to.equal(START - HOUR);
    });

    it('a step of the AP clock without a restart is no restart', async () => {
        const host = new FakeHost();
        const service = await started(host, []);
        const later = START + 2 * HOUR;
        await service.onSys('ap1', sysAt(later, START - HOUR), later);
        const stepped = sysAt(later + 5_000, START - HOUR);
        stepped.currtime = (stepped.currtime ?? 0) + 600;
        await service.onSys('ap1', stepped, later + 5_000);
        await service.onFirmwareRead('ap1', firmware(later + 60_000));
        expect(host.states.get('aps.ap1.health.restartReason')).to.equal(undefined);
    });

    it('a restart missed while disconnected is noticed by both clocks', async () => {
        const host = new FakeHost();
        const service = await started(host, []);
        const boot = START + 2 * HOUR;
        host.logs['/log.txt'] += '\n2026-01-01 14:00:00 Reboot. Reason: Software';
        service.onOnline('ap1', false);
        service.onOnline('ap1', true);
        await service.onSys('ap1', sysAt(boot + 2 * HOUR, boot), boot + 2 * HOUR);
        await service.onFirmwareRead('ap1', firmware(boot + 2 * HOUR + 1_000));
        expect(host.states.get('aps.ap1.health.bootTime')).to.equal(boot);
        expect(host.infos.filter(text => text.includes('restarted at'))).to.have.length(1);
    });

    it('a restart seen before the time sync of the AP counts once', async () => {
        const host = new FakeHost();
        const service = await started(host, []);
        const boot = START + 2 * HOUR;
        host.logs['/log.txt'] += '\n2026-01-01 14:00:00 Reboot. Reason: Software';
        await service.onSys('ap1', { uptime: 5, apstate: 1, currtime: 5 }, boot + 5_000);
        await service.onSys('ap1', { uptime: 20, apstate: 1, currtime: 20 }, boot + 20_000);
        await service.onSys('ap1', sysAt(boot + 30_000, boot), boot + 30_000);
        await service.onFirmwareRead('ap1', firmware(boot + 50_000));
        for (let step = 1; step <= 20; step++) {
            const at = boot + 50_000 + step * 5_000;
            await service.onSys('ap1', sysAt(at, boot), at + (step === 10 ? 70_000 : 0));
        }
        await service.onFirmwareRead('ap1', firmware(boot + 200_000));
        expect(host.infos.filter(text => text.includes('restarted at'))).to.have.length(1);
        expect(host.states.get('aps.ap1.health.bootTime')).to.equal(boot);
    });
});

describe('AP health service: expected check-in and incident of the AP silence', () => {
    it('an adapter start with an open warning and a moved nextcheckin does not warn again', async () => {
        const host = new FakeHost();
        const lastseen = AP_EPOCH - 3 * 3600;
        host.states.set('aps.ap1.health.noCheckin', true);
        host.states.set('aps.ap1.health.lastCheckin', lastseen * 1000);
        host.states.set('aps.ap1.health.bootTime', START - 5 * HOUR);
        const boot = START - 10 * 60_000;
        const service = await attached(host, boot, START);
        await service.onFullSync('ap1', [tag(SILENT, lastseen, boot / 1000 + 60)], START);
        await minutes(service, START, 30, now => service.tick(now));
        expect(host.notes).to.deep.equal([]);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
        expect(host.infos.filter(text => text.includes('check in again'))).to.deep.equal([]);
    });

    it('the first sight after a start of the AP takes lastseen when nextcheckin points to the start', async () => {
        const host = new FakeHost();
        const boot = START - 2 * 60_000;
        const service = await attached(host, boot, START);
        await service.onFirmwareRead('ap1', firmware(START));
        await service.onFullSync('ap1', [tag(SILENT, AP_EPOCH - 2 * 3600, boot / 1000 + 60)], START);
        await service.tick(START + 500_000);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(true);
    });

    it('after an adapter start a tag that is only external there leaves no tag to watch', async () => {
        const host = new FakeHost();
        host.states.set('aps.ap1.health.noCheckin', true);
        host.states.set('aps.ap1.health.lastCheckin', (AP_EPOCH - 7200) * 1000);
        const service = await attached(host, START - HOUR, START);
        await service.onFullSync('ap1', [tag(SILENT, AP_EPOCH - 60, AP_EPOCH, true)], START);
        expect(host.states.get('aps.ap1.health.noCheckin')).to.equal(false);
        expect(host.infos.filter(text => text.includes('no tags left'))).to.have.length(1);
    });
});

describe('AP health service: silence of single tags', () => {
    async function silentScene(host: FakeHost): Promise<HealthService> {
        const service = await started(host, [
            tag(SILENT, AP_EPOCH, AP_EPOCH + 60),
            tag(OTHER, AP_EPOCH, AP_EPOCH + 60),
        ]);
        await minutes(service, START, 62, async (now, sec) => {
            await service.onTag('ap1', tag(OTHER, sec, sec + 60), now);
            await service.onSys('ap1', sysAt(now, START - HOUR), now);
        });
        return service;
    }

    it('reports once per incident with both times, ends it with a check-in and reports a new one', async () => {
        const host = new FakeHost();
        const service = await silentScene(host);
        const text = `Tag ${SILENT}: no check-in since ${shortTimeText(START, START)}, expected ${shortTimeText(START + 60_000, START)}`;
        expect(host.notes).to.deep.equal([{ category: 'tagNoCheckin', message: text }]);
        expect(host.warnings).to.include(text);
        expect(host.states.get(`tags.${SILENT}.status.noCheckin`)).to.equal(true);
        const from = START + 62 * 60_000;
        await minutes(service, from, 60, async (now, sec) => {
            await service.onTag('ap1', tag(OTHER, sec, sec + 60), now);
        });
        expect(host.notes).to.have.length(1);
        const back = Math.floor((from + 61 * 60_000) / 1000);
        await service.onTag('ap1', tag(SILENT, back, back + 60), from + 61 * 60_000);
        expect(host.states.get(`tags.${SILENT}.status.noCheckin`)).to.equal(false);
        expect(host.infos.filter(text => text.startsWith(`Tag ${SILENT}: checks in again`))).to.have.length(1);
        await minutes(service, from + 61 * 60_000, 63, async (now, sec) => {
            await service.onTag('ap1', tag(OTHER, sec, sec + 60), now);
        });
        expect(host.notes.map(note => note.category)).to.deep.equal(['tagNoCheckin', 'tagNoCheckin']);
    });

    it('names the alias of the silent tag (UA-11)', async () => {
        const host = new FakeHost();
        host.names.set(SILENT, 'Desk sign');
        await silentScene(host);
        expect(host.notes.map(note => note.message.split(':')[0])).to.deep.equal([`Tag "Desk sign" (${SILENT})`]);
    });

    it('an adapter start with an open incident reports no second time', async () => {
        const host = new FakeHost();
        host.states.set(`tags.${SILENT}.status.noCheckin`, true);
        const service = await started(host, []);
        service.restoreTagSilence(SILENT, AP_EPOCH * 1000);
        await service.onFullSync(
            'ap1',
            [tag(SILENT, AP_EPOCH, AP_EPOCH + 60), tag(OTHER, AP_EPOCH, AP_EPOCH + 60)],
            START,
        );
        await minutes(service, START, 90, async (now, sec) => {
            await service.onTag('ap1', tag(OTHER, sec, sec + 60), now);
        });
        expect(host.notes).to.deep.equal([]);
        expect(host.states.get(`tags.${SILENT}.status.noCheckin`)).to.equal(true);
    });

    it('switching the watch off clears the incident', async () => {
        const host = new FakeHost();
        const service = await silentScene(host);
        host.setting = -1;
        await service.tick(START + 63 * 60_000);
        expect(host.states.get(`tags.${SILENT}.status.noCheckin`)).to.equal(false);
        expect(host.infos.filter(text => text.startsWith(`Tag ${SILENT}: check-in watch switched off`))).to.have.length(
            1,
        );
    });

    it('creates the objects of a tag before it writes a state of the tag (D24)', async () => {
        const host = new FakeHost();
        const service = await silentScene(host);
        expect(host.states.get(`tags.${SILENT}.status.noCheckin`)).to.equal(true);
        const back = Math.floor((START + 63 * 60_000) / 1000);
        await service.onTag('ap1', tag(SILENT, back, back + 60), START + 63 * 60_000);
        expect(host.states.get(`tags.${SILENT}.status.noCheckin`)).to.equal(false);
        expect(host.unprepared).to.deep.equal([]);
    });

    it('writes no state of a tag without objects, but still reports its silence (D24)', async () => {
        const host = new FakeHost();
        host.objectless.add(SILENT);
        await silentScene(host);
        expect([...host.states.keys()].filter(id => id.startsWith('tags.'))).to.deep.equal([]);
        expect(host.notes.map(note => note.category)).to.deep.equal(['tagNoCheckin']);
    });

    it('deleting the tag clears the incident', async () => {
        const host = new FakeHost();
        const service = await silentScene(host);
        service.forgetTag(SILENT);
        expect(host.infos.filter(text => text.startsWith(`Tag ${SILENT}: deleted`))).to.have.length(1);
    });
});

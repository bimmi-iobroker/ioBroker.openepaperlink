import { expect } from 'chai';
import {
    FirmwareRegistry,
    reportsTagAfterSameImage,
    textEngineForVersion,
    vlwGzBlocked,
    type FirmwareEvent,
} from './firmware';

describe('Firmware of the APs and text engine', () => {
    it('lets only a known firmware 3.01 or later read packed VLW files', () => {
        for (const version of ['3.01', '3.02', '3.10', '4.0', '3.01-dev']) {
            expect(vlwGzBlocked(version, 'a'), version).to.equal(undefined);
        }
        for (const version of [undefined, '', '3.0', '2.92', 'x']) {
            expect(vlwGzBlocked(version, 'a'), String(version)).to.equal('firmware of AP a unknown or below 3.01');
        }
    });

    it('sets text classic up to 2.92 and with TinyTTF from 2.95, comparing as integers', () => {
        const engines = ['2.85', '2.92', '2.95', '3.01', '2.100', '3.01-dev', ' 10.0'].map(
            version => textEngineForVersion(version).engine,
        );
        expect(engines).to.deep.equal(['classic', 'classic', 'tinyttf', 'tinyttf', 'tinyttf', 'tinyttf', 'tinyttf']);
        expect(textEngineForVersion('2.85').note).to.equal(undefined);
    });

    it('notes a guess: unknown firmware as from 2.95, no build version as up to 2.92', () => {
        expect(textEngineForVersion(undefined, 'ap1')).to.deep.equal({
            engine: 'tinyttf',
            note: 'firmware of AP ap1 unknown, text set as from firmware 2.95',
        });
        expect(textEngineForVersion('', 'ap1').engine).to.equal('classic');
        expect(textEngineForVersion('', 'ap1').note).to.contain('no firmware version');
    });

    it('takes the firmware read in this run before the stored state', () => {
        const registry = new FirmwareRegistry();
        expect(registry.engineOf('ap1', '2.85').engine).to.equal('classic');
        expect(registry.engineOf('ap1', '').engine).to.equal('classic');
        expect(registry.engineOf('ap1').engine).to.equal('tinyttf');
        registry.update('ap1', { buildversion: '3.01', sha: 'abc' }, 1);
        expect(registry.engineOf('ap1', '2.85')).to.deep.equal({ engine: 'tinyttf' });
        expect(registry.get('ap1')).to.deep.equal({
            version: '3.01',
            sha: 'abc',
            radioVersion: undefined,
            radioReadAt: undefined,
            radioPending: false,
            readAt: 1,
        });
        expect(registry.engineOf(undefined).note).to.contain('unknown');
    });

    it('reports a restart when the uptime goes back, not after a reconnect', () => {
        const registry = new FirmwareRegistry();
        const events: FirmwareEvent[] = [];
        const stop = registry.subscribe(event => events.push(event));
        expect(registry.noteUptime('ap1', 100)).to.equal(false);
        expect(registry.noteUptime('ap1', 160)).to.equal(false);
        expect(registry.noteUptime('ap1', 5)).to.equal(true);
        registry.resetUptime('ap1');
        expect(registry.noteUptime('ap1', 2)).to.equal(false);
        registry.readFailed('ap1', 1000);
        expect(registry.noteUptime('ap1', 12, 30_000)).to.equal(false);
        expect(registry.noteUptime('ap1', 72, 61_000)).to.equal(true);
        expect(registry.noteUptime('ap1', 82, 71_000)).to.equal(false);
        expect(registry.noteUptime('ap1', 132, 121_000)).to.equal(true);
        registry.update('ap1', { buildversion: '3.01' });
        stop();
        registry.update('ap1', { buildversion: '3.02' });
        expect(events.map(event => event.kind)).to.deep.equal(['restart', 'read']);
        expect(events[0]).to.deep.equal({ kind: 'restart', apKey: 'ap1', uptime: 5, before: 160 });
    });
});

describe('Firmware reads: schedule and radio version', () => {
    const MIN = 60_000;

    it('keeps the known radio version when the radio has not answered yet (ap_version 0)', () => {
        const registry = new FirmwareRegistry();
        registry.update('ap1', { buildversion: '3.01', sha: 'a', ap_version: 37 }, 1000);
        const pending = registry.update('ap1', { buildversion: '3.01', sha: 'a', ap_version: 0 }, 2000);
        expect(pending.radioVersion).to.equal(37);
        expect(pending.radioPending).to.equal(true);
        expect(pending.radioReadAt).to.equal(1000);
        const fresh = new FirmwareRegistry().update('ap1', { buildversion: '3.01', ap_version: 0 }, 5);
        expect(fresh.radioVersion).to.equal(undefined);
        expect(fresh.radioPending).to.equal(true);
    });

    it('reads again 60 s after an answer without radio version, at most 5 times', () => {
        const registry = new FirmwareRegistry();
        let now = 0;
        registry.update('ap1', { buildversion: '3.01', ap_version: 0 }, now);
        let reads = 0;
        for (let i = 0; i < 20; i++) {
            now += MIN / 2;
            if (registry.due('ap1', now)) {
                reads++;
                registry.update('ap1', { buildversion: '3.01', ap_version: 0 }, now);
            }
        }
        expect(reads).to.equal(5);
        expect(registry.due('ap1', now + 30 * MIN)).to.equal(false);
    });

    it('reads once an hour without events', () => {
        const registry = new FirmwareRegistry();
        registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, 0);
        let reads = 0;
        for (let t = MIN; t <= 3 * 60 * MIN; t += 5000) {
            if (registry.due('ap1', t)) {
                reads++;
                registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, t);
            }
        }
        expect(reads).to.equal(3);
    });

    it('reads when the radio comes online again and catches up a throttled event', () => {
        const registry = new FirmwareRegistry();
        registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, 0);
        registry.noteRadioState('ap1', 1, 1000);
        expect(registry.due('ap1', 1000)).to.equal(false);
        registry.noteRadioState('ap1', 2, 2000);
        registry.noteRadioState('ap1', 0, 3000);
        registry.noteRadioState('ap1', 1, 10_000);
        expect(registry.due('ap1', 10_000)).to.equal(false);
        expect(registry.due('ap1', MIN)).to.equal(true);
        registry.update('ap1', { buildversion: '3.01', ap_version: 38 }, MIN + 100);
        expect(registry.get('ap1')?.radioVersion).to.equal(38);
        expect(registry.due('ap1', MIN + 200)).to.equal(false);
    });

    it('waits for a wanted time (after a restart) and never reads more than 6 times an hour', () => {
        const registry = new FirmwareRegistry();
        registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, 0);
        registry.request('ap1', 5 * MIN);
        expect(registry.due('ap1', 4 * MIN)).to.equal(false);
        expect(registry.due('ap1', 5 * MIN)).to.equal(true);
        let reads = 0;
        for (let t = 6 * MIN; t < 66 * MIN; t += 1000) {
            registry.noteRadioState('ap1', t % 2000 === 0 ? 1 : 2, t);
            if (registry.due('ap1', t)) {
                reads++;
                registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, t);
            }
        }
        expect(reads).to.be.at.most(6);
        expect(reads).to.be.at.least(5);
    });

    it('passes reset reason, crash flag and radio type to the listeners', () => {
        const registry = new FirmwareRegistry();
        const events: FirmwareEvent[] = [];
        registry.subscribe(event => events.push(event));
        registry.update('ap1', { buildversion: '3.01', resetreason: 'Panic', crashed: true, ap_type: 198 }, 7);
        const read = events[0];
        expect(read.kind).to.equal('read');
        if (read.kind === 'read') {
            expect(read.firmware).to.include({ resetReason: 'Panic', crashed: true, apType: 198 });
        }
    });
});

describe('Firmware reads: findings of the review', () => {
    it('keeps a wanted read for later when an earlier read comes in between', () => {
        const registry = new FirmwareRegistry();
        registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, 0);
        registry.request('ap1', 200_000);
        registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, 100_000);
        expect(registry.due('ap1', 199_000)).to.equal(false);
        expect(registry.due('ap1', 200_000)).to.equal(true);
    });

    it('lets the read on connecting through only within 6 reads an hour, else asks for it', () => {
        const registry = new FirmwareRegistry();
        for (let i = 0; i < 6; i++) {
            expect(registry.mayReadNow('ap1', i * 1000)).to.equal(true);
            registry.update('ap1', { buildversion: '3.01', ap_version: 37 }, i * 1000);
        }
        expect(registry.mayReadNow('ap1', 10_000)).to.equal(false);
        expect(registry.due('ap1', 3_599_000)).to.equal(false);
        expect(registry.due('ap1', 3_601_000)).to.equal(true);
    });
});

describe('reportsTagAfterSameImage', () => {
    it('is true from firmware 3.01 on and false for older, empty or unknown versions', () => {
        expect(reportsTagAfterSameImage('3.01')).to.equal(true);
        expect(reportsTagAfterSameImage('3.10-dev')).to.equal(true);
        expect(reportsTagAfterSameImage('2.95')).to.equal(false);
        expect(reportsTagAfterSameImage('')).to.equal(false);
        expect(reportsTagAfterSameImage(undefined)).to.equal(false);
    });
});

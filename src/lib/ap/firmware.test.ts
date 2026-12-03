import { expect } from 'chai';
import { FirmwareRegistry, textEngineForVersion, type FirmwareEvent } from './firmware';

describe('Firmware of the APs and text engine', () => {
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
        expect(registry.get('ap1')).to.deep.equal({ version: '3.01', sha: 'abc', radioVersion: undefined, readAt: 1 });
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

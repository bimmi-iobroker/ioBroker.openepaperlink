import { expect } from 'chai';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { tests } from '@iobroker/testing';
import { startMockPair, type MockAp, type MockNetwork } from './mock-ap/mock-ap';

const TEST_TAG = '0000AA000000000E';
const UNDRAWN_TAG = '0000AA0000000004';
const FAULTY = ['0000AA000000000F', '0000AA0000000010'];
const NS = 'openepaperlink.0';

function waitFor(check: () => Promise<boolean>, timeoutMs = 15000): Promise<void> {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const tick = (): void => {
            check().then(ok => {
                if (ok) {
                    resolve();
                } else if (Date.now() - start > timeoutMs) {
                    reject(new Error('timeout waiting for condition'));
                } else {
                    setTimeout(tick, 100);
                }
            }, reject);
        };
        tick();
    });
}

function post(address: string, pathName: string, form: Record<string, string>): Promise<void> {
    const body = new URLSearchParams(form).toString();
    const [host, port] = address.split(':');
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                host,
                port: Number(port),
                path: pathName,
                method: 'POST',
                agent: false,
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Content-Length': Buffer.byteLength(body),
                },
            },
            res => {
                res.resume();
                res.on('end', () => resolve());
                res.on('error', () => resolve());
            },
        );
        req.on('error', () => resolve());
        req.end(body);
        setTimeout(() => reject(new Error('post timeout')), 5000).unref();
    });
}

const SHAPES = {
    schema: 1,
    elements: [
        { type: 'box', x: 0, y: 0, w: 384, h: 30, fill: 'black' },
        { type: 'line', x1: 0, y1: 40, x2: 383, y2: 40, color: 'red', width: 2 },
        { type: 'circle', x: 300, y: 100, r: 20, fill: 'red' },
        { type: 'text', x: 10, y: 60, text: 'Test {{param.n}}', font: 'Barlow-Regular.ttf', size: 24 },
    ],
};

tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Adapter against two mock access points', getHarness => {
            let harness: ReturnType<typeof getHarness>;
            let ap1: MockAp;
            let ap2: MockAp;
            let network: MockNetwork;

            const state = async (id: string): Promise<ioBroker.StateValue | undefined> =>
                (await harness.states.getStateAsync(`${NS}.${id}`))?.val;
            const sendTo = (command: string, message: unknown): Promise<Record<string, unknown>> =>
                new Promise(resolve =>
                    harness.sendTo(NS, command, message, answer =>
                        resolve(answer as unknown as Record<string, unknown>),
                    ),
                );

            before(async function () {
                this.timeout(180000);
                ({ ap1, ap2, network } = await startMockPair());
                const font = fs.readFileSync(path.join(__dirname, '..', 'fonts', 'barlow', 'Barlow-Regular.ttf'));
                for (const ap of [ap1, ap2]) {
                    ap.files.set('/fonts/Barlow-Regular.ttf', font);
                }
                harness = getHarness();
                await harness.changeAdapterConfig('openepaperlink', {
                    native: {
                        aps: [
                            { host: ap1.address, key: 'ap1' },
                            { host: ap2.address, key: 'ap2' },
                        ],
                        discoveryTimeout: 1,
                    },
                });
                await harness.startAdapterAndWait();
                await waitFor(async () => (await state('info.connection')) === true, 30000);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.status.drawingAp`)) === 'ap1', 30000);
                const expected = new Set([...ap1.tags.keys(), ...ap2.tags.keys()]).size - 2;
                await waitFor(async () => {
                    const rows = await harness.objects.getObjectViewAsync('system', 'device', {
                        startkey: `${NS}.tags.`,
                        endkey: `${NS}.tags.\u9999`,
                    });
                    const last = await state(`tags.${FAULTY[1]}.status.available`);
                    return rows.rows.length === expected && last !== undefined && last !== null;
                }, 60000);
            });

            after(async () => {
                await ap1?.stop();
                await ap2?.stop();
            });

            it('lists every tag once and keeps the AP displays under aps', async () => {
                const devices = await harness.objects.getObjectViewAsync('system', 'device', {
                    startkey: `${NS}.tags.`,
                    endkey: `${NS}.tags.香`,
                });
                const macs = new Set([...ap1.tags.keys(), ...ap2.tags.keys()]);
                expect(devices.rows).to.have.length(macs.size - 2);
                expect(await state('aps.ap1.display.mac')).to.equal('0000AA0000000D02');
                expect(await state('aps.ap2.display.mac')).to.equal('0000AA0000000D01');
                expect(devices.rows.map((row: { id: string }) => row.id)).not.to.include(`${NS}.tags.0000AA0000000D01`);
            });

            it('reports link AP, drawing AP and faulty entries', async () => {
                expect(await state(`tags.${TEST_TAG}.status.linkAp`)).to.equal('ap2');
                expect(await state(`tags.${TEST_TAG}.status.drawingAp`)).to.equal('ap1');
                expect(await state(`tags.${UNDRAWN_TAG}.status.drawingAp`)).to.equal('');
                expect(await state(`tags.${UNDRAWN_TAG}.settings.alias`)).to.equal('Tag 10');
                for (const mac of FAULTY) {
                    expect(await state(`tags.${mac}.status.available`)).to.equal(false);
                }
            });

            it('writes tag settings only to the drawing AP and acknowledges after reading back', async () => {
                const before1 = ap1.callsTo('/save_cfg').length;
                const before2 = ap2.callsTo('/save_cfg').length;
                await harness.states.setStateAsync(`${NS}.tags.${TEST_TAG}.settings.alias`, {
                    val: 'Renamed',
                    ack: false,
                });
                await waitFor(async () => {
                    const s = await harness.states.getStateAsync(`${NS}.tags.${TEST_TAG}.settings.alias`);
                    return s?.ack === true && s.val === 'Renamed';
                });
                expect(ap1.callsTo('/save_cfg').length).to.equal(before1 + 1);
                expect(ap2.callsTo('/save_cfg').length).to.equal(before2);
                expect(ap1.callsTo('/save_cfg').at(-1)?.form).to.deep.equal({ mac: TEST_TAG, alias: 'Renamed' });
                expect(ap2.tags.get(TEST_TAG)?.alias).to.equal('Renamed');
            });

            it('writes to the linked AP when no AP draws the tag', async () => {
                const before1 = ap1.callsTo('/save_cfg').length;
                await harness.states.setStateAsync(`${NS}.tags.${UNDRAWN_TAG}.settings.rotate`, { val: 2, ack: false });
                await waitFor(() =>
                    Promise.resolve(ap2.callsTo('/save_cfg').some(call => call.form.mac === UNDRAWN_TAG)),
                );
                expect(ap1.callsTo('/save_cfg').length).to.equal(before1);
            });

            it('takes over a change made at the AP interface within seconds', async () => {
                const start = Date.now();
                await post(ap1.address, '/save_cfg', { mac: TEST_TAG, alias: 'From AP' });
                await waitFor(async () => (await state(`tags.${TEST_TAG}.settings.alias`)) === 'From AP', 10000);
                expect(Date.now() - start).to.be.lessThan(10000);
            });

            it('sends a layout to the drawing AP only', async () => {
                const answer = await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 1 } });
                expect(answer.ok, String(answer.error)).to.equal(true);
                expect(answer.ap).to.equal('ap1');
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
                expect(ap2.callsTo('/jsonupload')).to.have.length(0);
                expect(ap1.tags.get(TEST_TAG)?.contentMode).to.equal(19);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.content.state`)) === 'shown');
                expect(await state(`tags.${TEST_TAG}.content.source`)).to.equal('layout');
            });

            it('does not send an unchanged result again', async () => {
                const answer = await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 1 } });
                expect(answer.skipped).to.equal('unchanged');
                expect(ap1.callsTo('/jsonupload')).to.have.length(1);
            });

            it('holds new results back while a transfer is pending', async () => {
                network.autoTransfer = false;
                await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 2 } });
                expect(ap1.callsTo('/jsonupload')).to.have.length(2);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.status.pending`)) === 1);
                const queued = await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 3 } });
                expect(queued.queued).to.equal(true);
                expect(ap1.callsTo('/jsonupload')).to.have.length(2);
                network.autoTransfer = true;
                network.completeTransfer(ap1, TEST_TAG);
                await waitFor(() => Promise.resolve(ap1.callsTo('/jsonupload').length === 3));
                const last = ap1.files.get(`/current/${TEST_TAG}.json`)?.toString() ?? '';
                expect(last).to.include('Test 3');
            });

            it('switches the content source to "ap" when the content mode is changed at the AP', async () => {
                await waitFor(async () => (await state(`tags.${TEST_TAG}.status.pending`)) === 0);
                await post(ap1.address, '/save_cfg', { mac: TEST_TAG, contentmode: '1' });
                await waitFor(async () => (await state(`tags.${TEST_TAG}.content.source`)) === 'ap');
            });

            it('warns about sleep settings and writes AP settings in one call with read back', async () => {
                expect(await state('aps.ap1.info.sleepWarning')).to.equal(true);
                expect(await state('aps.ap2.info.sleepWarning')).to.equal(true);
                await harness.states.setStateAsync(`${NS}.aps.ap1.settings.maxsleep`, { val: 10, ack: false });
                await harness.states.setStateAsync(`${NS}.aps.ap1.settings.stopsleep`, { val: false, ack: false });
                await waitFor(async () => (await state('aps.ap1.info.sleepWarning')) === false);
                expect(ap1.callsTo('/save_apcfg')).to.have.length(1);
                expect(ap1.callsTo('/save_apcfg')[0].form).to.deep.equal({ maxsleep: '10', stopsleep: '0' });
                expect(await state('aps.ap2.info.sleepWarning')).to.equal(true);
            });

            it('refuses AP settings that change radio or discovery', async () => {
                await harness.states.setStateAsync(`${NS}.aps.ap1.settings.channel`, { val: 0, ack: false });
                await new Promise(resolve => setTimeout(resolve, 1500));
                expect(ap1.callsTo('/save_apcfg')).to.have.length(1);
                expect(await state('aps.ap1.settings.channel')).to.equal(ap1.apConfig.channel);
            });

            it('finds the access points', async () => {
                const answer = await sendTo('discover', {});
                const ips = (answer.aps as { ip: string }[]).map(ap => ap.ip);
                expect(ips).to.include.members(['192.0.2.10', '192.0.2.11']);
            });

            it('answers unknown commands', async () => {
                const answer = await sendTo('notice', {});
                expect(answer).to.deep.equal({ ok: false, error: 'not implemented' });
            });
        });
    },
});

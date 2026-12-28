import { expect } from 'chai';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { tests } from '@iobroker/testing';
import { startMockPair, type MockAp, type MockNetwork } from './mock-ap/mock-ap';
import {
    FakeGithub,
    defineHealthRestartTests,
    defineHealthTests,
    instanceDataDir,
    prepareEarlierRun,
    prepareHealthAps,
    removeDevSettings,
    writeGithubDevSettings,
    type HealthContext,
} from './integration-health';

const TEST_TAG = '0000AA000000000E';
const UNDRAWN_TAG = '0000AA0000000004';
const FAULTY = ['0000AA000000000F', '0000AA0000000010'];
const NS = 'openepaperlink.0';
const OLD_AP = 'apold';
const OLD_TAG = '0000021EAABBCCDD';

/**
 * A device of an AP no longer configured and a tag no AP knows, as an earlier version left them: reachable states
 * with a value, no unreachable states.
 *
 * @param setObject - writes an object of the test database
 * @param setState - writes a state of the test database
 */
async function prepareDevicesOfEarlierVersion(
    setObject: (id: string, obj: ioBroker.SettableObject) => Promise<unknown>,
    setState: (id: string, state: ioBroker.SettableState) => Promise<unknown>,
): Promise<void> {
    const reachable: ioBroker.SettableObject = {
        type: 'state',
        common: { name: 'Reachable', type: 'boolean', role: 'indicator.reachable', read: true, write: false },
        native: {},
    };
    for (const [device, stateId] of [
        [`aps.${OLD_AP}`, 'info.online'],
        [`tags.${OLD_TAG}`, 'status.available'],
    ]) {
        await setObject(`${NS}.${device}`, { type: 'device', common: { name: device }, native: {} });
        await setObject(`${NS}.${device}.${stateId}`, reachable);
        await setState(`${NS}.${device}.${stateId}`, { val: true, ack: true });
    }
}

/** File access of the objects database of the test harness. */
interface StoredFiles {
    readDirAsync(id: string, name: string): Promise<{ file: string; isDir?: boolean }[]>;
    unlinkAsync(id: string, name: string): Promise<void>;
}

/**
 * Removes the files an earlier run left in the folder of the previews (comparison keys, pictures). The test harness
 * restores objects and states before a run, but not the files: after a run with only some of the tests, a stored
 * comparison key made the first render of the next run "unchanged". The remembered notices and pages in the instance
 * data folder go as well.
 *
 * @param objects - objects database of the test harness
 */
async function removeStoredPreviews(objects: StoredFiles): Promise<void> {
    fs.rmSync(path.join(instanceDataDir(), 'tags'), { recursive: true, force: true });
    const folder = `${NS}.previews`;
    let entries: { file: string; isDir?: boolean }[];
    try {
        entries = await objects.readDirAsync(folder, '');
    } catch {
        return;
    }
    for (const entry of entries) {
        if (!entry.isDir) {
            await objects.unlinkAsync(folder, entry.file);
        }
    }
}

/** Clocks of the test and the adapter process may differ by a few milliseconds (seen on Windows). */
const CLOCK_SKEW_MS = 50;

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
                await removeStoredPreviews(harness.objects);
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
                    const lastUnreachable = await state(`tags.${FAULTY[1]}.status.unreachable`);
                    return (
                        rows.rows.length === expected &&
                        last !== undefined &&
                        last !== null &&
                        lastUnreachable !== undefined &&
                        lastUnreachable !== null
                    );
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

            it('writes the unreachable states as the opposite of the reachable ones', async () => {
                const devices = await harness.objects.getObjectViewAsync('system', 'device', {
                    startkey: `${NS}.tags.`,
                    endkey: `${NS}.tags.\u9999`,
                });
                const mismatches: string[] = [];
                for (const row of devices.rows as { id: string }[]) {
                    const base = row.id.slice(NS.length + 1);
                    const available = await state(`${base}.status.available`);
                    const unreachable = await state(`${base}.status.unreachable`);
                    if (typeof available !== 'boolean' || unreachable !== !available) {
                        mismatches.push(`${base}: ${String(available)}/${String(unreachable)}`);
                    }
                }
                expect(mismatches).to.deep.equal([]);
                for (const key of ['ap1', 'ap2']) {
                    expect(await state(`aps.${key}.info.online`)).to.equal(true);
                    expect(await state(`aps.${key}.info.unreachable`)).to.equal(false);
                }
                const obj = await harness.objects.getObjectAsync(`${NS}.tags.${TEST_TAG}.status.unreachable`);
                expect(obj?.common).to.include({
                    type: 'boolean',
                    role: 'indicator.maintenance.unreach',
                    write: false,
                });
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

            it('refuses a rotation by 90 degrees on a display that is not square and puts the state back', async () => {
                const id = `${NS}.tags.${TEST_TAG}.settings.rotate`;
                const before = ap1.callsTo('/save_cfg').length;
                const rotation = ap1.tags.get(TEST_TAG)?.rotate;
                expect(rotation).to.be.oneOf([0, 2]);
                await harness.states.setStateAsync(id, { val: 1, ack: false });
                await waitFor(async () => (await harness.states.getStateAsync(id))?.ack === true);
                expect(await state(`tags.${TEST_TAG}.settings.rotate`)).to.equal(rotation);
                const answer = await sendTo('setTagConfig', { mac: TEST_TAG, rotate: 3 });
                expect(answer.ok).to.equal(false);
                expect(String(answer.error)).to.match(/only 0 and 2/);
                expect(ap1.callsTo('/save_cfg').length).to.equal(before);
                expect(ap1.tags.get(TEST_TAG)?.rotate).to.equal(rotation);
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

            it('sends a layout as image on request and checks it against the AP preview', async () => {
                await waitFor(async () => (await state(`tags.${TEST_TAG}.status.pending`)) === 0);
                const answer = await sendTo('render', {
                    mac: TEST_TAG,
                    layout: SHAPES,
                    params: { n: 4 },
                    forceImage: true,
                });
                expect(answer.ok, String(answer.error)).to.equal(true);
                expect(answer.path).to.equal('image');
                await waitFor(() => Promise.resolve(ap1.callsTo('/imgupload').length === 1));
                expect(ap1.tags.get(TEST_TAG)?.contentMode).to.equal(24);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.preview.pixelMatch`)) === true);
                expect(await state(`tags.${TEST_TAG}.content.path`)).to.equal('image');
                expect(await state(`tags.${TEST_TAG}.preview.url`)).to.equal(
                    `/files/openepaperlink.0.previews/${TEST_TAG}.png`,
                );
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

            describe('admin UI commands', () => {
                type Rec = Record<string, any>;

                it('lists tags with APs, room, status and the AP list', async () => {
                    const answer = (await sendTo('getTags', {})) as Rec;
                    expect(answer.ok).to.equal(true);
                    const tag = (answer.tags as Rec[]).find(t => t.mac === TEST_TAG)!;
                    expect(tag.linkAp).to.equal('ap2');
                    expect(tag.drawingAp).to.equal('ap1');
                    expect(tag.knownAt).to.have.members(['ap1', 'ap2']);
                    expect(tag.width).to.equal(384);
                    expect(tag).to.include.keys('batteryPercent', 'lastSeen', 'sendsToday', 'contentState', 'room');
                    expect((answer.tags as Rec[]).map(t => t.mac)).not.to.include('0000AA0000000D01');
                    expect((answer.aps as Rec[]).map(a => a.key)).to.deep.equal(['ap1', 'ap2']);
                });

                it('reads one tag with commands, rotations and the settings at every AP', async () => {
                    const answer = (await sendTo('getTag', { mac: TEST_TAG })) as Rec;
                    expect(answer.ok).to.equal(true);
                    expect(answer.writeAp).to.equal('ap1');
                    expect(Object.keys(answer.perAp)).to.have.members(['ap1', 'ap2']);
                    expect(answer.perAp.ap2.contentMode).to.equal(12);
                    expect(answer.rotations).to.deep.equal([0, 2]);
                    expect(answer.hasLed).to.equal(true);
                    expect(answer.commands).to.include.members(['reset', 'del', 'ledflash', 'reboot']);
                    expect(answer.commands).not.to.include('purge');
                    expect(answer.confirmCommands).to.deep.equal(['reset', 'del']);
                });

                it('offers the content cards of the tag type', async () => {
                    const answer = (await sendTo('getContentCards', { mac: TEST_TAG })) as Rec;
                    expect(answer.ok).to.equal(true);
                    expect((answer.cards as Rec[]).map(c => c.id)).to.deep.equal([1, 4, 5, 19, 24]);
                    const weather = (answer.cards as Rec[]).find(c => c.id === 4)!;
                    expect(weather.param.map((p: Rec) => p.type)).to.deep.equal(['geoselect', 'select', 'int', 'ro']);
                    const plain = (await sendTo('getContentCards', { mac: UNDRAWN_TAG })) as Rec;
                    expect((plain.cards as Rec[]).map(c => c.id)).not.to.include(5);
                });

                it('writes tag settings from the dialog to the drawing AP and reads back at both APs', async () => {
                    const before2 = ap2.callsTo('/save_cfg').length;
                    const answer = (await sendTo('setTagConfig', { mac: TEST_TAG, alias: 'Dialog', invert: 1 })) as Rec;
                    expect(answer.ok, String(answer.error)).to.equal(true);
                    expect(answer.ap).to.equal('ap1');
                    expect(ap1.callsTo('/save_cfg').at(-1)?.form).to.deep.equal({
                        mac: TEST_TAG,
                        alias: 'Dialog',
                        invert: '1',
                    });
                    expect(ap2.callsTo('/save_cfg').length).to.equal(before2);
                    expect(answer.perAp.ap1.invert).to.equal(1);
                    expect(answer.perAp.ap2.alias).to.equal('Dialog');
                });

                it('answers AP settings from the cache without starting an AP search', async () => {
                    const reads = ap1.callsTo('/get_ap_config').length;
                    const answer = (await sendTo('getApConfig', { ap: 'ap1' })) as Rec;
                    expect(answer.ok).to.equal(true);
                    expect(ap1.callsTo('/get_ap_config').length).to.equal(reads);
                    const keys = (answer.schema as Rec[]).map(f => f.key);
                    expect(keys).not.to.include.members(['repo']);
                    expect(keys).not.to.include('env');
                    expect(answer.values.channel).to.equal(ap1.apConfig.channel);
                    expect(answer.build.hasBLE).to.equal('1');
                    expect(answer.readAt).to.be.a('number');
                });

                it('sends only changed AP settings and never an unchanged channel', async () => {
                    const current = ((await sendTo('getApConfig', { ap: 'ap1' })) as Rec).values as Rec;
                    const calls = ap1.callsTo('/save_apcfg').length;
                    const answer = (await sendTo('setApConfig', {
                        ap: 'ap1',
                        values: { ...current, maxsleep: 30 },
                    })) as Rec;
                    expect(answer.ok, String(answer.error)).to.equal(true);
                    expect(answer.sent).to.deep.equal(['maxsleep']);
                    expect(answer.values).to.include({ maxsleep: 30, channel: current.channel, alias: current.alias });
                    const call = ap1.callsTo('/save_apcfg').at(-1)!;
                    expect(ap1.callsTo('/save_apcfg').length).to.equal(calls + 1);
                    expect(call.form).to.deep.equal({ maxsleep: '30' });
                    expect(call.form).not.to.have.property('channel');
                });

                it('asks before radio fields change and writes them after confirmation', async () => {
                    const calls = ap1.callsTo('/save_apcfg').length;
                    const refused = (await sendTo('setApConfig', { ap: 'ap1', values: { channel: 15 } })) as Rec;
                    expect(refused.code).to.equal('confirm');
                    expect(refused.needConfirm).to.deep.equal(['channel']);
                    expect(ap1.callsTo('/save_apcfg').length).to.equal(calls);
                    const answer = (await sendTo('setApConfig', {
                        ap: 'ap1',
                        values: { channel: 15 },
                        confirm: ['channel'],
                    })) as Rec;
                    expect(answer.ok, String(answer.error)).to.equal(true);
                    expect(ap1.apConfig.channel).to.equal(15);
                });

                it('writes and reads back every AP field one by one', async () => {
                    const config = (await sendTo('getApConfig', { ap: 'ap1' })) as Rec;
                    for (const field of config.schema as Rec[]) {
                        const current = ap1.apConfig[field.key];
                        let value: string | number;
                        if (field.kind === 'text') {
                            value = `AP ${field.key}`.slice(0, 31);
                        } else if (field.kind === 'timezone') {
                            value = 'EST5EDT';
                        } else if (field.kind === 'hour') {
                            value = (Number(current) + 1) % 24;
                        } else {
                            value = (field.options as number[]).find(o => String(o) !== String(current))!;
                        }
                        const answer = (await sendTo('setApConfig', {
                            ap: 'ap1',
                            values: { [field.key]: value },
                            confirm: field.radio ? [field.key] : [],
                        })) as Rec;
                        expect(answer.ok, `${field.key}: ${answer.error}`).to.equal(true);
                        expect(answer.mismatch, field.key).to.deep.equal([]);
                        expect(String(ap1.apConfig[field.key]), field.key).to.equal(String(value));
                        if (field.key.startsWith('sleeptime')) {
                            expect(ap1.callsTo('/save_apcfg').at(-1)?.form).to.have.keys('sleeptime1', 'sleeptime2');
                        }
                    }
                });

                it('rejects invalid AP values and reboots only after confirmation', async () => {
                    const invalid = (await sendTo('setApConfig', { ap: 'ap1', values: { language: 42 } })) as Rec;
                    expect(invalid.code).to.equal('invalid');
                    expect(invalid.invalid).to.have.property('language');
                    expect(((await sendTo('rebootAp', { ap: 'ap1' })) as Rec).code).to.equal('confirm');
                    expect(ap1.reboots).to.equal(0);
                    const answer = (await sendTo('rebootAp', { ap: 'ap1', confirm: true })) as Rec;
                    expect(answer.ok, String(answer.error)).to.equal(true);
                    expect(ap1.reboots).to.equal(1);
                });

                it('assigns a layout and sends a probe', async () => {
                    await harness.objects.writeFileAsync(
                        `${NS}.layouts`,
                        'probe.json',
                        JSON.stringify({
                            ...SHAPES,
                            name: 'Probe',
                            size: { w: 384, h: 168 },
                        }),
                    );
                    const layouts = (await sendTo('getLayouts', {})) as Rec;
                    const probeLayout = (layouts.layouts as Rec[]).find(l => l.id === 'probe')!;
                    expect(probeLayout).to.include({ name: 'Probe', width: 384, height: 168 });
                    const wrong = (await sendTo('setAssignment', { mac: TEST_TAG, params: '[1]' })) as Rec;
                    expect(wrong.code).to.equal('invalid');
                    const assigned = (await sendTo('setAssignment', {
                        mac: TEST_TAG,
                        source: 'layout',
                        layout: 'probe',
                        params: '{"n": 7}',
                    })) as Rec;
                    expect(assigned.ok).to.equal(true);
                    const uploads = ap1.callsTo('/jsonupload').length;
                    const probe = (await sendTo('sendProbe', { mac: TEST_TAG })) as Rec;
                    expect(probe.ok, String(probe.error)).to.equal(true);
                    expect(probe.ap).to.equal('ap1');
                    expect(ap1.callsTo('/jsonupload').length).to.equal(uploads + 1);
                    expect(ap1.files.get(`/current/${TEST_TAG}.json`)?.toString()).to.include('Test 7');
                });

                it('sends reset only after confirmation', async () => {
                    const calls = ap2.callsTo('/tag_cmd').length;
                    expect(((await sendTo('tagCommand', { mac: TEST_TAG, cmd: 'reset' })) as Rec).code).to.equal(
                        'confirm',
                    );
                    expect(
                        ((await sendTo('tagCommand', { mac: TEST_TAG, cmd: 'purge', confirm: true })) as Rec).code,
                    ).to.equal('invalid');
                    const answer = (await sendTo('tagCommand', { mac: TEST_TAG, cmd: 'reset', confirm: true })) as Rec;
                    expect(answer.ok, String(answer.error)).to.equal(true);
                    expect(answer.ap).to.equal('ap2');
                    expect(ap2.callsTo('/tag_cmd').length).to.equal(calls + 1);
                });

                it('lists ghost entries and removes them only after confirmation', async () => {
                    const ghosts = (await sendTo('getGhosts', {})) as Rec;
                    expect(ghosts.ghostDays).to.equal(30);
                    const entries = (ghosts.apEntries as Rec[]).filter(e => FAULTY.includes(e.mac));
                    expect(entries.map(e => `${e.ap}:${e.mac}`)).to.have.members(FAULTY.map(mac => `ap1:${mac}`));
                    const refused = (await sendTo('removeGhosts', { apEntries: entries })) as Rec;
                    expect(refused.code).to.equal('confirm');
                    expect(ap1.callsTo('/tag_cmd').filter(c => c.form.cmd === 'del')).to.have.length(0);
                    const removed = (await sendTo('removeGhosts', { apEntries: entries, confirm: true })) as Rec;
                    expect(removed.ok, JSON.stringify(removed.failed)).to.equal(true);
                    expect(ap1.callsTo('/tag_cmd').filter(c => c.form.cmd === 'del')).to.have.length(2);
                    for (const mac of FAULTY) {
                        expect(ap1.tags.has(mac)).to.equal(false);
                    }
                    const after = (await sendTo('getGhosts', {})) as Rec;
                    expect((after.objects as Rec[]).map(o => o.mac)).to.include.members(FAULTY);
                    const objects = (await sendTo('removeGhosts', { objects: FAULTY, confirm: true })) as Rec;
                    expect(objects.removedObjects).to.have.members(FAULTY);
                    for (const mac of FAULTY) {
                        expect(await harness.objects.getObjectAsync(`${NS}.tags.${mac}`)).to.equal(null);
                    }
                });

                it('deletes a tag from the dialog only after confirmation', async () => {
                    const mac = '0000AA0000000001';
                    expect(((await sendTo('tagCommand', { mac, cmd: 'del' })) as Rec).code).to.equal('confirm');
                    expect(ap1.tags.has(mac)).to.equal(true);
                    const answer = (await sendTo('tagCommand', { mac, cmd: 'del', confirm: true })) as Rec;
                    expect(answer.ok, String(answer.error)).to.equal(true);
                    expect(ap1.tags.has(mac) || ap2.tags.has(mac)).to.equal(false);
                    expect(await harness.objects.getObjectAsync(`${NS}.tags.${mac}`)).to.equal(null);
                });
            });

            it('lists and answers the template, export and chart data commands', async () => {
                type Rec = Record<string, any>;
                const help = (await sendTo('help', {})) as Rec;
                const names = (help.commands as Rec[]).map(entry => entry.command);
                expect(names).to.include.members([
                    'getChartData',
                    'getLibrary',
                    'copyFromLibrary',
                    'exportLayout',
                    'importLayout',
                ]);
                const library = (await sendTo('getLibrary', {})) as Rec;
                expect(library.ok, String(library.error)).to.equal(true);
                const layout = {
                    schema: 1,
                    params: [{ key: 'src', type: 'state' }],
                    elements: [
                        {
                            id: 'c',
                            type: 'chart',
                            x: 0,
                            y: 0,
                            w: 50,
                            h: 20,
                            series: [{ source: { state: '{{param.src}}' } }],
                            hours: 1,
                            aggregate: 'average',
                        },
                    ],
                };
                const data = (await sendTo('getChartData', { layout, params: { src: 'test.0.value' } })) as Rec;
                expect(data.ok, String(data.error)).to.equal(true);
                expect(data.series).to.deep.equal({});
                expect((data.errors as Rec).c).to.include('no history instance');
                const missing = (await sendTo('getChartData', { layout })) as Rec;
                expect(missing).to.include({ ok: false, code: 'params' });
            });

            it('imports VIS views with images and templates, without overwriting', async () => {
                type Rec = Record<string, any>;
                const project = `demo${Date.now() % 1000000}`;
                const fixtures = path.join(__dirname, 'fixtures', 'vis');
                const views = JSON.parse(fs.readFileSync(path.join(fixtures, 'vis-views.json'), 'utf8')) as Rec;
                const copy = JSON.parse(JSON.stringify(views.Weather)) as Rec;
                copy.widgets.w00001.data.html = 'INSIDE';
                copy.widgets.w00002.data.oid = 'example.0.inside.temperature';
                views['Weather 2'] = copy;
                await harness.objects.setObjectAsync('vis.0', {
                    type: 'meta',
                    common: { name: 'vis', type: 'meta.user' },
                    native: {},
                });
                await harness.objects.writeFileAsync('vis.0', `${project}/vis-views.json`, JSON.stringify(views));
                await harness.objects.writeFileAsync(
                    'vis.0',
                    `${project}/vis-user.css`,
                    fs.readFileSync(path.join(fixtures, 'vis-user.css')),
                );
                await harness.objects.writeFileAsync('vis.0', 'demo/images/arrows/up.png', Buffer.from([1, 2, 3]));
                const projects = (await sendTo('getVisProjects', {})) as Rec;
                expect(projects.ok, String(projects.error)).to.equal(true);
                const demo = (projects.projects as Rec[]).find(entry => entry.name === project);
                expect(demo?.views.map((view: Rec) => view.name)).to.have.members(['Weather', 'Garden', 'Weather 2']);
                const dry = (await sendTo('importVis', { project, dryRun: true })) as Rec;
                expect(dry.ok, String(dry.error)).to.equal(true);
                expect((dry.views as Rec[]).map(view => view.id)).to.have.members([
                    `vis-${project}-weather`,
                    `vis-${project}-garden`,
                    `vis-${project}-weather-2`,
                ]);
                expect(dry.templates).to.have.length(1);
                const none = (await sendTo('getLayout', { id: `vis-${project}-weather` })) as Rec;
                expect(none.ok).to.equal(false);
                const done = (await sendTo('importVis', { project })) as Rec;
                expect(done.ok, String(done.error)).to.equal(true);
                expect(done.images).to.deep.equal([`vis-${project}/demo/images/arrows/up.png`]);
                const stored = (await sendTo('getLayout', { id: `vis-${project}-weather` })) as Rec;
                expect(stored.ok, String(stored.error)).to.equal(true);
                expect(stored.layout.importNotes).to.be.an('array');
                const template = (done.templates as Rec[])[0];
                expect(template.views).to.have.members(['Weather', 'Weather 2']);
                expect(template.params.length).to.be.greaterThan(1);
                const image = await new Promise<Buffer>((resolve, reject) =>
                    harness.objects.readFile(
                        `${NS}.images`,
                        `vis-${project}/demo/images/arrows/up.png`,
                        {},
                        (error: Error | null, data?: unknown) => (error ? reject(error) : resolve(data as Buffer)),
                    ),
                );
                expect(Buffer.from(image)).to.deep.equal(Buffer.from([1, 2, 3]));
                const again = (await sendTo('importVis', {
                    project,
                    views: ['Garden'],
                    templates: false,
                })) as Rec;
                expect((again.views as Rec[])[0].id).to.equal(`vis-${project}-garden-2`);
                const missing = (await sendTo('importVis', { project, views: ['Nope'] })) as Rec;
                expect(missing.code).to.equal('notFound');
            });

            it('answers unknown commands', async () => {
                const answer = await sendTo('preview', {});
                expect(answer).to.deep.equal({ ok: false, error: 'not implemented' });
            });
        });

        suite('Adapter with send guard and without assignments', getHarness => {
            let harness: ReturnType<typeof getHarness>;
            let ap1: MockAp;
            let ap2: MockAp;

            const state = async (id: string): Promise<ioBroker.StateValue | undefined> =>
                (await harness.states.getStateAsync(`${NS}.${id}`))?.val;
            const sendTo = (command: string, message: unknown): Promise<Record<string, unknown>> =>
                new Promise(resolve =>
                    harness.sendTo(NS, command, message, answer =>
                        resolve(answer as unknown as Record<string, unknown>),
                    ),
                );
            const posts = (): number => [...ap1.calls, ...ap2.calls].filter(call => call.method === 'POST').length;

            before(async function () {
                this.timeout(180000);
                ({ ap1, ap2 } = await startMockPair());
                harness = getHarness();
                await harness.changeAdapterConfig('openepaperlink', {
                    native: {
                        aps: [
                            { host: ap1.address, key: 'ap1' },
                            { host: ap2.address, key: 'ap2' },
                        ],
                        discoveryTimeout: 1,
                        sendGuard: true,
                        retriggerStuckPending: false,
                    },
                });
                await harness.startAdapterAndWait();
                await waitFor(async () => (await state('info.connection')) === true, 30000);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.status.drawingAp`)) === 'ap1', 30000);
            });

            after(async () => {
                await ap1?.stop();
                await ap2?.stop();
            });

            it('sends nothing to the APs after the start without assignments', async function () {
                this.timeout(30000);
                await new Promise(resolve => setTimeout(resolve, 15000));
                expect(posts()).to.equal(0);
                expect(await state('settings.sendAllowlist')).to.equal('[]');
            });

            it('blocks contents, tag settings, commands and AP settings with an empty allowlist', async () => {
                const answer = await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 1 } });
                expect(answer.ok).to.equal(false);
                expect(String(answer.error)).to.match(/blocked by write guard/);
                await harness.states.setStateAsync(`${NS}.tags.${TEST_TAG}.settings.rotate`, { val: 2, ack: false });
                await harness.states.setStateAsync(`${NS}.aps.ap1.settings.maxsleep`, { val: 30, ack: false });
                await harness.states.setStateAsync(`${NS}.aps.ap1.cmd.reboot`, { val: true, ack: false });
                await sendTo('tagCommand', { mac: TEST_TAG, cmd: 'refresh' });
                await new Promise(resolve => setTimeout(resolve, 2500));
                expect(posts()).to.equal(0);
            });

            it('refuses an invalid allowlist and keeps the old one', async () => {
                await harness.states.setStateAsync(`${NS}.settings.sendAllowlist`, { val: 'not json', ack: false });
                await waitFor(
                    async () => (await harness.states.getStateAsync(`${NS}.settings.sendAllowlist`))?.ack === true,
                );
                expect(await state('settings.sendAllowlist')).to.equal('[]');
            });

            it('writes only to tags in the allowlist, without a restart', async () => {
                await harness.states.setStateAsync(`${NS}.settings.sendAllowlist`, {
                    val: JSON.stringify([TEST_TAG.toLowerCase()]),
                    ack: false,
                });
                await waitFor(async () => (await state('settings.sendAllowlist')) === JSON.stringify([TEST_TAG]));
                const answer = await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 2 } });
                expect(answer.ok, String(answer.error)).to.equal(true);
                const uploads = (ap: MockAp): number =>
                    ap.callsTo('/jsonupload').length + ap.callsTo('/imgupload').length;
                expect(uploads(ap1)).to.equal(1);
                const other = await sendTo('render', { mac: UNDRAWN_TAG, layout: SHAPES, params: { n: 3 } });
                expect(other.ok).to.equal(false);
                expect(uploads(ap2)).to.equal(0);
                expect(uploads(ap1)).to.equal(1);
                expect(ap1.callsTo('/save_apcfg')).to.have.length(0);
                expect(ap1.callsTo('/reboot')).to.have.length(0);
            });

            it('sends to a wanted drawing AP directly, without copying the old content mode', async () => {
                expect(await state(`tags.${TEST_TAG}.status.drawingAp`)).to.equal('ap1');
                const refused = await sendTo('setAssignment', { mac: TEST_TAG, drawingApWanted: 'ap9' });
                expect(refused.ok).to.equal(false);
                const saved = await sendTo('setAssignment', { mac: TEST_TAG, drawingApWanted: 'ap2' });
                expect(saved.ok, String(saved.error)).to.equal(true);
                expect(await state(`tags.${TEST_TAG}.settings.drawingApWanted`)).to.equal('ap2');
                const before = { ap1: ap1.calls.length, ap2: ap2.calls.length };
                const answer = await sendTo('render', { mac: TEST_TAG, layout: SHAPES, params: { n: 4 } });
                expect(answer.ok, String(answer.error)).to.equal(true);
                expect(answer.ap).to.equal('ap2');
                const newCalls = (ap: MockAp, from: number): string[] =>
                    ap.calls
                        .slice(from)
                        .filter(c => c.method === 'POST')
                        .map(c => c.path.split('?')[0]);
                expect(newCalls(ap1, before.ap1)).to.deep.equal([]);
                expect(newCalls(ap2, before.ap2)).to.have.length(2);
                expect(newCalls(ap2, before.ap2)[0]).to.equal('/save_cfg');
                expect(newCalls(ap2, before.ap2)[1]).to.match(/^\/(json|img)upload$/);
                expect(ap2.callsTo('/save_cfg').at(-1)?.form).to.include({ contentmode: '12', rotate: '2' });
                expect(ap2.tags.get(TEST_TAG)?.rotate).to.equal(2);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.status.drawingAp`)) === 'ap2');
                await waitFor(async () => (await state(`tags.${TEST_TAG}.settings.drawingApWanted`)) === '');
            });
        });

        suite('Tag buttons', getHarness => {
            let harness: ReturnType<typeof getHarness>;
            let ap1: MockAp;
            let ap2: MockAp;
            let network: MockNetwork;
            const base = `tags.${TEST_TAG}.events`;
            const state = async (id: string): Promise<ioBroker.StateValue | undefined> =>
                (await harness.states.getStateAsync(`${NS}.${id}`))?.val;
            const exists = async (id: string): Promise<boolean> =>
                !!(await harness.objects.getObjectAsync(`${NS}.${id}`));

            before(async function () {
                this.timeout(180000);
                ({ ap1, ap2, network } = await startMockPair());
                for (const ap of [ap1, ap2]) {
                    Object.assign(ap.tags.get(TEST_TAG)!, { capabilities: 0x20 });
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
                await waitFor(async () => (await state('info.connection')) === true, 60000);
                await waitFor(() => exists(`${base}.lastError`), 30000);
            });

            after(async () => {
                await ap1?.stop();
                await ap2?.stop();
            });

            it('creates the events of a tag with a button, the others only with the first event', async () => {
                expect(await exists(`${base}.button1`)).to.equal(true);
                expect(await exists(`${base}.acknowledged`)).to.equal(true);
                expect(await exists(`${base}.button3`)).to.equal(false);
                expect(await exists(`${base}.nfc`)).to.equal(false);
            });

            it('counts each press once, though both access points report it', async () => {
                const before = Date.now();
                network.checkIn(TEST_TAG, ap2, 4);
                await waitFor(async () => (await state(`${base}.buttonCount`)) === 1);
                expect(await state(`${base}.button1`)).to.be.within(before - CLOCK_SKEW_MS, Date.now() + CLOCK_SKEW_MS);
                await new Promise(resolve => setTimeout(resolve, 2500));
                network.checkIn(TEST_TAG, ap2, 4);
                await waitFor(async () => (await state(`${base}.buttonCount`)) === 2);
                network.checkIn(TEST_TAG, ap2, 0);
                network.checkIn(TEST_TAG, ap2, 6);
                await waitFor(async () => (await state(`${base}.buttonCount`)) === 3);
                expect(await state(`${base}.lastButton`)).to.equal(3);
                expect(await exists(`${base}.button3`)).to.equal(true);
                network.shortCheckIn(TEST_TAG);
                network.shortCheckIn(TEST_TAG, Math.floor(Date.now() / 1000) + 5);
                await new Promise(resolve => setTimeout(resolve, 500));
                expect(await state(`${base}.buttonCount`)).to.equal(3);
            });

            it('checks the actions of a button when they are stored and runs them after a press', async () => {
                const light = '0_userdata.0.oepl_light';
                await harness.objects.setObjectAsync(light, {
                    type: 'state',
                    common: { name: 'Light', type: 'boolean', role: 'switch', read: true, write: true },
                    native: {},
                });
                await harness.states.setStateAsync(light, { val: false, ack: true });
                const id = `${NS}.tags.${TEST_TAG}.settings.buttons`;
                const stored = async (): Promise<ioBroker.StateValue | undefined> => {
                    const entry = await harness.states.getStateAsync(id);
                    return entry?.ack ? entry.val : undefined;
                };
                const write = async (value: unknown): Promise<void> => {
                    await harness.states.setStateAsync(id, { val: JSON.stringify(value), ack: false });
                    await waitFor(async () => (await stored()) !== undefined);
                };
                await write({ 1: { set: { id: '0_userdata.0.oepl_missing', mode: 'toggle' } } });
                expect(await stored()).to.equal('{}');
                const actions = { 1: { acknowledge: true, set: { id: light, mode: 'toggle' } } };
                await write(actions);
                expect(await stored()).to.equal(JSON.stringify(actions));
                network.checkIn(TEST_TAG, ap2, 0);
                network.checkIn(TEST_TAG, ap2, 4);
                await waitFor(async () => (await harness.states.getStateAsync(light))?.val === true);
                expect((await harness.states.getStateAsync(light))?.ack).to.equal(false);
                expect(await state(`${base}.acknowledged`)).to.equal(await state(`${base}.button1`));
            });

            it('sends the assigned layout again after a press, in the mode "command" too', async () => {
                const layout = {
                    schema: 1,
                    elements: [{ type: 'box', x: 0, y: 0, w: 20, h: 20, fill: 'black' }],
                    params: [],
                };
                const boxes = {
                    ...layout,
                    elements: [
                        ...layout.elements,
                        {
                            type: 'box',
                            x: 40,
                            y: 0,
                            w: 20,
                            h: 20,
                            fill: 'red',
                            visibleIf: {
                                source: { state: '0_userdata.0.oepl_light' },
                                op: '==',
                                value: true,
                            },
                        },
                    ],
                };
                const uploads = (): number => ap1.callsTo('/jsonupload').length + ap2.callsTo('/jsonupload').length;
                await harness.states.setStateAsync(`${NS}.tags.${TEST_TAG}.content.layout`, {
                    val: JSON.stringify(boxes),
                    ack: true,
                });
                await harness.states.setStateAsync(`${NS}.tags.${TEST_TAG}.content.source`, {
                    val: 'layout',
                    ack: true,
                });
                const before = uploads();
                network.checkIn(TEST_TAG, ap2, 0);
                network.checkIn(TEST_TAG, ap2, 4);
                await waitFor(() => Promise.resolve(uploads() === before + 1), 30000);
                await waitFor(async () => (await state(`tags.${TEST_TAG}.content.state`)) === 'shown', 30000);
                expect(await state(`tags.${TEST_TAG}.content.sendsTodayAuto`)).to.equal(0);
                expect(await state(`${base}.imageDue`)).to.equal(false);
            });

            it('flashes the LED and keeps it apart from the images, though another access point draws', async () => {
                const tag = `tags.${TEST_TAG}`;
                const flashes = (): number => ap2.callsTo('/led_flash').length;
                const uploads = (): number => ap1.callsTo('/jsonupload').length + ap2.callsTo('/jsonupload').length;
                const command = (name: string, val: ioBroker.StateValue): Promise<unknown> =>
                    harness.states.setStateAsync(`${NS}.${tag}.cmd.${name}`, { val, ack: false });
                const shown = async (): Promise<boolean> => (await state(`${tag}.content.state`)) === 'shown';
                await waitFor(() => exists(`${tag}.cmd.ledStop`));
                await waitFor(shown);
                expect(await state(`${tag}.status.linkAp`)).to.equal('ap2');
                expect(await state(`${tag}.status.drawingAp`)).to.equal('ap1');
                network.autoTransfer = false;
                try {
                    await command('led', '{"count":16}');
                    await waitFor(
                        async () => (await harness.states.getStateAsync(`${NS}.${tag}.cmd.led`))?.ack === true,
                    );
                    expect(flashes()).to.equal(0);
                    await command('led', '{}');
                    await waitFor(() => Promise.resolve(flashes() === 1));
                    const before = uploads();
                    const lastShown = await state(`${tag}.content.lastShown`);
                    await command('send', true);
                    await waitFor(async () => (await state(`${tag}.content.state`)) === 'waiting');
                    await command('ledStop', true);
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    expect(uploads()).to.equal(before);
                    expect(flashes()).to.equal(1);

                    network.checkIn(TEST_TAG, ap2, 0);
                    await waitFor(() => Promise.resolve(uploads() === before + 1));
                    await waitFor(() => Promise.resolve((ap1.queues.get(TEST_TAG)?.length ?? 0) === 1));
                    expect(await state(`${tag}.content.lastShown`)).to.equal(lastShown);
                    await waitFor(async () => (await state(`${tag}.content.state`)) === 'sent');
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    expect(flashes()).to.equal(1);

                    network.checkIn(TEST_TAG, ap2, 0);
                    await waitFor(shown);
                    await waitFor(() => Promise.resolve(flashes() === 2));
                    expect(ap1.callsTo('/led_flash')).to.have.length(0);
                    network.checkIn(TEST_TAG, ap2, 0);
                    await waitFor(() => Promise.resolve(network.ledsTaken.length === 2));
                    expect(network.ledsTaken.map(entry => entry.pattern)).to.deep.equal([
                        '21e0321e0000000000000900',
                        '000100000000000000000000',
                    ]);
                } finally {
                    network.autoTransfer = true;
                }
            });

            it('lets the LED flash while a condition holds, until a press', async () => {
                const tag = `tags.${TEST_TAG}`;
                const alarm = '0_userdata.0.oepl_alarm';
                const id = `${NS}.${tag}.settings.led`;
                const stop = '000100000000000000000000';
                const taken = (): string[] => network.ledsTaken.map(entry => entry.pattern);
                const write = async (value: unknown): Promise<ioBroker.StateValue | undefined> => {
                    await harness.states.setStateAsync(id, { val: JSON.stringify(value), ack: false });
                    await waitFor(async () => (await harness.states.getStateAsync(id))?.ack === true);
                    return state(`${tag}.settings.led`);
                };
                const set = (val: boolean): Promise<unknown> => harness.states.setStateAsync(alarm, { val, ack: true });
                const active = async (): Promise<boolean> => (await state(`${tag}.status.ledActive`)) === true;
                await harness.objects.setObjectAsync(alarm, {
                    type: 'state',
                    common: { name: 'Alarm', type: 'boolean', role: 'indicator', read: true, write: true },
                    native: {},
                });
                await set(false);
                for (const ap of [ap1, ap2]) {
                    Object.assign(ap.tags.get(TEST_TAG)!, { ver: 45 });
                }
                network.checkIn(TEST_TAG, ap2, 0);
                const when = { source: { state: alarm }, op: '==', value: true };
                expect(await write({ when, count: 99 })).to.equal('{}');
                expect(JSON.parse(String(await write({ when, count: 3 })))).to.deep.include({ when, count: 3 });
                const before = taken().length;
                await set(true);
                await waitFor(active);
                await waitFor(() => Promise.resolve(taken().length === before + 1), 30000);
                expect(taken()[before])
                    .to.match(/^[0-9a-f]{24}$/)
                    .and.not.equal(stop);

                network.checkIn(TEST_TAG, ap2, 4);
                await waitFor(async () => !(await active()));
                await new Promise(resolve => setTimeout(resolve, 1500));
                expect(taken()).to.have.length(before + 1);

                await set(false);
                await new Promise(resolve => setTimeout(resolve, 500));
                await set(true);
                await waitFor(active);
                await waitFor(() => Promise.resolve(taken().length === before + 2), 30000);
                expect(await write({})).to.equal('{}');
                await waitFor(() => Promise.resolve(taken()[before + 2] === stop), 30000);
                await waitFor(async () => !(await active()));
            });

            it('shows a notice, ends it by a press and by noticeEnd, and returns to the assigned layout', async () => {
                const tag = `tags.${TEST_TAG}`;
                const sendTo = (command: string, message: unknown): Promise<Record<string, unknown>> =>
                    new Promise(resolve =>
                        harness.sendTo(NS, command, message, answer =>
                            resolve(answer as unknown as Record<string, unknown>),
                        ),
                    );
                const images = (): number => ap1.callsTo('/imgupload').length + ap2.callsTo('/imgupload').length;
                const uploads = (): number => ap1.callsTo('/jsonupload').length + ap2.callsTo('/jsonupload').length;
                const notice = async (): Promise<string> => String((await state(`${tag}.content.notice`)) ?? '');
                const showing = async (): Promise<boolean> => {
                    network.checkIn(TEST_TAG, ap2, 0);
                    return (await notice()).includes('"showing"');
                };
                await waitFor(async () => (await state(`${tag}.content.state`)) === 'shown', 30000);
                const imagesBefore = images();
                const first = await sendTo('notice', { mac: TEST_TAG, text: 'Door', icon: 'doorbell', seconds: 0 });
                expect(first.ok, JSON.stringify(first)).to.equal(true);
                await waitFor(() => Promise.resolve(images() === imagesBefore + 1), 30000);
                await waitFor(showing, 30000);
                expect(await state(`${tag}.content.noticesToday`)).to.equal(1);

                const uploadsBefore = uploads();
                network.checkIn(TEST_TAG, ap2, 4);
                await waitFor(async () => (await notice()) === '', 30000);
                await waitFor(() => Promise.resolve(uploads() > uploadsBefore), 30000);
                await waitFor(async () => (await state(`${tag}.content.state`)) === 'shown', 30000);

                const second = await sendTo('notice', { mac: TEST_TAG, text: 'Second', seconds: 30 });
                expect(second.ok, JSON.stringify(second)).to.equal(true);
                await waitFor(showing, 30000);
                const name = String((await harness.objects.getObjectAsync(`${NS}.${tag}`))?.common?.name);
                const ended = await sendTo('noticeEnd', { tag: name });
                expect(ended).to.include({ ok: true, ended: true });
                await waitFor(async () => (await notice()) === '', 30000);
                expect(await state(`${tag}.content.noticesToday`)).to.equal(2);
                expect(await sendTo('noticeEnd', { tag: name.toUpperCase() })).to.include({ ok: true, ended: false });
            });

            it('accepts an own time for "acknowledged", refuses others and removes it with 0', async () => {
                const write = (val: ioBroker.StateValue): Promise<unknown> =>
                    harness.states.setStateAsync(`${NS}.${base}.acknowledged`, { val, ack: false });
                const acked = async (): Promise<boolean> =>
                    (await harness.states.getStateAsync(`${NS}.${base}.acknowledged`))?.ack === true;
                const time = Date.UTC(2026, 11, 1, 12);
                await write(time);
                await waitFor(acked);
                await write('yesterday');
                await waitFor(async () => (await acked()) && (await state(`${base}.acknowledged`)) === time);
                await write(0);
                await waitFor(async () => (await state(`${base}.acknowledged`)) === undefined);
            });
        });

        suite('Adapter monitoring of the access points', getHarness => {
            let harness: ReturnType<typeof getHarness>;
            let ap1: MockAp;
            let ap2: MockAp;
            const github = new FakeGithub();
            let context: HealthContext;

            before(async function () {
                this.timeout(180000);
                ({ ap1, ap2 } = await startMockPair());
                prepareHealthAps(ap1, ap2);
                await github.start();
                writeGithubDevSettings(github);
                harness = getHarness();
                await harness.changeAdapterConfig('openepaperlink', {
                    native: {
                        aps: [
                            { host: ap1.address, key: 'ap1' },
                            { host: ap2.address, key: 'ap2' },
                        ],
                        discoveryTimeout: 1,
                        sendGuard: true,
                        retriggerStuckPending: false,
                        firmwareCheck: true,
                    },
                });
                await harness.startAdapterAndWait();
                await waitFor(
                    async () => (await harness.states.getStateAsync(`${NS}.info.connection`))?.val === true,
                    30000,
                );
                context = {
                    ap1,
                    ap2,
                    state: async id => (await harness.states.getStateAsync(`${NS}.${id}`))?.val,
                };
            });

            after(async () => {
                removeDevSettings();
                await github.stop();
                await ap1?.stop();
                await ap2?.stop();
            });

            defineHealthTests(() => context, github);
        });

        suite('Adapter monitoring after its own restart', getHarness => {
            let harness: ReturnType<typeof getHarness>;
            let ap1: MockAp;
            let ap2: MockAp;
            const github = new FakeGithub();
            let context: HealthContext;

            before(async function () {
                this.timeout(180000);
                ({ ap1, ap2 } = await startMockPair());
                prepareHealthAps(ap1, ap2);
                await github.start();
                writeGithubDevSettings(github);
                harness = getHarness();
                await prepareEarlierRun(ap1, ap2, async (id, value) => {
                    await harness.states.setStateAsync(`${NS}.${id}`, { val: value, ack: true });
                });
                await prepareDevicesOfEarlierVersion(
                    (id, obj) => harness.objects.setObjectAsync(id, obj),
                    (id, state) => harness.states.setStateAsync(id, state),
                );
                await harness.changeAdapterConfig('openepaperlink', {
                    native: {
                        aps: [
                            { host: ap1.address, key: 'ap1' },
                            { host: ap2.address, key: 'ap2' },
                        ],
                        discoveryTimeout: 1,
                        sendGuard: true,
                        retriggerStuckPending: false,
                        firmwareCheck: true,
                    },
                });
                await harness.startAdapterAndWait();
                await waitFor(
                    async () => (await harness.states.getStateAsync(`${NS}.info.connection`))?.val === true,
                    30000,
                );
                context = {
                    ap1,
                    ap2,
                    state: async id => (await harness.states.getStateAsync(`${NS}.${id}`))?.val,
                };
            });

            after(async () => {
                removeDevSettings();
                await github.stop();
                await ap1?.stop();
                await ap2?.stop();
            });

            defineHealthRestartTests(() => context, github);

            it('adds the unreachable states to devices of an earlier version, from the stored values', async function () {
                this.timeout(60000);
                const { state } = context;
                expect(await state(`aps.${OLD_AP}.info.online`)).to.equal(true);
                expect(await state(`aps.${OLD_AP}.info.unreachable`)).to.equal(false);
                const obj = await harness.objects.getObjectAsync(`${NS}.aps.${OLD_AP}.info.unreachable`);
                expect(obj?.common).to.include({ role: 'indicator.maintenance.unreach' });
                const tagObj = await harness.objects.getObjectAsync(`${NS}.tags.${OLD_TAG}.status.unreachable`);
                expect(tagObj?.common).to.include({ role: 'indicator.maintenance.unreach' });
                await waitFor(async () => (await state(`tags.${OLD_TAG}.status.unreachable`)) === true, 30000);
                expect(await state(`tags.${OLD_TAG}.status.available`)).to.equal(false);
            });
        });
    },
});

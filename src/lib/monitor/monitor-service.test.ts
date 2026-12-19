import { expect } from 'chai';
import type { NotifyRequest, NotifyResult } from '../notify/notifier';
import { ManualClock } from '../trigger/clock';
import {
    BUNDLE_MS,
    READY_AFTER_MS,
    MonitorService,
    inNight,
    monitorSettings,
    nightEnd,
    type BatteryReading,
    type MonitorCategory,
    type MonitorHost,
    type MonitorSettings,
    type OpenLine,
} from './monitor-service';

const MIN = 60_000;
const HOUR = 3_600_000;
const MAC = '0000021EAABBCCDD';
const MAC2 = '0000AA000000000E';
const START = new Date(2026, 11, 19, 12, 0, 0).getTime();

class Bench {
    public readonly clock: ManualClock;
    public readonly bells: { category: MonitorCategory; message: string }[] = [];
    public readonly sent: NotifyRequest[] = [];
    public readonly warns: string[] = [];
    public readonly info: Record<string, string | number> = {};
    public readonly known = new Set<string>(['kitchen', 'workshop', MAC, MAC2]);
    public readonly abnormal = new Set<string>();
    public alive = true;
    public aliveGate: Promise<void> | undefined;
    public labels: Record<string, string> | undefined;
    public result: NotifyResult = { ok: true, confirmed: true };
    public stored: string | undefined;
    public saves = 0;
    public lowBat = 2.4;
    public monitor: MonitorService;

    public constructor(start = START) {
        this.clock = new ManualClock(start);
        this.monitor = this.create();
    }

    public create(): MonitorService {
        const host: MonitorHost = {
            clock: this.clock,
            log: { info: () => undefined, warn: text => this.warns.push(text), debug: () => undefined },
            bell: (category, message) => this.bells.push({ category, message }),
            send: request => {
                this.sent.push(request);
                return Promise.resolve(this.result);
            },
            alive: async () => {
                if (this.aliveGate) {
                    await this.aliveGate;
                }
                return this.alive;
            },
            load: () => Promise.resolve(this.stored),
            save: text => {
                this.stored = text;
                this.saves++;
                return Promise.resolve();
            },
            language: () => 'en',
            instanceName: 'openepaperlink.0',
            addressFilter: () => ({ names: ['iobroker-host'] }),
            apLabel: apKey => this.labels?.[apKey] ?? apKey,
            setInfo: (id, value) => {
                this.info[id] = value;
                return Promise.resolve();
            },
            known: subject => this.known.has(subject.mac ?? subject.apKey),
            apNormal: apKey => !this.abnormal.has(apKey),
            lowBatVoltage: () => this.lowBat,
        };
        this.monitor = new MonitorService(host);
        return this.monitor;
    }

    public async start(config: Record<string, unknown> = {}, ready = true, pollMs = 0): Promise<void> {
        await this.monitor.start(monitorSettings(config), ['kitchen', 'workshop'], pollMs);
        for (const ap of ['kitchen', 'workshop']) {
            this.monitor.noteApOnline(ap, true);
        }
        if (ready) {
            this.monitor.markReady();
        }
        await this.clock.advance(0);
    }

    public async restart(config: Record<string, unknown> = {}, ready = true): Promise<void> {
        await this.monitor.stop();
        this.create();
        await this.start(config, ready);
    }

    public texts(): string[] {
        return this.sent.map(request => request.text);
    }
}

const MESSENGER = { monitorChannel: 'messenger', monitorInstance: 'telegram.0', monitorRecipient: 'Someone' };

function silent(mac = MAC, alias = 'Hall calendar'): OpenLine {
    return { kind: 'tagSilent', apKey: 'kitchen', mac, alias, lastCheckinMs: START - HOUR };
}

function reading(mv: number, mac = MAC, alias = ''): BatteryReading {
    return { mac, alias, apKey: 'kitchen', mv, steps: true, advice: { type: 'level', level: 'empty' } };
}

describe('monitor service', () => {
    describe('only ioBroker notifications (default)', () => {
        it('passes the four old categories unchanged and at once, sends nothing outside', async () => {
            const bench = new Bench();
            await bench.start();
            bench.monitor.notifyOld('apNoCheckin', 'AP "kitchen": no tag checked in since 11:00 (3 watched)', {
                kind: 'apNoCheckin',
                apKey: 'kitchen',
                watched: 3,
            });
            bench.monitor.notifyOld('apCrash', 'crash text');
            bench.monitor.notifyOld('apRadioDown', 'radio text');
            bench.monitor.notifyOld('tagNoCheckin', 'tag text', silent());
            expect(bench.bells.map(bell => bell.message)).to.deep.equal([
                'AP "kitchen": no tag checked in since 11:00 (3 watched)',
                'crash text',
                'radio text',
                'tag text',
            ]);
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.deep.equal([]);
        });

        it('passes repeated notifications of the old categories without lock or limit', async () => {
            const bench = new Bench();
            await bench.start();
            for (let i = 0; i < 20; i++) {
                bench.monitor.notifyOld('apNoCheckin', `text ${i}`, {
                    kind: 'apNoCheckin',
                    apKey: 'kitchen',
                    watched: 3,
                });
                bench.monitor.resolve('apNoCheckin:kitchen');
            }
            expect(bench.bells).to.have.length(20);
        });

        it('adds the category "battery low" once per incident, with name and MAC as in the log', async () => {
            const bench = new Bench();
            await bench.start();
            bench.monitor.noteBattery(reading(2150, MAC, 'Hall calendar'));
            bench.monitor.noteBattery(reading(2150, MAC, 'Hall calendar'));
            bench.monitor.tick();
            expect(bench.bells).to.deep.equal([
                {
                    category: 'tagLowBattery',
                    message: `Tag "Hall calendar" (${MAC}): battery low, 2.15 V (threshold 2.40 V)`,
                },
            ]);
            expect(bench.sent).to.have.length(0);
        });

        it('drops an event whose switch is off, in the notifications too', async () => {
            const bench = new Bench();
            await bench.start({ monitorTagSilent: false, monitorBattery: false });
            bench.monitor.notifyOld('tagNoCheckin', 'tag text', silent());
            bench.monitor.noteBattery(reading(2150));
            expect(bench.bells).to.deep.equal([]);
        });
    });

    describe('own messages', () => {
        it('sends one message per incident and "back" when it ends', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.notifyOld('tagNoCheckin', 'tag text', silent());
            bench.monitor.notifyOld('tagNoCheckin', 'tag text', silent());
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()).to.deep.equal(['Tag "Hall calendar" (AP kitchen): no check-in since 11:00.']);
            expect(bench.sent[0]).to.include({ instance: 'telegram.0', recipient: 'Someone', title: 'OpenEPaperLink' });
            await bench.clock.advance(3 * HOUR);
            bench.monitor.resolve(`tagSilent:${MAC}`, {
                kind: 'back',
                of: 'tagSilent',
                apKey: 'kitchen',
                mac: MAC,
                alias: 'Hall calendar',
                durationMs: 3 * HOUR,
            });
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[1]).to.equal('Back: Tag "Hall calendar" checks in again (after 3 h).');
            expect(bench.bells).to.have.length(2);
        });

        it('keeps the notifications off with "Also ioBroker notifications" off', async () => {
            const bench = new Bench();
            await bench.start({ ...MESSENGER, monitorKeepBell: false });
            bench.monitor.notifyOld('tagNoCheckin', 'tag text', silent());
            expect(bench.bells).to.deep.equal([]);
        });

        it('sends no "back" with the switch off', async () => {
            const bench = new Bench();
            await bench.start({ ...MESSENGER, monitorRecovered: false });
            bench.monitor.notifyOld('tagNoCheckin', 'tag text', silent());
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.resolve(`tagSilent:${MAC}`, {
                kind: 'back',
                of: 'tagSilent',
                apKey: 'kitchen',
                mac: MAC,
                durationMs: HOUR,
            });
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(1);
        });

        it('bundles the events of one minute into one message', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent(MAC, 'A'));
            await bench.clock.advance(30_000);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent(MAC2, 'B'));
            await bench.clock.advance(30_000);
            expect(bench.texts()).to.deep.equal([
                'OpenEPaperLink: 2 messages\nTag "A" (AP kitchen): no check-in since 11:00.\nTag "B" (AP kitchen): no check-in since 11:00.',
            ]);
        });

        it('keeps to the limit per hour and sends the rest together in the next free slot', async () => {
            const bench = new Bench();
            await bench.start({ ...MESSENGER, monitorMaxPerHour: 2 });
            for (let i = 0; i < 4; i++) {
                const mac = `0000AA00BB00${String(20 + i).padStart(4, '0')}`;
                bench.known.add(mac);
                bench.monitor.notifyOld('tagNoCheckin', 't', silent(mac, `T${i}`));
                await bench.clock.advance(12 * MIN);
            }
            expect(bench.sent).to.have.length(2);
            await bench.clock.advance(15 * MIN);
            expect(bench.sent).to.have.length(3);
            expect(bench.texts()[2]).to.match(/^OpenEPaperLink: 2 messages/);
        });

        it('drops a line whose incident ended before it was sent', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(30_000);
            bench.monitor.resolve(`tagSilent:${MAC}`, {
                kind: 'back',
                of: 'tagSilent',
                apKey: 'kitchen',
                mac: MAC,
                durationMs: MIN,
            });
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(0);
        });

        it('cuts a text over 1000 characters and names the rest', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            for (let i = 0; i < 30; i++) {
                const mac = `0000AA00BB00${String(10 + i).padStart(4, '0')}`;
                bench.known.add(mac);
                bench.monitor.notifyOld('tagNoCheckin', 't', silent(mac, `Tag with a rather long name number ${i}`));
            }
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[0].length).to.be.at.most(1000);
            expect(bench.texts()[0]).to.match(/\.\.\. and \d+ more \(see the admin, instance openepaperlink\.0\)\.$/);
        });

        it('hides addresses and the host name in the final text', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('apCrash', 'crash', {
                kind: 'apCrash',
                apKey: 'kitchen',
                bootTime: START,
                crashes: 1,
                crashText: 'panic at 192.168.10.20 seen by iobroker-host',
            });
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[0]).to.equal(
                'AP kitchen: crashed and restarted at 12:00: panic at <address> seen by <address>',
            );
        });

        it('holds a message up to 15 min while the messaging adapter is not running', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.alive = false;
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(5 * MIN);
            expect(bench.sent).to.have.length(0);
            bench.alive = true;
            await bench.clock.advance(MIN);
            expect(bench.sent).to.have.length(1);
        });

        it('drops a message after 15 min without a running messaging adapter and warns', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.alive = false;
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(20 * MIN);
            bench.alive = true;
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(0);
            expect(bench.warns.some(text => text.includes('telegram.0 is not running'))).to.equal(true);
        });

        it('does not repeat a message the messaging adapter refused, and warns once an hour', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.result = { ok: false, confirmed: true, error: 'no receiver' };
            bench.monitor.notifyOld('tagNoCheckin', 't', silent(MAC));
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent(MAC2));
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(2);
            expect(bench.warns.filter(text => text.includes('no receiver'))).to.have.length(1);
        });

        it('allows 3 incidents of one key in 24 h, then one note and nothing more until the next day', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            for (let i = 0; i < 6; i++) {
                bench.monitor.notifyOld('tagNoCheckin', 't', silent());
                await bench.clock.advance(BUNDLE_MS);
                bench.monitor.resolve(`tagSilent:${MAC}`, {
                    kind: 'back',
                    of: 'tagSilent',
                    apKey: 'kitchen',
                    mac: MAC,
                    alias: 'Hall calendar',
                    durationMs: MIN,
                });
                await bench.clock.advance(20 * MIN);
            }
            const texts = bench.texts();
            expect(texts.filter(text => text.includes('no check-in'))).to.have.length(3);
            expect(texts.filter(text => text.includes('changes often'))).to.have.length(1);
            expect(bench.bells).to.have.length(6);
        });

        it('sends at most 24 messages a day, the last one says so', async () => {
            const bench = new Bench();
            await bench.start({ ...MESSENGER, monitorMaxPerHour: 30 });
            for (let i = 0; i < 30; i++) {
                const mac = `0000AA00BB00${String(10 + i).padStart(4, '0')}`;
                bench.known.add(mac);
                bench.monitor.notifyOld('tagNoCheckin', 't', silent(mac, `T${i}`));
                await bench.clock.advance(2 * MIN);
            }
            expect(bench.sent).to.have.length(24);
            expect(bench.texts()[23]).to.match(/Daily limit reached, further messages only tomorrow\.$/);
            expect(bench.info.monitorSentToday).to.equal(24);
        });
    });

    describe('start and switching on', () => {
        it('does not report again after a restart', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(BUNDLE_MS);
            await bench.restart(MESSENGER, false);
            bench.monitor.restore(silent());
            bench.monitor.markReady();
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(1);
        });

        it('keeps a battery incident when the APs are still offline at the end of the start time', async () => {
            const bench = new Bench();
            await bench.start({});
            bench.monitor.noteBattery(reading(2150));
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.bells).to.have.length(1);
            await bench.monitor.stop();
            bench.create();
            await bench.monitor.start(monitorSettings({}), ['kitchen', 'workshop'], 0);
            await bench.clock.advance(READY_AFTER_MS + 60_000);
            bench.monitor.noteApOnline('kitchen', true);
            bench.monitor.noteBattery(reading(2150));
            await bench.clock.advance(HOUR);
            expect(bench.bells).to.have.length(1);
            expect(bench.monitor.openCount()).to.equal(1);
        });

        it('sends "back" after a restart for an incident that ended meanwhile', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(BUNDLE_MS);
            await bench.restart(MESSENGER);
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[1]).to.match(/^Back: Tag "Hall calendar" checks in again/);
        });

        it('sends the open incidents once as one message when the own messages are switched on', async () => {
            const bench = new Bench();
            await bench.start();
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.notifyOld('tagNoCheckin', 't', silent(MAC2, 'B'));
            await bench.clock.advance(HOUR);
            await bench.restart(MESSENGER, false);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.restore(silent(MAC2, 'B'));
            bench.monitor.markReady();
            await bench.clock.advance(HOUR);
            expect(bench.texts()).to.deep.equal([
                `Open incidents when the messages were switched on (2):\nTag ${MAC} (AP kitchen): battery almost empty (below 2.2 V). Replace now.\nTag "B" (AP kitchen): no check-in since 11:00.`,
            ]);
            await bench.restart(MESSENGER, false);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.restore(silent(MAC2, 'B'));
            bench.monitor.markReady();
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(1);
        });

        it('tells a new recipient about the open incidents', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(BUNDLE_MS);
            await bench.restart({ ...MESSENGER, monitorRecipient: 'Other' }, false);
            bench.monitor.restore(silent());
            bench.monitor.markReady();
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.sent[1].recipient).to.equal('Other');
            expect(bench.texts()[1]).to.match(/^Open incidents when the messages were switched on \(1\)/);
        });

        it('reports a low battery once to the notifications on the first run (update from 0.9.0)', async () => {
            const bench = new Bench();
            await bench.start({}, false);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.markReady();
            await bench.restart({}, false);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.markReady();
            expect(bench.bells.filter(bell => bell.category === 'tagLowBattery')).to.have.length(1);
        });

        it('treats a message marked "being sent" in a stored state as sent (no double message after a crash)', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(BUNDLE_MS);
            bench.stored = bench.stored!.replace('"msg":"yes"', '"msg":"sending"');
            bench.create();
            await bench.start(MESSENGER, false);
            bench.monitor.restore(silent());
            bench.monitor.markReady();
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(1);
        });

        it('closes incidents of a deleted tag, a removed AP or from an old state silently', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            bench.monitor.notifyOld('apRadioDown', 't', { kind: 'apRadioDown', apKey: 'workshop', sinceMs: START });
            await bench.clock.advance(BUNDLE_MS);
            bench.known.delete(MAC);
            bench.known.delete('workshop');
            await bench.restart(MESSENGER);
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(1);
            expect(bench.monitor.openCount()).to.equal(0);

            const old = new Bench();
            await old.start(MESSENGER);
            old.monitor.notifyOld('tagNoCheckin', 't', silent());
            await old.clock.advance(BUNDLE_MS);
            await old.monitor.stop();
            await old.clock.advance(2 * HOUR);
            old.create();
            await old.start(MESSENGER);
            await old.clock.advance(HOUR);
            expect(old.sent).to.have.length(1);
        });

        it('closes the incidents of a tag silently when the tag is deleted', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.notifyOld('tagNoCheckin', 't', silent());
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.forgetTag(MAC);
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(1);
            expect(bench.monitor.openCount()).to.equal(0);
        });
    });

    describe('battery', () => {
        it('reports the case that started it: a tag without name at 2.15 V, then its silence the same day', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.noteBattery(reading(2150));
            await bench.clock.advance(BUNDLE_MS);
            await bench.clock.advance(62 * MIN);
            bench.monitor.notifyOld('tagNoCheckin', `Tag ${MAC}: no check-in since 12:00`, {
                kind: 'tagSilent',
                apKey: 'kitchen',
                mac: MAC,
                lastCheckinMs: START,
            });
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.bells.map(bell => bell.category)).to.deep.equal(['tagLowBattery', 'tagNoCheckin']);
            expect(bench.texts()).to.deep.equal([
                `Tag ${MAC} (AP kitchen): battery almost empty (below 2.2 V). Replace now.`,
                `Tag ${MAC} (AP kitchen): no check-in since 12:00.`,
            ]);
            await bench.restart(MESSENGER, false);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.restore({ kind: 'tagSilent', apKey: 'kitchen', mac: MAC, lastCheckinMs: START });
            bench.monitor.markReady();
            await bench.clock.advance(HOUR);
            expect(bench.sent).to.have.length(2);
        });

        it('ends after 48 h at least 0.1 V above the threshold and locks for 24 h', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.noteBattery({ ...reading(2350), alias: 'A' });
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.noteBattery({ ...reading(2450), alias: 'A' });
            await bench.clock.advance(47 * HOUR);
            bench.monitor.tick();
            expect(bench.monitor.openCount()).to.equal(1);
            bench.monitor.noteBattery({ ...reading(2550), alias: 'A' });
            await bench.clock.advance(47 * HOUR);
            bench.monitor.tick();
            expect(bench.monitor.openCount()).to.equal(1);
            await bench.clock.advance(HOUR);
            bench.monitor.tick();
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.monitor.openCount()).to.equal(0);
            expect(bench.texts()[1]).to.equal('Back: battery of Tag "A" above the threshold again, 2.55 V.');
            bench.monitor.noteBattery({ ...reading(2350), alias: 'A' });
            await bench.clock.advance(23 * HOUR);
            bench.monitor.tick();
            expect(bench.monitor.openCount()).to.equal(0);
            await bench.clock.advance(HOUR);
            bench.monitor.tick();
            expect(bench.monitor.openCount()).to.equal(1);
        });

        it('does not end on a value that swings back for a day', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.noteBattery(reading(2350));
            await bench.clock.advance(HOUR);
            bench.monitor.noteBattery(reading(2450));
            await bench.clock.advance(24 * HOUR);
            bench.monitor.noteBattery(reading(2350));
            await bench.clock.advance(24 * HOUR);
            bench.monitor.noteBattery(reading(2450));
            await bench.clock.advance(24 * HOUR);
            bench.monitor.tick();
            expect(bench.monitor.openCount()).to.equal(1);
        });

        it('ends at once on a battery change', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.noteBattery({ ...reading(2150), alias: 'A' });
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.batteryChanged(MAC, 2600);
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[1]).to.equal('Battery replaced: Tag "A", 2.60 V.');
        });

        it('uses at most 2.55 V for tags with voltage steps', async () => {
            const bench = new Bench();
            bench.lowBat = 2.7;
            await bench.start();
            bench.monitor.noteBattery(reading(2600));
            bench.monitor.noteBattery({ ...reading(2600, MAC2), steps: false });
            expect(bench.bells.map(bell => bell.message)).to.deep.equal([
                `Tag ${MAC2}: battery low, 2.60 V (threshold 2.70 V)`,
            ]);
        });

        it('holds battery messages while the home AP does not run normally', async () => {
            const bench = new Bench();
            await bench.start();
            bench.abnormal.add('kitchen');
            bench.monitor.noteBattery(reading(2150));
            expect(bench.bells).to.have.length(0);
            bench.abnormal.delete('kitchen');
            bench.monitor.tick();
            expect(bench.bells).to.have.length(1);
        });
    });

    describe('night window', () => {
        it('reads the window and its end over midnight and on the same day', () => {
            const night = { start: 22 * 60, end: 7 * 60 };
            expect(inNight(night, new Date(2026, 11, 19, 23, 10).getTime())).to.equal(true);
            expect(inNight(night, new Date(2026, 11, 20, 6, 59).getTime())).to.equal(true);
            expect(inNight(night, new Date(2026, 11, 20, 7, 0).getTime())).to.equal(false);
            expect(nightEnd(night, new Date(2026, 11, 19, 23, 10).getTime())).to.equal(
                new Date(2026, 11, 20, 7, 0).getTime(),
            );
            const day = { start: 13 * 60, end: 15 * 60 };
            expect(inNight(day, new Date(2026, 11, 19, 14, 0).getTime())).to.equal(true);
            expect(inNight(day, new Date(2026, 11, 19, 16, 0).getTime())).to.equal(false);
            expect(nightEnd(day, new Date(2026, 11, 19, 14, 0).getTime())).to.equal(
                new Date(2026, 11, 19, 15, 0).getTime(),
            );
        });

        it('treats equal start and end and unreadable times as off', () => {
            expect(monitorSettings({ monitorNightStart: '22:00', monitorNightEnd: '22:00' }).night).to.equal(undefined);
            const bad = monitorSettings({ monitorNightStart: '25:00' });
            expect(bad.night).to.equal(undefined);
            expect(bad.nightInvalid).to.equal(true);
            expect(monitorSettings({ monitorBatteryNight: false }).night).to.equal(undefined);
            expect(monitorSettings({}).night).to.deep.equal({ start: 22 * 60, end: 7 * 60 });
        });

        it('holds a battery message from 23:10 until 07:00, other messages come at once', async () => {
            const bench = new Bench(new Date(2026, 11, 19, 23, 0).getTime());
            await bench.start(MESSENGER);
            await bench.clock.advance(10 * MIN);
            bench.monitor.noteBattery(reading(2150));
            bench.monitor.notifyOld('tagNoCheckin', 't', silent(MAC2, 'B'));
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()).to.have.length(1);
            expect(bench.texts()[0]).to.contain('no check-in');
            await bench.clock.advanceTo(new Date(2026, 11, 20, 6, 59).getTime());
            expect(bench.sent).to.have.length(1);
            await bench.clock.advanceTo(new Date(2026, 11, 20, 7, 0).getTime());
            expect(bench.texts()[1]).to.contain('battery almost empty');
        });

        it('holds within a window on the same day', async () => {
            const bench = new Bench(new Date(2026, 11, 19, 13, 30).getTime());
            await bench.start({ ...MESSENGER, monitorNightStart: '13:00', monitorNightEnd: '15:00' });
            bench.monitor.noteBattery(reading(2150));
            await bench.clock.advanceTo(new Date(2026, 11, 19, 14, 59).getTime());
            expect(bench.sent).to.have.length(0);
            await bench.clock.advanceTo(new Date(2026, 11, 19, 15, 0).getTime());
            expect(bench.sent).to.have.length(1);
        });

        it('sends at once with the night window off or with equal times', async () => {
            for (const config of [
                { monitorBatteryNight: false },
                { monitorNightStart: '23:00', monitorNightEnd: '23:00' },
            ]) {
                const bench = new Bench(new Date(2026, 11, 19, 23, 10).getTime());
                await bench.start({ ...MESSENGER, ...config });
                bench.monitor.noteBattery(reading(2150));
                await bench.clock.advance(BUNDLE_MS);
                expect(bench.sent, JSON.stringify(config)).to.have.length(1);
            }
        });

        it('warns once on an unreadable time and does not hold', async () => {
            const bench = new Bench(new Date(2026, 11, 19, 23, 10).getTime());
            await bench.start({ ...MESSENGER, monitorNightStart: '7 pm' });
            bench.monitor.noteBattery(reading(2150));
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.sent).to.have.length(1);
            expect(bench.warns.filter(text => text.includes('night window'))).to.have.length(1);
        });
    });

    describe('AP not reachable', () => {
        async function offline(bench: Bench, ms: number): Promise<void> {
            bench.monitor.noteApOnline('kitchen', false);
            await bench.clock.advance(ms);
            bench.monitor.tick();
        }

        it('reports after the time limit and "back" after 2 min of connection', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            await bench.clock.advance(10 * MIN);
            await offline(bench, 10 * MIN);
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.bells.map(bell => bell.message)).to.deep.equal(['AP "kitchen": not reachable since 12:10']);
            expect(bench.texts()).to.deep.equal(['AP kitchen: not reachable since 12:10.']);
            bench.monitor.noteApOnline('kitchen', true);
            await bench.clock.advance(MIN);
            bench.monitor.tick();
            expect(bench.monitor.openCount()).to.equal(1);
            await bench.clock.advance(MIN);
            bench.monitor.tick();
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[1]).to.equal('Back: AP kitchen reachable again (after 13 min).');
        });

        it('stays quiet at the nightly restart (offline 74 s)', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            await bench.clock.advance(10 * MIN);
            await offline(bench, 74_000);
            bench.monitor.noteApOnline('kitchen', true);
            await bench.clock.advance(HOUR);
            bench.monitor.tick();
            expect(bench.bells).to.deep.equal([]);
            expect(bench.sent).to.deep.equal([]);
        });

        it('does not restart the time limit on connections shorter than 2 min (series of panics)', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            await bench.clock.advance(10 * MIN);
            for (let i = 0; i < 9; i++) {
                await offline(bench, 35_000);
                bench.monitor.noteApOnline('kitchen', true);
                await bench.clock.advance(30_000);
                bench.monitor.tick();
            }
            await offline(bench, MIN);
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()).to.deep.equal(['AP kitchen: not reachable since 12:10.']);
            bench.monitor.noteApOnline('kitchen', true);
            await bench.clock.advance(30_000);
            bench.monitor.noteApOnline('kitchen', false);
            await bench.clock.advance(HOUR);
            bench.monitor.tick();
            expect(bench.sent).to.have.length(1);
        });

        it('uses twice the polling interval plus 60 s in poll mode', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER, true, 900_000);
            await bench.clock.advance(10 * MIN);
            await offline(bench, 15 * MIN);
            expect(bench.bells).to.deep.equal([]);
            await bench.clock.advance(17 * MIN);
            bench.monitor.tick();
            expect(bench.bells).to.have.length(1);
        });

        it('reports an AP that never connected after the start', async () => {
            const bench = new Bench();
            await bench.monitor.start(monitorSettings(MESSENGER), ['kitchen'], 0);
            bench.monitor.markReady();
            await bench.clock.advance(10 * MIN);
            bench.monitor.tick();
            expect(bench.bells.map(bell => bell.category)).to.deep.equal(['apUnreachable']);
        });
    });

    it('reads defaults for an instance of 0.9.0 without the new settings', () => {
        const settings: MonitorSettings = monitorSettings({});
        expect(settings).to.deep.include({ channel: 'bell', keepBell: true, battery: true, tagSilent: true, ap: true });
        expect(settings).to.deep.include({ apOfflineMin: 10, maxPerHour: 6 });
        expect(monitorSettings({ monitorChannel: 'messenger' }).channel).to.equal('messenger');
        expect(monitorSettings({ monitorApOfflineMin: 1, monitorMaxPerHour: 99 })).to.deep.include({
            apOfflineMin: 3,
            maxPerHour: 30,
        });
    });

    describe('findings of the code review', () => {
        it('keeps a line that arrives while the messaging instance is checked', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 'first', silent(MAC, 'Hall calendar'));
            let open: () => void = () => undefined;
            bench.aliveGate = new Promise(resolve => {
                open = resolve;
            });
            const flushing = bench.clock.advance(BUNDLE_MS);
            await new Promise(resolve => setImmediate(resolve));
            bench.monitor.notifyOld('tagNoCheckin', 'second', silent(MAC2, 'Desk sign'));
            bench.aliveGate = undefined;
            open();
            await flushing;
            await bench.clock.advance(BUNDLE_MS);
            const all = bench.texts().join('\n');
            expect(all).to.contain('Hall calendar');
            expect(all).to.contain('Desk sign');
        });

        it('sends no new message for an AP silence within 10 min after its end, the bell still rings', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            const radio: OpenLine = { kind: 'apRadioDown', apKey: 'kitchen', sinceMs: START };
            bench.monitor.notifyOld('apRadioDown', 'radio', radio);
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.resolve('apRadioDown:kitchen', {
                kind: 'back',
                of: 'apRadioDown',
                apKey: 'kitchen',
                durationMs: MIN,
            });
            await bench.clock.advance(BUNDLE_MS);
            bench.monitor.notifyOld('apRadioDown', 'radio', radio);
            await bench.clock.advance(HOUR);
            expect(bench.bells.filter(bell => bell.category === 'apRadioDown')).to.have.length(2);
            expect(bench.sent).to.have.length(2);
            expect(bench.texts()[1]).to.match(/^Back: radio of AP kitchen/);
        });

        it('starts with a stored file of wrong types and keeps running', async () => {
            const bench = new Bench();
            bench.stored = JSON.stringify({
                version: 1,
                savedAt: START,
                fingerprint: '',
                incidents: [{ key: 'x', line: { kind: 'tagSilent' }, since: 'yesterday' }],
                battery: { [MAC]: null, [MAC2]: 7 },
                keyHistory: { a: 1, b: ['x', 5] },
                sentTimes: 'no',
                sentDay: '',
                sentToday: 0,
            });
            await bench.start(MESSENGER);
            expect(bench.monitor.openCount()).to.equal(0);
            bench.monitor.notifyOld('tagNoCheckin', 'tag', silent());
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.sent).to.have.length(1);
        });

        it('drops a finished incident whose "back" line was on its way during a crash', async () => {
            const bench = new Bench();
            bench.stored = JSON.stringify({
                version: 1,
                savedAt: START,
                fingerprint: '',
                incidents: [
                    {
                        key: `tagSilent:${MAC}`,
                        line: silent(),
                        since: START - HOUR,
                        bell: 'yes',
                        msg: 'yes',
                        ended: START - MIN,
                        back: 'sending',
                        backLine: { kind: 'back', of: 'tagSilent', apKey: 'kitchen', mac: MAC, durationMs: MIN },
                    },
                ],
                battery: {},
                keyHistory: {},
                sentTimes: [],
                sentDay: '',
                sentToday: 0,
            });
            await bench.start(MESSENGER);
            await bench.monitor.stop();
            expect(JSON.parse(bench.stored).incidents).to.deep.equal([]);
            expect(bench.sent).to.deep.equal([]);
        });

        it('forgets the incident history of a deleted tag', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('tagNoCheckin', 'tag', silent());
            bench.monitor.resolve(`tagSilent:${MAC}`);
            bench.monitor.forgetTag(MAC);
            await bench.monitor.stop();
            expect(bench.stored).to.not.contain(MAC);
        });

        it('notes frequent crashes of one AP once and then stays quiet', async () => {
            const bench = new Bench();
            await bench.start({ ...MESSENGER, monitorMaxPerHour: 30 });
            for (let i = 0; i < 6; i++) {
                bench.monitor.notifyOld('apCrash', `crash ${i}`, {
                    kind: 'apCrash',
                    apKey: 'kitchen',
                    bootTime: START + i * MIN,
                    crashText: 'panic',
                    crashes: i + 1,
                });
                await bench.clock.advance(2 * BUNDLE_MS);
            }
            const all = bench.texts().join('\n');
            expect(all.match(/crashed and restarted/g)).to.have.length(3);
            expect(all.match(/changes often/g)).to.have.length(1);
        });

        it('names an AP by its label in own messages', async () => {
            const bench = new Bench();
            bench.labels = { kitchen: '1' };
            await bench.start(MESSENGER);
            bench.monitor.notifyOld('apRadioDown', 'radio', { kind: 'apRadioDown', apKey: 'kitchen', sinceMs: START });
            await bench.clock.advance(BUNDLE_MS);
            expect(bench.texts()[0]).to.match(/^AP 1: radio not online/);
            expect(bench.bells[0].message).to.equal('radio');
        });

        it('saves its state at least every 30 minutes, so a restart after a quiet hour is not stale', async () => {
            const bench = new Bench();
            await bench.start(MESSENGER);
            const saves = bench.saves;
            for (let i = 0; i < 70; i++) {
                bench.monitor.tick();
                await bench.clock.advance(MIN);
            }
            expect(bench.saves - saves).to.be.at.least(2);
            expect(JSON.parse(bench.stored!).savedAt).to.be.at.least(START + 30 * MIN);
        });
    });
});

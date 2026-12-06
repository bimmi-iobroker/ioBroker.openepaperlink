import { expect } from 'chai';
import {
    CheckinTracker,
    bootTimeOf,
    checkinBufferSec,
    classifyRestart,
    isRestart,
    parseApLog,
    type LogBoot,
} from './ap-health';
import { HW_TYPE_AP_DISPLAY, NEVER_TIMESTAMP, type TagRecord } from './types';

const T0 = 1_700_000_000;

function tag(mac: string, lastseen: number, nextcheckin: number, extra: Partial<TagRecord> = {}): TagRecord {
    return {
        mac,
        hash: '',
        lastseen,
        nextupdate: 0,
        nextcheckin,
        pending: 0,
        alias: mac,
        contentMode: 22,
        LQI: 100,
        RSSI: -60,
        temperature: 20,
        batteryMv: 2900,
        hwType: 1,
        wakeupReason: 0,
        capabilities: 0,
        modecfgjson: '',
        isexternal: false,
        apip: '0.0.0.0',
        rotate: 0,
        lut: 0,
        invert: 0,
        updatecount: 0,
        updatelast: 0,
        ch: 11,
        ver: 41,
        ...extra,
    };
}

describe('AP health: check-in watch', () => {
    it('derives the buffer from maxsleep like the firmware, at least 10 min', () => {
        expect(checkinBufferSec(10, 0)).to.equal(900);
        expect(checkinBufferSec(0, 0)).to.equal(600);
        expect(checkinBufferSec(undefined, 0)).to.equal(600);
        expect(checkinBufferSec(30, 0)).to.equal(2100);
        expect(checkinBufferSec(10, 7)).to.equal(420);
        expect(checkinBufferSec(10, -1)).to.equal(undefined);
    });

    it('warns in the case of 2 December: two tags, 10 min apart, 32 min silence', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0 - 554, T0 - 554 + 600));
        tracker.note('ap1', tag('0000AA0000000102', T0, T0 + 600));
        expect(tracker.evaluate('ap1', T0 + 24 * 60 + 59, buffer).silent).to.equal(false);
        const silent = tracker.evaluate('ap1', T0 + 25 * 60 + 1, buffer);
        expect(silent).to.include({ silent: true, watched: 2, lastCheckin: T0 });
        tracker.note('ap1', tag('0000AA0000000102', T0 + 32 * 60, T0 + 32 * 60 + 600));
        expect(tracker.evaluate('ap1', T0 + 32 * 60, buffer)).to.include({ silent: false, lastCheckin: T0 + 32 * 60 });
    });

    it('tolerates one missed check-in of a single tag but not two', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0, T0 + 600));
        expect(tracker.evaluate('ap1', T0 + 20 * 60 + 30, buffer).silent).to.equal(false);
        expect(tracker.evaluate('ap1', T0 + 25 * 60 + 1, buffer).silent).to.equal(true);
    });

    it('works with check-ins about every 40 s (maxsleep 0)', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(0, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0, T0 + 60));
        expect(tracker.evaluate('ap1', T0 + 10 * 60, buffer).silent).to.equal(false);
        expect(tracker.evaluate('ap1', T0 + 11 * 60 + 1, buffer).silent).to.equal(true);
    });

    it('waits for the end of the night window when the AP sends tags to sleep', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0, T0 + 6 * 3600));
        expect(tracker.evaluate('ap1', T0 + 5 * 3600, buffer).silent).to.equal(false);
        expect(tracker.evaluate('ap1', T0 + 6 * 3600 + 901, buffer).silent).to.equal(true);
    });

    it('keeps the last local check-in when the tag moves to the other AP', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0, T0 + 600));
        tracker.note('ap1', tag('0000AA0000000101', T0 + 1200, T0 + 1260, { isexternal: true }));
        const result = tracker.evaluate('ap1', T0 + 1501, buffer);
        expect(result).to.include({ silent: true, watched: 1, lastCheckin: T0 });
        tracker.note('ap2', tag('0000AA0000000101', T0 + 1200, T0 + 1260));
        expect(tracker.evaluate('ap2', T0 + 1501, buffer).silent).to.equal(false);
    });

    it('keeps a silent tag after 24 h, but drops one that checks in only at the other AP since 24 h', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0, T0 + 600));
        expect(tracker.evaluate('ap1', T0 + 86_401, buffer)).to.include({ silent: true, watched: 1 });
        tracker.note('ap2', tag('0000AA0000000101', T0 + 1200, T0 + 1260));
        expect(tracker.evaluate('ap1', T0 + 86_400 - 1, buffer)).to.include({ silent: true, watched: 1 });
        expect(tracker.evaluate('ap1', T0 + 86_401, buffer)).to.include({ silent: false, watched: 0 });
    });

    it('leaves out AP displays, deep sleep, deleted and only external tags', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000D01', T0, T0 + 60, { hwType: HW_TYPE_AP_DISPLAY }));
        tracker.note('ap1', tag('0000AA0000000101', T0, NEVER_TIMESTAMP));
        tracker.note('ap1', tag('0000AA0000000102', T0, T0 + 600, { contentMode: 255 }));
        tracker.note('ap1', tag('0000AA0000000103', T0, T0 + 600, { isexternal: true }));
        expect(tracker.evaluate('ap1', T0 + 7200, buffer)).to.include({ silent: false, watched: 0 });
        expect(tracker.evaluate('ap9', T0 + 7200, buffer)).to.include({ silent: false, watched: 0 });
    });

    it('takes lastseen when the expected check-in is unknown', () => {
        const tracker = new CheckinTracker();
        const buffer = checkinBufferSec(10, 0)!;
        tracker.note('ap1', tag('0000AA0000000101', T0, 0));
        expect(tracker.evaluate('ap1', T0 + 900, buffer).silent).to.equal(false);
        expect(tracker.evaluate('ap1', T0 + 901, buffer).silent).to.equal(true);
    });

    it('forgets a removed tag', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag('0000AA0000000101', T0, T0 + 600));
        tracker.forget('0000AA0000000101');
        expect(tracker.evaluate('ap1', T0 + 7200, 900).watched).to.equal(0);
    });
});

describe('AP health: restarts', () => {
    it('detects a restart by the boot time, not by a reconnect', () => {
        const received = T0 * 1000;
        const boot = bootTimeOf(received, 3600);
        expect(boot).to.equal(received - 3_600_000);
        expect(isRestart(undefined, boot)).to.equal(false);
        expect(isRestart(boot, bootTimeOf(received + 120_000, 3720 + 2))).to.equal(false);
        expect(isRestart(boot, bootTimeOf(received + 120_000, 30))).to.equal(true);
    });

    it('sorts crashes from planned restarts', () => {
        expect(classifyRestart({ resetReason: 'Panic', crashed: true })).to.deep.equal({
            reason: 'crash',
            fault: true,
        });
        expect(classifyRestart({ resetReason: 'Software', crashed: true }).fault).to.equal(true);
        expect(classifyRestart({ resetReason: 'Task Watchdog', crashed: false })).to.deep.equal({
            reason: 'watchdog',
            fault: true,
        });
        expect(classifyRestart({ resetReason: 'Brownout', crashed: false })).to.deep.equal({
            reason: 'brownout',
            fault: true,
        });
        const nightly: LogBoot = { line: 'x', reason: 'Software', before: 'Nightly reboot' };
        expect(classifyRestart({ resetReason: 'Software', crashed: false, log: nightly })).to.deep.equal({
            reason: 'nightly',
            fault: false,
        });
        const user: LogBoot = { line: 'x', reason: 'Software', before: 'Reboot request by user' };
        expect(classifyRestart({ resetReason: 'Software', crashed: false, log: user }).reason).to.equal('user');
        expect(classifyRestart({ resetReason: 'Software', crashed: false, versionChanged: true }).reason).to.equal(
            'update',
        );
        const ble: LogBoot = { line: 'x', reason: 'Software', before: 'BLE task hangs, reboot' };
        expect(classifyRestart({ resetReason: 'Software', crashed: false, log: ble }).reason).to.equal('ble');
        expect(classifyRestart({ resetReason: 'Software', crashed: false })).to.deep.equal({
            reason: 'unknown',
            fault: false,
        });
        expect(classifyRestart({ resetReason: 'Power-on', crashed: false }).reason).to.equal('power');
        expect(classifyRestart({ resetReason: 'External', crashed: false }).reason).to.equal('external');
    });
});

describe('AP health: AP log', () => {
    const OLD = [
        '2026-01-01 03:56:00 Nightly reboot',
        '2026-01-01 03:56:08 Reboot. Reason: Software',
        '2026-01-01 03:56:09 0000AA0000000101 Booting',
    ].join('\n');
    const LOG = [
        '2026-01-01 14:06:41 Reboot. Reason: Panic',
        '2026-01-01 14:06:41 Crash in task demo_task, PC 0x40000000, cause 1, elf 00000000',
        '2026-01-01 14:06:41 Backtrace: 0x40000000 0x40000001',
        '2026-01-01 14:07:16 Reboot. Reason: Panic',
        '2026-01-01 14:07:16 Crash in task demo_task, PC 0x40000000, cause 1, elf 00000000',
        '2026-01-01 15:00:00 http imageUpload /temp/x.jpg',
        '2026-01-01 20:02:11 Reboot request by user',
        '2026-01-01 20:02:14 Reboot. Reason: Software',
    ].join('\n');

    it('reads every start after the mark, over both files', () => {
        const result = parseApLog(OLD, LOG, '2026-01-01 03:56:08 Reboot. Reason: Software');
        expect(result.boots.map(boot => boot.reason)).to.deep.equal(['Panic', 'Panic', 'Software']);
        expect(result.boots[0].crash).to.equal('Crash in task demo_task, PC 0x40000000, cause 1, elf 00000000');
        expect(result.boots[2].before).to.equal('Reboot request by user');
        expect(result.mark).to.equal('2026-01-01 20:02:14 Reboot. Reason: Software');
        expect(result.markFound).to.equal(true);
    });

    it('takes the line before a start from the old file after a rotation', () => {
        const result = parseApLog(
            '2026-01-01 03:56:00 Nightly reboot',
            '2026-01-01 03:56:08 Reboot. Reason: Software',
            '',
        );
        expect(result.boots).to.have.length(1);
        expect(result.boots[0].before).to.equal('Nightly reboot');
    });

    it('reports nothing new when the mark is the last start', () => {
        const result = parseApLog(OLD, LOG, '2026-01-01 20:02:14 Reboot. Reason: Software');
        expect(result.boots).to.deep.equal([]);
        expect(result.markFound).to.equal(true);
    });

    it('reads lines without a date (before the time sync)', () => {
        const result = parseApLog('', '           00:00:31 Reboot. Reason: Panic', '');
        expect(result.boots[0]).to.include({ reason: 'Panic' });
    });

    it('marks a lost mark (log rotated past it)', () => {
        const result = parseApLog('', LOG, '2025-12-31 03:56:08 Reboot. Reason: Software');
        expect(result.markFound).to.equal(false);
        expect(result.boots).to.have.length(3);
    });
});

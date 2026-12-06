import { expect } from 'chai';
import { CheckinTracker } from './ap-health';
import { silentTags, TAG_GRACE_MAX_SEC, TAG_GRACE_SEC, type ApView } from './tag-silence';
import { CONTENT_MODE_DELETED, HW_TYPE_AP_DISPLAY, NEVER_TIMESTAMP, type TagRecord } from './types';

const T0 = 1_767_268_800;
const SILENT = '0000AA0000000101';
const OTHER = '0000AA0000000102';

function tag(mac: string, lastseen: number, nextcheckin: number, extra: Partial<TagRecord> = {}): TagRecord {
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
        ...extra,
    };
}

function ap(nowSec: number, extra: Partial<ApView> = {}): ApView {
    return { online: true, synced: true, nowSec, bootSec: T0 - 86_400, silent: false, ...extra };
}

function macs(tracker: CheckinTracker, aps: Record<string, ApView>): string[] {
    return silentTags(tracker.checkins(), new Map(Object.entries(aps))).map(found => found.mac);
}

describe('Silence of single tags', () => {
    it('reports a tag 60 min after its expected check-in while another tag of the AP checks in', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, T0 + 40));
        const deadline = T0 + 40 + TAG_GRACE_SEC;
        tracker.note('ap1', tag(OTHER, deadline + 1, deadline + 41));
        expect(macs(tracker, { ap1: ap(deadline) })).to.deep.equal([]);
        const found = silentTags(tracker.checkins(), new Map([['ap1', ap(deadline + 1)]]));
        expect(found).to.deep.equal([{ mac: SILENT, apKey: 'ap1', lastCheckin: T0, expected: T0 + 40, trusted: true }]);
    });

    it('marks an expected check-in without a known nextcheckin as not trusted (UA-11)', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, 0));
        const deadline = T0 + TAG_GRACE_SEC;
        tracker.note('ap1', tag(OTHER, deadline + 1, deadline + 41));
        const found = silentTags(tracker.checkins(), new Map([['ap1', ap(deadline + 1)]]));
        expect(found).to.deep.equal([{ mac: SILENT, apKey: 'ap1', lastCheckin: T0, expected: T0, trusted: false }]);
    });

    it('gives a tag with a long sleep its own gap as grace, at most 24 h', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, T0 + 6 * 3600));
        let now = T0 + 12 * 3600;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now) })).to.deep.equal([]);
        now = T0 + 12 * 3600 + 1;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now) })).to.deep.equal([SILENT]);

        const long = new CheckinTracker();
        long.note('ap1', tag(SILENT, T0, T0 + 3 * 86_400));
        now = T0 + 4 * 86_400 + 1;
        long.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(long, { ap1: ap(now) })).to.deep.equal([SILENT]);
        expect(TAG_GRACE_MAX_SEC).to.equal(86_400);
    });

    it('leaves out AP displays, deep sleep, deleted tags and tags without a valid check-in', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag('0000AA0000000D01', T0, T0 + 40, { hwType: HW_TYPE_AP_DISPLAY }));
        tracker.note('ap1', tag('0000AA0000000103', T0, NEVER_TIMESTAMP));
        tracker.note('ap1', tag('0000AA0000000104', T0, T0 + 40, { contentMode: CONTENT_MODE_DELETED }));
        tracker.note('ap1', tag('0000AA0000000105', 0, 0));
        const now = T0 + 2 * 3600;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now) })).to.deep.equal([]);
    });

    it('does not report a tag that moved to the other AP', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, T0 + 40));
        const now = T0 + 2 * 3600;
        tracker.note('ap2', tag(SILENT, now - 30, now + 10));
        tracker.note('ap1', tag(SILENT, now - 30, now + 10, { isexternal: true }));
        tracker.note('ap1', tag(OTHER, now, now + 40));
        tracker.note('ap2', tag(OTHER, now, now + 40, { isexternal: true }));
        expect(macs(tracker, { ap1: ap(now), ap2: ap(now) })).to.deep.equal([]);
    });

    it('reports nothing while the home AP is offline or another AP is online without its first full sync', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, T0 + 40));
        const now = T0 + 2 * 3600;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now, { online: false }) })).to.deep.equal([]);
        expect(macs(tracker, { ap1: ap(now, { synced: false }) })).to.deep.equal([]);
        expect(macs(tracker, { ap1: ap(now, { nowSec: undefined }) })).to.deep.equal([]);
        expect(macs(tracker, { ap1: ap(now), ap2: ap(now, { synced: false }) })).to.deep.equal([]);
        expect(macs(tracker, { ap1: ap(now), ap2: ap(now, { online: false, synced: false }) })).to.deep.equal([SILENT]);
    });

    it('reports nothing when all tags of the AP are silent or the AP has a silence warning', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, T0 + 40));
        tracker.note('ap1', tag(OTHER, T0 + 30, T0 + 70));
        expect(macs(tracker, { ap1: ap(T0 + 3 * 3600) })).to.deep.equal([]);
        const now = T0 + 2 * 3600;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now, { silent: true }) })).to.deep.equal([]);
        expect(macs(tracker, { ap1: ap(now) })).to.deep.equal([SILENT]);
    });

    it('takes lastseen as expected check-in when the AP moved nextcheckin to its start', () => {
        const tracker = new CheckinTracker();
        const boot = T0 + 7200;
        tracker.note('ap1', tag(SILENT, T0, boot + 60));
        const now = T0 + TAG_GRACE_SEC + 120;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now, { bootSec: T0 - 60 }) })).to.deep.equal([]);
        const late = boot + 600;
        tracker.note('ap1', tag(OTHER, late, late + 40));
        expect(macs(tracker, { ap1: ap(late, { bootSec: boot }) })).to.deep.equal([SILENT]);
    });

    it('keeps the expected check-in of the first sight when the AP moves nextcheckin later', () => {
        const tracker = new CheckinTracker();
        tracker.note('ap1', tag(SILENT, T0, T0 + 40));
        tracker.note('ap1', tag(SILENT, T0, T0 + 3000));
        const now = T0 + 40 + TAG_GRACE_SEC + 1;
        tracker.note('ap1', tag(OTHER, now, now + 40));
        expect(macs(tracker, { ap1: ap(now) })).to.deep.equal([SILENT]);
    });
});

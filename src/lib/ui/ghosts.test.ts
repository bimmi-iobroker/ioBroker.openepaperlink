import { expect } from 'chai';
import { findGhosts } from './ghosts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30);

describe('ghosts', () => {
    it('finds objects without an AP entry after the grace period', () => {
        const result = findGhosts({
            nowMs: NOW,
            ghostDays: 30,
            knownMacs: new Set(['0000AA0000000001']),
            objects: [
                { mac: '0000AA0000000001', alias: 'known', lastSeen: NOW - 90 * DAY },
                { mac: '0000AA0000000002', alias: 'old', lastSeen: NOW - 31 * DAY },
                { mac: '0000AA0000000003', alias: 'recent', lastSeen: NOW - 5 * DAY },
                { mac: '0000AA0000000004', alias: 'never', lastSeen: null },
            ],
            entries: [],
        });
        expect(result.objects.map(o => o.mac)).to.deep.equal(['0000AA0000000002', '0000AA0000000004']);
    });

    it('finds AP entries without check-in or older than the grace period', () => {
        const nowS = NOW / 1000;
        const result = findGhosts({
            nowMs: NOW,
            ghostDays: 30,
            knownMacs: new Set(),
            objects: [],
            entries: [
                { mac: '0000AA0000000005', ap: 'ap1', alias: '', lastseen: 0, hwType: 0 },
                { mac: '0000AA0000000006', ap: 'ap1', alias: 'Old', lastseen: nowS - 40 * 86400, hwType: 1 },
                { mac: '0000AA0000000007', ap: 'ap2', alias: 'Fresh', lastseen: nowS - 60, hwType: 1 },
                { mac: '0000AA0000000D01', ap: 'ap2', alias: 'AP display', lastseen: 0, hwType: 224 },
            ],
        });
        expect(result.apEntries).to.deep.equal([
            { mac: '0000AA0000000005', ap: 'ap1', alias: '', lastSeen: null },
            { mac: '0000AA0000000006', ap: 'ap1', alias: 'Old', lastSeen: (nowS - 40 * 86400) * 1000 },
        ]);
    });

    it('never offers a stale entry of a tag that another AP still sees', () => {
        const nowS = NOW / 1000;
        const result = findGhosts({
            nowMs: NOW,
            ghostDays: 30,
            knownMacs: new Set(['0000AA0000000008']),
            objects: [],
            entries: [
                { mac: '0000AA0000000008', ap: 'ap1', alias: '', lastseen: 0, hwType: 1 },
                { mac: '0000AA0000000008', ap: 'ap2', alias: 'Live', lastseen: nowS - 60, hwType: 1 },
            ],
        });
        expect(result.apEntries).to.deep.equal([]);
    });
});

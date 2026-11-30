import { expect } from 'chai';
import type { GhostApEntry } from '../../../src/lib/ui/ui-types';
import { buildRemoveRequest, entryKey } from './ghosts';

const ENTRIES: GhostApEntry[] = [
    { mac: '0000AA0000000001', ap: 'ap1', alias: '', lastSeen: null },
    { mac: '0000AA0000000001', ap: 'ap2', alias: '', lastSeen: 1000 },
    { mac: '0000AA0000000002', ap: 'ap1', alias: 'Old', lastSeen: 2000 },
];

describe('ghosts', () => {
    it('keys AP entries by MAC and AP', () => {
        expect(entryKey(ENTRIES[1])).to.equal('0000AA0000000001@ap2');
    });

    it('builds the remove request from the selection', () => {
        expect(
            buildRemoveRequest(new Set(['0000AA0000000009']), new Set(['0000AA0000000001@ap2', 'gone@ap9']), ENTRIES),
        ).to.deep.equal({
            objects: ['0000AA0000000009'],
            apEntries: [{ mac: '0000AA0000000001', ap: 'ap2' }],
            confirm: true,
        });
    });
});

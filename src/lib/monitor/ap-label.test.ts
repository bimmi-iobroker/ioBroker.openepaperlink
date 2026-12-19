import { expect } from 'chai';
import { parseApEntries } from '../ap/ap-config';
import { apLabel } from './ap-label';

describe('monitor/ap-label', () => {
    const aps = parseApEntries([
        { host: '192.0.2.10', key: '' },
        { host: 'oepl-ap.example:8080', key: '' },
        { host: '192.0.2.11', key: 'workshop' },
        { host: 'oeplap', key: '' },
        { host: '192.0.2.10', key: '' },
    ]).entries;

    it('names an AP whose key comes from its address by its position', () => {
        expect(aps.map(ap => apLabel(aps, ap.key))).to.deep.equal(['1', '2', 'workshop', '4', '5']);
    });

    it('keeps an own key and an unknown key', () => {
        expect(apLabel(aps, 'workshop')).to.equal('workshop');
        expect(apLabel(aps, 'gone')).to.equal('gone');
    });
});

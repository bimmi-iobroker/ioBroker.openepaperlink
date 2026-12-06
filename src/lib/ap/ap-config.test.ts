import { expect } from 'chai';
import { parseApEntries } from './ap-config';

describe('AP entries of the instance settings', () => {
    it('takes the key or the address, skips rows without address and makes keys unique', () => {
        expect(
            parseApEntries([
                { host: '127.0.0.1', key: 'lab' },
                { host: '127.0.0.2:8080', key: '' },
                { host: ' ', key: 'empty' },
                { host: '127.0.0.3', key: 'lab' },
            ]).entries,
        ).to.deep.equal([
            { host: '127.0.0.1', key: 'lab' },
            { host: '127.0.0.2:8080', key: '127_0_0_2_8080' },
            { host: '127.0.0.3', key: 'lab_2' },
        ]);
        expect(parseApEntries(undefined).entries).to.deep.equal([]);
    });
});

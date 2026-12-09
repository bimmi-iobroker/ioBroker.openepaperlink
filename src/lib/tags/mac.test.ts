import { expect } from 'chai';
import { normalizeTagMac } from './mac';

describe('normalizeTagMac', () => {
    it('accepts 16 hex digits and returns them in upper case', () => {
        expect(normalizeTagMac('0000021eaabbccdd')).to.equal('0000021EAABBCCDD');
        expect(normalizeTagMac(' 0000AA0000000001 ')).to.equal('0000AA0000000001');
    });

    it('rejects values that are no valid tag MAC', () => {
        for (const value of [
            '',
            '0000AA000000001',
            '0000AA00000000011',
            '0000AA00.0000001',
            '0000AA00 0000001',
            '0000AA00*0000001',
            '0000AA00G0000001',
            '../../system.adapt',
            undefined,
            null,
            42,
        ]) {
            expect(normalizeTagMac(value), String(value)).to.equal(undefined);
        }
    });
});

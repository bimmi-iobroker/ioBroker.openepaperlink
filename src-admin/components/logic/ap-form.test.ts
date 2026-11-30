import { expect } from 'chai';
import type { ApFieldSchema } from '../../../src/lib/ui/ui-types';
import { changedApKeys, validateApValues } from './ap-form';

const SCHEMA: ApFieldSchema[] = [
    { key: 'alias', kind: 'text', radio: false, maxLength: 5 },
    { key: 'channel', kind: 'select', options: [0, 11, 25], radio: true },
    { key: 'sleeptime1', kind: 'hour', radio: false },
    { key: 'timezone', kind: 'timezone', radio: false },
];

const VALUES = { alias: 'AP', channel: 11, sleeptime1: 0, timezone: 'EST5EDT' };

describe('ap-form', () => {
    it('accepts valid values', () => {
        expect(validateApValues(SCHEMA, VALUES)).to.deep.equal({});
    });

    it('rejects too long texts, unknown options, bad hours and empty time zones', () => {
        expect(validateApValues(SCHEMA, { alias: 'Garden', channel: 12, sleeptime1: 24, timezone: ' ' })).to.deep.equal(
            {
                alias: 'Too long',
                channel: 'Invalid choice',
                sleeptime1: 'Invalid hour',
                timezone: 'Value required',
            },
        );
    });

    it('compares values as text', () => {
        expect(changedApKeys(SCHEMA, VALUES, { ...VALUES, channel: '11' })).to.deep.equal([]);
        expect(changedApKeys(SCHEMA, VALUES, { ...VALUES, channel: 25, alias: 'X' })).to.deep.equal([
            'alias',
            'channel',
        ]);
    });
});

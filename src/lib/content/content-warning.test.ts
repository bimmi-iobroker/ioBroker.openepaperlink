import { expect } from 'chai';
import {
    contentWarningText,
    layoutWarningText,
    parseContentWarning,
    qrWarningText,
    stateWarningText,
} from './content-warning';

describe('content.warning text', () => {
    it('lists missing states before states without value, empty without issue', () => {
        expect(stateWarningText({ missing: ['a.0.x', 'a.0.y'], noValue: ['b.0.z'] })).to.equal(
            'missing: a.0.x, a.0.y; noValue: b.0.z',
        );
        expect(stateWarningText({ missing: [], noValue: ['b.0.z'] })).to.equal('noValue: b.0.z');
        expect(stateWarningText({ missing: [], noValue: [] })).to.equal('');
        expect(stateWarningText(undefined)).to.equal('');
    });

    it('puts the missing layout first and joins the parts', () => {
        expect(contentWarningText({ layout: layoutWarningText('kitchen'), states: 'missing: a.0.x' })).to.equal(
            'layoutMissing: kitchen; missing: a.0.x',
        );
        expect(contentWarningText({ states: 'noValue: a.0.x', qr: qrWarningText(['too small']) })).to.equal(
            'noValue: a.0.x; qr: too small',
        );
        expect(qrWarningText([])).to.equal('');
        expect(contentWarningText({ layout: '', states: '' })).to.equal('');
        expect(contentWarningText({})).to.equal('');
    });

    it('splits a stored value into its parts', () => {
        expect(parseContentWarning('layoutMissing: kitchen; missing: a.0.x; noValue: b.0.z')).to.deep.equal({
            layout: 'layoutMissing: kitchen',
            states: 'missing: a.0.x; noValue: b.0.z',
            qr: '',
        });
        expect(parseContentWarning('noValue: b.0.z; qr: too small, password missing')).to.deep.equal({
            layout: '',
            states: 'noValue: b.0.z',
            qr: 'qr: too small, password missing',
        });
        expect(parseContentWarning('noValue: b.0.z')).to.deep.equal({ layout: '', states: 'noValue: b.0.z', qr: '' });
        expect(parseContentWarning('')).to.deep.equal({ layout: '', states: '', qr: '' });
    });
});

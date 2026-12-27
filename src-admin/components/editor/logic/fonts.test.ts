import { expect } from 'chai';
import type { BundledFontView, GetFontsAnswer } from '../../../../src/lib/ui/ui-types';
import { fontChoicesFor } from './fonts';

function bundled(name: string, missingOn: string[]): BundledFontView {
    return { name, bytes: 1, md5: '', licenseDir: '', licenseFiles: [], missingOn, differentOn: [] };
}

const INFO: GetFontsAnswer = {
    ok: true,
    aps: [
        {
            apKey: 'a',
            fonts: [
                { name: 'Base.ttf', size: 1 },
                { name: 'Extra.ttf', size: 1 },
            ],
            fsFree: null,
            known: true,
        },
        { apKey: 'b', fonts: [{ name: 'Base.ttf', size: 1 }], fsFree: null, known: true },
    ],
    onAllAps: ['Base.ttf'],
    bundled: [bundled('Base.ttf', []), bundled('Extra.ttf', ['b'])],
};

describe('font choices', () => {
    it('offers the fonts on all APs and the shipped fonts missing on an AP', () => {
        expect(fontChoicesFor(INFO, [])).to.deep.include({ onAll: ['Base.ttf'], uploadNeeded: ['Extra.ttf'] });
        expect(fontChoicesFor(null, [])).to.deep.include({ onAll: [], uploadNeeded: [], unknown: true });
    });
});

describe('font choices for the target tag (UA-15)', () => {
    it('counts a font as present when it is on the APs of the target', () => {
        expect(fontChoicesFor(INFO, ['a'])).to.deep.include({ onAll: ['Base.ttf', 'Extra.ttf'], uploadNeeded: [] });
        expect(fontChoicesFor(INFO, ['b'])).to.deep.include({ onAll: ['Base.ttf'], uploadNeeded: ['Extra.ttf'] });
        expect(fontChoicesFor(INFO, ['a', 'b'])).to.deep.include({ onAll: ['Base.ttf'], uploadNeeded: ['Extra.ttf'] });
    });

    it('marks nothing as missing without a target', () => {
        expect(fontChoicesFor(INFO, [])).to.include({ neutral: true });
        expect(fontChoicesFor(INFO, ['a'])).to.include({ neutral: false });
    });
});

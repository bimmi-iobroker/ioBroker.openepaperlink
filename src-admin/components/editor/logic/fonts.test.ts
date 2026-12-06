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
        },
        { apKey: 'b', fonts: [{ name: 'Base.ttf', size: 1 }], fsFree: null },
    ],
    onAllAps: ['Base.ttf'],
    bundled: [bundled('Base.ttf', []), bundled('Extra.ttf', ['b'])],
};

describe('font choices', () => {
    it('offers the fonts on all APs and the shipped fonts missing on an AP', () => {
        expect(fontChoicesFor(INFO, [])).to.deep.equal({ onAll: ['Base.ttf'], uploadNeeded: ['Extra.ttf'] });
        expect(fontChoicesFor(null, [])).to.deep.equal({ onAll: [], uploadNeeded: [] });
    });
});

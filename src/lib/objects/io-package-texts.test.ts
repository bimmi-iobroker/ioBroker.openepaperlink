import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface IoPackage {
    common: { desc: Record<string, string> };
}

const IO_PACKAGE = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'io-package.json'), 'utf8')) as IoPackage;

describe('description of the adapter in io-package.json (UA-17)', () => {
    it('uses the word of the glossary for "tag"', () => {
        const desc = IO_PACKAGE.common.desc;
        expect(desc.fr).to.not.match(/balise/i);
        expect(desc.fr).to.match(/étiquettes/);
        expect(desc.ru).to.match(/метк/);
        expect(desc.uk).to.match(/мітк/);
        expect(desc.pl).to.match(/etykiet/);
        expect(desc.it).to.match(/etichett/);
        expect(desc.nl).to.match(/labels/);
        expect(desc['zh-cn']).to.match(/价签/);
    });
});

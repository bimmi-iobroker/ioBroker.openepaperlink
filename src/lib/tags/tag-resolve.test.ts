import { expect } from 'chai';
import { resolveTag, withTagMac, type NamedTag } from './tag-resolve';

const TAGS: NamedTag[] = [
    { mac: '0000021EAABBCC01', names: ['Küchentafel'] },
    { mac: '0000021EAABBCC02', names: ['Flur', 'flur oben'] },
    { mac: '0000021EAABBCC03', names: ['Flur'] },
    { mac: '0000021EAABBCC04', names: [''] },
];

describe('tag by name or MAC', () => {
    it('finds a tag by its name without regard to case and spaces', () => {
        expect(resolveTag('  küchentafel ', TAGS)).to.deep.equal({ ok: true, mac: '0000021EAABBCC01' });
        expect(resolveTag('FLUR OBEN', TAGS)).to.deep.equal({ ok: true, mac: '0000021EAABBCC02' });
    });

    it('finds a tag by its MAC, also in lower case', () => {
        expect(resolveTag('0000021eaabbcc03', TAGS)).to.deep.equal({ ok: true, mac: '0000021EAABBCC03' });
    });

    it('passes on a well formed MAC the list does not know, so that the command answers as before', () => {
        expect(resolveTag('0000021EAABBCC09', TAGS)).to.deep.equal({ ok: true, mac: '0000021EAABBCC09' });
    });

    it('refuses a name of several tags, an unknown name and an empty name', () => {
        expect(resolveTag('Flur', TAGS)).to.deep.equal({ ok: false, error: 'tag name is not unique: 2 tags' });
        expect(resolveTag('Bad', TAGS)).to.deep.equal({ ok: false, error: 'unknown tag Bad' });
        expect(resolveTag('  ', TAGS).ok).to.equal(false);
        expect(resolveTag(3, TAGS).ok).to.equal(false);
    });

    it('keeps mac before tag and leaves a message without tag unchanged', async () => {
        let asked = 0;
        const list = (): Promise<NamedTag[]> => {
            asked++;
            return Promise.resolve(TAGS);
        };
        const plain = { mac: 'x', layout: 'a' };
        expect(await withTagMac(plain, list)).to.deep.equal({ ok: true, message: plain });
        expect(await withTagMac({ mac: '0000021EAABBCC03', tag: 'Küchentafel' }, list)).to.deep.equal({
            ok: true,
            message: { mac: '0000021EAABBCC03', tag: 'Küchentafel' },
        });
        expect(asked).to.equal(0);
        expect(await withTagMac({ tag: 'Küchentafel', cmd: 'refresh' }, list)).to.deep.equal({
            ok: true,
            message: { tag: 'Küchentafel', cmd: 'refresh', mac: '0000021EAABBCC01' },
        });
        expect(await withTagMac({ tag: 'Bad' }, list)).to.deep.equal({ ok: false, error: 'unknown tag Bad' });
    });
});

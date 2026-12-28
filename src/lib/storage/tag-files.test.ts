import { expect } from 'chai';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TagFiles, type OldTagFiles } from './tag-files';

const TAG = '0000021EAABBCCDD';

describe('TagFiles', () => {
    let dir: string;
    let files: TagFiles;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'oepl-tag-files-'));
        files = new TagFiles(dir);
    });

    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    function storage(entries: Record<string, string>): OldTagFiles & { entries: Record<string, string> } {
        return {
            entries,
            list: () => Promise.resolve(Object.keys(entries)),
            read: name => Promise.resolve(entries[name]),
            remove: name => {
                delete entries[name];
                return Promise.resolve();
            },
        };
    }

    it('keeps a file per tag and kind, readable only for its owner', async () => {
        expect(await files.read(TAG, 'page')).to.equal(undefined);
        await files.write(TAG, 'page', 'one');
        await files.write(TAG, 'page', 'two');
        await files.write(TAG, 'notice', 'three');
        expect(await files.read(TAG, 'page')).to.equal('two');
        expect(await files.macs('page')).to.deep.equal([TAG]);
        expect(await files.macs('qr')).to.deep.equal([]);
        expect(statSync(join(dir, 'tags', `${TAG}.page`)).mode & 0o777).to.equal(0o600);
        expect(statSync(join(dir, 'tags')).mode & 0o777).to.equal(0o700);
        await files.remove(TAG, 'page');
        await files.remove(TAG, 'page');
        expect(await files.read(TAG, 'page')).to.equal(undefined);
        expect(readdirSync(join(dir, 'tags'))).to.deep.equal([`${TAG}.notice`]);
    });

    it('refuses a name that is no MAC', async () => {
        let message = '';
        await files.write('../../x', 'page', 'x').catch((error: Error) => (message = error.message));
        expect(message).to.equal('invalid tag MAC');
    });

    it('reports a failed write and leaves the old content', async () => {
        writeFileSync(join(dir, 'tags'), 'a file in the way');
        let failed = false;
        await files.write(TAG, 'qr', 'x').catch(() => (failed = true));
        expect(failed).to.equal(true);
        expect(readFileSync(join(dir, 'tags'), 'utf8')).to.equal('a file in the way');
    });

    it('takes over the memories of an older version and deletes them there', async () => {
        const old = storage({
            [`${TAG}.notice`]: 'notice',
            [`${TAG}.page`]: 'page',
            [`${TAG}.key`]: 'key',
            [`${TAG}.png`]: 'png',
        });
        await files.write(TAG, 'page', 'older');
        const failed: string[] = [];
        await files.takeOver(old, name => failed.push(name));
        expect(await files.read(TAG, 'notice')).to.equal('notice');
        expect(await files.read(TAG, 'page')).to.equal('page');
        expect(Object.keys(old.entries)).to.deep.equal([`${TAG}.key`, `${TAG}.png`]);
        expect(failed).to.deep.equal([]);
    });

    it('leaves a memory where it is when it cannot be taken over', async () => {
        const old = storage({ [`${TAG}.page`]: 'page' });
        writeFileSync(join(dir, 'tags'), 'a file in the way');
        const failed: string[] = [];
        await files.takeOver(old, name => failed.push(name));
        expect(failed).to.deep.equal([`${TAG}.page`]);
        expect(Object.keys(old.entries)).to.deep.equal([`${TAG}.page`]);
    });

    it('takes a memory over only once when the old file cannot be deleted', async () => {
        const old = storage({ [`${TAG}.notice`]: 'old notice' });
        const { remove } = old;
        old.remove = () => Promise.reject(new Error('locked'));
        const failed: string[] = [];
        await files.takeOver(old, name => failed.push(name));
        expect(await files.read(TAG, 'notice')).to.equal('old notice');
        await files.remove(TAG, 'notice');
        await new TagFiles(dir).takeOver(old, name => failed.push(name));
        expect(await files.read(TAG, 'notice')).to.equal(undefined);
        expect(failed).to.deep.equal([`${TAG}.notice`, `${TAG}.notice`]);
        old.entries[`${TAG}.notice`] = 'written by an older version';
        await new TagFiles(dir).takeOver(old, name => failed.push(name));
        expect(await files.read(TAG, 'notice')).to.equal('written by an older version');
        old.remove = remove;
        await files.write(TAG, 'notice', 'newer');
        await new TagFiles(dir).takeOver(old, name => failed.push(name));
        expect(await files.read(TAG, 'notice')).to.equal('newer');
        expect(old.entries).to.deep.equal({});
    });

    it('makes one random key per installation', async () => {
        const key = await files.hashKey();
        expect(key.length).to.equal(32);
        expect((await new TagFiles(dir).hashKey()).equals(key)).to.equal(true);
        expect(statSync(join(dir, 'tags', 'hash.key')).mode & 0o777).to.equal(0o600);
    });
});

import { expect } from 'chai';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createWriteGuard } from './write-guard';

describe('write guard', () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oepl-guard-'));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('allows everything without any variable', () => {
        const guard = createWriteGuard({});
        expect(guard.active).to.equal(false);
        expect(guard.allowTag('0000AA0000000001')).to.equal(true);
        expect(guard.allowApConfig(['led'])).to.equal(true);
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(true);
    });

    it('blocks files while the tag or AP setting guard is active', () => {
        expect(createWriteGuard({ OEPL_WRITE_ALLOWLIST: '' }).allowFile('ap1', '/fonts/a.ttf')).to.equal(false);
        expect(createWriteGuard({ OEPL_APCFG_ALLOW: 'led' }).allowFile('ap1', '/fonts/a.ttf')).to.equal(false);
    });

    it('allows only listed AP and path pairs from OEPL_FILE_ALLOW', () => {
        const guard = createWriteGuard({ OEPL_FILE_ALLOW: 'ap1:/fonts/a.ttf, ap2:/fonts/b.ttf' });
        expect(guard.active).to.equal(true);
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(true);
        expect(guard.allowFile('ap2', '/fonts/b.ttf')).to.equal(true);
        expect(guard.allowFile('ap2', '/fonts/a.ttf')).to.equal(false);
        expect(guard.allowFile('ap1', '/fonts/b.ttf')).to.equal(false);
        expect(guard.allowTag('0000AA0000000001')).to.equal(false);
        expect(guard.allowApConfig(['led'])).to.equal(false);
    });

    it('reads OEPL_FILE_ALLOW_FILE on every call', () => {
        const file = path.join(dir, 'allow.txt');
        const guard = createWriteGuard({ OEPL_FILE_ALLOW_FILE: file });
        expect(guard.active).to.equal(true);
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(false);
        fs.writeFileSync(file, '');
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(false);
        fs.writeFileSync(file, 'ap1:/fonts/a.ttf\n\n  ap2:/fonts/c.ttf  \n');
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(true);
        expect(guard.allowFile('ap2', '/fonts/c.ttf')).to.equal(true);
        expect(guard.allowFile('ap2', '/fonts/a.ttf')).to.equal(false);
        fs.rmSync(file);
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(false);
    });

    it('combines both file sources', () => {
        const file = path.join(dir, 'allow.txt');
        fs.writeFileSync(file, 'ap2:/fonts/b.ttf\n');
        const guard = createWriteGuard({ OEPL_FILE_ALLOW: 'ap1:/fonts/a.ttf', OEPL_FILE_ALLOW_FILE: file });
        expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(true);
        expect(guard.allowFile('ap2', '/fonts/b.ttf')).to.equal(true);
    });

    it('keeps the tag and AP setting lists unchanged', () => {
        const guard = createWriteGuard({ OEPL_WRITE_ALLOWLIST: '0000aa0000000001', OEPL_APCFG_ALLOW: 'led' });
        expect(guard.allowTag('0000AA0000000001')).to.equal(true);
        expect(guard.allowTag('0000AA0000000002')).to.equal(false);
        expect(guard.allowApConfig(['led'])).to.equal(true);
        expect(guard.allowApConfig(['led', 'tft'])).to.equal(false);
    });
});

import { expect } from 'chai';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkDevMode } from './dev-mode';
import { BROKEN_DEV_SETTINGS, DEV_SETTINGS_FILE, readDevSettings } from './dev-settings';
import { createWriteGuard } from './write-guard';

describe('readDevSettings', () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oepl-dev-'));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const write = (text: string): void => fs.writeFileSync(path.join(dir, DEV_SETTINGS_FILE), text);

    it('gives no settings without the file, so the adapter runs normally', () => {
        const settings = readDevSettings(dir);
        expect(settings).to.deep.equal({});
        expect(createWriteGuard(settings).active).to.equal(false);
        expect(checkDevMode(settings, ['192.0.2.1'])).to.deep.equal({ mode: 'off' });
    });

    it('reads the settings of the start script', () => {
        write(
            JSON.stringify({ OEPL_DEV_MODE: 'echt', OEPL_WRITE_ALLOWLIST: '0000AA000000000E', OEPL_APCFG_ALLOW: '' }),
        );
        const settings = readDevSettings(dir);
        expect(checkDevMode(settings, ['192.0.2.70'])).to.deep.equal({ mode: 'echt' });
        const guard = createWriteGuard(settings);
        expect(guard.allowTag('0000aa000000000e')).to.equal(true);
        expect(guard.allowTag('0000AA0000000001')).to.equal(false);
        expect(guard.allowApConfig(['alias'])).to.equal(false);
    });

    for (const [name, text] of [
        ['invalid JSON', '{'],
        ['an array', '[]'],
        ['a value that is not text', '{"OEPL_WRITE_ALLOWLIST": 1}'],
    ]) {
        it(`blocks every write and every AP for ${name}`, () => {
            write(text);
            const settings = readDevSettings(dir);
            expect(settings).to.equal(BROKEN_DEV_SETTINGS);
            const guard = createWriteGuard(settings);
            expect(guard.active).to.equal(true);
            expect(guard.allowTag('0000AA000000000E')).to.equal(false);
            expect(guard.allowApConfig(['alias'])).to.equal(false);
            expect(guard.allowFile('ap1', '/fonts/a.ttf')).to.equal(false);
            expect(checkDevMode(settings, ['192.0.2.70']).error).to.be.a('string');
        });
    }
});

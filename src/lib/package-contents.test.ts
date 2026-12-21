import { expect } from 'chai';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.join(__dirname, '..', '..');

describe('package contents', function () {
    this.timeout(60_000);
    let files: string[] = [];

    before(() => {
        const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
            cwd: ROOT,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        files = (JSON.parse(output) as { files: { path: string }[] }[])[0].files.map(file => file.path);
    });

    it('has no admin tab, neither in io-package.json nor as built files', () => {
        const io = JSON.parse(fs.readFileSync(path.join(ROOT, 'io-package.json'), 'utf8')) as {
            common: { adminTab?: unknown; adminUI?: { tab?: unknown } };
        };
        expect(io.common.adminTab).to.equal(undefined);
        expect(io.common.adminUI?.tab).to.equal(undefined);
        expect(files.filter(file => file.startsWith('admin/tab'))).to.deep.equal([]);
    });

    it('configures the Sentry plugin and ships the source map for readable error lines', () => {
        const io = JSON.parse(fs.readFileSync(path.join(ROOT, 'io-package.json'), 'utf8')) as {
            common: { plugins?: { sentry?: { dsn?: string } } };
        };
        expect(io.common.plugins?.sentry?.dsn).to.match(/^https:\/\/[0-9a-f]{32}@o\d+\.ingest\.de\.sentry\.io\/\d+$/);
        expect(files).to.include('build/main.js.map');
    });

    it('ships the settings components of the instance settings', () => {
        expect(files).to.include('admin/custom/customComponents.js');
        expect(files).to.include('admin/jsonConfig.json');
    });

    it('ships the fonts with their licences', () => {
        for (const file of [
            'fonts/barlow/Barlow-Regular.ttf',
            'fonts/barlow/Barlow-SemiBold.ttf',
            'fonts/barlow/OFL.txt',
            'fonts/barlow-pixel/BarlowPixel-SemiBold.bin',
            'fonts/barlow-pixel/BarlowPixel-Regular.bin',
            'fonts/barlow-pixel/BarlowPixel-SemiBoldStrong.bin',
            'fonts/barlow-pixel/OFL.txt',
            'fonts/barlow-pixel/README.md',
            'fonts/signika/Signika-SB.ttf',
            'fonts/signika/OFL.txt',
            'fonts/weathericons/weathericons.ttf',
            'fonts/weathericons/OFL.txt',
            'fonts/weathericons/symbols.json',
            'fonts/mdi/oepl-mdi.ttf',
            'fonts/mdi/LICENSE',
            'fonts/mdi/NOTICE',
            'fonts/mdi/symbols.json',
            'fonts/mdi/oepl-mdi-2.ttf',
            'fonts/mdi/symbols-2.json',
        ]) {
            expect(files, file).to.include(file);
        }
        expect(files.filter(file => file.startsWith('fonts/mdi/') && file.endsWith('.txt'))).to.deep.equal([]);
    });

    it('ships the Blockly blocks', () => {
        const io = JSON.parse(fs.readFileSync(path.join(ROOT, 'io-package.json'), 'utf8')) as {
            common: { blockly?: boolean };
        };
        expect(io.common.blockly).to.equal(true);
        expect(files).to.include('admin/blockly.js');
    });
});

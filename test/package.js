const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { expect } = require('chai');
const { tests } = require('@iobroker/testing');

const root = path.join(__dirname, '..');

tests.packageFiles(root);

describe('Template library in the package', () => {
    it('ships the fonts and the symbol list the library builds its templates with', function () {
        this.timeout(60000);
        const packed = JSON.parse(
            execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }),
        );
        const files = new Set(packed[0].files.map(file => file.path));
        for (const file of [
            'fonts/signika/Signika-SB.ttf',
            'fonts/barlow/Barlow-SemiBold.ttf',
            'fonts/mdi/oepl-mdi.ttf',
            'fonts/mdi/oepl-mdi-3.ttf',
            'fonts/mdi/symbols.json',
        ]) {
            expect(files.has(file), file).to.equal(true);
        }
        expect([...files].some(file => file.startsWith('lib/'))).to.equal(false);
    });
});

describe('Notice of the TinyTTF text engine', () => {
    const notice = ['MIT License', 'Copyright (c) 2017 garretlab', 'Copyright (c) 2018 k-omura'];

    it('ships THIRD-PARTY-NOTICES.md with the MIT notice', function () {
        this.timeout(60000);
        const packed = JSON.parse(
            execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }),
        );
        const files = new Set(packed[0].files.map(file => file.path));
        expect(files.has('THIRD-PARTY-NOTICES.md')).to.equal(true);
        const text = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
        for (const line of notice) {
            expect(text).to.contain(line);
        }
    });

    it('keeps the notice in every built file that contains the text engine (admin bundle, adapter when built)', () => {
        const adapter = path.join(root, 'build', 'main.js');
        const built = [
            ...(fs.existsSync(adapter) ? [adapter] : []),
            ...fs
                .readdirSync(path.join(root, 'admin', 'custom', 'assets'))
                .filter(name => name.endsWith('.js'))
                .map(name => path.join(root, 'admin', 'custom', 'assets', name)),
        ];
        const withEngine = built.filter(file => fs.readFileSync(file, 'utf8').includes('hmtx'));
        expect(withEngine.length).to.be.at.least(fs.existsSync(adapter) ? 2 : 1);
        const source = fs.readFileSync(path.join(root, 'packages', 'render', 'src', 'tinyttf.ts'), 'utf8');
        expect(source.startsWith('/*! @license')).to.equal(true);
        for (const file of withEngine) {
            const text = fs.readFileSync(file, 'utf8');
            for (const line of notice) {
                expect(text, path.relative(root, file)).to.contain(line);
            }
        }
    });
});

describe('Package size', () => {
    it('stays within 70 files and 6,000,000 bytes unpacked, so a new chunk shows up at once', function () {
        this.timeout(60000);
        const packed = JSON.parse(
            execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }),
        );
        expect(packed[0].entryCount).to.be.at.most(70);
        expect(packed[0].unpackedSize).to.be.below(6_000_000);
    });
});

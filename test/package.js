const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { expect } = require('chai');
const { tests } = require('@iobroker/testing');

const root = path.join(__dirname, '..');

tests.packageFiles(root);

describe('Template library in the package', () => {
    it('ships lib/library with the index and every template it lists', function () {
        this.timeout(60000);
        const packed = JSON.parse(
            execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }),
        );
        const files = new Set(packed[0].files.map(file => file.path));
        expect(files.has('lib/library/index.json')).to.equal(true);
        const index = JSON.parse(fs.readFileSync(path.join(root, 'lib', 'library', 'index.json'), 'utf8'));
        expect(index).to.have.length(28);
        for (const entry of index) {
            expect(files.has(`lib/library/${entry.file}`), entry.file).to.equal(true);
        }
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

    it('keeps the notice in every built file that contains the text engine (adapter and admin bundle)', () => {
        const built = [
            path.join(root, 'build', 'main.js'),
            ...fs
                .readdirSync(path.join(root, 'admin', 'custom', 'assets'))
                .filter(name => name.endsWith('.js'))
                .map(name => path.join(root, 'admin', 'custom', 'assets', name)),
        ];
        const withEngine = built.filter(file => fs.readFileSync(file, 'utf8').includes('hmtx'));
        expect(withEngine.map(file => path.relative(root, file))).to.include('build/main.js');
        expect(withEngine.length).to.be.at.least(2);
        for (const file of withEngine) {
            const text = fs.readFileSync(file, 'utf8');
            for (const line of notice) {
                expect(text, path.relative(root, file)).to.contain(line);
            }
        }
    });
});

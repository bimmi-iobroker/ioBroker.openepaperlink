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

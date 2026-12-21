import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'admin', 'blockly.js');
const banner = '// Generated from src-blockly/ by `npm run build:blockly`, do not edit.';

const result = await build({
    entryPoints: [join(root, 'src-blockly', 'blockly.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2018',
    platform: 'browser',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: banner },
});
const code = result.outputFiles[0].text;

if (process.argv.includes('--check')) {
    let current = '';
    try {
        current = readFileSync(target, 'utf8');
    } catch {
        current = '';
    }
    if (current !== code) {
        console.error('admin/blockly.js does not match src-blockly/: run npm run build:blockly');
        process.exit(1);
    }
    console.log('admin/blockly.js matches src-blockly/');
} else {
    writeFileSync(target, code);
    console.log(`admin/blockly.js written (${code.length} characters)`);
}

#!/usr/bin/env node
/**
 * Compares scripts/pixelfont/vlw-sha256.json with the version on a base ref (default origin/main): a listed pixel VLW
 * file must never change its content under the same name, since APs keep files by name. Raise the version of the cut
 * in packages/render/src/pixel-vlw.ts instead. Removed entries are reported too.
 *
 * Usage: node scripts/check-pixel-vlw-list.mjs [base-ref]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const LIST = 'scripts/pixelfont/vlw-sha256.json';
const base = process.argv[2] ?? 'origin/main';
const current = JSON.parse(readFileSync(LIST, 'utf8'));
let previous;
try {
    previous = JSON.parse(
        execFileSync('git', ['show', `${base}:${LIST}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
    );
} catch {
    console.log(`${LIST} not on ${base}: nothing to compare`);
    process.exit(0);
}
const problems = [];
for (const [name, sha] of Object.entries(previous)) {
    if (!(name in current)) {
        problems.push(`${name}: removed`);
    } else if (current[name] !== sha) {
        problems.push(`${name}: content changed, raise the version of the cut`);
    }
}
if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exit(1);
}
console.log(
    `${Object.keys(current).length} pixel VLW files, ${Object.keys(previous).length} unchanged against ${base}`,
);

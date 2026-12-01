import { expect } from 'chai';
import { build } from 'esbuild';
import * as fs from 'node:fs';
import * as path from 'node:path';

const NODE_ONLY = /^(node:|fs$|zlib$|buffer$|path$|os$|crypto$|stream$|util$|child_process$)/;

describe('Renderer runs in the browser', () => {
    it('bundles the core for the browser without Node modules', async () => {
        const used: string[] = [];
        const result = await build({
            entryPoints: [path.join(__dirname, 'index.ts')],
            bundle: true,
            platform: 'browser',
            format: 'esm',
            write: false,
            logLevel: 'silent',
            plugins: [
                {
                    name: 'node-guard',
                    setup(builder): void {
                        builder.onResolve({ filter: NODE_ONLY }, args => {
                            used.push(`${args.path} (from ${path.basename(args.importer)})`);
                            return { path: args.path, external: true };
                        });
                    },
                },
            ],
        });
        expect(used, 'node modules in the browser bundle').to.deep.equal([]);
        expect(result.errors).to.deep.equal([]);
        expect(result.outputFiles[0].text.length).to.be.greaterThan(1000);
    });

    it('uses no Buffer in the core sources', () => {
        const files = fs
            .readdirSync(__dirname)
            .filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts'));
        for (const file of files) {
            expect(fs.readFileSync(path.join(__dirname, file), 'utf8'), file).not.to.match(/\bBuffer\b/);
        }
    });
});

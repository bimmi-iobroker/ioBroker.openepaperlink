import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const SOURCE = fileURLToPath(new URL('../packages/render/src/tinyttf.ts', import.meta.url));

/**
 * Puts the MIT notice of TinyTTF (the head comment of `tinyttf.ts`) in front of every output chunk that contains the
 * translated text engine, after minification removed it.
 * @returns Vite plugin
 */
export function thirdPartyNotice(): Plugin {
    const notice = `${readFileSync(SOURCE, 'utf8').split('*/')[0]}*/\n`;
    return {
        name: 'oepl-third-party-notice',
        enforce: 'post',
        generateBundle(_options, bundle) {
            for (const output of Object.values(bundle)) {
                if (output.type === 'chunk' && Object.keys(output.modules).some(id => id.endsWith('/tinyttf.ts'))) {
                    output.code = notice + output.code;
                }
            }
        },
    };
}

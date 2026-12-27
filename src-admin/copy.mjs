import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const admin = join(here, '..', 'admin');
const tabOnly = process.argv.includes('--tab');

rmSync(join(admin, 'tab.html'), { force: true });
rmSync(join(admin, 'tab'), { recursive: true, force: true });

if (tabOnly) {
    const tabBuild = join(here, 'node_modules', '.oepl-build', 'tab');
    mkdirSync(join(admin, 'tab'), { recursive: true });
    cpSync(tabBuild, join(admin, 'tab'), { recursive: true });
    const html = readFileSync(join(admin, 'tab', 'index.html'), 'utf8').replaceAll('"./assets/', '"./tab/assets/');
    if (!html.includes('"./tab/assets/')) {
        throw new Error('tab.html: asset paths not found');
    }
    writeFileSync(join(admin, 'tab.html'), html);
    rmSync(join(admin, 'tab', 'index.html'));
} else {
    rmSync(join(admin, 'custom'), { recursive: true, force: true });
    const customBuild = join(here, 'node_modules', '.oepl-build', 'custom');
    cpSync(customBuild, join(admin, 'custom'), { recursive: true });
    rmSync(join(admin, 'custom', 'index.html'), { force: true });
    rmSync(join(admin, 'custom', '.vite'), { recursive: true, force: true });
    mkdirSync(join(admin, 'custom', 'i18n'), { recursive: true });
    for (const lang of ['en', 'de', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn']) {
        const source = join(here, 'components', 'i18n', `${lang}.json`);
        if (existsSync(source)) {
            const words = JSON.parse(readFileSync(source, 'utf8'));
            writeFileSync(join(admin, 'custom', 'i18n', `${lang}.json`), `${JSON.stringify(words)}\n`);
        }
    }
}

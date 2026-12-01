import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Layout } from './model';
import { renderLayout } from './render';
import { BWR, RENDER_FIXTURES, signikaFont } from './support.test';

describe('Renderer run time', () => {
    it('renders ref-296x128 in well under 500 ms per run', () => {
        const font = signikaFont();
        const layout = JSON.parse(fs.readFileSync(path.join(RENDER_FIXTURES, 'ref-296x128.json'), 'utf8')) as Layout;
        const context = {
            width: 296,
            height: 128,
            palette: BWR,
            fonts: { 'Signika-SB.ttf': font.metrics },
            renderFonts: { 'Signika-SB.ttf': font },
        };
        renderLayout(layout, context);
        for (let i = 0; i < 5; i++) {
            const start = performance.now();
            renderLayout(layout, context);
            expect(performance.now() - start).to.be.below(500);
        }
    });
});

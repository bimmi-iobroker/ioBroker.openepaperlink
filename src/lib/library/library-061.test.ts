import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Layout } from '../../../packages/render/src/model';
import { renderLayout } from '../../../packages/render/src/render';
import type { TextEngine } from '../../../packages/render/src/ttf';
import { validateLayout } from '../../../src-admin/components/editor/logic/layout-io';
import { checkLayout } from '../ui/layout-api';
import { sampleOf } from './sample';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'library-0.6.1');
const BWR = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] } as Record<string, [number, number, number]>;

describe('library templates of 0.6.1', () => {
    for (const file of fs.readdirSync(FIXTURES).filter(name => name.endsWith('.json'))) {
        it(`${file} stays valid and draws without red reports`, () => {
            const layout = JSON.parse(fs.readFileSync(path.join(FIXTURES, file), 'utf8')) as Layout;
            expect(checkLayout(layout)).to.deep.equal([]);
            expect(validateLayout(layout)).to.deep.equal([]);
            for (const engine of ['classic', 'tinyttf'] as TextEngine[]) {
                const sample = sampleOf(layout, { palette: BWR, font: 'Signika-SB.ttf', textEngine: engine });
                const { compile } = renderLayout(sample.layout, sample.context);
                const red = compile.reports.filter(report => report.level === 'red');
                expect(red, `${engine}: ${JSON.stringify(red)}`).to.deep.equal([]);
                const palette = compile.reports.flatMap(report => report.reasons).filter(r => r.includes('palette'));
                expect(palette, engine).to.deep.equal([]);
            }
        });
    }
});

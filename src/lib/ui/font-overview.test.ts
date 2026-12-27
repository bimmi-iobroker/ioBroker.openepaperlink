import { expect } from 'chai';
import type { Layout } from '../../../packages/render/src/index';
import { fontKey, fontOverview, layoutsByFont } from './font-overview';
import type { ApFontsView, BundledFontView, FontOverviewRow, PixelFileView } from './ui-types';

const PIXEL = 'BarlowPx1-SB-16.vlw.gz';

function ap(apKey: string, fonts: Record<string, number>, known = true): ApFontsView {
    return { apKey, fonts: Object.entries(fonts).map(([name, size]) => ({ name, size })), fsFree: 1, known };
}

function bundled(name: string, bytes: number): BundledFontView {
    return { name, bytes, md5: '', licenseDir: '', licenseFiles: [], missingOn: [], differentOn: [] };
}

function pixel(name: string, outdated: boolean, neededBy: string[] = []): PixelFileView {
    const bytes = outdated ? null : 50;
    return { name, font: '', size: 16, outdated, bytes, unpackedBytes: bytes, neededBy, presentOn: [], missingOn: [] };
}

const LAYOUTS = [
    {
        schema: 1,
        id: 'a',
        name: 'Kitchen',
        elements: [
            {
                type: 'group',
                x: 0,
                y: 0,
                elements: [{ type: 'text', x: 0, y: 0, text: 'x', font: 'own20.vlw', size: 20 }],
            },
            { type: 'symbol', x: 0, y: 0, font: 'oepl-mdi.ttf', symbol: 'home', code: 0xe000, size: 20 },
        ],
    },
    {
        schema: 1,
        id: 'b',
        elements: [
            { type: 'text', x: 0, y: 0, text: 'x', font: 'BarlowPixel-SemiBold', size: 16 },
            { type: 'text', x: 0, y: 0, text: 'x', font: 'own20', size: 20 },
        ],
    },
] as unknown as Layout[];

function row(rows: FontOverviewRow[], name: string): FontOverviewRow {
    const found = rows.find(entry => entry.name === name);
    expect(found, name).to.not.equal(undefined);
    return found!;
}

const states = (entry: FontOverviewRow): string[] => entry.aps.map(cell => cell.state);

describe('font overview', () => {
    it('names a font without folder and VLW ending', () => {
        expect(['/fonts/own20.vlw', 'own20.vlw.gz', 'own20', 'a.ttf'].map(fontKey)).to.deep.equal([
            'own20',
            'own20',
            'own20',
            'a.ttf',
        ]);
    });

    it('finds the layouts of a font in groups, with either ending and for the substitute of a pixel font', () => {
        const users = layoutsByFont(LAYOUTS);
        expect(users.get('own20')).to.deep.equal([
            { id: 'a', name: 'Kitchen' },
            { id: 'b', name: 'b' },
        ]);
        expect(users.get('oepl-mdi.ttf')?.map(ref => ref.id)).to.deep.equal(['a']);
        expect(users.get('Barlow-SemiBold.ttf')?.map(ref => ref.id)).to.deep.equal(['b']);
    });

    it('compares shipped fonts with the package', () => {
        const rows = fontOverview(
            [ap('one', { 'oepl-mdi.ttf': 100 }), ap('two', { 'oepl-mdi.ttf': 99 }), ap('three', {})],
            [bundled('oepl-mdi.ttf', 100)],
            [],
            LAYOUTS,
        );
        expect(row(rows, 'oepl-mdi.ttf')).to.deep.include({ kind: 'bundled', uploadable: true, differs: true });
        expect(states(row(rows, 'oepl-mdi.ttf'))).to.deep.equal(['ok', 'different', 'missing']);
        expect(row(rows, 'oepl-mdi.ttf').usedBy.map(ref => ref.id)).to.deep.equal(['a']);
    });

    it('takes an AP whose list was never read as unknown and not as a difference', () => {
        const rows = fontOverview([ap('one', { 'a.ttf': 1 }), ap('two', {}, false)], [bundled('a.ttf', 1)], [], []);
        expect(states(row(rows, 'a.ttf'))).to.deep.equal(['ok', 'unknown']);
        expect(row(rows, 'a.ttf').differs).to.equal(false);
    });

    it('compares other fonts with the first AP that has them and only between equal endings', () => {
        const rows = fontOverview(
            [ap('one', { 'own20.vlw': 10, 'x.vlw': 5, 'only.ttf': 3 }), ap('two', { 'own20.vlw.gz': 4, 'x.vlw': 6 })],
            [],
            [],
            LAYOUTS,
        );
        expect(rows.map(entry => entry.name)).to.deep.equal(['only.ttf', 'own20', 'x']);
        expect(states(row(rows, 'own20'))).to.deep.equal(['ok', 'ok']);
        expect(states(row(rows, 'x'))).to.deep.equal(['ok', 'different']);
        expect(states(row(rows, 'only.ttf'))).to.deep.equal(['ok', 'missing']);
        expect(row(rows, 'own20')).to.deep.include({ kind: 'foreign', uploadable: false, differs: false });
        expect(row(rows, 'own20').usedBy).to.have.length(2);
    });

    it('shows pixel files as present, missing or outdated, whatever their packed size', () => {
        const old = 'BarlowPx0-SB-16.vlw.gz';
        const rows = fontOverview(
            [ap('one', { [PIXEL]: 48, [old]: 40 }), ap('two', {})],
            [],
            [pixel(PIXEL, false, ['b']), pixel(old, true)],
            LAYOUTS,
        );
        expect(states(row(rows, PIXEL))).to.deep.equal(['ok', 'missing']);
        expect(row(rows, PIXEL)).to.deep.include({ kind: 'generated', uploadable: true, differs: true });
        expect(row(rows, PIXEL).usedBy).to.deep.equal([{ id: 'b', name: 'b' }]);
        expect(states(row(rows, old))).to.deep.equal(['outdated', 'missing']);
        expect(row(rows, old)).to.deep.include({ uploadable: false, differs: false });
    });

    it('works with one AP and with none', () => {
        expect(states(fontOverview([ap('one', {})], [bundled('a.ttf', 1)], [], [])[0])).to.deep.equal(['missing']);
        expect(fontOverview([], [bundled('a.ttf', 1)], [], [])[0]).to.deep.include({ aps: [], differs: false });
    });
});

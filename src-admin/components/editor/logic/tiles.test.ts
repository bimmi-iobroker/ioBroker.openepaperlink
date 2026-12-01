import { expect } from 'chai';
import { describe, it } from 'mocha';
import type { GroupElement, LayoutElement } from '../../../../packages/render/src/model';
import { elementBounds } from './geometry';
import { walkElements } from './tree';
import {
    createTile,
    headerHeight,
    isDisabledTile,
    TILE_CATALOG,
    tileParams,
    type TileKind,
    type TileOptions,
} from './tiles';

const SIZES: [number, number][] = [
    [296, 128],
    [384, 168],
    [152, 152],
    [250, 122],
    [200, 200],
    [400, 300],
];

const KINDS: TileKind[] = ['header', 'field1', 'field2', 'field4', 'valueTrend', 'level', 'chart'];

const options = (width: number, height: number, palette = ['white', 'black', 'red']): TileOptions => ({
    width,
    height,
    font: 'Signika-SB.ttf',
    palette,
});

function colorsOf(element: LayoutElement): string[] {
    const result: string[] = [];
    walkElements([element], child => {
        for (const key of ['color', 'fill', 'border', 'background'] as const) {
            const value = (child as unknown as Record<string, unknown>)[key];
            if (typeof value === 'string') {
                result.push(value);
            }
        }
    });
    return result;
}

function children(group: GroupElement): LayoutElement[] {
    const result: LayoutElement[] = [];
    walkElements(group.elements, child => result.push(child));
    return result;
}

describe('editor tiles', () => {
    it('lists all tiles, none greyed out', () => {
        expect(TILE_CATALOG.map(entry => entry.kind)).to.deep.equal(KINDS);
        expect(TILE_CATALOG.filter(entry => entry.disabled)).to.deep.equal([]);
    });

    for (const [width, height] of SIZES) {
        for (const kind of KINDS) {
            it(`${kind} fits a ${width}x${height} label`, () => {
                const tile = createTile(kind, options(width, height));
                expect(tile.type).to.equal('group');
                expect(tile.tile).to.equal(kind);
                const bounds = elementBounds(tile, { params: { title: 'Title' } });
                expect(bounds.x).to.be.at.least(0);
                expect(bounds.y).to.be.at.least(0);
                expect(bounds.x + bounds.w).to.be.at.most(width);
                expect(bounds.y + bounds.h).to.be.at.most(height);
                for (const child of children(tile)) {
                    const rect = elementBounds(child);
                    expect(rect.w, `${child.type} width`).to.be.greaterThan(0);
                    if (child.type !== 'text' && child.type !== 'value') {
                        expect(rect.x + rect.w, `${child.type} right edge`).to.be.at.most(tile.w!);
                        expect(rect.y + rect.h, `${child.type} bottom edge`).to.be.at.most(tile.h!);
                    } else {
                        expect(rect.y + rect.h, `${child.type} bottom edge`).to.be.at.most(tile.h!);
                    }
                }
            });
        }
    }

    it('uses only palette colours and falls back to black without red', () => {
        for (const kind of KINDS) {
            expect(colorsOf(createTile(kind, options(296, 128)))).to.satisfy((list: string[]) =>
                list.every(color => ['white', 'black', 'red'].includes(color)),
            );
            expect(colorsOf(createTile(kind, options(296, 128, ['white', 'black'])))).to.not.include('red');
        }
        expect(colorsOf(createTile('valueTrend', options(296, 128)))).to.include('red');
    });

    it('builds the header as black bar with white title placeholder', () => {
        const header = createTile('header', options(296, 128));
        expect(header).to.include({ x: 0, y: 0, w: 296, h: headerHeight(128) });
        expect(header.elements[0]).to.include({ type: 'box', fill: 'black', w: 296 });
        expect(header.elements[1]).to.include({
            type: 'text',
            text: '{{param.title}}',
            color: 'white',
            font: 'Signika-SB.ttf',
        });
        expect(tileParams('header')).to.deep.equal([{ key: 'title', type: 'string', default: 'Title' }]);
        expect(tileParams('field1')).to.deep.equal([]);
    });

    it('places the body tiles below the header', () => {
        const field = createTile('field1', options(384, 168));
        expect(field.y).to.equal(headerHeight(168));
        expect(field.h).to.equal(168 - headerHeight(168));
    });

    it('builds fields with label and value placeholder', () => {
        const count = (kind: TileKind, type: string): number =>
            children(createTile(kind, options(296, 128))).filter(child => child.type === type).length;
        expect(count('field1', 'value')).to.equal(1);
        expect(count('field2', 'value')).to.equal(2);
        expect(count('field4', 'value')).to.equal(4);
        expect(count('field4', 'text')).to.equal(4);
        expect(count('field4', 'line')).to.equal(2);
        const value = children(createTile('field1', options(296, 128))).find(child => child.type === 'value');
        expect(value).to.deep.include({ source: { value: null }, fallback: '--', font: 'Signika-SB.ttf' });
    });

    it('uses the font passed in', () => {
        const tile = createTile('field2', { ...options(296, 128), font: 'Barlow-SemiBold.ttf' });
        const fonts = children(tile)
            .filter(child => child.type === 'text' || child.type === 'value')
            .map(child => (child as { font: string }).font);
        expect(new Set(fonts)).to.deep.equal(new Set(['Barlow-SemiBold.ttf']));
    });

    it('builds value with trend as diamond and level as bar', () => {
        const trend = children(createTile('valueTrend', options(296, 128))).find(child => child.type === 'trend');
        expect(trend).to.deep.include({ style: 'diamond', mode: 'previous', source: { state: '' } });
        const bar = children(createTile('level', options(296, 128))).find(child => child.type === 'bar');
        expect(bar).to.deep.include({ min: 0, max: 100, source: { value: null } });
    });

    it('builds the chart tile as a real chart with an empty series to fill in', () => {
        const tile = createTile('chart', options(296, 128));
        expect(isDisabledTile(tile)).to.equal(false);
        const chart = children(tile).find(child => child.type === 'chart');
        expect(chart).to.deep.include({
            hours: 24,
            aggregate: 'average',
            series: [{ source: { state: '' }, color: 'red', width: 1, style: 'line' }],
            grid: { lines: 3, color: 'black' },
        });
        expect(chart).to.have.nested.property('labels.font', 'Signika-SB.ttf');
        const narrow = children(createTile('chart', options(296, 128, ['white', 'black']))).find(
            child => child.type === 'chart',
        );
        expect(narrow).to.have.nested.property('series[0].color', 'black');
        expect(children(tile).some(child => child.type === 'text' && child.text === 'Label')).to.equal(true);
    });
});

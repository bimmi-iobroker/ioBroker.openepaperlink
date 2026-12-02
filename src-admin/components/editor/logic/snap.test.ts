import { expect } from 'chai';
import { describe, it } from 'mocha';
import { SNAP_THRESHOLD, snapMove, snapResize, type SnapOptions } from './snap';

const label = { w: 296, h: 128 };

const options = (extra: Partial<SnapOptions> = {}): SnapOptions => ({
    grid: 4,
    labelSize: label,
    others: [],
    ...extra,
});

describe('editor snapping', () => {
    it('snaps the left/top edge to the grid when no edge is near', () => {
        const result = snapMove({ x: 40, y: 40, w: 10, h: 10 }, 13, 6, options());
        expect(result).to.deep.equal({ dx: 12, dy: 8, guides: [] });
    });

    it('leaves the distance alone without grid and targets', () => {
        const result = snapMove({ x: 40, y: 40, w: 10, h: 10 }, 13, 6, options({ grid: 0 }));
        expect(result).to.deep.equal({ dx: 13, dy: 6, guides: [] });
    });

    it('snaps to label edges and centre with guides', () => {
        const right = snapMove({ x: 200, y: 50, w: 20, h: 10 }, 73, 0, options({ grid: 0 }));
        expect(right.dx).to.equal(76);
        expect(right.guides).to.deep.include({ axis: 'x', pos: 296 });
        const centre = snapMove({ x: 0, y: 10, w: 20, h: 10 }, 0, 47, options({ grid: 0 }));
        expect(centre.dy).to.equal(49);
        expect(centre.guides).to.deep.equal([
            { axis: 'x', pos: 0 },
            { axis: 'y', pos: 64 },
        ]);
    });

    it('snaps to edges and centres of other elements within 4 px', () => {
        const others = [{ x: 100, y: 100, w: 60, h: 20 }];
        const near = snapMove({ x: 10, y: 10, w: 20, h: 20 }, 93, 0, options({ others, grid: 0 }));
        expect(near.dx).to.equal(90);
        expect(near.guides).to.deep.include({ axis: 'x', pos: 100 });
        const far = snapMove({ x: 10, y: 10, w: 20, h: 20 }, 55, 0, options({ others, grid: 0 }));
        expect(far.dx).to.equal(55);
        expect(SNAP_THRESHOLD).to.equal(4);
    });

    it('prefers the nearest target over the grid', () => {
        const others = [{ x: 61, y: 0, w: 10, h: 10 }];
        const result = snapMove({ x: 0, y: 30, w: 10, h: 10 }, 59, 0, options({ others }));
        expect(result.dx).to.equal(61);
    });

    it('snaps only the dragged edges when resizing', () => {
        const rect = { x: 10, y: 10, w: 20, h: 20 };
        const east = snapResize(rect, 'e', 264, 0, options({ grid: 0 }));
        expect(east.dx).to.equal(266);
        expect(east.dy).to.equal(0);
        expect(east.guides).to.deep.equal([{ axis: 'x', pos: 296 }]);
        const north = snapResize({ ...rect, y: 40 }, 'n', 0, -7, options());
        expect(north.dy).to.equal(-8);
        const corner = snapResize(rect, 'sw', -8, 3, options({ grid: 0 }));
        expect(corner).to.deep.equal({ dx: -10, dy: 3, guides: [{ axis: 'x', pos: 0 }] });
    });

    it('snaps the centre of an odd width to floor(width/2) of the label with grid 4', () => {
        const wide = { w: 384, h: 168 };
        const result = snapMove({ x: 170, y: 40, w: 41, h: 10 }, 3, 0, options({ labelSize: wide }));
        expect(result.dx).to.equal(2);
        expect(result.guides).to.deep.include({ axis: 'x', pos: 192 });
        expect(170 + result.dx + Math.floor(41 / 2)).to.equal(192);
    });

    it('takes an element of 1 px (empty text) only by its position, so it does not pull next to the centre', () => {
        const wide = { w: 384, h: 168 };
        const empty = { x: 192, y: 60, w: 1, h: 20 };
        const result = snapMove({ x: 123, y: 16, w: 139, h: 21 }, 3, 0, options({ labelSize: wide, others: [empty] }));
        expect(123 + result.dx + Math.floor(139 / 2)).to.equal(192);
    });
});

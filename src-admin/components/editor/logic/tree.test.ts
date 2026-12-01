import { expect } from 'chai';
import { describe, it } from 'mocha';
import type { LayoutElement } from '../../../../packages/render/src/model';
import {
    assignIds,
    collectIds,
    ensureIds,
    findElement,
    isLocked,
    parentOffset,
    removeElements,
    uniqueId,
    updateElements,
} from './tree';

const box = (id: string | undefined, x = 0): LayoutElement => ({ type: 'box', id, x, y: 0, w: 10, h: 10 });

const tree: LayoutElement[] = [
    box('a'),
    {
        type: 'group',
        id: 'g',
        x: 10,
        y: 20,
        locked: true,
        elements: [box('b'), { type: 'group', id: 'h', x: 1, y: 2, elements: [box('c')] }],
    },
];

describe('editor tree', () => {
    it('finds nested elements, their offset and lock state', () => {
        expect(findElement(tree, 'c')?.id).to.equal('c');
        expect(findElement(tree, 'x')).to.equal(undefined);
        expect(parentOffset(tree, 'c')).to.deep.equal({ x: 11, y: 22 });
        expect(parentOffset(tree, 'a')).to.deep.equal({ x: 0, y: 0 });
        expect(isLocked(tree, 'c')).to.equal(true);
        expect(isLocked(tree, 'a')).to.equal(false);
        expect([...collectIds(tree)].sort()).to.deep.equal(['a', 'b', 'c', 'g', 'h']);
    });

    it('keeps identity of untouched branches', () => {
        const same = updateElements(tree, new Set(['x']), element => ({ ...element }));
        expect(same).to.equal(tree);
        const changed = updateElements(tree, new Set(['c']), element => ({ ...element, name: 'C' }));
        expect(changed).to.not.equal(tree);
        expect(changed[0]).to.equal(tree[0]);
        expect(findElement(changed, 'c')?.name).to.equal('C');
    });

    it('removes nested elements', () => {
        const result = removeElements(tree, new Set(['b', 'a']));
        expect([...collectIds(result)].sort()).to.deep.equal(['c', 'g', 'h']);
        expect(removeElements(tree, new Set(['zz']))).to.equal(tree);
    });

    it('creates unique ids and assigns them to copies', () => {
        const used = new Set(['box_1']);
        expect(uniqueId('box', used)).to.equal('box_2');
        expect(used.has('box_2')).to.equal(true);
        const copy = assignIds(tree[1], new Set(collectIds(tree)), true);
        const ids = [...collectIds([copy])];
        expect(ids).to.have.length(4);
        expect(ids.some(id => collectIds(tree).has(id))).to.equal(false);
    });

    it('fixes missing and duplicate ids on load, the first owner keeps its id', () => {
        const fixed = ensureIds([box(undefined), box('box_1'), box('box_1')]);
        expect(fixed.map(element => element.id)).to.deep.equal(['box_2', 'box_1', 'box_3']);
        const fine = [box('a'), box('b')];
        expect(ensureIds(fine)).to.equal(fine);
    });
});

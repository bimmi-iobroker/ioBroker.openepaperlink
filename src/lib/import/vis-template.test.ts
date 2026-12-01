import { expect } from 'chai';
import type { Layout } from '../../../packages/render/src/model';
import { groupViews, mergeToTemplate, sameStructure } from './vis-template';

function bed(id: string, title: string, state: string, dx = 0, extra: Partial<Record<string, unknown>> = {}): Layout {
    return {
        schema: 1,
        id,
        name: title,
        size: { w: 296, h: 128 },
        elements: [
            { id: `${id}_a`, type: 'box', x: 0, y: 0, w: 296, h: 28, fill: 'black' },
            {
                id: `${id}_b`,
                type: 'text',
                x: 148,
                y: 4,
                text: title,
                font: 'F.ttf',
                size: 24,
                color: 'white',
                align: 'center',
            },
            {
                id: `${id}_c`,
                type: 'value',
                x: 15 + dx,
                y: 66,
                font: 'F.ttf',
                size: 18,
                source: { state },
                visibleIf: { source: { state: `${state}.on` }, op: '==', value: true },
                ...extra,
            },
            { id: `${id}_d`, type: 'image', x: 201, y: 35 - dx, w: 98, h: 98, adapter: 'a.0', path: `img/${id}.png` },
        ],
    };
}

describe('VIS templates (3.13)', () => {
    it('groups views of the same structure within the position tolerance', () => {
        const a = bed('vis-a', 'BEANS', 'x.0.beans');
        const b = bed('vis-b', 'PEAS', 'x.0.peas', 7);
        const c = bed('vis-c', 'CORN', 'x.0.corn', 9);
        expect(sameStructure(a, b)).to.equal(true);
        expect(sameStructure(a, c)).to.equal(false);
        expect(groupViews([a, c, b]).map(group => group.map(layout => layout.id))).to.deep.equal([['vis-a', 'vis-b']]);
    });

    it('keeps views apart when values without parameters differ', () => {
        const a = bed('vis-a', 'A', 'x.0.a');
        expect(sameStructure(a, bed('vis-b', 'B', 'x.0.b', 0, { size: 20 }))).to.equal(false);
        const other = bed('vis-c', 'C', 'x.0.c');
        (other.elements[2] as { visibleIf: { value: unknown } }).visibleIf.value = false;
        expect(sameStructure(a, other)).to.equal(false);
        expect(sameStructure(a, { ...bed('vis-d', 'D', 'x.0.d'), size: { w: 384, h: 168 } })).to.equal(false);
    });

    it('turns differing texts, states and paths into typed parameters with one set per view', () => {
        const a = bed('vis-a', 'BEANS', 'x.0.beans');
        const b = bed('vis-b', 'PEAS', 'x.0.peas', 3);
        const { layout, paramSets, notes } = mergeToTemplate([a, b], { id: 'vis-beds', name: 'Beds' });
        expect(layout.id).to.equal('vis-beds');
        expect(layout.elements.map(element => element.id)).to.deep.equal(['vis-a_a', 'vis-a_b', 'vis-a_c', 'vis-a_d']);
        expect(layout.params).to.deep.equal([
            { key: 'vis-a_b_text'.replace(/-/g, '_'), type: 'string' },
            { key: 'vis_a_c_state', type: 'state' },
            { key: 'vis_a_c_state_2', type: 'state' },
            { key: 'vis_a_d_path', type: 'string' },
        ]);
        expect((layout.elements[1] as { text: string }).text).to.equal('{{param.vis_a_b_text}}');
        expect(paramSets['vis-a']).to.deep.equal({
            vis_a_b_text: 'BEANS',
            vis_a_c_state: 'x.0.beans',
            vis_a_c_state_2: 'x.0.beans.on',
            vis_a_d_path: 'img/vis-a.png',
        });
        expect(paramSets['vis-b'].vis_a_c_state).to.equal('x.0.peas');
        expect((layout.elements[2] as { x: number }).x).to.equal(15);
        expect(notes[0]).to.match(/positions differ/);
    });

    it('refuses groups of different structure', () => {
        expect(() =>
            mergeToTemplate([bed('vis-a', 'A', 'x.0.a'), bed('vis-c', 'C', 'x.0.c', 20)], { id: 't', name: 't' }),
        ).to.throw(/same structure/);
    });
});

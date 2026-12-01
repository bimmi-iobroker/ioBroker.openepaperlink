import { expect } from 'chai';
import { radioPathChanged, suggestedDrawingAp, wantedForSave } from './drawing-ap';

describe('drawing AP suggestion', () => {
    it('suggests the linked AP only when another AP draws', () => {
        expect(suggestedDrawingAp({ linkAp: 'ap2', drawingAp: 'ap1', knownAt: ['ap1', 'ap2'] })).to.equal('ap2');
        expect(suggestedDrawingAp({ linkAp: 'ap1', drawingAp: 'ap1', knownAt: ['ap1', 'ap2'] })).to.equal(null);
        expect(suggestedDrawingAp({ linkAp: 'ap2', drawingAp: null, knownAt: ['ap1', 'ap2'] })).to.equal(null);
        expect(suggestedDrawingAp({ linkAp: null, drawingAp: 'ap1', knownAt: ['ap1'] })).to.equal(null);
        expect(suggestedDrawingAp({ linkAp: 'ap9', drawingAp: 'ap1', knownAt: ['ap1'] })).to.equal(null);
    });

    it('stores a wish only after the switch was chosen', () => {
        expect(wantedForSave(true, 'ap2')).to.equal('ap2');
        expect(wantedForSave(false, 'ap2')).to.equal('');
        expect(wantedForSave(true, null)).to.equal('');
    });

    it('reports a changed radio path only for layout contents', () => {
        expect(radioPathChanged({ source: 'layout', linkAp: 'ap2', drawingAp: 'ap1' })).to.equal(true);
        expect(radioPathChanged({ source: 'ap', linkAp: 'ap2', drawingAp: 'ap1' })).to.equal(false);
        expect(radioPathChanged({ source: 'layout', linkAp: 'ap1', drawingAp: 'ap1' })).to.equal(false);
        expect(radioPathChanged({ source: 'layout', linkAp: null, drawingAp: 'ap1' })).to.equal(false);
    });
});

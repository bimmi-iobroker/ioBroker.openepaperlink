import { expect } from 'chai';
import { sendsTodayText } from './tag-card';

describe('tag card', () => {
    it('shows the sends of today with the limit', () => {
        expect(sendsTodayText(3, 48, 48)).to.equal('3 / 48');
        expect(sendsTodayText(3, 0, 0)).to.equal('3');
    });

    it('divides by the own daily limit of the tag, not by the instance value (D30)', () => {
        expect(sendsTodayText(3, 10, 48)).to.equal('3 / 10');
    });
});

import { expect } from 'chai';
import { tagSilenceText, timeText } from './health-texts';

const SEC = Date.UTC(2026, 11, 4, 14, 39, 19) / 1000;

describe('health texts', () => {
    it('writes times and the text of a silent tag', () => {
        expect(timeText(SEC * 1000)).to.equal('2026-12-04 14:39:19 UTC');
        expect(
            tagSilenceText({ mac: '0000021EAABBCCDD', apKey: 'ap1', lastCheckin: SEC, expected: SEC + 300 }, ''),
        ).to.equal(
            'Tag 0000021EAABBCCDD: no check-in since 2026-12-04 14:39:19 UTC, expected at 2026-12-04 14:44:19 UTC',
        );
    });
});

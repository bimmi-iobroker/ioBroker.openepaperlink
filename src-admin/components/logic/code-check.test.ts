import { expect } from 'chai';
import { CODE_CHECK_MESSAGES, codeNotices } from './code-check';

describe('notices about the QR codes of a tag', () => {
    it('names every reason once', () => {
        const codes = [{ id: 'a' }, { id: 'b', reason: 'password missing' }, { id: 'c', reason: 'password missing' }];
        const notices = codeNotices(codes);
        expect(notices.map(notice => notice.good)).to.deep.equal([true, false]);
        expect(notices[1].text).to.contain('password is missing');
        expect(codeNotices([])).to.deep.equal([]);
    });

    it('knows a text for every reason of the renderer', () => {
        const reasons = ['name missing', 'password missing', 'text missing', 'security not supported', 'too small'];
        for (const reason of [...reasons, 'hard to read']) {
            expect(CODE_CHECK_MESSAGES, reason).to.include(codeNotices([{ id: 'a', reason }])[0].text);
        }
    });
});

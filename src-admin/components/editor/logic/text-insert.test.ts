import { expect } from 'chai';
import { insertAtCaret, statePlaceholder } from './text-insert';

describe('editor text insert', () => {
    it('builds the state placeholder the renderer fills in', () => {
        expect(statePlaceholder(' demo.0.level ')).to.equal('{{state:demo.0.level}}');
    });

    it('inserts at the caret, replaces a selection and falls back to the end', () => {
        expect(insertAtCaret('Level  m', '{{state:a.0.b}}', 6, 6)).to.deep.equal({
            text: 'Level {{state:a.0.b}} m',
            caret: 21,
        });
        expect(insertAtCaret('Level XX', 'Y', 6, 8)).to.deep.equal({ text: 'Level Y', caret: 7 });
        expect(insertAtCaret('Level', '!', undefined, undefined)).to.deep.equal({ text: 'Level!', caret: 6 });
        expect(insertAtCaret('', 'A', 5, 9)).to.deep.equal({ text: 'A', caret: 1 });
    });
});

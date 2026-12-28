import { expect } from 'chai';
import { NOT_VALID_JSON, parseJsonQuiet } from './quiet-json';

describe('parseJsonQuiet', () => {
    it('reads JSON', () => {
        expect(parseJsonQuiet('{"a":[1]}')).to.deep.equal({ a: [1] });
    });

    it('never repeats the text in the error', () => {
        for (const text of ['{"password": Canary-4711}', 'Canary-4711', '{"password":"Canary-4711"', '']) {
            expect(() => parseJsonQuiet(text)).to.throw(Error, new RegExp(`^${NOT_VALID_JSON}$`));
        }
    });
});

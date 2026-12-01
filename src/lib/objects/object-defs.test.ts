import { expect } from 'chai';
import { tagStateDefs } from './object-defs';

describe('object definitions of a tag', () => {
    it('has the writable JSON state content.trigger with the default "command"', () => {
        const def = tagStateDefs(['ap1'], {}).find(entry => entry.id === 'content.trigger');
        expect(def).to.include({ type: 'string', role: 'json', write: true, def: '{"mode":"command"}' });
        expect(def?.name.de).to.be.a('string');
    });
});

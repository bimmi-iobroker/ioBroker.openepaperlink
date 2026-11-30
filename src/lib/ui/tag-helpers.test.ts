import { expect } from 'chai';
import { filterContentCards, rotationsFor, tagCommandsFor } from './tag-helpers';

describe('tag helpers for the UI', () => {
    it('offers 90 and 270 degrees only for square displays', () => {
        expect(rotationsFor(296, 128)).to.deep.equal([0, 2]);
        expect(rotationsFor(152, 152)).to.deep.equal([0, 1, 2, 3]);
    });

    it('offers reboot and scan only for locally connected tags and LED only with an LED', () => {
        const remote = tagCommandsFor({ linked: false, hasLed: false });
        expect(remote.commands).not.to.include.members(['reboot']);
        expect(remote.commands).not.to.include('scan');
        expect(remote.commands).not.to.include('ledflash');
        expect(remote.commands).to.include.members(['refresh', 'clear', 'deepsleep', 'reset', 'del']);
        const local = tagCommandsFor({ linked: true, hasLed: true });
        expect(local.commands).to.include.members(['reboot', 'scan', 'ledflash', 'ledflash_long', 'ledflash_stop']);
        expect(local.confirm).to.deep.equal(['reset', 'del']);
        expect(local.commands).not.to.include('purge');
    });

    it('filters content cards like the AP web interface', () => {
        const cards = [
            { id: 0, name: '', param: [] },
            { id: 1, name: 'Date', param: [] },
            { id: 5, name: 'Led', param: [], capabilities: 0x01 },
            { id: 19, name: 'Json', param: [] },
            { id: 26, name: 'Big', param: [], properties: ['savespace'] },
        ];
        expect(filterContentCards(cards, [1, 5, 19, 26], 0x04, false).map(c => c.id)).to.deep.equal([1, 19, 26]);
        expect(filterContentCards(cards, [1, 5, 19, 26], 0x05, true).map(c => c.id)).to.deep.equal([1, 5, 19]);
        expect(filterContentCards(cards, undefined, 0, false).map(c => c.id)).to.deep.equal([0, 1, 19, 26]);
    });
});

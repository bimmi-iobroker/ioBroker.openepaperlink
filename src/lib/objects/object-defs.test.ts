import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { apStateDefs, BUTTON_STATES, buttonStateDefs, CHANNEL_NAMES, tagStateDefs } from './object-defs';

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];

describe('object definitions of a tag', () => {
    it('has the writable JSON state content.trigger with the default "command"', () => {
        const def = tagStateDefs(['ap1'], {}).find(entry => entry.id === 'content.trigger');
        expect(def).to.include({ type: 'string', role: 'json', write: true, def: '{"mode":"command"}' });
        expect(def?.name.de).to.be.a('string');
    });
});

describe('object names', () => {
    const names = [
        ...apStateDefs().map(def => [`aps.${def.id}`, def.name] as const),
        ...tagStateDefs(['ap1', 'ap2'], { 0: 'image' }).map(def => [`tags.${def.id}`, def.name] as const),
        ...buttonStateDefs().map(def => [`tags.${def.id}`, def.name] as const),
        ...Object.entries(CHANNEL_NAMES).map(([id, name]) => [`channel ${id}`, name] as const),
    ];

    it('are translated into all eleven languages', () => {
        const missing = names
            .filter(([, name]) => LANGUAGES.some(lang => !(name as Record<string, string | undefined>)[lang]))
            .map(([id]) => id);
        expect(missing).to.deep.equal([]);
    });

    it('use 价签 for a tag in Chinese, not 标签 (R2)', () => {
        const ioPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../io-package.json'), 'utf8'));
        const chinese = [
            ...names.map(([, name]) => (name as Record<string, string>)['zh-cn']),
            ...(ioPackage.instanceObjects as { common: { name: Record<string, string> } }[]).map(
                obj => obj.common.name['zh-cn'],
            ),
        ];
        expect(chinese.filter(text => text.includes('标签'))).to.deep.equal([]);
    });

    it('of the instance objects are translated into all eleven languages', () => {
        const ioPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../io-package.json'), 'utf8'));
        const missing = (ioPackage.instanceObjects as { _id: string; common: { name: unknown } }[])
            .filter(
                obj =>
                    typeof obj.common.name !== 'object' ||
                    LANGUAGES.some(lang => !(obj.common.name as Record<string, string>)[lang]),
            )
            .map(obj => obj._id);
        expect(missing).to.deep.equal([]);
    });
});

describe('events of a tag with a button', () => {
    it('only "acknowledged" and the actions are writable, and the states every such tag gets are defined', () => {
        const defs = buttonStateDefs();
        expect(defs.filter(def => def.write).map(def => def.id)).to.deep.equal([
            'events.acknowledged',
            'settings.buttons',
        ]);
        const ids = defs.map(def => def.id);
        expect(ids).to.include.members(BUTTON_STATES);
        expect(ids.filter(id => !BUTTON_STATES.includes(id))).to.have.length(9);
    });
});

describe('roles of the AP settings', () => {
    it('match the write flag (read-only settings are no switch or level)', () => {
        const wrong = apStateDefs()
            .filter(def => def.id.startsWith('settings.'))
            .filter(def => (def.role === 'switch' || def.role === 'level') !== (def.write === true))
            .filter(
                def =>
                    def.role === 'switch' || def.role === 'level' || def.role === 'indicator' || def.role === 'value',
            )
            .map(def => def.id);
        expect(wrong).to.deep.equal([]);
    });
});

describe('meaning of tag states (UA-30)', () => {
    const defs = tagStateDefs(['ap1'], {});
    const byId = (id: string): (typeof defs)[number] | undefined => defs.find(def => def.id === id);

    it('names the wake-up reasons', () => {
        const states = byId('status.wakeupReason')?.states ?? {};
        expect(states[0]).to.equal('timer');
        expect(states[254]).to.equal('watchdog restart');
        expect(Object.keys(states)).to.have.length(18);
    });

    it('tells the reported drawing AP from the setting', () => {
        expect(byId('status.drawingAp')?.name.en).to.not.equal(byId('settings.drawingAp')?.name.en);
        expect(byId('status.drawingAp')?.name.de).to.not.equal(byId('settings.drawingAp')?.name.de);
    });
});

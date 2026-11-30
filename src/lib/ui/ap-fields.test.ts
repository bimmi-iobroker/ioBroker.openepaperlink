import { expect } from 'chai';
import { AP_UI_FIELDS, planApWrite, schemaFor } from './ap-fields';

const CURRENT = {
    alias: 'Access point 1',
    channel: 11,
    subghzchannel: 0,
    ble: 0,
    led: 15,
    tft: 20,
    language: 2,
    maxsleep: 10,
    stopsleep: 0,
    preview: 1,
    nightlyreboot: 1,
    lock: 0,
    wifipower: 34,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
    sleeptime1: 0,
    sleeptime2: 0,
    discovery: 1,
    showtimestamp: 0,
    repo: 'OpenEPaperLink/OpenEPaperLink',
    env: 'ESP32_S3_16_8_YELLOW_AP',
};
const ALL = Object.fromEntries(AP_UI_FIELDS.map(f => [f.key, CURRENT[f.key as keyof typeof CURRENT]]));

describe('AP settings of the UI', () => {
    it('lists the fields of the AP configuration tab without repo and env', () => {
        const keys = AP_UI_FIELDS.map(f => f.key);
        expect(keys).to.include.members(['alias', 'channel', 'wifipower', 'timezone', 'sleeptime1', 'sleeptime2']);
        expect(keys).not.to.include('repo');
        expect(keys).not.to.include('env');
        expect(keys).to.have.length(18);
    });

    it('drops fields the AP hardware does not have', () => {
        const keys = schemaFor({ hasBLE: '0', hasSubGhz: '0', C6: '1' }).map(f => f.key);
        expect(keys).not.to.include('ble');
        expect(keys).not.to.include('subghzchannel');
        expect(schemaFor({ C6: '1' }).find(f => f.key === 'channel')?.options).not.to.include(27);
        expect(schemaFor({ C6: '0', hasBLE: '1' }).find(f => f.key === 'channel')?.options).to.include(27);
    });

    it('sends nothing when nothing changed', () => {
        const plan = planApWrite(ALL, CURRENT, AP_UI_FIELDS, []);
        expect(plan.send).to.deep.equal({});
        expect(plan.invalid).to.deep.equal({});
        expect(plan.needConfirm).to.deep.equal([]);
    });

    it('sends only changed keys and never an unchanged channel', () => {
        const plan = planApWrite({ ...ALL, maxsleep: 30, alias: 'New' }, CURRENT, AP_UI_FIELDS, []);
        expect(plan.send).to.deep.equal({ maxsleep: 30, alias: 'New' });
        expect(plan.send).not.to.have.property('channel');
    });

    it('accepts numbers as strings like the form sends them', () => {
        const plan = planApWrite({ ...ALL, led: '127', stopsleep: '0' }, CURRENT, AP_UI_FIELDS, []);
        expect(plan.send).to.deep.equal({ led: 127 });
    });

    it('always sends both sleep times together', () => {
        expect(planApWrite({ ...ALL, sleeptime1: 22 }, CURRENT, AP_UI_FIELDS, []).send).to.deep.equal({
            sleeptime1: 22,
            sleeptime2: 0,
        });
        expect(planApWrite({ sleeptime2: 6 }, CURRENT, AP_UI_FIELDS, []).send).to.deep.equal({
            sleeptime1: 0,
            sleeptime2: 6,
        });
    });

    it('asks for confirmation before radio and discovery fields change', () => {
        for (const [key, value] of [
            ['channel', 15],
            ['channel', 0],
            ['subghzchannel', 101],
            ['ble', 1],
            ['wifipower', 78],
            ['discovery', 0],
        ] as const) {
            const plan = planApWrite({ ...ALL, [key]: value }, CURRENT, AP_UI_FIELDS, []);
            expect(plan.needConfirm, key).to.deep.equal([key]);
            const confirmed = planApWrite({ ...ALL, [key]: value }, CURRENT, AP_UI_FIELDS, [key]);
            expect(confirmed.needConfirm, key).to.deep.equal([]);
            expect(confirmed.send, key).to.deep.equal({ [key]: value });
        }
    });

    it('rejects values outside the AP choices', () => {
        const plan = planApWrite(
            { ...ALL, channel: 12, language: 12, maxsleep: -1, alias: 'x'.repeat(32), sleeptime1: 24, lock: 'a' },
            CURRENT,
            AP_UI_FIELDS,
            ['channel'],
        );
        expect(Object.keys(plan.invalid).sort()).to.deep.equal(
            ['alias', 'channel', 'language', 'lock', 'maxsleep', 'sleeptime1'].sort(),
        );
    });

    it('rejects keys that the dialog does not write', () => {
        const plan = planApWrite({ repo: 'other/repo', env: 'x' }, CURRENT, AP_UI_FIELDS, []);
        expect(Object.keys(plan.invalid).sort()).to.deep.equal(['env', 'repo']);
        expect(plan.send).to.deep.equal({});
    });

    it('accepts a free time zone text up to 63 characters', () => {
        expect(planApWrite({ timezone: 'EST5EDT' }, CURRENT, AP_UI_FIELDS, []).send).to.deep.equal({
            timezone: 'EST5EDT',
        });
        expect(planApWrite({ timezone: 'x'.repeat(64) }, CURRENT, AP_UI_FIELDS, []).invalid).to.have.property(
            'timezone',
        );
        expect(planApWrite({ timezone: ' ' }, CURRENT, AP_UI_FIELDS, []).invalid).to.have.property('timezone');
    });
});

import { expect } from 'chai';
import {
    AP_FIELD_LABELS,
    AP_VALUE_LABELS,
    TIMEZONES,
    apFieldLabel,
    apOptions,
    apValueLabel,
    hourLabel,
    isTranslatableLabel,
    quietHoursOff,
    subGhzRegion,
    timezoneLabel,
} from './ap-labels';

describe('ap-labels', () => {
    it('labels the known fields and falls back to the key', () => {
        expect(apFieldLabel('channel')).to.equal('IEEE 802.15.4 channel');
        expect(apFieldLabel('sleeptime1')).to.equal('No updates between');
        expect(apFieldLabel('sleeptime2')).to.equal('and');
        expect(apFieldLabel('newfield')).to.equal('newfield');
    });

    it('labels values per field', () => {
        expect(apValueLabel('channel', 0)).to.equal('auto');
        expect(apValueLabel('channel', 25)).to.equal('25');
        expect(apValueLabel('subghzchannel', 104)).to.equal('868.027 MHz (Europe)');
        expect(apValueLabel('subghzchannel', 203)).to.equal('915.083 MHz (USA)');
        expect(apValueLabel('led', 127)).to.equal('50 %');
        expect(apValueLabel('tft', 64)).to.equal('25 %');
        expect(apValueLabel('language', 2)).to.equal('Deutsch');
        expect(apValueLabel('language', 5)).to.equal('Čeština');
        expect(apValueLabel('maxsleep', 0)).to.equal('40 s (shortest)');
        expect(apValueLabel('lock', 2)).to.equal('learning (only booting tags)');
        expect(apValueLabel('wifipower', 78)).to.equal('19.5 dBm');
        expect(apValueLabel('discovery', 1)).to.equal('Broadcast');
        expect(apValueLabel('preview', 1)).to.equal('yes');
    });

    it('falls back to the number for unknown values and fields', () => {
        expect(apValueLabel('channel', 13)).to.equal('13');
        expect(apValueLabel('unknown', 7)).to.equal('7');
        expect(apValueLabel('led', '31')).to.equal('25 %');
    });

    it('builds option lists in the order given by the backend', () => {
        expect(apOptions('ble', [1, 0])).to.deep.equal([
            { value: 1, label: 'on' },
            { value: 0, label: 'off' },
        ]);
    });

    it('formats hours', () => {
        expect(hourLabel(0)).to.equal('00:00');
        expect(hourLabel(7)).to.equal('07:00');
        expect(hourLabel(23)).to.equal('23:00');
    });

    it('lists the time zones with a label', () => {
        expect(TIMEZONES).to.have.length(6);
        expect(timezoneLabel('CET-1CEST-2,M3.5.0/02:00:00,M10.5.0/03:00:00')).to.equal('Central Europe');
        expect(timezoneLabel('EST5EDT')).to.equal('Eastern Time');
        expect(timezoneLabel('XYZ')).to.equal('');
    });

    it('decides which labels need a translation', () => {
        expect(isTranslatableLabel('auto')).to.equal(true);
        expect(isTranslatableLabel('19.5 dBm')).to.equal(true);
        expect(isTranslatableLabel('25')).to.equal(false);
        expect(isTranslatableLabel('50 %')).to.equal(false);
    });

    it('covers every field of the AP configuration', () => {
        expect(Object.keys(AP_FIELD_LABELS)).to.include.members([
            'alias',
            'channel',
            'subghzchannel',
            'ble',
            'led',
            'tft',
            'language',
            'maxsleep',
            'stopsleep',
            'preview',
            'nightlyreboot',
            'lock',
            'wifipower',
            'timezone',
            'sleeptime1',
            'sleeptime2',
            'discovery',
            'showtimestamp',
        ]);
        expect(Object.keys(AP_VALUE_LABELS.language)).to.have.length(12);
        expect(Object.keys(AP_VALUE_LABELS.wifipower)).to.have.length(11);
    });
});

describe('hints of the AP settings dialog (UA-25)', () => {
    it('reads the same start and end hour as quiet hours off', () => {
        expect(quietHoursOff(0, 0)).to.equal(true);
        expect(quietHoursOff(22, 22)).to.equal(true);
        expect(quietHoursOff(22, 6)).to.equal(false);
        expect(quietHoursOff(undefined, undefined)).to.equal(false);
    });

    it('knows the band of a Sub-GHz channel', () => {
        expect(subGhzRegion(0)).to.equal('off');
        expect(subGhzRegion(102)).to.equal('eu');
        expect(subGhzRegion(200)).to.equal('us');
        expect(subGhzRegion('205')).to.equal('us');
    });

    it('names the shortest sleep time by its value first', () => {
        expect(apValueLabel('maxsleep', 0)).to.equal('40 s (shortest)');
        expect(apFieldLabel('maxsleep')).to.equal('Longest sleep between check-ins');
    });
});

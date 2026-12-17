import { expect } from 'chai';
import { parseButtons } from '../../../src/lib/events/button-config';
import { parseLedRule } from '../../../src/lib/led/led-rule-config';
import type { TagActionsView } from '../../../src/lib/ui/ui-types';
import {
    buttonErrors,
    buttonToForm,
    conditionComplete,
    formsToButtons,
    formToLed,
    LED_COLORS,
    LED_MAX_COUNT,
    LED_SPEEDS,
    ledErrors,
    ledToForm,
    needsAcknowledge,
    pressLimitError,
    saveErrorText,
    suggestedState,
} from './tag-actions';

const WHEN = { source: { state: 'a.0.b' }, op: '==', value: true } as const;

function view(acknowledge?: boolean): TagActionsView {
    return {
        buttons: {
            stored: '{}',
            list: [{ button: 1, lastPress: null, action: acknowledge ? { acknowledge } : {} }],
            maxPressSendsPerDay: null,
            acknowledged: null,
            lastError: '',
        },
        led: null,
    };
}

describe('tag actions form', () => {
    it('turns stored actions into fields and back', () => {
        const actions = {
            acknowledge: true,
            set: { id: 'a.0.b', mode: 'value' as const, value: '5' },
            message: { instance: 'telegram.0', text: 'Hi', recipient: 'Me' },
        };
        const buttons = formsToButtons([buttonToForm(1, actions), buttonToForm(2, {})], '7');
        expect(buttons).to.deep.equal({ 1: actions, maxPressSendsPerDay: 7 });
        expect(parseButtons(buttons).ok).to.equal(true);
        expect(formsToButtons([buttonToForm(2, {})], '')).to.deep.equal({});
    });

    it('names what is missing', () => {
        const empty = { ...buttonToForm(1, {}), setOn: true, setMode: 'value' as const, messageOn: true };
        expect(Object.keys(buttonErrors(empty))).to.deep.equal(['setId', 'setValue', 'instance', 'text']);
        expect(buttonErrors(buttonToForm(1, {}))).to.deep.equal({});
        expect(['', '0', '500'].map(pressLimitError)).to.deep.equal(['', '', '']);
        for (const wrong of ['501', '-1', '1.5', 'x']) {
            expect(pressLimitError(wrong), wrong).to.not.equal('');
        }
    });

    it('turns the LED rule into fields and back', () => {
        const rule = {
            when: WHEN,
            color: ['#ff0000', '#0000ff'],
            count: 3,
            speed: 800,
            pause: 4000,
            maxMinutesPerDay: 60,
            quiet: false,
        };
        expect(formToLed(ledToForm(rule))).to.deep.equal(rule);
        expect(formToLed(ledToForm({}))).to.deep.equal({});
    });

    it('offers only values the adapter accepts', () => {
        for (const { value: color } of LED_COLORS) {
            for (const { value: speed } of LED_SPEEDS) {
                const form = { ...ledToForm({ when: WHEN }), color, speed, count: LED_MAX_COUNT };
                expect(parseLedRule(formToLed(form)).ok, `${color} ${speed}`).to.equal(true);
            }
        }
    });

    it('checks condition and minutes only while the rule is on', () => {
        const form = { ...ledToForm({}), maxMinutes: '5' };
        expect(ledErrors(form)).to.deep.equal({});
        expect(Object.keys(ledErrors({ ...form, ruleOn: true }))).to.deep.equal(['when', 'maxMinutes']);
        expect(ledErrors({ ...form, ruleOn: true, when: WHEN, maxMinutes: '10' })).to.deep.equal({});
        expect(conditionComplete({ any: [WHEN, { all: [WHEN] }] })).to.equal(true);
        expect(conditionComplete({ any: [] })).to.equal(false);
        expect(conditionComplete({ source: { value: 1 }, op: '==', value: 1 })).to.equal(false);
    });

    it('suggests the acknowledgement only for a tag with a button', () => {
        const base = 'openepaperlink.0.tags.X';
        expect(suggestedState('events.acknowledged', base, view())).to.equal(`${base}.events.acknowledged`);
        expect(suggestedState('events.acknowledged', base, { buttons: null, led: null })).to.equal('');
        expect(suggestedState(undefined, base, view())).to.equal('');
        expect(needsAcknowledge(['events.acknowledged'], view())).to.equal(true);
        expect(needsAcknowledge(['events.acknowledged'], view(true))).to.equal(false);
        expect(needsAcknowledge([undefined], view())).to.equal(false);
    });

    it('names a change made elsewhere in the language of the admin, other reasons as given', () => {
        const t = (text: string): string => `t(${text})`;
        expect(saveErrorText({ code: 'conflict', error: 'x' }, t)).to.match(/^t\(The settings were changed elsewhere/);
        expect(saveErrorText({ code: 'invalid', error: 'x' }, t)).to.equal('x');
        expect(saveErrorText({}, t)).to.equal('t(Unknown error)');
    });
});

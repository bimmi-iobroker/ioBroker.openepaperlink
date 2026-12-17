import { expect } from 'chai';
import { parseButtons, type ButtonMessage, type ButtonsConfig } from '../events/button-config';
import { parseLedRule, type LedRuleConfig } from '../led/led-rule-config';
import { sendTestMessage, setTagActions, tagActionsView, type TagActionsHost } from './tag-actions-api';

const MAC = '0000021EAABBCCDD';
const WHEN = { source: { state: '0_userdata.0.alarm' }, op: '==', value: true };

interface Setup {
    host: TagActionsHost;
    states: Map<string, ioBroker.StateValue>;
    calls: string[];
    sent: { message: ButtonMessage; button: number }[];
}

function setup(): Setup {
    const states = new Map<string, ioBroker.StateValue>();
    const calls: string[] = [];
    const sent: Setup['sent'] = [];
    let buttons: ButtonsConfig | undefined;
    let rule: LedRuleConfig | undefined;
    return {
        states,
        calls,
        sent,
        host: {
            namespace: 'openepaperlink.0',
            getStateAsync: id =>
                Promise.resolve(
                    states.has(id) ? ({ val: states.get(id) ?? null, ts: 1, lc: 1 } as ioBroker.State) : undefined,
                ),
            setButtons: (_mac, value) => {
                calls.push('buttons');
                const parsed = parseButtons(value);
                buttons = parsed.ok ? parsed.config : buttons;
                const missing = JSON.stringify(value).includes('missing');
                return Promise.resolve(missing ? { ok: false, error: 'does not exist' } : { ok: true });
            },
            setLedRule: (_mac, value) => {
                calls.push('led');
                const parsed = parseLedRule(value);
                rule = parsed.ok ? parsed.rule : rule;
                return Promise.resolve({ ok: true });
            },
            buttonsOf: () => buttons,
            ledRuleOf: () => rule,
            notifyInstances: () => Promise.resolve([]),
            sendButtonMessage: (_mac, message, button) => {
                sent.push({ message, button });
                return Promise.resolve({ ok: true, confirmed: true });
            },
        },
    };
}

describe('UI API: buttons and LED of a tag', () => {
    it('shows nothing for a tag without a button and LED', async () => {
        const { host } = setup();
        const view = await tagActionsView(host, MAC, { hasLed: false, hwType: 0x33, version: 45 });
        expect(view).to.deep.equal({ buttons: null, led: null });
    });

    it('shows two buttons, more only after a press or with an action', async () => {
        const { host, states } = setup();
        states.set(`tags.${MAC}.info.hasButton`, true);
        const shown = async (): Promise<number[]> =>
            (await tagActionsView(host, MAC, { hasLed: false, hwType: 0x33, version: 45 })).buttons!.list.map(
                entry => entry.button,
            );
        expect(await shown()).to.deep.equal([1, 2]);
        states.set(`tags.${MAC}.events.button4`, 1700000000000);
        expect(await shown()).to.deep.equal([1, 2, 4]);
        await setTagActions(host, MAC, { buttons: { 3: { acknowledge: true }, maxPressSendsPerDay: 5 } });
        expect(await shown()).to.deep.equal([1, 2, 3, 4]);
        const view = await tagActionsView(host, MAC, { hasLed: false, hwType: 0x33, version: 45 });
        expect(view.buttons).to.deep.include({ maxPressSendsPerDay: 5, acknowledged: null, lastError: '' });
        expect(view.buttons!.list[3]).to.deep.equal({ button: 4, lastPress: 1700000000000, action: {} });
    });

    it('shows the LED rule and the firmware it needs', async () => {
        const { host, states } = setup();
        await setTagActions(host, MAC, { led: { when: WHEN, count: 3 } });
        states.set(`tags.${MAC}.status.ledActive`, true);
        states.set(`tags.${MAC}.status.ledMinutesToday`, 12);
        const led = async (hwType: number, version: number): Promise<unknown> =>
            (await tagActionsView(host, MAC, { hasLed: true, hwType, version })).led;
        expect(await led(0x33, 45)).to.deep.include({ active: true, minutesToday: 12, playsOn: true });
        expect(await led(0x33, 45)).to.have.nested.property('rule.count', 3);
        expect(await led(0x33, 43)).to.deep.include({ playsOn: false, needsVersion: 44 });
        expect(await led(0x2c, 43)).to.deep.include({ playsOn: false, needsVersion: null });
    });

    it('checks both parts before it stores one', async () => {
        const { host, calls } = setup();
        expect(await setTagActions(host, MAC, {})).to.include({ ok: false, code: 'invalid' });
        expect(await setTagActions(host, MAC, { buttons: {}, led: { when: WHEN, count: 99 } })).to.include({
            ok: false,
        });
        expect(await setTagActions(host, MAC, { buttons: { 99: {} }, led: {} })).to.include({ ok: false });
        expect(calls).to.deep.equal([]);
        expect(await setTagActions(host, MAC, { buttons: {}, led: {} })).to.deep.equal({ ok: true });
        expect(calls).to.deep.equal(['buttons', 'led']);
        const missing = { 1: { set: { id: 'a.0.missing', mode: 'toggle' } } };
        expect(await setTagActions(host, MAC, { buttons: missing, led: {} })).to.include({ error: 'does not exist' });
        expect(calls).to.deep.equal(['buttons', 'led', 'buttons']);
    });

    it('stores nothing over settings that were changed in the meantime', async () => {
        const { host, states, calls } = setup();
        states.set(`tags.${MAC}.info.hasButton`, true);
        const stored = async (): Promise<[string, string]> => {
            const view = await tagActionsView(host, MAC, { hasLed: true, hwType: 0x2e, version: 45 });
            return [view.buttons!.stored, view.led!.stored];
        };
        const [buttonsBefore, ledBefore] = await stored();
        const buttons = { 2: { acknowledge: true } };
        expect(await setTagActions(host, MAC, { buttons, buttonsBefore })).to.include({ ok: true });
        const late = await setTagActions(host, MAC, { buttons: {}, buttonsBefore });
        expect(late).to.include({ ok: false, code: 'conflict' });
        expect(await setTagActions(host, MAC, { led: { when: WHEN }, ledBefore })).to.include({ ok: true });
        expect(await setTagActions(host, MAC, { led: {}, ledBefore })).to.include({ code: 'conflict' });
        expect(calls).to.deep.equal(['buttons', 'led']);
        const [buttonsNow, ledNow] = await stored();
        expect(await setTagActions(host, MAC, { buttons: {}, buttonsBefore: buttonsNow })).to.include({ ok: true });
        expect(await setTagActions(host, MAC, { led: {}, ledBefore: ledNow })).to.include({ ok: true });
    });

    it('sends a test message only when it is complete', async () => {
        const { host, sent } = setup();
        const message = { instance: 'telegram.0', text: 'Button {{button}}' };
        expect(await sendTestMessage(host, MAC, { button: 2, message })).to.include({ ok: true, confirmed: true });
        expect(sent).to.deep.equal([{ message, button: 2 }]);
        for (const wrong of [undefined, { instance: 'other.0', text: 'x' }, { instance: 'telegram.0', text: ' ' }]) {
            expect(await sendTestMessage(host, MAC, { button: 1, message: wrong })).to.include({ ok: false });
        }
        expect(sent).to.have.length(1);
    });
});

import { expect } from 'chai';
import type { NotifyRequest, NotifyResult } from '../notify/notifier';
import { ButtonActions } from './button-actions';
import { buttonsJson, parseButtons, valueToWrite } from './button-config';
import type { TagPress } from './button-events';

const MAC = '0000021EAABBCCDD';
const AT = new Date(2026, 11, 1, 7, 5).getTime();

class Bench {
    public readonly own = new Map<string, ioBroker.StateValue>();
    public readonly foreign = new Map<string, ioBroker.StateValue>();
    public readonly objects = new Map<string, ioBroker.Object>();
    public readonly order: string[] = [];
    public readonly sent: NotifyRequest[] = [];
    public readonly warnings: string[] = [];
    public mayAct = true;
    public answer: () => Promise<NotifyResult> = () => Promise.resolve({ ok: true, confirmed: true });
    public readonly actions = new ButtonActions({
        log: { info: () => undefined, debug: () => undefined, warn: text => this.warnings.push(text) },
        setState: (id, value) => {
            this.own.set(id.split('.').slice(2).join('.'), value);
            this.order.push(id.split('.').at(-1)!);
            return Promise.resolve();
        },
        getForeignObject: id => Promise.resolve(this.objects.get(id)),
        getForeignState: id =>
            Promise.resolve(
                this.foreign.has(id) ? ({ val: this.foreign.get(id), ts: AT, lc: AT } as ioBroker.State) : undefined,
            ),
        setForeignState: (id, value) => {
            this.foreign.set(id, value);
            this.order.push(`set ${id}`);
            return Promise.resolve();
        },
        send: request => {
            this.sent.push(request);
            this.order.push('message');
            return this.answer();
        },
        tagName: () => 'Kitchen',
        allowed: () => this.mayAct,
    });

    public state(id: string, common: Partial<ioBroker.StateCommon>, value?: ioBroker.StateValue): void {
        this.objects.set(id, { _id: id, type: 'state', common: { write: true, ...common }, native: {} } as never);
        if (value !== undefined) {
            this.foreign.set(id, value);
        }
    }

    public configure(value: unknown): void {
        const parsed = parseButtons(value);
        if (!parsed.ok) {
            throw new Error(parsed.error);
        }
        this.actions.configure(MAC, parsed.config);
    }

    public async press(change: Partial<TagPress> = {}): Promise<void> {
        await this.actions.run({ mac: MAC, kind: 'button', button: 1, at: AT, count: 1, late: false, ...change });
        await new Promise(resolve => setImmediate(resolve));
    }
}

const LIGHT = '0_userdata.0.light';
const MESSAGE = { instance: 'telegram.0', text: '{{tag}} {{button}} {{time}} {{date}}: {{state:0_userdata.0.light}}' };

describe('actions of the tag buttons', () => {
    let b: Bench;

    beforeEach(() => {
        b = new Bench();
        b.state(LIGHT, { type: 'boolean' }, false);
    });

    it('acknowledges, writes the state and sends the message in this order', async () => {
        b.configure({ 1: { acknowledge: true, set: { id: LIGHT, mode: 'toggle' }, message: MESSAGE } });
        await b.press();
        expect(b.own.get('events.acknowledged')).to.equal(AT);
        expect(b.foreign.get(LIGHT)).to.equal(true);
        expect(b.order.filter(step => step !== 'lastError')).to.deep.equal(['acknowledged', `set ${LIGHT}`, 'message']);
        expect(b.sent).to.deep.equal([
            {
                instance: 'telegram.0',
                text: 'Kitchen 1 07:05 01.12.2026: true',
                title: 'Kitchen',
                recipient: undefined,
            },
        ]);
        expect(b.own.get('events.lastError')).to.equal('');
        await b.press();
        expect(b.foreign.get(LIGHT)).to.equal(false);
    });

    it('runs each action alone and does nothing for a button without actions or for NFC', async () => {
        b.configure({ 1: { acknowledge: true }, 2: { message: { instance: 'email.0', text: 'x' } } });
        await b.press();
        expect(b.order).to.deep.equal(['acknowledged', 'lastError']);
        await b.press({ button: 2 });
        expect(b.sent.map(request => request.instance)).to.deep.equal(['email.0']);
        const before = b.order.length;
        await b.press({ button: 3 });
        await b.press({ kind: 'nfc', button: undefined });
        expect(b.order).to.have.length(before);
    });

    it('goes on after a failing action and names the reason', async () => {
        b.configure({ 1: { acknowledge: true, set: { id: 'gone.0.x', mode: 'toggle' }, message: MESSAGE } });
        b.answer = () => Promise.resolve({ ok: false, confirmed: true, error: 'no receiver' });
        await b.press();
        expect(b.own.get('events.acknowledged')).to.equal(AT);
        expect(b.sent).to.have.length(1);
        expect(b.own.get('events.lastError')).to.equal('gone.0.x does not exist; message not sent: no receiver');
        expect(b.warnings).to.have.length(2);
    });

    it('does not wait for the message', async () => {
        b.answer = () => new Promise(() => undefined);
        b.configure({ 1: { message: MESSAGE } });
        await b.press();
        expect(b.sent).to.have.length(1);
    });

    it('only acknowledges a press found too late', async () => {
        b.configure({ 1: { acknowledge: true, set: { id: LIGHT, mode: 'toggle' }, message: MESSAGE } });
        await b.press({ late: true });
        expect(b.own.get('events.acknowledged')).to.equal(AT);
        expect(b.foreign.get(LIGHT)).to.equal(false);
        expect(b.sent).to.have.length(0);
        expect(b.warnings).to.have.length(1);
    });

    it('leaves the actions out of a button that turns the pages, and runs them again without pages', async () => {
        b.configure({ 1: { acknowledge: true }, 2: { acknowledge: true } });
        b.actions.setPageButtons(MAC, [1]);
        await b.press();
        expect(b.order).to.deep.equal([]);
        await b.press({ button: 2 });
        expect(b.order).to.deep.equal(['acknowledged', 'lastError']);
        b.actions.setPageButtons(MAC, []);
        await b.press();
        expect(b.order).to.deep.equal(['acknowledged', 'lastError', 'acknowledged', 'lastError']);
    });

    it('does nothing where actions are not allowed (development mode, send guard)', async () => {
        b.mayAct = false;
        b.configure({ 1: { acknowledge: true, set: { id: LIGHT, mode: 'toggle' }, message: MESSAGE } });
        await b.press();
        expect(b.order).to.deep.equal([]);
    });
});

describe('value a button writes', () => {
    const write = (
        common: Partial<ioBroker.StateCommon>,
        set: { mode: 'value' | 'toggle'; value?: string | number | boolean },
        current?: ioBroker.StateValue,
    ): unknown => valueToWrite({ id: 'a.b', ...set }, { type: 'state', common } as unknown as ioBroker.Object, current);

    it('fits the type of the state', () => {
        expect(write({ type: 'boolean' }, { mode: 'value', value: 'true' })).to.deep.equal({ value: true });
        expect(write({ type: 'boolean' }, { mode: 'value', value: 0 })).to.deep.equal({ value: false });
        expect(write({ type: 'number' }, { mode: 'value', value: '3,5' })).to.deep.equal({ value: 3.5 });
        expect(write({ type: 'string' }, { mode: 'value', value: 3 })).to.deep.equal({ value: '3' });
        expect(write({ type: 'mixed' }, { mode: 'value', value: 3 })).to.deep.equal({ value: 3 });
    });

    it('toggles booleans and numbers', () => {
        expect(write({ type: 'boolean' }, { mode: 'toggle' }, true)).to.deep.equal({ value: false });
        expect(write({ type: 'boolean' }, { mode: 'toggle' })).to.deep.equal({ value: true });
        expect(write({ type: 'number', max: 100 }, { mode: 'toggle' }, 0)).to.deep.equal({ value: 100 });
        expect(write({ type: 'number' }, { mode: 'toggle' }, 0)).to.deep.equal({ value: 1 });
        expect(write({ type: 'number', max: 100 }, { mode: 'toggle' }, 40)).to.deep.equal({ value: 0 });
    });

    it('refuses what does not fit', () => {
        const error = (common: Partial<ioBroker.StateCommon>, value?: string | number | boolean): string =>
            (write(common, value === undefined ? { mode: 'toggle' } : { mode: 'value', value }) as { error: string })
                .error;
        expect(error({ type: 'string' })).to.contain('toggled');
        expect(error({ type: 'number' }, 'on')).to.contain('number');
        expect(error({ type: 'number' }, '')).to.contain('number');
        expect(error({ type: 'number', max: 10 }, 11)).to.contain('range');
        expect(error({ type: 'boolean' }, 'on')).to.contain('true or false');
        expect(error({ type: 'boolean', write: false }, true)).to.contain('read-only');
        const folder = { type: 'folder', common: {} } as unknown as ioBroker.Object;
        expect(valueToWrite({ id: 'a.b', mode: 'toggle' }, folder, 0)).to.deep.equal({ error: 'a.b is no state' });
    });
});

describe('settings.buttons', () => {
    it('keeps what it needs and gives the same JSON again', () => {
        const text =
            '{"1":{"acknowledge":true,"set":{"id":"0_userdata.0.light","mode":"toggle"},"message":{"instance":"telegram.0","text":"{{tag}}","recipient":""}},"2":{"acknowledge":false},"maxPressSendsPerDay":5}';
        const parsed = parseButtons(text);
        expect(parsed.ok).to.equal(true);
        const json = parsed.ok ? buttonsJson(parsed.config) : '';
        expect(json).to.equal(
            '{"1":{"acknowledge":true,"set":{"id":"0_userdata.0.light","mode":"toggle"},"message":{"instance":"telegram.0","text":"{{tag}}"}},"maxPressSendsPerDay":5}',
        );
        expect(parseButtons(json)).to.deep.equal(parsed);
        expect(parseButtons('')).to.deep.equal({ ok: true, config: { actions: {} } });
    });

    it('refuses anything else with a reason', () => {
        const error = (value: unknown): string => {
            const parsed = parseButtons(value);
            return parsed.ok ? 'accepted' : parsed.error;
        };
        expect(error('{')).to.contain('JSON');
        expect(error([])).to.contain('object');
        expect(error({ 11: {} })).to.contain('unknown key 11');
        expect(error({ 0: {} })).to.contain('unknown key 0');
        expect(error({ 1: { page: 2 } })).to.contain('unknown key page');
        expect(error({ 1: { set: { id: 'no id', mode: 'toggle' } } })).to.contain('state id');
        expect(error({ 1: { set: { id: 'a.*', mode: 'toggle' } } })).to.contain('state id');
        expect(error({ 1: { set: { id: 'a.b', mode: 'value' } } })).to.contain('missing');
        expect(error({ 1: { message: { instance: 'discord.0', text: 'x' } } })).to.contain('supported');
        expect(error({ 1: { message: { instance: 'telegram.0', text: ' ' } } })).to.contain('missing');
        expect(error({ maxPressSendsPerDay: 501 })).to.contain('500');
        expect(error({ maxPressSendsPerDay: 1.5 })).to.contain('integer');
    });
});

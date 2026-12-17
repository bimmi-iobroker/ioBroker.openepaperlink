import { expect } from 'chai';
import { ManualClock } from '../trigger/clock';
import { NOTIFY_FORMATS } from './formats';
import { Notifier, notifyAdapter, type NotifyHost } from './notifier';

interface Sent {
    instance: string;
    command: string;
    message: Record<string, unknown>;
}

class Bench {
    public readonly clock = new ManualClock();
    public readonly sent: Sent[] = [];
    public readonly infos: string[] = [];
    public readonly alive = new Set<string>();
    public ids: string[] = [];
    public answer: () => Promise<unknown> = () => Promise.resolve(1);
    public readonly notifier: Notifier;

    public constructor() {
        const host: NotifyHost = {
            log: { info: text => this.infos.push(text) },
            sendTo: (instance, command, message) => {
                this.sent.push({ instance, command, message });
                return this.answer();
            },
            getForeignState: id => Promise.resolve(this.alive.has(id.split('.').slice(2, 4).join('.'))),
            instanceIds: () => Promise.resolve(this.ids),
            setTimeout: (callback, ms) => this.clock.setTimeout(callback, ms),
            clearTimeout: handle => this.clock.clearTimeout(handle),
        };
        this.notifier = new Notifier(host);
        for (const adapter of Object.keys(NOTIFY_FORMATS)) {
            this.alive.add(`${adapter}.0`);
        }
    }
}

const FULL = { text: 'Plants watered', title: 'Kitchen', recipient: 'someone' };

const CASES: {
    adapter: string;
    full: Record<string, unknown>;
    plain: Record<string, unknown>;
    good: unknown[];
    bad: [unknown, string][];
}[] = [
    {
        adapter: 'telegram',
        full: { text: 'Plants watered', user: 'someone' },
        plain: { text: 'Plants watered' },
        good: [1, 3],
        bad: [[0, 'no receiver']],
    },
    {
        adapter: 'pushover',
        full: { message: 'Plants watered', title: 'Kitchen', device: 'someone' },
        plain: { message: 'Plants watered' },
        good: [{ result: '{"status":1}' }, { error: null, result: '{}' }],
        bad: [[{ error: 'Cannot send notification while not configured' }, 'not configured']],
    },
    {
        adapter: 'signal-cmb',
        full: { text: 'Plants watered', phone: 'someone' },
        plain: { text: 'Plants watered' },
        good: [{ result: 'Message sent' }],
        bad: [[{ error: {} }, 'without a reason']],
    },
    {
        adapter: 'whatsapp-cmb',
        full: { text: 'Plants watered', phone: 'someone' },
        plain: { text: 'Plants watered' },
        good: [{ result: 'Message sent', ok: true, sent: 1 }, { result: 'Message sent' }],
        bad: [
            [{ result: 'Message sent', ok: true, sent: 0 }, 'no receiver'],
            [{ error: 'No API key', reason: 'NOT_CONFIGURED' }, 'No API key'],
        ],
    },
    {
        adapter: 'email',
        full: { text: 'Plants watered', subject: 'Kitchen', to: 'someone' },
        plain: { text: 'Plants watered' },
        good: [{ result: '250 OK' }],
        bad: [[{ error: 'Error: connect ECONNREFUSED' }, 'ECONNREFUSED']],
    },
    {
        adapter: 'pushsafer',
        full: { message: 'Plants watered', title: 'Kitchen', device: 'someone' },
        plain: { message: 'Plants watered' },
        good: [{}, null],
        bad: [[{ error: { status: 0 } }, 'status']],
    },
    {
        adapter: 'gotify',
        full: { message: 'Plants watered', title: 'Kitchen', priority: 5 },
        plain: { message: 'Plants watered', priority: 5 },
        good: [{ sent: true }],
        bad: [[{ sent: false }, 'without a reason']],
    },
];

describe('messages through the messaging adapters', () => {
    let b: Bench;

    beforeEach(() => {
        b = new Bench();
    });

    it('covers every supported adapter', () => {
        expect(CASES.map(entry => entry.adapter).sort()).to.deep.equal(Object.keys(NOTIFY_FORMATS).sort());
    });

    for (const { adapter, full, plain, good, bad } of CASES) {
        it(`writes the format of ${adapter} and reads its answers`, async () => {
            const instance = `${adapter}.0`;
            for (const answer of good) {
                b.answer = () => Promise.resolve(answer);
                expect(await b.notifier.send({ instance, ...FULL })).to.deep.equal({ ok: true, confirmed: true });
            }
            expect(b.sent[0]).to.deep.equal({ instance, command: 'send', message: full });
            b.sent.length = 0;
            await b.notifier.send({ instance, text: ' Plants watered ', title: '', recipient: ' ' });
            expect(b.sent[0].message).to.deep.equal(plain);
            for (const [answer, reason] of bad) {
                b.answer = () => Promise.resolve(answer);
                const result = await b.notifier.send({ instance, ...FULL });
                expect(result).to.include({ ok: false, confirmed: true });
                expect(result.error).to.contain(reason);
            }
            expect(b.clock.pending()).to.equal(0);
        });
    }

    it('counts a message without an answer as handed over after 10 s', async () => {
        b.answer = () => new Promise(() => undefined);
        let result: unknown;
        const sending = b.notifier.send({ instance: 'signal-cmb.0', text: 'x' }).then(value => (result = value));
        await b.clock.advance(0);
        await b.clock.advance(9_999);
        expect(result).to.equal(undefined);
        await b.clock.advance(1);
        await sending;
        expect(result).to.deep.equal({ ok: true, confirmed: false });
        expect(b.infos).to.have.length(1);
    });

    it('reports a failing sendTo, a stopped instance, an unknown adapter and an unusable text without sending', async () => {
        b.answer = () => Promise.reject(new Error('no connection'));
        expect((await b.notifier.send({ instance: 'telegram.0', text: 'x' })).error).to.equal('no connection');
        b.sent.length = 0;
        const error = async (instance: string, text: string): Promise<string | undefined> =>
            (await b.notifier.send({ instance, text })).error;
        expect(await error('telegram.1', 'x')).to.contain('not running');
        expect(await error('discord.0', 'x')).to.contain('supported');
        expect(await error('constructor.0', 'x')).to.contain('supported');
        expect(await error('telegram.0', '  ')).to.contain('empty');
        expect(await error('telegram.0', 'x'.repeat(1001))).to.contain('1000');
        expect(b.sent).to.have.length(0);
    });

    it('lists the instances of the supported adapters with their state', async () => {
        b.ids = ['system.adapter.telegram.10', 'system.adapter.telegram.2', 'system.adapter.admin.0'];
        b.ids.push('system.adapter.email.0');
        b.alive.add('telegram.2');
        expect(await b.notifier.instances()).to.deep.equal([
            { id: 'email.0', adapter: 'email', alive: true },
            { id: 'telegram.2', adapter: 'telegram', alive: true },
            { id: 'telegram.10', adapter: 'telegram', alive: false },
        ]);
        expect(notifyAdapter('telegram')).to.equal(undefined);
    });
});

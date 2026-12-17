import { expect } from 'chai';
import type { StateSnapshot } from '../../../packages/render/src/model';
import type { TagPress } from '../events/button-events';
import { ManualClock } from '../trigger/clock';
import { LED_STOP } from './led-pattern';
import { LedRules, playsOn } from './led-rule';
import { ledRuleJson, ledRun, parseLedRule, type LedRuleConfig } from './led-rule-config';

const MAC = '0000021EAABBCCDD';
const ALARM = '0_userdata.0.alarm';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = new Date(2026, 11, 1, 12).getTime();

function ruleOf(fields: Record<string, unknown> = {}): LedRuleConfig {
    const parsed = parseLedRule({ when: { source: { state: ALARM }, op: '==', value: true }, ...fields });
    if (!parsed.ok || !parsed.rule) {
        throw new Error(parsed.ok ? 'no rule' : parsed.error);
    }
    return parsed.rule;
}

interface Setup {
    clock: ManualClock;
    rules: LedRules;
    sent: { at: number; hex: string }[];
    log: string[];
    own: Map<string, { val: unknown; ts: number; lc: number }>;
    foreign: Map<string, StateSnapshot>;
    subscribed: Set<string>;
    users: Record<string, number>;
    state: { version: number; hwType: number; takeAfterMs: number; quiet: boolean; allowed: boolean; known: boolean };
    set(id: string, val: unknown): Promise<void>;
    press(at?: number): Promise<void>;
}

function setup(previous?: Setup): Setup {
    const clock = previous?.clock ?? new ManualClock(START);
    const own = previous?.own ?? new Map<string, { val: unknown; ts: number; lc: number }>();
    const foreign = previous?.foreign ?? new Map<string, StateSnapshot>();
    const sent = previous?.sent ?? [];
    const log: string[] = [];
    const subscribed = new Set<string>();
    const users: Record<string, number> = {};
    const state = previous?.state ?? {
        version: 45,
        hwType: 0x33,
        takeAfterMs: 20_000,
        quiet: false,
        allowed: true,
        known: true,
    };
    let open = 0;
    const started: { rules?: LedRules } = {};
    const rules = new LedRules(
        {
            log: {
                debug: () => undefined,
                info: text => log.push(`info ${text}`),
                warn: text => log.push(`warn ${text}`),
            },
            getForeignState: id => Promise.resolve(foreign.get(id)),
            subscribe: id => {
                users[id] = (users[id] ?? 0) + 1;
                return Promise.resolve(void subscribed.add(id));
            },
            unsubscribe: id => {
                users[id]--;
                return Promise.resolve(void subscribed.delete(id));
            },
            getState: id => Promise.resolve(own.get(id)),
            setState: (id, val) => {
                const old = own.get(id);
                const now = clock.now();
                own.set(id, { val, ts: now, lc: old?.val === val ? (old?.lc ?? now) : now });
                return Promise.resolve();
            },
            flash: (_mac, hex) => {
                sent.push({ at: clock.now() - START, hex });
                if (Number.isFinite(state.takeAfterMs)) {
                    open++;
                    clock.setTimeout(() => {
                        open--;
                        started.rules?.onTaken(MAC, hex);
                    }, state.takeAfterMs);
                }
                return Promise.resolve({ ok: true });
            },
            flashOpen: () => open > 0,
            quiet: () => Promise.resolve(state.quiet),
            allowed: () => state.allowed,
            tag: () => (state.known ? { hwType: state.hwType, version: state.version, checkinMs: 40_000 } : undefined),
        },
        clock,
    );
    started.rules = rules;
    return {
        clock,
        own,
        foreign,
        sent,
        log,
        subscribed,
        users,
        state,
        rules,
        set: async (id, val) => {
            const now = clock.now();
            const value = { val, ts: now, lc: now } as StateSnapshot;
            foreign.set(id, value);
            await rules.onStateChange(id, value);
        },
        press: (at = clock.now()) =>
            rules.onPress({ mac: MAC, kind: 'button', button: 1, at, late: at < clock.now() } as TagPress),
    };
}

const minutes = (env: Setup): unknown => env.own.get(`tags.${MAC}.status.ledMinutesToday`)?.val;
const active = (env: Setup): unknown => env.own.get(`tags.${MAC}.status.ledActive`)?.val;

describe('LED rule', () => {
    describe('settings.led', () => {
        it('reads a rule, fills in the defaults and stores it again', () => {
            const rule = ruleOf();
            expect(rule).to.deep.include({
                colors: ['#ff0000'],
                count: 2,
                speed: 300,
                pause: 3000,
                maxMinutesPerDay: 240,
                quiet: true,
            });
            const again = parseLedRule(ledRuleJson(rule));
            expect(again).to.deep.equal({ ok: true, rule });
            expect(parseLedRule('')).to.deep.equal({ ok: true });
            expect(parseLedRule('{}')).to.deep.equal({ ok: true });
            expect(ledRuleJson(undefined)).to.equal('{}');
        });

        it('lengthens the pause so that one pattern lasts ten minutes', () => {
            const rule = ruleOf({ count: 1, speed: 100, pause: 0 });
            expect(rule.pause).to.equal(2300);
            for (const fields of [{ count: 1, speed: 100, pause: 0 }, {}, { count: 15, speed: 1500, pause: 25500 }]) {
                expect(ledRun(ruleOf(fields), 10 * MINUTE).lastsMs).to.be.within(10 * MINUTE, 11 * MINUTE);
            }
        });

        it('rejects what it cannot evaluate', () => {
            const when = { source: { state: ALARM }, op: '==', value: true };
            for (const value of [
                'x',
                '[]',
                { color: '#ff0000' },
                { when: {} },
                { when: { source: { param: 'a' }, op: '==', value: 1 } },
                { when: { source: { state: 'no id' }, op: '==', value: 1 } },
                { when: { source: { state: ALARM, use: 'x' }, op: '==', value: 1 } },
                { when: { source: { state: ALARM }, op: '~', value: 1 } },
                { when: { source: { state: ALARM }, op: '==' } },
                { when: { all: [] } },
                { when: { all: [when], any: [when] } },
                { when: { all: [{ any: [{ all: [{ any: [{ all: [when] }] }] }] }] } },
                { when, maxMinutesPerDay: 9 },
                { when, maxMinutesPerDay: 1441 },
                { when, quiet: 'yes' },
                { when, color: '#000000' },
                { when, repeats: 5 },
            ]) {
                expect(parseLedRule(value).ok, JSON.stringify(value)).to.equal(false);
            }
            expect(parseLedRule({ when: { any: [when, { all: [when, when] }] } }).ok).to.equal(true);
        });
    });

    it('knows the tags that play on and stop by themselves', () => {
        expect(playsOn(0x33, 45)).to.equal(true);
        expect(playsOn(0x33, 43)).to.equal(false);
        expect(playsOn(0x33, undefined)).to.equal(false);
        expect(playsOn(0x2c, 45)).to.equal(false);
    });

    it('flashes while the condition holds, without a gap, and stops afterwards', async () => {
        const env = setup();
        await env.set(ALARM, false);
        await env.rules.configure(MAC, ruleOf());
        expect(env.sent).to.have.length(0);
        expect(active(env)).to.equal(false);
        await env.set(ALARM, true);
        expect(env.sent).to.have.length(1);
        expect(active(env)).to.equal(true);
        await env.clock.advance(HOUR);
        const lasts = ledRun(ruleOf(), 10 * MINUTE).lastsMs;
        for (let i = 1; i < env.sent.length; i++) {
            const gap = env.sent[i].at - env.sent[i - 1].at;
            expect(gap).to.be.within(7 * MINUTE, lasts);
        }
        expect(env.sent.length).to.be.within(7, 9);
        expect(minutes(env)).to.be.within(58, 60);
        await env.set(ALARM, false);
        expect(env.sent[env.sent.length - 1].hex).to.equal(LED_STOP);
        const count = env.sent.length;
        await env.clock.advance(HOUR);
        expect(env.sent).to.have.length(count);
        expect(minutes(env)).to.be.within(58, 60);
    });

    it('stops for the day at the limit, says so once and goes on the next day (two days)', async () => {
        const env = setup();
        await env.rules.configure(MAC, ruleOf({ maxMinutesPerDay: 60 }));
        await env.set(ALARM, true);
        await env.clock.advance(12 * HOUR - MINUTE);
        expect(minutes(env)).to.be.within(60, 61);
        expect(env.log.filter(line => line.includes('stopped for today'))).to.have.length(1);
        expect(env.log.find(line => line.includes('stopped for today'))).to.match(/^info /);
        expect(env.sent.filter(entry => entry.hex === LED_STOP)).to.have.length(1);
        const firstDay = env.sent.length;
        expect(firstDay).to.be.within(8, 10);
        expect(active(env)).to.equal(true);
        await env.clock.advance(DAY);
        expect(env.sent.length - firstDay).to.be.within(8, 10);
        expect(env.log.filter(line => line.includes('stopped for today'))).to.have.length(2);
        expect(minutes(env)).to.be.within(60, 61);
    });

    it('takes a press as seen until the condition was false once; an M3 stops by itself', async () => {
        const env = setup();
        await env.rules.configure(MAC, ruleOf());
        await env.set(ALARM, true);
        await env.clock.advance(3 * MINUTE);
        await env.press();
        expect(active(env)).to.equal(false);
        await env.clock.advance(2 * HOUR);
        expect(env.sent).to.have.length(1);
        expect(minutes(env)).to.equal(3);
        await env.set(ALARM, false);
        await env.set(ALARM, true);
        expect(env.sent).to.have.length(2);
        expect(env.sent[1].hex).to.not.equal(LED_STOP);
    });

    it('sends a stop after a press when a renewal is still open or the tag does not stop by itself', async () => {
        const waiting = setup();
        await waiting.rules.configure(MAC, ruleOf());
        await waiting.set(ALARM, true);
        await waiting.press();
        expect(waiting.sent.map(entry => entry.hex === LED_STOP)).to.deep.equal([false, true]);
        const other = setup();
        other.state.version = 43;
        await other.rules.configure(MAC, ruleOf());
        await other.set(ALARM, true);
        await other.clock.advance(MINUTE);
        await other.press();
        expect(other.sent.map(entry => entry.hex === LED_STOP)).to.deep.equal([false, true]);
    });

    it('gives other tags short patterns and renews them only after their end', async () => {
        const env = setup();
        env.state.hwType = 0x2c;
        await env.rules.configure(MAC, ruleOf());
        await env.set(ALARM, true);
        await env.clock.advance(HOUR);
        const lasts = ledRun(ruleOf(), 2 * MINUTE, 1).lastsMs;
        expect(lasts).to.be.within(2 * MINUTE, 3 * MINUTE);
        for (let i = 1; i < env.sent.length; i++) {
            expect(env.sent[i].at - (env.sent[i - 1].at + env.state.takeAfterMs)).to.be.within(lasts, lasts + MINUTE);
        }
        expect(env.sent.length).to.be.within(15, 25);
    });

    it('pauses in the quiet time unless the rule says otherwise', async () => {
        for (const quiet of [true, false]) {
            const env = setup();
            await env.rules.configure(MAC, ruleOf({ quiet }));
            await env.set(ALARM, true);
            await env.clock.advance(MINUTE);
            env.state.quiet = true;
            await env.clock.advance(30 * MINUTE);
            const stops = env.sent.filter(entry => entry.hex === LED_STOP).length;
            expect(stops, String(quiet)).to.equal(quiet ? 1 : 0);
            const before = env.sent.length;
            env.state.quiet = false;
            await env.clock.advance(MINUTE);
            expect(env.sent.length - before, String(quiet)).to.be.within(quiet ? 1 : 0, 1);
        }
    });

    it('does not flash without a value and warns once', async () => {
        const env = setup();
        await env.rules.configure(MAC, ruleOf({ when: { source: { state: ALARM }, op: '!=', value: true } }));
        await env.clock.advance(HOUR);
        expect(env.sent).to.have.length(0);
        expect(env.log.filter(line => line.startsWith('warn'))).to.have.length(1);
        await env.set(ALARM, false);
        expect(env.sent).to.have.length(1);
    });

    it('asks again when the tag never took the pattern, at most once a minute', async () => {
        const env = setup();
        env.state.takeAfterMs = Infinity;
        await env.rules.configure(MAC, ruleOf());
        await env.set(ALARM, true);
        await env.clock.advance(10 * MINUTE);
        expect(env.sent.length).to.be.within(2, 11);
        expect(minutes(env)).to.equal(0);
    });

    it('remembers "seen", the flashing and the minutes over a restart', async () => {
        const first = setup();
        await first.rules.configure(MAC, ruleOf());
        await first.set(ALARM, true);
        await first.clock.advance(5 * MINUTE);
        first.rules.stop();
        const flashing = setup(first);
        await flashing.rules.configure(MAC, ruleOf(), true);
        expect(flashing.sent).to.have.length(2);
        expect(minutes(flashing)).to.be.within(4, 5);
        await flashing.clock.advance(MINUTE);
        await flashing.press();
        flashing.rules.stop();
        await flashing.clock.advance(MINUTE);
        const seen = setup(flashing);
        await seen.rules.configure(MAC, ruleOf(), true);
        await seen.clock.advance(HOUR);
        expect(seen.sent).to.have.length(2);
        seen.rules.stop();
        const now = seen.clock.now();
        seen.foreign.set(ALARM, { val: true, ts: now, lc: now });
        const changed = setup(seen);
        await changed.rules.configure(MAC, ruleOf(), true);
        expect(changed.sent).to.have.length(3);
    });

    it('keeps "seen" over a restart when the value changed after the press but the condition still held', async () => {
        const warm = ruleOf({ when: { source: { state: ALARM }, op: '>', value: 30 } });
        const first = setup();
        await first.rules.configure(MAC, warm);
        await first.set(ALARM, 31);
        await first.clock.advance(MINUTE);
        await first.press();
        await first.clock.advance(MINUTE);
        await first.set(ALARM, 31.5);
        first.rules.stop();
        await first.clock.advance(MINUTE);
        const second = setup(first);
        await second.rules.configure(MAC, warm, true);
        await second.clock.advance(HOUR);
        expect(second.sent).to.have.length(1);
        expect(active(second)).to.equal(false);
    });

    it('a press from before the alarm, found late, does not silence it', async () => {
        const env = setup();
        await env.rules.configure(MAC, ruleOf());
        await env.clock.advance(25 * MINUTE);
        await env.set(ALARM, true);
        await env.clock.advance(5 * MINUTE);
        await env.press(env.clock.now() - 25 * MINUTE);
        expect(active(env)).to.equal(true);
        env.rules.stop();
        const restarted = setup(env);
        await restarted.rules.configure(MAC, ruleOf(), true);
        await restarted.press(START + MINUTE);
        expect(active(restarted)).to.equal(true);
        await restarted.press(START + 26 * MINUTE);
        expect(active(restarted)).to.equal(false);
    });

    it('gives every subscription back when two tags share a state', async () => {
        const other = 'FFFF';
        const env = setup();
        await env.rules.configure(MAC, ruleOf());
        await env.rules.configure(other, ruleOf());
        expect(env.users).to.deep.equal({ [ALARM]: 2 });
        await env.rules.configure(MAC, undefined);
        await env.rules.configure(other, undefined);
        expect(env.users).to.deep.equal({ [ALARM]: 0 });
    });

    it('stops a tag that still flashes after a restart once it is known again', async () => {
        const first = setup();
        await first.rules.configure(MAC, ruleOf());
        await first.set(ALARM, true);
        await first.clock.advance(MINUTE);
        first.rules.stop();
        first.foreign.set(ALARM, { val: false, ts: first.clock.now(), lc: first.clock.now() });
        first.state.known = false;
        const second = setup(first);
        await second.rules.configure(MAC, ruleOf(), true);
        expect(second.sent).to.have.length(1);
        second.state.known = true;
        await second.clock.advance(MINUTE);
        expect(second.sent.map(entry => entry.hex === LED_STOP)).to.deep.equal([false, true]);
        expect(active(second)).to.equal(false);
    });

    it('follows "days since" without a new value, also when the day passed while the adapter was off', async () => {
        const days = { source: { state: ALARM, use: 'days' }, op: '>=', value: 2 };
        const env = setup();
        env.foreign.set(ALARM, { val: START, ts: START, lc: START });
        await env.rules.configure(MAC, ruleOf({ when: days }));
        await env.clock.advance(DAY);
        expect(env.sent).to.have.length(0);
        await env.clock.advance(12 * HOUR + MINUTE);
        expect(env.sent).to.have.length(1);
        const off = setup();
        off.foreign.set(ALARM, { val: START, ts: START, lc: START });
        await off.rules.configure(MAC, ruleOf({ when: days }));
        off.rules.stop();
        await off.clock.advance(2 * DAY);
        const on = setup(off);
        await on.rules.configure(MAC, ruleOf({ when: days }), true);
        expect(on.sent).to.have.length(1);
    });

    it('ends with the rule, gives the subscription back and leaves no timer', async () => {
        const env = setup();
        await env.rules.configure(MAC, ruleOf());
        await env.set(ALARM, true);
        expect(env.subscribed.has(ALARM)).to.equal(true);
        await env.clock.advance(MINUTE);
        await env.rules.configure(MAC, undefined);
        expect(env.subscribed.size).to.equal(0);
        expect(env.sent[env.sent.length - 1].hex).to.equal(LED_STOP);
        expect(active(env)).to.equal(false);
        await env.clock.advance(5 * MINUTE);
        expect(env.clock.pending()).to.equal(0);
        env.state.allowed = false;
        await env.rules.configure(MAC, ruleOf());
        expect(env.sent).to.have.length(2);
    });
});

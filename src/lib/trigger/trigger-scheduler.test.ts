import { expect } from 'chai';
import { chartBucketMs, type Layout } from '../../../packages/render/src/index';
import { ManualClock } from './clock';
import { TriggerScheduler, type SchedulerHost, type TriggerRenderAnswer } from './trigger-scheduler';

const MAC = '0000AA000000000E';
const NS = 'openepaperlink.0';
const MIN = 60_000;

const CHART_LAYOUT: Layout = {
    schema: 1,
    elements: [
        {
            type: 'chart',
            x: 0,
            y: 30,
            w: 250,
            h: 90,
            hours: 24,
            aggregate: 'average',
            series: [{ source: { state: 'test.0.temp' } }],
        },
        { type: 'value', x: 0, y: 0, font: 'f.ttf', size: 20, source: { state: 'test.0.temp' } },
        { type: 'value', x: 150, y: 0, font: 'f.ttf', size: 20, source: { state: 'test.0.temp', use: 'ts' } },
    ],
};

const LAYOUT: Layout = {
    schema: 1,
    elements: [
        { type: 'value', x: 0, y: 0, font: 'f.ttf', size: 20, source: { state: 'test.0.level' } },
        { type: 'value', x: 0, y: 30, font: 'f.ttf', size: 20, source: { state: 'test.0.temp' } },
    ],
};

class FakeHost implements SchedulerHost {
    public readonly namespace = NS;
    public readonly states = new Map<string, ioBroker.StateValue>();
    public readonly foreign = new Map<string, ioBroker.StateValue>();
    public readonly subscribed = new Set<string>();
    public readonly renders: { mac: string; extra: Record<string, unknown>; at: number }[] = [];
    public readonly logs: string[] = [];
    public readonly layouts = new Map<string, Layout>([['main', LAYOUT]]);
    public config = { minInterval: 0, maxSendsPerDay: 48 } as unknown as ioBroker.AdapterConfig;
    public maxsleep: number | undefined = 10;
    public nextCheckinAt: number | undefined;
    public answer: () => TriggerRenderAnswer = () => ({ ok: true });
    public readonly log = {
        silly: (m: string) => this.logs.push(m),
        debug: (m: string) => this.logs.push(m),
        info: (m: string) => this.logs.push(m),
        warn: (m: string) => this.logs.push(`WARN ${m}`),
        error: (m: string) => this.logs.push(`ERROR ${m}`),
        level: 'debug',
    } as unknown as ioBroker.Logger;

    public constructor(public readonly clock: ManualClock) {}

    public assign(trigger: unknown, layout = 'main', params = '{}'): void {
        this.states.set(`tags.${MAC}.content.source`, 'layout');
        this.states.set(`tags.${MAC}.content.layout`, layout);
        this.states.set(`tags.${MAC}.content.params`, params);
        this.states.set(`tags.${MAC}.content.trigger`, typeof trigger === 'string' ? trigger : JSON.stringify(trigger));
    }

    public getStateAsync(id: string): Promise<ioBroker.State | null> {
        return Promise.resolve(
            this.states.has(id) ? ({ val: this.states.get(id), ts: this.clock.now() } as ioBroker.State) : null,
        );
    }

    public getStatesAsync(pattern: string): Promise<Record<string, ioBroker.State>> {
        const regex = new RegExp(`^${pattern.replace(/\./g, '\\.').replace(/\*/g, '[^.]+')}$`);
        const result: Record<string, ioBroker.State> = {};
        for (const [id, val] of this.states) {
            if (regex.test(id)) {
                result[`${NS}.${id}`] = { val, ts: this.clock.now() } as ioBroker.State;
            }
        }
        return Promise.resolve(result);
    }

    public setState(id: string, value: ioBroker.StateValue): void {
        this.states.set(id, value);
    }

    public getForeignStateAsync(id: string): Promise<ioBroker.State | null> {
        return Promise.resolve(
            this.foreign.has(id) ? ({ val: this.foreign.get(id), ts: this.clock.now() } as ioBroker.State) : null,
        );
    }

    public subscribeForeignStatesAsync(id: string): Promise<void> {
        this.subscribed.add(id);
        return Promise.resolve();
    }

    public unsubscribeForeignStatesAsync(id: string): Promise<void> {
        this.subscribed.delete(id);
        return Promise.resolve();
    }

    public loadLayout(input: unknown): Promise<Layout> {
        const layout = typeof input === 'string' ? this.layouts.get(input) : undefined;
        return layout ? Promise.resolve(layout) : Promise.reject(new Error(`layout ${String(input)} not found`));
    }

    public sendAssigned(mac: string, extra: Record<string, unknown>): Promise<TriggerRenderAnswer> {
        this.renders.push({ mac, extra, at: this.clock.now() });
        const answer = this.answer();
        if (answer.ok && !answer.skipped && !answer.queued) {
            this.states.set(`tags.${mac}.content.lastSent`, this.clock.now());
            this.states.set(`tags.${mac}.content.state`, 'sent');
        }
        return Promise.resolve(answer);
    }

    public maxSleepMin(): number | undefined {
        return this.maxsleep;
    }

    public nextCheckin(): number | undefined {
        return this.nextCheckinAt;
    }

    public pageAssignment?: SchedulerHost['pageAssignment'];
    public pageChangeDue?: SchedulerHost['pageChangeDue'];

    public count(text: string): number {
        return this.logs.filter(line => line.includes(text)).length;
    }
}

describe('TriggerScheduler', () => {
    let clock: ManualClock;
    let host: FakeHost;
    let scheduler: TriggerScheduler;

    const change = (id: string, val: ioBroker.StateValue): void => {
        host.foreign.set(id, val);
        scheduler.onStateChange(id, { val, ack: true, ts: clock.now(), lc: clock.now() } as ioBroker.State);
    };

    beforeEach(async () => {
        clock = new ManualClock(new Date(2026, 11, 1, 12, 0).getTime());
        host = new FakeHost(clock);
        host.foreign.set('test.0.level', 1);
        host.foreign.set('test.0.temp', 20);
        host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 60 * MIN);
        scheduler = new TriggerScheduler(host, { clock });
        await scheduler.start();
    });

    afterEach(() => scheduler.stop());

    describe('pages of a tag', () => {
        it('arms the trigger of the page to render and arms page 1 again when the page changes back', async () => {
            host.layouts.set('solar', LAYOUT);
            host.assign({ mode: 'command', quiet: { from: '22:00', to: '05:00' } });
            let page: { page: number; layout: string; params: Record<string, unknown>; trigger: unknown } | undefined;
            host.pageAssignment = () => page;
            await scheduler.refresh(MAC);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(0);
            page = {
                page: 2,
                layout: 'solar',
                params: {},
                trigger: { mode: 'interval', intervalMin: 20, quiet: { from: '22:00', to: '05:00' } },
            };
            await scheduler.refresh(MAC);
            await clock.advance(41 * MIN);
            expect(host.renders.map(r => r.extra.origin)).to.deep.equal(['trigger', 'trigger']);
            expect(scheduler.validTrigger(MAC)).to.equal('{"mode":"command","quiet":{"from":"22:00","to":"05:00"}}');
            page = undefined;
            await scheduler.refresh(MAC);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(2);
        });

        it('does not send a trigger of the old page while a page change is due', async () => {
            host.assign({ mode: 'interval', intervalMin: 30 });
            let due = true;
            host.pageChangeDue = () => Promise.resolve(due);
            await scheduler.refresh(MAC);
            await clock.advance(31 * MIN);
            expect(host.renders).to.have.length(0);
            due = false;
            await clock.advance(30 * MIN);
            expect(host.renders).to.have.length(1);
        });

        it('passes the trigger of page 1 to the pages and keeps the signature of a tag without pages', async () => {
            host.assign({ mode: 'interval', intervalMin: 30 });
            const seen: unknown[] = [];
            host.pageAssignment = (_mac, first) => {
                seen.push(first);
                return undefined;
            };
            await scheduler.refresh(MAC);
            await scheduler.refresh(MAC);
            expect(seen).to.deep.equal([
                '{"mode":"interval","intervalMin":30}',
                '{"mode":"interval","intervalMin":30}',
            ]);
            await clock.advance(31 * MIN);
            expect(host.renders).to.have.length(1);
        });
    });

    describe('mode "change": subscriptions and debounce (T2, T9)', () => {
        it('subscribes the states of the layout, renders once after the debounce, without force', async () => {
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            expect([...host.subscribed].sort()).to.deep.equal(['test.0.level', 'test.0.temp']);
            change('test.0.level', 2);
            await clock.advance(3_000);
            change('test.0.temp', 21);
            await clock.advance(3_000);
            change('test.0.level', 3);
            await clock.advance(9_000);
            expect(host.renders).to.have.length(0);
            await clock.advance(1_000);
            expect(host.renders).to.have.length(1);
            expect(host.renders[0].extra).to.deep.equal({ origin: 'trigger', timeOnly: false });
            expect(host.renders[0].extra).to.not.have.property('force');
        });

        it('subscribes only the states of "watch" when the list is set', async () => {
            host.assign({ mode: 'change', watch: ['test.0.level'] });
            await scheduler.refresh(MAC);
            expect([...host.subscribed]).to.deep.equal(['test.0.level']);
            change('test.0.temp', 25);
            await clock.advance(30_000);
            expect(host.renders).to.have.length(0);
            change('test.0.level', 7);
            await clock.advance(10_000);
            expect(host.renders).to.have.length(1);
        });

        it('extends the debounce with every change, but not beyond twice its length', async () => {
            host.answer = () => ({ ok: true, skipped: 'unchanged' });
            host.assign({ mode: 'change', debounceSec: 10 });
            await scheduler.refresh(MAC);
            const start = clock.now();
            change('test.0.level', 2);
            for (let i = 0; i < 4; i++) {
                await clock.advance(8_000);
                change('test.0.level', 3 + i);
            }
            await clock.advance(30_000);
            expect(host.renders.map(r => r.at - start)).to.deep.equal([20_000, 42_000]);
        });

        it('does not count events that only change ts or lc', async () => {
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            change('test.0.level', 1);
            change('test.0.temp', 20);
            await clock.advance(60_000);
            expect(host.renders).to.have.length(0);
        });

        it('applies the resolveLayout hook before collecting states and leaves chart-only states out', async () => {
            host.layouts.set('tpl', {
                schema: 1,
                elements: [
                    { type: 'value', x: 0, y: 0, font: 'f.ttf', size: 20, source: { state: '{{param.id}}' } },
                    {
                        type: 'chart',
                        x: 0,
                        y: 0,
                        w: 10,
                        h: 10,
                        series: [{ source: { state: 'test.0.history' } }],
                    } as unknown as Layout['elements'][number],
                ],
            });
            scheduler.stop();
            scheduler = new TriggerScheduler(host, {
                clock,
                resolveLayout: (layout, params) =>
                    JSON.parse(JSON.stringify(layout).replace('{{param.id}}', String(params.id))) as Layout,
                collectStateIds: layout => {
                    const ids: string[] = [];
                    for (const element of layout.elements as unknown as {
                        source?: { state: string };
                        series?: { source: { state: string } }[];
                    }[]) {
                        if (element.source) {
                            ids.push(element.source.state);
                        }
                        element.series?.forEach(series => ids.push(series.source.state));
                    }
                    return ids;
                },
            });
            host.assign({ mode: 'change' }, 'tpl', '{"id":"test.0.temp"}');
            await scheduler.refresh(MAC);
            expect([...host.subscribed]).to.deep.equal(['test.0.temp']);
        });

        it('re-subscribes on changes of assignment, parameters and trigger, without sending (T9)', async () => {
            host.layouts.set('other', {
                schema: 1,
                elements: [{ type: 'value', x: 0, y: 0, font: 'f.ttf', size: 20, source: { state: 'test.0.other' } }],
            });
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            host.assign({ mode: 'change' }, 'other');
            await scheduler.refresh(MAC);
            expect([...host.subscribed]).to.deep.equal(['test.0.other']);
            host.assign({ mode: 'interval', intervalMin: 30 }, 'other');
            await scheduler.refresh(MAC);
            expect([...host.subscribed]).to.deep.equal([]);
            host.assign({ mode: 'command' });
            await scheduler.refresh(MAC);
            await clock.advance(120 * MIN);
            expect(host.renders).to.have.length(0);
        });

        it('re-reads the layout after saveLayout and stops at the conflict rule (source "ap")', async () => {
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            host.layouts.set('main', { ...LAYOUT, elements: [LAYOUT.elements[0]] });
            await scheduler.layoutChanged('main');
            expect([...host.subscribed]).to.deep.equal(['test.0.level']);
            host.states.set(`tags.${MAC}.content.source`, 'ap');
            await scheduler.refresh(MAC);
            expect([...host.subscribed]).to.deep.equal([]);
            change('test.0.level', 5);
            await clock.advance(60_000);
            expect(host.renders).to.have.length(0);
        });

        it('arms the tags of the stored states at start and ignores invalid triggers with a warning', async () => {
            scheduler.stop();
            host.assign({ mode: 'change' });
            scheduler = new TriggerScheduler(host, { clock });
            await scheduler.start();
            expect([...host.subscribed].sort()).to.deep.equal(['test.0.level', 'test.0.temp']);
            host.assign('{"mode":"often"}');
            await scheduler.refresh(MAC);
            expect([...host.subscribed]).to.deep.equal([]);
            expect(host.count('WARN')).to.equal(1);
        });

        it('does nothing when switched off (development: triggers off)', async () => {
            scheduler.stop();
            host.assign({ mode: 'interval', intervalMin: 5, debounceSec: 1 });
            scheduler = new TriggerScheduler(host, { clock, enabled: false });
            await scheduler.start();
            await scheduler.refresh(MAC);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(0);
            expect(host.subscribed.size).to.equal(0);
        });
    });

    describe('after an image drawn by a button press', () => {
        beforeEach(async () => {
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
        });

        it('drops the debounce of changes that image shows, so exactly one image is sent', async () => {
            change('test.0.level', 2);
            await scheduler.pressDrawn(MAC, clock.now(), false);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(0);
            change('test.0.level', 3);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(1);
        });

        it('keeps a change that came after the states were read', async () => {
            change('test.0.level', 2);
            const readAt = clock.now();
            await clock.advance(100);
            change('test.0.temp', 30);
            await scheduler.pressDrawn(MAC, readAt, false);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(1);
        });

        it('ends the waiting state: kept as written by the image, put back when nothing was sent', async () => {
            for (const unchanged of [false, true]) {
                host.states.set(`tags.${MAC}.content.lastSent`, clock.now());
                host.states.set(`tags.${MAC}.content.state`, 'shown');
                change('test.0.level', clock.now());
                await clock.advance(10_000);
                expect(host.states.get(`tags.${MAC}.content.state`)).to.equal('waiting');
                if (!unchanged) {
                    host.states.set(`tags.${MAC}.content.state`, 'sent');
                }
                await scheduler.pressDrawn(MAC, clock.now(), unchanged);
                expect(host.states.get(`tags.${MAC}.content.state`)).to.equal(unchanged ? 'shown' : 'sent');
                await clock.advance(60 * MIN);
                expect(host.renders).to.have.length(0);
                expect(host.states.get(`tags.${MAC}.content.state`)).to.equal(unchanged ? 'shown' : 'sent');
            }
        });
    });

    describe('texts that change because time passes ("time since", days in conditions)', () => {
        const DONE = 'test.0.done';
        const START = new Date(2026, 11, 1, 12, 0).getTime();
        const midnight = (day: number): number => new Date(2026, 11, day).getTime();
        const layoutWith = (extra: Record<string, unknown>, use?: string): Layout =>
            ({
                schema: 1,
                elements: [
                    { type: 'value', x: 0, y: 0, font: 'f.ttf', size: 20, source: { state: DONE, use }, ...extra },
                ],
            }) as unknown as Layout;
        const arm = async (layout: Layout, trigger: Record<string, unknown> = { mode: 'change' }): Promise<void> => {
            host.layouts.set('since', layout);
            host.foreign.set(DONE, START);
            host.assign(trigger, 'since');
            await scheduler.refresh(MAC);
        };
        const times = (): number[] => host.renders.map(render => render.at);

        it('"day" sends exactly at each midnight, two sends in two days', async () => {
            await arm(layoutWith({ format: { since: 'day' } }));
            await clock.advance(48 * 60 * MIN);
            expect(times()).to.deep.equal([midnight(2), midnight(3)]);
        });

        it('a condition in days alone plans midnight as well, also inside a group', async () => {
            const when = { source: { state: DONE, use: 'days' }, op: '>=', value: 3 };
            await arm({
                schema: 1,
                elements: [
                    {
                        type: 'group',
                        x: 0,
                        y: 0,
                        elements: [{ type: 'box', x: 0, y: 0, w: 5, h: 5, fill: 'black', visibleIf: when }],
                    },
                ],
            } as unknown as Layout);
            await clock.advance(48 * 60 * MIN);
            expect(times()).to.deep.equal([midnight(2), midnight(3)]);
        });

        it('"auto" sends each full hour of the first day, then at midnight', async () => {
            await arm(layoutWith({ format: { since: 'auto' } }));
            await clock.advance(60 * 60 * MIN);
            const hours = Array.from({ length: 24 }, (_unused, index) => START + (index + 1) * 60 * MIN);
            expect(times()).to.deep.equal([...hours, midnight(3), midnight(4)]);
        });

        it('starts again from a new time stamp', async () => {
            await arm(layoutWith({ format: { since: 'hour' } }));
            await clock.advance(30 * MIN);
            change(DONE, clock.now());
            await clock.advance(80 * MIN);
            expect(times().map(at => Math.round((at - START) / MIN))).to.deep.equal([30, 90]);
        });

        it('waits for the end of the quiet time', async () => {
            await arm(layoutWith({ format: { since: 'day' } }), {
                mode: 'change',
                quiet: { from: '22:00', to: '06:00' },
            });
            await clock.advance(24 * 60 * MIN);
            expect(times()).to.deep.equal([midnight(2) + 6 * 60 * MIN]);
        });

        it('plans nothing in the modes "interval" and "command", without a time stamp and without such a text', async () => {
            await arm(layoutWith({ format: { since: 'day' } }), { mode: 'interval', cron: '0 12 1 1 *' });
            await clock.advance(48 * 60 * MIN);
            await arm(layoutWith({ format: { since: 'day' } }), { mode: 'command' });
            await clock.advance(48 * 60 * MIN);
            await arm(layoutWith({ format: { date: 'DD.MM.' } }));
            await clock.advance(48 * 60 * MIN);
            await arm(layoutWith({ format: { since: 'day' } }));
            host.foreign.set(DONE, null);
            await scheduler.refresh(MAC, true);
            await clock.advance(48 * 60 * MIN);
            expect(times()).to.have.length(0);
        });
    });

    describe('minimum interval (T3, T4, T10)', () => {
        it('holds back inside the minimum interval and catches up exactly once at the earliest time', async () => {
            host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 2 * MIN);
            host.states.set(`tags.${MAC}.content.state`, 'shown');
            host.nextCheckinAt = clock.now() + 3 * MIN;
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            const start = clock.now();
            change('test.0.level', 2);
            await clock.advance(30_000);
            change('test.0.level', 3);
            await clock.advance(60_000);
            expect(host.renders).to.have.length(0);
            expect(host.states.get(`tags.${MAC}.content.state`)).to.equal('waiting');
            expect(host.states.get(`tags.${MAC}.content.expectedAt`)).to.equal(start + 13 * MIN);
            expect(host.count('minimum interval')).to.equal(1);
            await clock.advance(20 * MIN);
            expect(host.renders.map(r => r.at - start)).to.deep.equal([8 * MIN]);
        });

        it('takes the minimum interval from the instance, maxsleep of the drawing AP and the tag', async () => {
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            expect(scheduler.minIntervalMin(MAC)).to.equal(10);
            host.maxsleep = 0;
            expect(scheduler.minIntervalMin(MAC)).to.equal(1);
            host.maxsleep = undefined;
            expect(scheduler.minIntervalMin(MAC)).to.equal(10);
            host.maxsleep = 10;
            (host.config as unknown as Record<string, number>).minInterval = 3;
            expect(scheduler.minIntervalMin(MAC)).to.equal(3);
            expect(scheduler.minIntervalMin(MAC)).to.equal(3);
            expect(host.count('WARN')).to.equal(1);
            expect(host.logs.find(line => line.startsWith('WARN'))).to.include('maxsleep');
            (host.config as unknown as Record<string, number>).minInterval = 15;
            host.assign({ mode: 'change', minIntervalMin: 20 });
            await scheduler.refresh(MAC);
            expect(scheduler.minIntervalMin(MAC)).to.equal(20);
            host.assign({ mode: 'change', minIntervalMin: 5 });
            await scheduler.refresh(MAC);
            expect(scheduler.minIntervalMin(MAC)).to.equal(15);
        });

        it('uses content.lastSent, so the interval survives a restart', async () => {
            host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 9 * MIN);
            host.assign({ mode: 'change', debounceSec: 1 });
            scheduler.stop();
            scheduler = new TriggerScheduler(host, { clock });
            await scheduler.start();
            change('test.0.level', 2);
            await clock.advance(30_000);
            expect(host.renders).to.have.length(0);
            await clock.advance(MIN);
            expect(host.renders).to.have.length(1);
        });

        it('does not restart the interval when the result was unchanged and restores the state', async () => {
            host.answer = () => ({ ok: true, skipped: 'unchanged' });
            host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 5 * MIN);
            host.states.set(`tags.${MAC}.content.state`, 'shown');
            host.assign({ mode: 'change', debounceSec: 1 });
            await scheduler.refresh(MAC);
            change('test.0.level', 2);
            await clock.advance(6 * MIN);
            expect(host.renders).to.have.length(1);
            expect(host.states.get(`tags.${MAC}.content.state`)).to.equal('shown');
            expect(host.states.get(`tags.${MAC}.content.expectedAt`)).to.equal(null);
            change('test.0.level', 3);
            await clock.advance(2_000);
            expect(host.renders).to.have.length(2);
        });
    });

    describe('quiet time (T5)', () => {
        it('sends nothing inside the quiet time and catches up once at its end, also across midnight', async () => {
            await clock.advanceTo(new Date(2026, 11, 1, 23, 30).getTime());
            host.assign({ mode: 'change', debounceSec: 1, quiet: { from: '23:00', to: '06:00' } });
            await scheduler.refresh(MAC);
            change('test.0.level', 2);
            await clock.advance(MIN);
            change('test.0.level', 3);
            await clock.advance(3 * 3_600_000);
            change('test.0.level', 4);
            await clock.advanceTo(new Date(2026, 12 - 1, 2, 5, 59).getTime());
            expect(host.renders).to.have.length(0);
            expect(host.count('quiet time')).to.equal(1);
            await clock.advanceTo(new Date(2026, 11, 2, 7, 0).getTime());
            expect(host.renders.map(r => new Date(r.at).getHours())).to.deep.equal([6]);
        });
    });

    describe('mode "interval" and chart rhythm (T8)', () => {
        it('renders every intervalMin', async () => {
            host.assign({ mode: 'interval', intervalMin: 15 });
            await scheduler.refresh(MAC);
            const start = clock.now();
            await clock.advance(46 * MIN);
            expect(host.renders.map(r => (r.at - start) / MIN)).to.deep.equal([15, 30, 45]);
        });

        it('renders at the cron times, held back by the minimum interval', async () => {
            host.maxsleep = 0;
            host.assign({ mode: 'interval', cron: '*/5 * * * *' });
            await scheduler.refresh(MAC);
            await clock.advance(16 * MIN);
            expect(host.renders.map(r => new Date(r.at).getMinutes())).to.deep.equal([5, 10, 15]);
            host.maxsleep = 10;
            host.renders.length = 0;
            await clock.advance(30 * MIN);
            expect(host.renders.map(r => new Date(r.at).getMinutes())).to.deep.equal([25, 35, 45]);
        });

        it('redraws charts in the bucket rhythm, at least the minimum interval, not in mode "command"', async () => {
            scheduler.stop();
            scheduler = new TriggerScheduler(host, { clock, chartBucketMs: () => 5 * MIN });
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            const start = clock.now();
            await clock.advance(31 * MIN);
            expect(host.renders.map(r => (r.at - start) / MIN)).to.deep.equal([10, 20, 30]);
            host.renders.length = 0;
            host.assign({ mode: 'command' });
            await scheduler.refresh(MAC);
            await clock.advance(60 * MIN);
            expect(host.renders).to.have.length(0);
        });
    });

    describe('restart, AP sleep time, failed uploads and stop', () => {
        it('catches up after a restart when content.state was left on "waiting" (earliest allowed time)', async () => {
            scheduler.stop();
            host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 2 * MIN);
            host.states.set(`tags.${MAC}.content.state`, 'waiting');
            host.assign({ mode: 'change' });
            const start = clock.now();
            scheduler = new TriggerScheduler(host, { clock });
            await scheduler.start();
            await clock.advance(7 * MIN);
            expect(host.renders).to.have.length(0);
            await clock.advance(2 * MIN);
            expect(host.renders.map(r => r.at - start)).to.deep.equal([8 * MIN]);
            await clock.advance(30 * MIN);
            expect(host.renders).to.have.length(1);
        });

        it('does not catch up at start for a tag that is not waiting', async () => {
            scheduler.stop();
            host.states.set(`tags.${MAC}.content.state`, 'shown');
            host.assign({ mode: 'change' });
            scheduler = new TriggerScheduler(host, { clock });
            await scheduler.start();
            await clock.advance(30 * MIN);
            expect(host.renders).to.have.length(0);
        });

        it('waits for the end of the AP sleep time and catches up exactly once', async () => {
            const end = clock.now() + 45 * MIN;
            let calls = 0;
            host.answer = () => (calls++ === 0 ? { ok: true, skipped: 'apSleep', until: end } : { ok: true });
            host.states.set(`tags.${MAC}.content.state`, 'shown');
            host.assign({ mode: 'change', debounceSec: 1 });
            await scheduler.refresh(MAC);
            change('test.0.level', 2);
            await clock.advance(2_000);
            expect(host.renders).to.have.length(1);
            expect(host.states.get(`tags.${MAC}.content.state`)).to.equal('waiting');
            await clock.advance(40 * MIN);
            expect(host.renders).to.have.length(1);
            await clock.advance(10 * MIN);
            expect(host.renders.map(r => r.at)).to.deep.equal([host.renders[0].at, end]);
            expect(host.states.get(`tags.${MAC}.content.state`)).to.equal('sent');
        });

        it('counts a failed upload for the minimum interval', async () => {
            host.answer = () => ({ ok: false, error: 'upload to AP ap1 failed: timeout' });
            host.assign({ mode: 'change', debounceSec: 1 });
            await scheduler.refresh(MAC);
            change('test.0.level', 2);
            await clock.advance(2_000);
            expect(host.renders).to.have.length(1);
            const failedAt = host.renders[0].at;
            host.answer = () => ({ ok: true });
            change('test.0.level', 3);
            await clock.advance(2_000);
            expect(host.renders).to.have.length(1);
            await clock.advance(10 * MIN);
            expect(host.renders.map(r => r.at - failedAt)).to.deep.equal([0, 10 * MIN]);
        });

        it('does not arm a tag whose parameters cannot be resolved', async () => {
            scheduler.stop();
            scheduler = new TriggerScheduler(host, {
                clock,
                resolveLayout: () => {
                    throw new Error('parameters not usable: parameter id: value does not fit the type');
                },
            });
            host.assign({ mode: 'change' });
            await scheduler.refresh(MAC);
            expect(host.subscribed.size).to.equal(0);
            expect(host.count('WARN')).to.equal(1);
            change('test.0.level', 2);
            await clock.advance(30 * MIN);
            expect(host.renders).to.have.length(0);
        });

        it('leaves no timers behind when stopped during a refresh', async () => {
            let release: (layout: Layout) => void = () => undefined;
            host.loadLayout = () => new Promise<Layout>(resolve => (release = resolve));
            host.assign({ mode: 'interval', intervalMin: 15 });
            const refreshing = scheduler.refresh(MAC);
            await clock.advance(0);
            scheduler.stop();
            release(LAYOUT);
            await refreshing;
            expect(clock.pending()).to.equal(0);
            expect(host.subscribed.size).to.equal(0);
        });

        it('leaves no timers behind after stop with armed tags', async () => {
            scheduler.stop();
            scheduler = new TriggerScheduler(host, { clock, chartBucketMs: () => 5 * MIN });
            host.assign({ mode: 'interval', intervalMin: 15 });
            await scheduler.refresh(MAC);
            expect(clock.pending()).to.be.greaterThan(0);
            scheduler.stop();
            expect(clock.pending()).to.equal(0);
        });
    });

    describe('quiet time in mode "interval"', () => {
        it('sends nothing inside the quiet time and catches up once at its end', async () => {
            await clock.advanceTo(new Date(2026, 11, 1, 22, 50).getTime());
            host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 60 * MIN);
            host.assign({ mode: 'interval', intervalMin: 30, quiet: { from: '23:00', to: '06:00' } });
            await scheduler.refresh(MAC);
            await clock.advanceTo(new Date(2026, 11, 2, 6, 10).getTime());
            const hours = host.renders.map(r => {
                const date = new Date(r.at);
                return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
            });
            expect(hours).to.deep.equal(['6:00']);
            expect(host.count('quiet time')).to.equal(1);
            await clock.advanceTo(new Date(2026, 11, 2, 7, 0).getTime());
            expect(host.renders.length).to.be.greaterThan(1);
        });
    });

    describe('interval trigger with a chart (forum report: daily limit reached by noon)', () => {
        const HOUR = 60 * MIN;
        const cases = [
            { name: 'every 15 min, AP maxsleep 0', maxsleep: 0, trigger: { intervalMin: 15 } },
            { name: 'every 15 min, AP maxsleep 10', maxsleep: 10, trigger: { intervalMin: 15 } },
            { name: 'cron */15, AP maxsleep 0', maxsleep: 0, trigger: { cron: '*/15 * * * *' } },
            { name: 'cron */15, AP maxsleep 10', maxsleep: 10, trigger: { cron: '*/15 * * * *' } },
        ];
        for (const item of cases) {
            it(`sends only on the schedule from 00:00 to 12:00 (${item.name})`, async () => {
                scheduler.stop();
                host.layouts.set('chart', CHART_LAYOUT);
                host.maxsleep = item.maxsleep;
                const midnight = new Date(2026, 11, 2, 0, 0).getTime();
                await clock.advanceTo(midnight - 10 * MIN);
                host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 5 * MIN);
                scheduler = new TriggerScheduler(host, { clock, chartBucketMs: layout => chartBucketMs(layout) });
                await scheduler.start();
                host.assign(
                    { mode: 'interval', ...item.trigger, timeOnly: true, quiet: { from: '00:00', to: '06:00' } },
                    'chart',
                );
                await scheduler.refresh(MAC);
                host.renders.length = 0;
                await clock.advanceTo(midnight + 12 * HOUR);
                const sends = host.renders.filter(r => r.at >= midnight && r.at <= midnight + 12 * HOUR);
                const quietSends = sends.filter(r => r.at < midnight + 6 * HOUR);
                const perHour = new Map<number, number>();
                for (const send of sends.filter(r => r.at > midnight + 6 * HOUR)) {
                    const hour = Math.floor((send.at - midnight - 1) / HOUR);
                    perHour.set(hour, (perHour.get(hour) ?? 0) + 1);
                }
                const catchUp = sends.filter(r => r.at === midnight + 6 * HOUR);
                expect(quietSends, 'sends in the quiet time').to.have.length(0);
                expect(catchUp.length, 'catch-up at the end of the quiet time').to.be.at.most(1);
                expect(Math.max(0, ...perHour.values()), 'sends per hour').to.be.at.most(4);
                expect(sends.length, 'sends from 00:00 to 12:00').to.equal(25);
                expect(sends[0].at, 'first send at the end of the quiet time').to.equal(midnight + 6 * HOUR);
                expect(sends.every(r => r.extra.timeOnly === true && r.extra.origin === 'trigger')).to.equal(true);
            });
        }

        it('retries a failed catch-up after the minimum interval, not only at the next scheduled time', async () => {
            host.maxsleep = 10;
            const midnight = new Date(2026, 11, 2, 0, 0).getTime();
            await clock.advanceTo(midnight - 10 * MIN);
            host.states.set(`tags.${MAC}.content.lastSent`, clock.now() - 5 * MIN);
            host.assign({ mode: 'interval', cron: '0 * * * *', quiet: { from: '00:00', to: '06:00' } });
            await scheduler.refresh(MAC);
            let first = true;
            host.answer = () => {
                if (first && clock.now() >= midnight + 6 * HOUR) {
                    first = false;
                    return { ok: false, error: 'AP not reachable' };
                }
                return { ok: true };
            };
            await clock.advanceTo(midnight + 6 * HOUR + 30 * MIN);
            const times = host.renders.map(r => (r.at - midnight) / MIN);
            expect(times).to.deep.equal([360, 370]);
        });

        it('keeps redrawing a chart in mode "change" without a change of the value', async () => {
            scheduler.stop();
            host.layouts.set('chart', CHART_LAYOUT);
            host.maxsleep = 0;
            scheduler = new TriggerScheduler(host, { clock, chartBucketMs: layout => chartBucketMs(layout) });
            await scheduler.start();
            host.assign({ mode: 'change' }, 'chart');
            await scheduler.refresh(MAC);
            const start = clock.now();
            await clock.advance(2 * HOUR);
            const bucketMin = (24 * 60) / 250;
            expect(host.renders.length).to.equal(Math.floor(120 / bucketMin));
            expect(host.renders.every(r => r.at > start)).to.equal(true);
        });
    });
});

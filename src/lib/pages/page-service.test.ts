import { expect } from 'chai';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RenderAnswer } from '../content/content-service';
import type { TagPress } from '../events/button-events';
import { TagFiles } from '../storage/tag-files';
import { ManualClock } from '../trigger/clock';
import { planBudget } from './plan-budget';
import { PAGE_START_DELAY_MS, PageService, type PageBudgetState, type PageHost } from './page-service';
import { parsePages } from './pages-config';

const TAG = '0000AA000000000E';
const MIN = 60_000;
const at = (d: number, h: number, mi = 0): number => new Date(2026, 11, d, h, mi).getTime();

interface Sent {
    at: number;
    page: number;
    origin: unknown;
    home: boolean;
}

class Fixture {
    public readonly clock: ClockWithStart;
    public readonly states = new Map<string, ioBroker.StateValue>();
    public readonly foreign = new Map<string, ioBroker.StateValue>();
    public readonly files = new Map<string, string>();
    public readonly sent: Sent[] = [];
    public readonly rearmed: string[] = [];
    public budget: PageBudgetState = { sendsToday: 0, limit: 48, pressToday: 0, pressLimit: 20 };
    public answer: (page: number) => RenderAnswer = () => ({ ok: true, ap: 'ap1' });
    public missing = new Set<string>();
    public minInterval = 0;
    public pageButtons: number[] = [];
    public noticeHeld = false;
    public readonly service: PageService;

    public constructor(start: number) {
        this.clock = new ClockWithStart(start);
        const host: PageHost = {
            log: { info: () => undefined, warn: () => undefined, debug: () => undefined },
            getState: id => Promise.resolve(this.states.get(id)),
            setState: (id, value) => {
                this.states.set(id, value);
                return Promise.resolve();
            },
            getForeignState: id =>
                Promise.resolve(
                    this.foreign.has(id)
                        ? ({ val: this.foreign.get(id), ts: 0, lc: 0, ack: true, from: '' } as ioBroker.State)
                        : null,
                ),
            subscribeForeign: () => Promise.resolve(),
            unsubscribeForeign: () => Promise.resolve(),
            tagsWithPages: () => Promise.resolve(this.states.get(`tags.${TAG}.content.pages`) ? [TAG] : []),
            readMemory: mac => Promise.resolve(this.files.get(mac)),
            writeMemory: (mac, text) => {
                this.files.set(mac, text);
                return Promise.resolve();
            },
            deleteMemory: mac => {
                this.files.delete(mac);
                return Promise.resolve();
            },
            layoutExists: id => Promise.resolve(!this.missing.has(id)),
            sendAssigned: async (mac, extra) => {
                const page = this.service.pageOf(mac);
                const answer = this.answer(page);
                if (answer.ok && !answer.skipped) {
                    this.sent.push({ at: this.clock.now(), page, origin: extra.origin, home: extra.home === true });
                    this.states.set(`tags.${mac}.content.lastSent`, this.clock.now());
                    this.budget.sendsToday++;
                }
                if (answer.ok && (!answer.skipped || answer.skipped === 'unchanged')) {
                    await this.service.shown(mac, page, `key-${page}`);
                }
                return answer;
            },
            budget: () => Promise.resolve({ ...this.budget }),
            lastKey: () =>
                Promise.resolve(this.files.has(TAG) ? JSON.parse(this.files.get(TAG) as string).visibleKey : undefined),
            rearm: mac => {
                this.rearmed.push(mac);
                return Promise.resolve();
            },
            minIntervalMin: () => this.minInterval,
            allowed: () => true,
            pageButtonsChanged: (_mac, buttons) => {
                this.pageButtons = buttons;
            },
            noticeHeld: () => this.noticeHeld,
        };
        this.service = new PageService(host, this.clock);
        this.states.set(`tags.${TAG}.content.layout`, 'weather');
        this.states.set(`tags.${TAG}.content.trigger`, '{"mode":"command"}');
    }

    public async setPages(pages: unknown, trigger?: unknown): Promise<void> {
        if (trigger !== undefined) {
            this.states.set(`tags.${TAG}.content.trigger`, JSON.stringify(trigger));
        }
        const written = await this.service.write(TAG, JSON.stringify(pages));
        expect(written.ok, written.error).to.equal(true);
    }

    public press(button: number, late = false): Promise<void> {
        const press: TagPress = { mac: TAG, kind: 'button', button, at: this.clock.now(), count: 1, late };
        return this.service.onPress(press);
    }

    /** Press as the adapter handles it: the page listener, then the image after the press. */
    public async pressAndDraw(button: number): Promise<void> {
        await this.press(button);
        await this.host().sendAssigned(TAG, { origin: 'press' });
    }

    public host(): PageHost {
        return (this.service as unknown as { host: PageHost }).host;
    }

    public pages(): number[] {
        return this.sent.map(entry => entry.page);
    }
}

class ClockWithStart extends ManualClock {}

const THREE = {
    pages: [
        { name: 'Solar', layout: 'solar' },
        { name: 'Waste', layout: 'waste' },
    ],
    buttons: { 1: 'next', 2: 'prev', 3: 'home' },
    homeAfterMin: 10,
};

describe('pages of a tag (page service)', () => {
    it('leaves a tag without pages exactly as before', async () => {
        const f = new Fixture(at(7, 10));
        await f.service.start();
        expect(f.service.assignment(TAG)).to.equal(undefined);
        expect(f.service.triggerOf(TAG, '{"mode":"change"}')).to.deep.equal({ page: 1, trigger: '{"mode":"change"}' });
        await f.press(1);
        await f.clock.advance(24 * 60 * MIN);
        expect(f.sent).to.deep.equal([]);
        expect(f.rearmed).to.deep.equal([]);
    });

    it('turns the pages round with next and previous and returns to the plan page after the time', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages(THREE);
        expect(f.pageButtons).to.deep.equal([1, 2, 3]);
        expect(f.states.get(`tags.${TAG}.content.pageCount`)).to.equal(3);
        await f.pressAndDraw(1);
        await f.pressAndDraw(1);
        await f.pressAndDraw(1);
        await f.pressAndDraw(2);
        expect(f.pages()).to.deep.equal([2, 3, 1, 3]);
        expect(f.states.get(`tags.${TAG}.content.page`)).to.equal(3);
        expect(f.states.get(`tags.${TAG}.content.pageName`)).to.equal('Waste');
        await f.clock.advance(9 * MIN);
        expect(f.sent).to.have.length(4);
        await f.clock.advance(1 * MIN);
        expect(f.sent).to.have.length(5);
        expect(f.sent[4]).to.include({ page: 1, origin: 'press', home: true });
        await f.clock.advance(60 * MIN);
        expect(f.sent).to.have.length(5);
    });

    it('skips a page whose condition does not hold or whose layout is missing, also with only page 1 left', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages({
            ...THREE,
            pages: [
                { layout: 'solar', when: { source: { state: 'x.0.on' }, op: '==', value: true } },
                { layout: 'waste' },
            ],
        });
        f.foreign.set('x.0.on', false);
        await f.pressAndDraw(1);
        expect(f.pages()).to.deep.equal([3]);
        f.missing.add('waste');
        await f.pressAndDraw(1);
        expect(f.pages()).to.deep.equal([3, 1]);
        const before = f.sent.length;
        await f.press(1);
        expect(f.service.pageOf(TAG)).to.equal(1);
        expect(f.sent).to.have.length(before);
        const goTo = await f.service.command(TAG, 2);
        expect(goTo).to.include({ ok: true, page: 2 });
    });

    it('does not turn the page at the limit of images after a press, nor for presses found late', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages(THREE);
        await f.press(1, true);
        expect(f.service.pageOf(TAG)).to.equal(1);
        f.budget = { sendsToday: 48, limit: 48, pressToday: 20, pressLimit: 20 };
        await f.press(1);
        expect(f.service.pageOf(TAG)).to.equal(1);
    });

    it('returns home above the daily limit with its own counter, capped like images after a press, then as plan change', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages({ ...THREE, homeAfterMin: 1 });
        f.budget = { sendsToday: 48, limit: 48, pressToday: 0, pressLimit: 2 };
        f.answer = () => ({ ok: true, ap: 'ap1' });
        for (let i = 0; i < 2; i++) {
            await f.pressAndDraw(1);
            await f.clock.advance(MIN);
        }
        expect(f.sent.filter(entry => entry.home)).to.have.length(2);
        expect(JSON.parse(f.files.get(TAG) as string).homeToday).to.equal(2);
        f.answer = page => (page === 1 ? { ok: true, skipped: 'dailyLimit' } : { ok: true, ap: 'ap1' });
        await f.pressAndDraw(1);
        await f.clock.advance(MIN);
        const last = f.sent[f.sent.length - 1];
        expect(last.page).to.equal(2);
        expect(f.service.pageOf(TAG)).to.equal(2);
    });

    it('a plan change during the return time only changes the target', async () => {
        const f = new Fixture(at(7, 10, 55));
        await f.setPages({
            ...THREE,
            plan: {
                mode: 'times',
                times: [
                    { page: 1, at: '05:00' },
                    { page: 3, at: '11:00' },
                ],
            },
        });
        await f.pressAndDraw(1);
        expect(f.pages()).to.deep.equal([2]);
        await f.clock.advance(5 * MIN);
        expect(f.pages()).to.deep.equal([2]);
        await f.clock.advance(5 * MIN);
        expect(f.pages()).to.deep.equal([2, 3]);
        expect(f.sent[1]).to.include({ home: true });
    });

    it('changes by plan with the origin trigger, waits for the quiet time and the minimum interval', async () => {
        const f = new Fixture(at(7, 4, 30));
        await f.setPages(
            {
                ...THREE,
                plan: {
                    mode: 'times',
                    times: [
                        { page: 1, at: '05:00' },
                        { page: 2, at: '11:00' },
                        { page: 3, at: '23:00' },
                    ],
                },
            },
            { mode: 'command', quiet: { from: '22:00', to: '05:30' } },
        );
        expect(f.sent).to.deep.equal([]);
        await f.clock.advanceTo(at(7, 10, 59));
        expect(f.sent).to.deep.equal([]);
        f.minInterval = 30;
        f.states.set(`tags.${TAG}.content.lastSent`, at(7, 10, 45));
        await f.clock.advanceTo(at(7, 11, 0));
        expect(f.sent).to.deep.equal([]);
        await f.clock.advanceTo(at(7, 11, 15));
        expect(f.sent).to.deep.equal([{ at: at(7, 11, 15), page: 2, origin: 'trigger', home: false }]);
        await f.clock.advanceTo(at(8, 5, 29));
        expect(f.sent).to.have.length(1);
        await f.clock.advanceTo(at(8, 5, 31));
        expect(f.sent).to.have.length(2);
        expect(f.sent[1]).to.include({ at: at(8, 5, 30), page: 1, origin: 'trigger' });
    });

    it('sends exactly the counted changes over two days and arms only the visible page', async () => {
        const f = new Fixture(at(7, 0, 0));
        const config = { ...THREE, plan: { mode: 'cycle', minutes: [30, 30, 30] } };
        const quiet = { from: '22:00', to: '05:00' };
        await f.setPages(config, { mode: 'command', quiet });
        const expected = planBudget(parsePages(config).config, { mode: 'command', quiet }, 48).changes;
        await f.clock.advanceTo(at(9, 0, 0));
        const perDay = (day: number): number =>
            f.sent.filter(entry => entry.at >= at(day, 0) && entry.at < at(day + 1, 0)).length;
        expect(perDay(8)).to.equal(expected);
        expect(perDay(7)).to.be.at.most(expected + 1);
        expect(f.sent.every(entry => entry.origin === 'trigger')).to.equal(true);
        expect(f.clock.pending()).to.be.at.most(3);
    });

    it('calculates the plan again after a state of a condition changed', async () => {
        const f = new Fixture(at(7, 12));
        await f.setPages({
            pages: [{ layout: 'alarm', when: { source: { state: 'x.0.alarm' }, op: '==', value: true } }],
            plan: { mode: 'times', times: [{ page: 2, at: '00:00' }] },
        });
        f.foreign.set('x.0.alarm', false);
        await f.clock.advance(2 * MIN);
        expect(f.sent).to.deep.equal([]);
        f.foreign.set('x.0.alarm', true);
        expect(f.service.onStateChange('x.0.alarm')).to.equal(true);
        await f.clock.advance(5_000);
        expect(f.sent).to.deep.equal([]);
        await f.clock.advance(5_000);
        expect(f.pages()).to.deep.equal([2]);
        f.foreign.set('x.0.alarm', false);
        f.service.onStateChange('x.0.alarm');
        await f.clock.advance(10_000);
        expect(f.pages()).to.deep.equal([2, 1]);
    });

    it('keeps the return home over a restart and drops a page of a press of yesterday', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages(THREE);
        await f.pressAndDraw(1);
        const stored = JSON.parse(f.files.get(TAG) as string);
        expect(stored).to.include({ visible: 2, visibleKey: 'key-2' });
        expect(stored.home.at).to.equal(at(7, 10, 10));
        f.service.stop();
        const g = new Fixture(at(7, 10, 5));
        g.files.set(TAG, f.files.get(TAG) as string);
        g.states.set(`tags.${TAG}.content.pages`, f.states.get(`tags.${TAG}.content.pages`) as string);
        await g.service.start();
        expect(g.service.pageOf(TAG)).to.equal(2);
        await g.clock.advanceTo(at(7, 10, 9));
        expect(g.sent).to.deep.equal([]);
        await g.clock.advanceTo(at(7, 10, 10));
        expect(g.sent).to.have.length(1);
        expect(g.sent[0]).to.include({ page: 1, home: true, at: at(7, 10, 10) });

        const h = new Fixture(at(8, 0, 30));
        h.files.set(
            TAG,
            JSON.stringify({
                visible: 1,
                visibleKey: 'key-1',
                desired: { page: 3, origin: 'press', since: at(7, 23, 59) },
                homeToday: 0,
            }),
        );
        h.states.set(`tags.${TAG}.content.pages`, JSON.stringify(THREE));
        await h.service.start();
        await h.clock.advance(PAGE_START_DELAY_MS + 1);
        expect(h.sent).to.deep.equal([]);
        expect(h.service.pageOf(TAG)).to.equal(1);
    });

    it('keeps the shown page and its return home when the memory moves to the instance data folder', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages(THREE);
        await f.pressAndDraw(1);
        f.service.stop();
        const dir = mkdtempSync(join(tmpdir(), 'oepl-page-'));
        try {
            const files = new TagFiles(dir);
            const old = new Map(f.files);
            await files.takeOver(
                {
                    list: () => Promise.resolve([...old.keys()].map(mac => `${mac}.page`)),
                    read: name => Promise.resolve(old.get(name.slice(0, 16)) ?? ''),
                    remove: name => Promise.resolve(void old.delete(name.slice(0, 16))),
                },
                name => expect.fail(name),
            );
            expect(old.size).to.equal(0);
            for (const minute of [3, 5]) {
                const g = new Fixture(at(7, 10, minute));
                g.states.set(`tags.${TAG}.content.pages`, f.states.get(`tags.${TAG}.content.pages`) as string);
                g.files.set(TAG, (await files.read(TAG, 'page')) as string);
                Object.assign(g.host(), {
                    readMemory: (mac: string) => files.read(mac, 'page'),
                    writeMemory: (mac: string, text: string) => files.write(mac, 'page', text),
                    deleteMemory: (mac: string) => files.remove(mac, 'page'),
                    tagsWithPages: () => files.macs('page'),
                });
                await g.service.start();
                expect(g.service.pageOf(TAG)).to.equal(2);
                await g.clock.advanceTo(at(7, 10, 9));
                expect(g.sent).to.deep.equal([]);
                g.service.stop();
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('sends the plan page after a restart when the shown page is unknown', async () => {
        const f = new Fixture(at(7, 10));
        f.files.set(TAG, JSON.stringify({ visible: 2, visibleKey: 'other', homeToday: 0 }));
        f.states.set(`tags.${TAG}.content.pages`, JSON.stringify(THREE));
        await f.service.start();
        expect(f.service.pageOf(TAG)).to.equal(2);
        f.files.set(TAG, JSON.stringify({ visible: 2, visibleKey: 'key-x', homeToday: 0 }));
        await f.clock.advance(PAGE_START_DELAY_MS + 1);
        expect(f.pages()).to.deep.equal([1]);
    });

    it('refuses an invalid value, reads a later version and forgets the page state with the tag', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages(THREE);
        const refused = await f.service.write(TAG, '{"pages":[{"layout":"Bad Id"}]}');
        expect(refused.ok).to.equal(false);
        expect(refused.text).to.equal(JSON.stringify(parsePages(THREE).config));
        f.states.set(`tags.${TAG}.content.pages`, JSON.stringify({ ...THREE, notice: { layout: 'x' } }));
        await f.service.load(TAG);
        expect(f.service.configOf(TAG)?.pages).to.have.length(2);
        await f.service.forget(TAG);
        expect(f.files.has(TAG)).to.equal(false);
        expect(f.pageButtons).to.deep.equal([]);
        expect(f.clock.pending()).to.equal(0);
    });

    it('never writes the assignment of page 1, so that 0.9.0 and 0.8.0 read it unchanged after a way back', async () => {
        const f = new Fixture(at(7, 10));
        f.states.set(`tags.${TAG}.content.params`, '{"a":1}');
        const before = ['layout', 'params', 'trigger'].map(key => f.states.get(`tags.${TAG}.content.${key}`));
        await f.setPages({ ...THREE, plan: { mode: 'cycle', minutes: [5, 5, 5] } });
        await f.pressAndDraw(1);
        await f.clock.advance(3 * 60 * MIN);
        await f.service.command(TAG, 1);
        expect(f.sent.length).to.be.greaterThan(10);
        expect(['layout', 'params', 'trigger'].map(key => f.states.get(`tags.${TAG}.content.${key}`))).to.deep.equal(
            before,
        );
        const written = [...f.states.keys()].filter(id => id.includes('.content.page')).sort();
        expect(written).to.deep.equal([
            `tags.${TAG}.content.page`,
            `tags.${TAG}.content.pageCount`,
            `tags.${TAG}.content.pageName`,
            `tags.${TAG}.content.pages`,
        ]);
    });

    it('mixes quiet time and daily limit of page 1 into the trigger of the page to arm', async () => {
        const f = new Fixture(at(7, 10));
        await f.setPages({
            ...THREE,
            pages: [{ layout: 'solar', trigger: { mode: 'interval', intervalMin: 30 } }, { layout: 'waste' }],
        });
        await f.pressAndDraw(1);
        const armed = f.service.triggerOf(
            TAG,
            '{"mode":"command","quiet":{"from":"22:00","to":"05:00"},"maxPerDay":20}',
        );
        expect(armed).to.deep.equal({
            page: 2,
            trigger: { mode: 'interval', intervalMin: 30, quiet: { from: '22:00', to: '05:00' }, maxPerDay: 20 },
        });
        expect(f.service.assignment(TAG)).to.deep.equal({ page: 2, layout: 'solar', params: {} });
        expect(f.rearmed.length).to.be.greaterThan(0);
    });

    describe('findings of the code review', () => {
        const QUIET = { from: '22:00', to: '05:00' };
        const remember = (f: Fixture, memory: Record<string, unknown>): void => {
            f.files.set(TAG, JSON.stringify({ homeToday: 0, ...memory }));
        };

        it('arms the trigger of the remembered page right at the start, before the check after the start', async () => {
            const f = new Fixture(at(7, 12));
            f.states.set(`tags.${TAG}.content.pages`, JSON.stringify(THREE));
            remember(f, { visible: 2, visibleKey: 'key-2', home: { at: at(7, 12, 30), origin: 'press' } });
            await f.service.start();
            expect(f.rearmed).to.deep.equal([TAG]);
            expect(f.service.triggerOf(TAG, '{"mode":"interval","intervalMin":60}').page).to.equal(2);
            await f.clock.advanceTo(at(7, 12, 29));
            expect(f.sent).to.deep.equal([]);
            await f.clock.advanceTo(at(7, 12, 31));
            expect(f.pages()).to.deep.equal([1]);
        });

        it('sends page 1 when the pages are removed while another page is shown, after the quiet time', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages({ ...THREE, homeAfterMin: 0 }, { mode: 'command', quiet: QUIET });
            await f.service.command(TAG, 2);
            await f.clock.advanceTo(at(7, 23));
            expect((await f.service.write(TAG, '')).ok).to.equal(true);
            expect(f.states.get(`tags.${TAG}.content.page`)).to.equal(0);
            expect(f.states.get(`tags.${TAG}.content.pageCount`)).to.equal(1);
            await f.clock.advanceTo(at(8, 4, 59));
            expect(f.pages()).to.deep.equal([2]);
            await f.clock.advanceTo(at(8, 5, 1));
            expect(f.sent.map(entry => ({ page: entry.page, origin: entry.origin }))).to.deep.equal([
                { page: 2, origin: 'command' },
                { page: 1, origin: 'trigger' },
            ]);
            expect(f.states.get(`tags.${TAG}.content.page`)).to.equal(1);
        });

        it('sends the plan page when the shown page is deleted from the pages', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages({ ...THREE, homeAfterMin: 0 });
            await f.service.command(TAG, 3);
            await f.setPages({ ...THREE, homeAfterMin: 0, pages: [THREE.pages[0]] });
            await f.clock.advance(0);
            expect(f.pages()).to.deep.equal([3, 1]);
        });

        it('keeps a remembered return home when a condition changes during the wait after the start', async () => {
            const f = new Fixture(at(7, 10, 5));
            const config = {
                ...THREE,
                pages: [
                    { layout: 'solar', when: { source: { state: 'x.0.c' }, op: '==', value: true } },
                    THREE.pages[1],
                ],
            };
            f.foreign.set('x.0.c', true);
            f.states.set(`tags.${TAG}.content.pages`, JSON.stringify(config));
            remember(f, { visible: 2, visibleKey: 'key-2', home: { at: at(7, 10, 10), origin: 'press' } });
            await f.service.start();
            await f.clock.advance(5_000);
            f.foreign.set('x.0.c', false);
            f.service.onStateChange('x.0.c', { val: false } as ioBroker.State);
            await f.clock.advanceTo(at(7, 10, 9));
            expect(f.sent).to.deep.equal([]);
            await f.clock.advanceTo(at(7, 10, 11));
            expect(f.sent.map(entry => ({ page: entry.page, origin: entry.origin, home: entry.home }))).to.deep.equal([
                { page: 1, origin: 'press', home: true },
            ]);
        });

        it('keeps the return home when the pages are saved again, unchanged or changed', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            await f.pressAndDraw(1);
            await f.clock.advance(2 * MIN);
            await f.setPages(THREE);
            await f.clock.advance(2 * MIN);
            await f.setPages({ ...THREE, startName: 'Weather' });
            expect(f.pages()).to.deep.equal([2]);
            await f.clock.advance(5 * MIN);
            expect(f.pages()).to.deep.equal([2]);
            await f.clock.advance(1 * MIN);
            expect(f.sent.map(entry => ({ page: entry.page, home: entry.home }))).to.deep.equal([
                { page: 2, home: false },
                { page: 1, home: true },
            ]);
        });

        it('does not send a plan page of the last run in the quiet time after a restart', async () => {
            const f = new Fixture(at(7, 23));
            const config = {
                ...THREE,
                plan: {
                    mode: 'times',
                    times: [
                        { page: 1, at: '05:00' },
                        { page: 3, at: '21:59' },
                    ],
                },
            };
            f.states.set(`tags.${TAG}.content.pages`, JSON.stringify(config));
            f.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'command', quiet: QUIET }));
            remember(f, {
                visible: 1,
                visibleKey: 'key-1',
                desired: { page: 3, origin: 'trigger', since: at(7, 21, 59) },
            });
            await f.service.start();
            await f.clock.advanceTo(at(8, 4, 59));
            expect(f.sent).to.deep.equal([]);
            await f.clock.advanceTo(at(8, 6));
            expect(f.sent).to.deep.equal([]);
        });

        it('sends the plan page after the quiet time when the shown page is unknown after the start', async () => {
            const f = new Fixture(at(7, 23));
            const config = {
                ...THREE,
                plan: {
                    mode: 'times',
                    times: [
                        { page: 1, at: '05:00' },
                        { page: 3, at: '18:00' },
                    ],
                },
            };
            f.states.set(`tags.${TAG}.content.pages`, JSON.stringify(config));
            f.states.set(`tags.${TAG}.content.trigger`, JSON.stringify({ mode: 'command', quiet: QUIET }));
            remember(f, { visible: 3, visibleKey: 'key of 0.10' });
            f.host().lastKey = () => Promise.resolve('key of 0.9.0');
            await f.service.start();
            await f.clock.advanceTo(at(8, 4, 59));
            expect(f.sent).to.deep.equal([]);
            expect(f.states.get(`tags.${TAG}.content.page`)).to.equal(0);
            await f.clock.advanceTo(at(8, 5, 1));
            expect(f.pages()).to.deep.equal([1]);
        });

        it('tells the trigger of the old page that a plan change is due, only within the second of the change', async () => {
            const f = new Fixture(at(7, 16, 55));
            const config = {
                ...THREE,
                plan: {
                    mode: 'times',
                    times: [
                        { page: 1, at: '05:00' },
                        { page: 3, at: '17:00' },
                    ],
                },
            };
            await f.setPages(config);
            f.minInterval = 10;
            f.states.set(`tags.${TAG}.content.lastSent`, at(7, 16, 55));
            await f.clock.advanceTo(at(7, 17, 3));
            expect(await f.service.changeDue(TAG)).to.equal(false);
            await f.clock.advanceTo(at(7, 17, 5) - 500);
            expect(await f.service.changeDue(TAG)).to.equal(true);
            await f.clock.advance(1_000);
            expect(f.pages()).to.deep.equal([3]);
            expect(await f.service.changeDue(TAG)).to.equal(false);
        });

        it('calculates the plan at most 20 s after the first change of a condition, and not for the same value', async () => {
            const f = new Fixture(at(7, 10));
            const config = {
                ...THREE,
                pages: [{ layout: 'solar', when: { source: { state: 'x.0.p' }, op: '>', value: 0 } }, THREE.pages[1]],
                plan: { mode: 'times', times: [{ page: 2, at: '00:00' }] },
            };
            f.foreign.set('x.0.p', 0);
            await f.setPages(config);
            await f.clock.advance(0);
            expect(f.sent).to.deep.equal([]);
            for (let n = 1; n <= 6; n++) {
                f.foreign.set('x.0.p', n);
                f.service.onStateChange('x.0.p', { val: n } as ioBroker.State);
                await f.clock.advance(5_000);
            }
            expect(f.pages()).to.deep.equal([2]);
            expect(f.sent[0].at).to.equal(at(7, 10) + 20_000);
            f.service.onStateChange('x.0.p', { val: 6 } as ioBroker.State);
            await f.clock.advance(60_000);
            expect(f.pages()).to.deep.equal([2]);
        });

        it('keeps a page of a press without return home until the plan page changes, also over midnight', async () => {
            const f = new Fixture(at(7, 10));
            const config = {
                ...THREE,
                homeAfterMin: 0,
                plan: {
                    mode: 'times',
                    times: [
                        { page: 1, at: '05:00' },
                        { page: 3, at: '18:00' },
                    ],
                },
            };
            await f.setPages(config);
            await f.pressAndDraw(1);
            await f.clock.advanceTo(at(7, 17, 59));
            expect(f.pages()).to.deep.equal([2]);
            await f.clock.advanceTo(at(7, 18, 1));
            expect(f.pages()).to.deep.equal([2, 3]);
            await f.pressAndDraw(2);
            await f.clock.advanceTo(at(8, 4, 59));
            expect(f.pages()).to.deep.equal([2, 3, 2]);
            await f.clock.advanceTo(at(8, 5, 1));
            expect(f.pages()).to.deep.equal([2, 3, 2, 1]);
        });

        it('lets the page stay when the image after a press is dropped', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            await f.press(1);
            expect(f.service.pageOf(TAG)).to.equal(2);
            const rearmed = f.rearmed.length;
            await f.service.dropped(TAG, 2);
            expect(f.service.pageOf(TAG)).to.equal(1);
            expect(f.rearmed.length).to.equal(rearmed + 1);
        });

        it('tries a failed plan change again at the next change at the latest', async () => {
            const f = new Fixture(at(7, 10, 1));
            await f.setPages({ ...THREE, plan: { mode: 'cycle', minutes: [10, 10, 10] } });
            f.answer = () => ({ ok: false, error: 'AP gone' });
            await f.clock.advanceTo(at(7, 10, 10) + 1_000);
            f.answer = () => ({ ok: true, ap: 'ap1' });
            await f.clock.advanceTo(at(7, 10, 20) + 1_000);
            expect(f.sent.map(entry => entry.at)).to.deep.equal([at(7, 10, 20)]);
        });

        it('renders the shown page when an image is sent again, also while another page is on its way', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            await f.service.command(TAG, 2);
            await f.press(1);
            expect(f.service.assignment(TAG)?.page).to.equal(3);
            expect(f.service.assignment(TAG, true)?.page).to.equal(2);
        });
    });

    describe('notices', () => {
        const CYCLE = { ...THREE, plan: { mode: 'cycle', minutes: [10, 10, 10] } };

        it('holds plan changes during a notice and returns to the plan page without a return home', async () => {
            const f = new Fixture(at(7, 10, 1));
            await f.setPages(CYCLE);
            f.noticeHeld = true;
            await f.clock.advanceTo(at(7, 10, 25));
            expect(f.sent).to.deep.equal([]);
            f.noticeHeld = false;
            await f.service.afterNotice(TAG);
            expect(f.sent).to.have.length(1);
            expect(f.sent[0]).to.include({ page: 3, origin: 'command', home: false });
            expect(f.states.get(`tags.${TAG}.content.page`)).to.equal(3);
            await f.clock.advanceTo(at(7, 10, 29));
            expect(f.sent).to.have.length(1);
        });

        it('keeps a return home that falls due during the notice and sends the plan page at the return', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            await f.pressAndDraw(1);
            f.noticeHeld = true;
            await f.clock.advance(11 * MIN);
            expect(f.pages()).to.deep.equal([2]);
            f.noticeHeld = false;
            await f.service.afterNotice(TAG);
            expect(f.pages()).to.deep.equal([2, 1]);
            await f.clock.advance(60 * MIN);
            expect(f.pages()).to.deep.equal([2, 1]);
        });

        it('returns to the visible page while the return home still waits, which comes later as usual', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            await f.pressAndDraw(1);
            f.noticeHeld = true;
            await f.clock.advance(3 * MIN);
            f.noticeHeld = false;
            await f.service.afterNotice(TAG);
            expect(f.pages()).to.deep.equal([2, 2]);
            await f.clock.advance(7 * MIN);
            expect(f.pages()).to.deep.equal([2, 2, 1]);
            expect(f.sent[2]).to.include({ home: true });
        });

        it('returns to the page asked for before the notice', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            f.answer = () => ({ ok: true, queued: true });
            await f.service.command(TAG, 3);
            f.answer = () => ({ ok: true, ap: 'ap1' });
            expect(f.service.pageOf(TAG)).to.equal(3);
            await f.service.afterNotice(TAG);
            expect(f.pages()).to.deep.equal([3, 3]);
            expect(f.states.get(`tags.${TAG}.content.page`)).to.equal(3);
        });

        it('sends the assignment of a tag without pages', async () => {
            const f = new Fixture(at(7, 10));
            await f.service.start();
            const answer = await f.service.afterNotice(TAG);
            expect(answer.ok).to.equal(true);
            expect(f.sent).to.have.length(1);
            expect(f.sent[0]).to.include({ page: 1, origin: 'command' });
        });

        it('a return home due during a notice ended by a command still comes', async () => {
            const f = new Fixture(at(7, 10));
            await f.setPages(THREE);
            await f.pressAndDraw(1);
            f.noticeHeld = true;
            await f.clock.advance(11 * MIN);
            expect(f.pages()).to.deep.equal([2]);
            f.noticeHeld = false;
            await f.clock.advance(MIN + 1000);
            expect(f.pages()).to.deep.equal([2, 1]);
            expect(f.sent[1]).to.include({ home: true });
        });

        it('a page asked for before a restart waits while a notice of the last run holds the tag', async () => {
            const f = new Fixture(at(7, 10));
            f.files.set(
                TAG,
                JSON.stringify({
                    visible: 1,
                    visibleKey: 'key-1',
                    desired: { page: 3, origin: 'command', since: at(7, 9) },
                    homeToday: 0,
                }),
            );
            f.states.set(`tags.${TAG}.content.pages`, JSON.stringify(THREE));
            f.noticeHeld = true;
            await f.service.start();
            await f.clock.advance(PAGE_START_DELAY_MS + 1);
            expect(f.sent).to.deep.equal([]);
            f.noticeHeld = false;
            await f.service.afterNotice(TAG);
            expect(f.pages()).to.deep.equal([3]);
        });

        it('forgets the added plan page when the return cannot be sent', async () => {
            const f = new Fixture(at(7, 10, 1));
            await f.setPages(CYCLE);
            f.noticeHeld = true;
            await f.clock.advanceTo(at(7, 10, 15));
            f.noticeHeld = false;
            f.answer = () => ({ ok: false, error: 'AP offline' });
            expect((await f.service.afterNotice(TAG)).ok).to.equal(false);
            expect(f.service.pageOf(TAG)).to.equal(f.service.visibleOf(TAG) || 1);
        });
    });
});

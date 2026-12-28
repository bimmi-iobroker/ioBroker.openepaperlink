import { expect } from 'chai';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RenderAnswer } from '../content/content-service';
import type { TagPress } from '../events/button-events';
import { TagFiles } from '../storage/tag-files';
import { ManualClock } from '../trigger/clock';
import {
    NOTICE_EXPIRE_MS,
    NOTICE_RETRY_MS,
    NOTICE_START_DELAY_MS,
    NoticeService,
    parseNotice,
    type NoticeHost,
    type NoticeTarget,
} from './notice-service';

const MAC = '0000021EAABBCC01';

interface Fake {
    host: NoticeHost;
    states: Map<string, ioBroker.State>;
    files: Map<string, string>;
    renders: { message: Record<string, unknown>; inner: { notice: number } }[];
    returns: number;
    flashes: string[];
    dropped: string[];
    warnings: string[];
    set: (patch: Partial<Settings>) => void;
}

interface Settings {
    maxPerDay: unknown;
    quiet?: number;
    target: NoticeTarget;
    renderAnswer: RenderAnswer;
    returnAnswer: RenderAnswer;
    onAp: boolean;
    ledAnswer: { ok: boolean; error?: string };
    renderGate?: Promise<void>;
    returnGate?: Promise<void>;
}

function fake(clock: ManualClock): Fake {
    const settings: Settings = {
        maxPerDay: 10,
        target: { ok: true, width: 296, height: 128, accent: 'red' },
        renderAnswer: { ok: true, path: 'image' },
        returnAnswer: { ok: true },
        onAp: true,
        ledAnswer: { ok: true },
    };
    const result: Fake = {
        states: new Map(),
        files: new Map(),
        renders: [],
        returns: 0,
        flashes: [],
        dropped: [],
        warnings: [],
        set: patch => Object.assign(settings, patch),
        host: undefined as unknown as NoticeHost,
    };
    result.host = {
        log: { info: () => undefined, debug: () => undefined, warn: text => void result.warnings.push(text) },
        getState: id => Promise.resolve(result.states.get(id)),
        setState: (id, val) => {
            result.states.set(id, { val, ack: true, ts: clock.now(), lc: clock.now(), from: '', q: 0 });
            return Promise.resolve();
        },
        readMemory: mac => Promise.resolve(result.files.get(mac)),
        writeMemory: (mac, text) => {
            result.files.set(mac, text);
            return Promise.resolve();
        },
        deleteMemory: mac => {
            result.files.delete(mac);
            return Promise.resolve();
        },
        tagsWithNotice: () => Promise.resolve([...result.files.keys()]),
        tagMacs: () => [MAC],
        maxPerDay: () => settings.maxPerDay,
        language: () => 'de',
        target: () => Promise.resolve(settings.target),
        quietUntil: () => Promise.resolve(settings.quiet),
        render: async (_mac, message, inner) => {
            result.renders.push({ message, inner });
            await settings.renderGate;
            return settings.renderAnswer;
        },
        returnTo: async () => {
            result.returns++;
            await settings.returnGate;
            return settings.returnAnswer;
        },
        noticeOnAp: () => settings.onAp,
        flash: (_mac, hex) => {
            result.flashes.push(hex);
            return Promise.resolve(settings.ledAnswer);
        },
        dropLed: (_mac, hex) => void result.dropped.push(hex),
    };
    return result;
}

function press(late = false, at = Number.MAX_SAFE_INTEGER): TagPress {
    return { mac: MAC, kind: 'button', button: 1, late, at, count: 1 };
}

function gate(): { promise: Promise<void>; open: () => void } {
    let open = (): void => undefined;
    const promise = new Promise<void>(resolve => (open = resolve));
    return { promise, open };
}

const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

describe('notice service', () => {
    let clock: ManualClock;
    let f: Fake;
    let notices: NoticeService;

    beforeEach(async () => {
        clock = new ManualClock(new Date(2026, 11, 21, 12, 0, 0).getTime());
        f = fake(clock);
        notices = new NoticeService(f.host, clock);
        await notices.start();
    });

    afterEach(() => notices.stop());

    it('sends a notice as image with force, counts it and holds other contents', async () => {
        const answer = await notices.show(MAC, { text: 'Parcel at the door', icon: 'package-variant' });
        expect(answer).to.include({ ok: true, notice: true, seconds: 120, replaced: false });
        expect(f.renders).to.have.length(1);
        expect(f.renders[0].message).to.include({ force: true, forceImage: true });
        expect((f.renders[0].message.layout as { size: unknown }).size).to.deep.equal({ w: 296, h: 128 });
        expect(f.states.get(`tags.${MAC}.content.noticesToday`)?.val).to.equal(1);
        expect(JSON.parse(String(f.states.get(`tags.${MAC}.content.notice`)?.val))).to.include({
            state: 'sending',
            title: 'Hinweis',
            text: 'Parcel at the door',
        });
        expect(notices.held(MAC)).to.equal(true);
    });

    it('builds the card turned for a tag mounted turned by 90 degrees', async () => {
        await f.host.setState(`tags.${MAC}.content.turned`, true);
        await notices.show(MAC, { text: 'Hello' });
        expect((f.renders[0].message.layout as { size: unknown }).size).to.deep.equal({ w: 128, h: 296 });
    });

    it('starts the display time when the tag fetched the notice and returns afterwards', async () => {
        await notices.show(MAC, { text: 'Hello', seconds: 30 });
        const id = f.renders[0].inner.notice;
        await notices.contentEvent(MAC, 'shown', id + 1);
        expect(notices.memoryOf(MAC)?.state).to.equal('sending');
        await clock.advance(60_000);
        await notices.contentEvent(MAC, 'shown', id);
        expect(notices.memoryOf(MAC)?.state).to.equal('showing');
        await clock.advance(29_000);
        expect(f.returns).to.equal(0);
        await clock.advance(1_000);
        expect(f.returns).to.equal(1);
        expect(notices.held(MAC)).to.equal(false);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
        expect(f.files.has(MAC)).to.equal(false);
        expect(f.states.get(`tags.${MAC}.content.notice`)?.val).to.equal('');
    });

    it('expires a notice not fetched within 10 minutes, a late fetch starts no display time', async () => {
        await notices.show(MAC, { text: 'Hello' });
        await clock.advance(NOTICE_EXPIRE_MS);
        expect(f.returns).to.equal(1);
        await notices.contentEvent(MAC, 'shown', f.renders[0].inner.notice);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
        expect(f.states.get(`tags.${MAC}.content.noticesToday`)?.val).to.equal(1);
    });

    it('ends one minute before the sleep time of the AP', async () => {
        f.set({ target: { ok: true, width: 296, height: 128, accent: 'red', sleepsAt: clock.now() + 5 * 60_000 } });
        await notices.show(MAC, { text: 'Hello', seconds: 3600 });
        await notices.contentEvent(MAC, 'shown', f.renders[0].inner.notice);
        await clock.advance(4 * 60_000);
        expect(f.returns).to.equal(1);
    });

    it('refuses at the daily limit, with 0 and keeps 10 without a setting', async () => {
        f.set({ maxPerDay: 2 });
        expect((await notices.show(MAC, { text: 'a' })).ok).to.equal(true);
        expect((await notices.show(MAC, { text: 'b' })).replaced).to.equal(true);
        expect(await notices.show(MAC, { text: 'c' })).to.deep.equal({
            ok: false,
            error: 'notice limit of 2 reached today',
        });
        f.set({ maxPerDay: 0 });
        expect((await notices.show(MAC, { text: 'd' })).error).to.match(/switched off/);
        f.set({ maxPerDay: undefined });
        for (let i = 2; i < 10; i++) {
            expect((await notices.show(MAC, { text: `n${i}` })).ok).to.equal(true);
        }
        expect((await notices.show(MAC, { text: 'eleven' })).error).to.equal('notice limit of 10 reached today');
    });

    it('counts again from 0 on the next day', async () => {
        f.set({ maxPerDay: 1 });
        await notices.show(MAC, { text: 'a' });
        expect((await notices.show(MAC, { text: 'b' })).ok).to.equal(false);
        await clock.advance(13 * 60 * 60_000);
        expect(f.states.get(`tags.${MAC}.content.noticesToday`)?.val).to.equal(0);
        expect((await notices.show(MAC, { text: 'c' })).ok).to.equal(true);
    });

    it('refuses in the quiet time unless ignoreQuiet, and when the AP or the tag cannot take it', async () => {
        f.set({ quiet: new Date(2026, 11, 21, 13, 5).getTime() });
        expect((await notices.show(MAC, { text: 'a' })).error).to.equal('quiet time until 13:05');
        expect((await notices.show(MAC, { text: 'a', ignoreQuiet: true })).ok).to.equal(true);
        f.set({ quiet: undefined, target: { ok: false, error: 'AP offline' } });
        expect(await notices.show(MAC, { text: 'a' })).to.deep.equal({ ok: false, error: 'AP offline' });
        f.set({ target: { ok: true, width: 296, height: 128, accent: 'red' } });
        await f.host.setState(`tags.${MAC}.status.available`, false);
        expect((await notices.show(MAC, { text: 'a' })).error).to.equal('tag not reachable');
        expect(f.renders).to.have.length(1);
    });

    it('keeps a failed return pending, tries again and ends it with the next other content', async () => {
        await notices.show(MAC, { text: 'Hello' });
        f.set({ returnAnswer: { ok: false, error: 'AP offline' } });
        const ended = await notices.end(MAC);
        expect(ended).to.include({ ok: false, ended: true });
        expect(notices.memoryOf(MAC)).to.include({ state: 'returnPending', returnError: 'AP offline' });
        expect(notices.held(MAC)).to.equal(false);
        expect(f.warnings).to.have.length(1);
        await clock.advance(NOTICE_RETRY_MS);
        expect(f.returns).to.equal(2);
        expect(f.warnings).to.have.length(1);
        await notices.contentEvent(MAC, 'sent', undefined);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
    });

    it('tries a pending return at the end of the sleep time the answer names', async () => {
        await notices.show(MAC, { text: 'Hello' });
        f.set({ returnAnswer: { ok: true, skipped: 'apSleep', until: clock.now() + 60_000 } });
        await notices.end(MAC);
        f.set({ returnAnswer: { ok: true } });
        await clock.advance(60_000);
        expect(f.returns).to.equal(2);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
    });

    it('a button press acknowledges: the image after the press is the return', async () => {
        await notices.show(MAC, { text: 'Hello' });
        notices.onPressBefore(press());
        expect(notices.held(MAC)).to.equal(false);
        f.set({ onAp: false });
        await notices.onPressAfter(press());
        expect(f.returns).to.equal(0);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
    });

    it('a button press without an image after it sends the return itself', async () => {
        await notices.show(MAC, { text: 'Hello' });
        notices.onPressBefore(press());
        await notices.onPressAfter(press());
        expect(f.returns).to.equal(1);
    });

    it('a press from before the notice does not acknowledge it', async () => {
        await notices.show(MAC, { text: 'Hello' });
        const since = notices.memoryOf(MAC)!.since;
        notices.onPressBefore(press(false, since - 1000));
        await notices.onPressAfter(press(false, since - 1000));
        expect(notices.held(MAC)).to.equal(true);
        expect(f.returns).to.equal(0);
    });

    it('after another content went out since the press, the notice ends without a return of its own', async () => {
        await notices.show(MAC, { text: 'Hello' });
        notices.onPressBefore(press());
        await notices.contentEvent(MAC, 'sent', undefined);
        await notices.onPressAfter(press());
        expect(f.returns).to.equal(0);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
    });

    it('an end during the send leaves no notice, no LED and no memory behind', async () => {
        const sending = gate();
        f.set({ renderGate: sending.promise });
        const shown = notices.show(MAC, { text: 'Hello', led: true });
        await settle();
        expect((await notices.end(MAC)).ended).to.equal(true);
        sending.open();
        expect((await shown).ok).to.equal(true);
        expect(f.flashes).to.deep.equal([]);
        expect(f.files.has(MAC)).to.equal(false);
        expect(f.states.get(`tags.${MAC}.content.notice`)?.val).to.equal('');
        expect(f.states.get(`tags.${MAC}.content.noticesToday`)?.val).to.equal(1);
    });

    it('two notices at the same time keep the daily limit and the second one stays', async () => {
        f.set({ maxPerDay: 1 });
        const sending = gate();
        f.set({ renderGate: sending.promise });
        const first = notices.show(MAC, { text: 'first' });
        const second = notices.show(MAC, { text: 'second' });
        sending.open();
        const answers = await Promise.all([first, second]);
        expect(answers.map(answer => answer.ok)).to.deep.equal([true, false]);
        expect(answers[1].error).to.equal('notice limit of 1 reached today');
        f.set({ maxPerDay: 5, renderGate: gate().promise });
        const third = notices.show(MAC, { text: 'third' });
        await settle();
        f.set({ renderGate: undefined });
        expect((await notices.show(MAC, { text: 'fourth' })).ok).to.equal(true);
        void third;
        await settle();
        expect(notices.memoryOf(MAC)?.request.text).to.equal('fourth');
        expect(JSON.parse(String(f.files.get(MAC))).request.text).to.equal('fourth');
    });

    it('a second end during the return sends no second return, a new notice then replaces nothing visible', async () => {
        await notices.show(MAC, { text: 'Hello' });
        const back = gate();
        f.set({ returnGate: back.promise });
        const ending = notices.end(MAC);
        expect(await notices.end(MAC)).to.deep.equal({ ok: true, ended: true });
        expect(f.returns).to.equal(1);
        f.set({ returnGate: undefined });
        expect((await notices.show(MAC, { text: 'Next' })).replaced).to.equal(false);
        back.open();
        await ending;
        expect(f.returns).to.equal(1);
    });

    it('sets content.noticesToday of the day before to 0 at midnight, also without a notice since the start', async () => {
        f.states.set(`tags.${MAC}.content.noticesToday`, {
            val: 3,
            ack: true,
            ts: clock.now() - 60_000,
            lc: clock.now(),
            from: '',
            q: 0,
        });
        await clock.advance(13 * 60 * 60_000);
        expect(f.states.get(`tags.${MAC}.content.noticesToday`)?.val).to.equal(0);
    });

    it('a late press changes nothing', async () => {
        await notices.show(MAC, { text: 'Hello' });
        notices.onPressBefore(press(true));
        await notices.onPressAfter(press(true));
        expect(notices.held(MAC)).to.equal(true);
        expect(f.returns).to.equal(0);
    });

    it('a command ends the notice without a return of its own and drops its LED pattern', async () => {
        await notices.show(MAC, { text: 'Hello', led: true });
        expect(f.flashes).to.have.length(1);
        await notices.interrupted(MAC);
        expect(f.returns).to.equal(0);
        expect(notices.memoryOf(MAC)).to.equal(undefined);
        expect(f.dropped).to.deep.equal(f.flashes);
    });

    it('a second notice replaces the first and drops its LED pattern', async () => {
        await notices.show(MAC, { text: 'one', led: { color: '#00ff00' } });
        const second = await notices.show(MAC, { text: 'two' });
        expect(second.replaced).to.equal(true);
        expect(f.dropped).to.deep.equal([f.flashes[0]]);
        expect(f.renders[1].inner.notice).to.be.greaterThan(f.renders[0].inner.notice);
    });

    it('takes the LED colour from the accent colour and answers ledError for a tag without LED', async () => {
        f.set({
            target: { ok: true, width: 296, height: 128, accent: 'yellow' },
            ledAnswer: { ok: false, error: 'no LED' },
        });
        const answer = await notices.show(MAC, { text: 'Hello', led: true });
        expect(answer).to.include({ ok: true, ledError: 'no LED' });
        expect(f.flashes[0].slice(2, 4)).to.not.equal('00');
    });

    it('refuses a bad LED pattern before anything is sent', async () => {
        expect((await notices.show(MAC, { text: 'Hello', led: { count: 99 } })).error).to.match(/^led: count/);
        expect(f.renders).to.have.length(0);
    });

    it('keeps the previous notice when the new one cannot be rendered', async () => {
        await notices.show(MAC, { text: 'one' });
        const first = notices.memoryOf(MAC);
        f.set({ renderAnswer: { ok: false, error: 'rendering failed' } });
        expect((await notices.show(MAC, { text: 'two' })).ok).to.equal(false);
        expect(notices.memoryOf(MAC)).to.equal(first);
        expect(f.states.get(`tags.${MAC}.content.noticesToday`)?.val).to.equal(1);
    });

    it('resends the notice image after a lost image and refuses an unknown symbol', async () => {
        await notices.show(MAC, { text: 'Hello' });
        await notices.resend(MAC);
        expect(f.renders[1].message).to.include({ resend: true, forceImage: true });
        expect(f.renders[1].inner.notice).to.equal(f.renders[0].inner.notice);
        expect((await notices.show(MAC, { text: 'x', icon: 'no-such-symbol' })).error).to.equal(
            'unknown symbol no-such-symbol',
        );
    });

    it('continues after a restart: a notice shown too long returns after the start delay', async () => {
        await notices.show(MAC, { text: 'Hello', seconds: 30 });
        await notices.contentEvent(MAC, 'shown', f.renders[0].inner.notice);
        notices.stop();
        await clock.advance(5 * 60_000);
        const again = new NoticeService(f.host, clock);
        await again.start();
        expect(again.held(MAC)).to.equal(true);
        await clock.advance(NOTICE_START_DELAY_MS - 1);
        expect(f.returns).to.equal(0);
        await clock.advance(1);
        expect(f.returns).to.equal(1);
        again.stop();
    });

    it('continues a notice an older version kept in the file storage, also after the next restart', async () => {
        await notices.show(MAC, { text: 'Hello', seconds: 600 });
        await notices.contentEvent(MAC, 'shown', f.renders[0].inner.notice);
        notices.stop();
        const dir = mkdtempSync(join(tmpdir(), 'oepl-notice-'));
        try {
            const files = new TagFiles(dir);
            const host: NoticeHost = {
                ...f.host,
                readMemory: mac => files.read(mac, 'notice'),
                writeMemory: (mac, text) => files.write(mac, 'notice', text),
                deleteMemory: mac => files.remove(mac, 'notice'),
                tagsWithNotice: () => files.macs('notice'),
            };
            await files.takeOver(
                {
                    list: () => Promise.resolve([...f.files.keys()].map(mac => `${mac}.notice`)),
                    read: name => Promise.resolve(f.files.get(name.slice(0, 16)) ?? ''),
                    remove: name => {
                        f.files.delete(name.slice(0, 16));
                        return Promise.resolve();
                    },
                },
                name => expect.fail(name),
            );
            expect(f.files.size).to.equal(0);
            for (let run = 0; run < 2; run++) {
                const again = new NoticeService(host, clock);
                await again.start();
                expect(again.held(MAC)).to.equal(true);
                await clock.advance(4 * 60_000);
                expect(f.returns).to.equal(0);
                again.stop();
            }
            const last = new NoticeService(host, clock);
            await last.start();
            await clock.advance(2 * 60_000);
            for (let i = 0; i < 20 && f.returns === 0; i++) {
                await new Promise(resolve => setTimeout(resolve, 5));
            }
            expect(f.returns).to.equal(1);
            last.stop();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('noticeEnd without a notice answers ended false', async () => {
        expect(await notices.end(MAC)).to.deep.equal({ ok: true, ended: false });
    });
});

describe('notice request', () => {
    it('checks text, title, layout, seconds, colour and symbol name', () => {
        expect(parseNotice({}, 'en')).to.deep.equal({ ok: false, error: 'text or layout needed' });
        expect(parseNotice({ text: 'x'.repeat(201) }, 'en').ok).to.equal(false);
        expect(parseNotice({ text: 'a', title: 't'.repeat(61) }, 'en').ok).to.equal(false);
        expect(parseNotice({ text: 'a', layout: 'x' }, 'en')).to.deep.equal({
            ok: false,
            error: 'text and layout exclude each other',
        });
        expect(parseNotice({ text: 'a', seconds: 5 }, 'en').ok).to.equal(false);
        expect(parseNotice({ text: 'a', seconds: 0 }, 'en').ok).to.equal(true);
        for (const seconds of [null, '']) {
            const parsed = parseNotice({ text: 'a', seconds }, 'en');
            expect(parsed.ok && parsed.request.seconds).to.equal(120);
        }
        expect(parseNotice({ text: 'a', seconds: 86_401 }, 'en').ok).to.equal(false);
        expect(parseNotice({ text: 'a', color: 'red' }, 'en').ok).to.equal(false);
        expect(parseNotice({ text: 'a', icon: 'Door Bell' }, 'en').ok).to.equal(false);
        const ok = parseNotice({ text: ' Hello ', layout: '' }, 'en');
        expect(ok).to.deep.equal({
            ok: true,
            request: { title: 'Notice', text: 'Hello', color: 'accent', seconds: 120, ignoreQuiet: false },
        });
        const layout = parseNotice({ layout: 'door', params: { who: 'x' }, title: 'Door' }, 'de');
        expect(layout.ok && layout.request).to.include({ title: 'Door', layout: 'door' });
    });
});

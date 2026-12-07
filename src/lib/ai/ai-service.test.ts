import { expect } from 'chai';
import { AI_WEATHER_RULES } from '../../../packages/render/src/ai-prompt';
import type { Rgb } from '../../../packages/render/src/colors';
import type { ImageElement, StateSnapshot } from '../../../packages/render/src/model';
import { AiService, type AiConfig, type AiHost } from './ai-service';
import { AiImageStore, fitImage } from './image-store';
import { AiServiceError, type AiImageRequest, type AiImageResult } from './providers';

const BW: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0] };
const BWR: Record<string, Rgb> = { ...BW, red: [255, 0, 0] };
const GEMINI_KEY = ['AI', 'za', 'k'.repeat(35)].join('');

const ELEMENT: ImageElement = {
    type: 'image',
    id: 'picture',
    x: 0,
    y: 0,
    w: 40,
    h: 20,
    adapter: 'openepaperlink.0',
    path: 'ai/weather-picture.png',
    ai: { source: { state: 'w.0.text' }, rules: AI_WEATHER_RULES },
};

function weather(text: string): Record<string, StateSnapshot> {
    return { 'w.0.text': { val: text } };
}

let now = new Date(2026, 11, 6, 5, 0, 0).getTime();

class FakeHost implements AiHost {
    public readonly namespace = 'openepaperlink.0';
    public readonly files = new Map<string, Buffer | string>();
    public readonly states = new Map<string, ioBroker.State>();
    public readonly warnings: string[] = [];
    public readonly notifications: string[] = [];
    public readonly log = {
        warn: (text: string): void => void this.warnings.push(text),
        info: (): void => undefined,
        debug: (): void => undefined,
    };

    public constructor(public config: AiConfig = { aiGeminiKey: GEMINI_KEY }) {}

    public readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer }> {
        const file = this.files.get(`${adapter}/${path}`);
        return file === undefined ? Promise.reject(new Error('Not exists')) : Promise.resolve({ file });
    }

    public writeFileAsync(adapter: string, path: string, data: Buffer | string): Promise<void> {
        this.files.set(`${adapter}/${path}`, data);
        return Promise.resolve();
    }

    public delFileAsync(adapter: string, path: string): Promise<void> {
        this.files.delete(`${adapter}/${path}`);
        return Promise.resolve();
    }

    public getStateAsync(id: string): Promise<ioBroker.State | null> {
        return Promise.resolve(this.states.get(id) ?? null);
    }

    public setState(id: string, val: ioBroker.StateValue): void {
        this.states.set(id, { val, ack: true, ts: now, lc: now, from: '' });
    }

    public notify(message: string): void {
        this.notifications.push(message);
    }
}

function picture(shade: number): AiImageResult {
    return { image: { width: 80, height: 40, rgb: new Uint8Array(80 * 40 * 3).fill(shade) }, costUsd: 0.034 };
}

function fakeGenerate(answers: (AiImageResult | AiServiceError)[] = []): {
    fn: (request: AiImageRequest) => Promise<AiImageResult>;
    calls: AiImageRequest[];
    release?: () => void;
} {
    const calls: AiImageRequest[] = [];
    let shade = 10;
    return {
        calls,
        fn: (request: AiImageRequest) => {
            calls.push(request);
            const answer = answers.shift() ?? picture((shade += 10));
            return answer instanceof AiServiceError ? Promise.reject(answer) : Promise.resolve(answer);
        },
    };
}

async function service(
    host = new FakeHost(),
    generate = fakeGenerate(),
): Promise<{ ai: AiService; host: FakeHost; generate: ReturnType<typeof fakeGenerate> }> {
    const ai = new AiService(host, { now: () => now, generate: generate.fn });
    await ai.start();
    return { ai, host, generate };
}

const send = (
    text: string,
    extra: Partial<Parameters<AiService['imageFor']>[0]> = {},
): Parameters<AiService['imageFor']>[0] => ({
    element: ELEMENT,
    palette: BWR,
    states: weather(text),
    mayGenerate: true,
    writeFile: true,
    ...extra,
});

describe('AI picture service', () => {
    beforeEach(() => {
        now = new Date(2026, 11, 6, 5, 0, 0).getTime();
    });

    describe('standard off', () => {
        it('sends no request without a key and gives no picture', async () => {
            const { ai, generate } = await service(new FakeHost({}));
            const answer = await ai.imageFor(send('Sonnig'));
            expect(generate.calls).to.have.length(0);
            expect(answer.image).to.equal(undefined);
            expect(answer.errorKind).to.equal('key');
            expect(ai.status().hasKey).to.deep.equal({ gemini: false, openai: false });
        });

        it('sends no request for a render that will not send', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(send('Sonnig', { mayGenerate: false }));
            expect(generate.calls).to.have.length(0);
        });
    });

    describe('new motif or stored picture (switch "reuse")', () => {
        it('reuse off: same prompt keeps the picture without request, a changed prompt always asks', async () => {
            const { ai, generate } = await service();
            const first = await ai.imageFor(send('Sonnig'));
            expect(first.requested).to.equal(true);
            expect(first.image).to.include({ width: 40, height: 20 });
            const again = await ai.imageFor(send('Sonnig'));
            expect([again.requested, again.cached]).to.deep.equal([false, true]);
            await ai.imageFor(send('Regen'));
            const back = await ai.imageFor(send('Sonnig'));
            expect(back.requested).to.equal(true);
            expect(generate.calls).to.have.length(3);
            expect(back.image!.rgb[0]).not.to.equal(first.image!.rgb[0]);
        });

        it('reuse on: a prompt seen before takes the cached picture without request', async () => {
            const element = { ...ELEMENT, ai: { ...ELEMENT.ai!, reuse: true } };
            const { ai, generate } = await service();
            const first = await ai.imageFor(send('Sonnig', { element }));
            await ai.imageFor(send('Regen', { element }));
            const back = await ai.imageFor(send('Sonnig', { element }));
            expect([back.requested, back.cached]).to.deep.equal([false, true]);
            expect(back.image!.rgb[0]).to.equal(first.image!.rgb[0]);
            expect(generate.calls).to.have.length(2);
        });

        it('tells the editor whether the button would answer without a request', async () => {
            const { ai } = await service();
            const known = (text: string, element = ELEMENT): { prompt?: string; cached: boolean } =>
                ai.known({ element, palette: BWR, states: weather(text) });
            expect(known('Sonnig').cached).to.equal(false);
            await ai.imageFor(send('Sonnig'));
            expect(known('Sonnig')).to.include({ cached: true });
            expect(known('Sonnig').prompt).to.contain('Use only');
            await ai.imageFor(send('Regen'));
            expect(known('Sonnig').cached).to.equal(false);
            const element = { ...ELEMENT, ai: { ...ELEMENT.ai!, reuse: true } };
            expect(known('Sonnig', element).cached).to.equal(true);
        });

        it('"fresh" asks for a new motif also for the same prompt', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(send('Sonnig'));
            const fresh = await ai.imageFor(send('Sonnig', { fresh: true }));
            expect(fresh.requested).to.equal(true);
            expect(generate.calls).to.have.length(2);
        });

        it('keeps one picture per palette and never shows the picture of another palette', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(send('Sonnig'));
            const bw = await ai.imageFor(send('Sonnig', { palette: BW, mayGenerate: false }));
            expect(bw.image).to.equal(undefined);
            await ai.imageFor(send('Sonnig', { palette: BW }));
            expect(generate.calls.map(call => call.prompt.includes('red'))).to.deep.equal([true, false]);
        });

        it('shows the last picture of the palette without states (preview) and falls back to the element file', async () => {
            const host = new FakeHost();
            const { ai } = await service(host);
            const preview = await ai.imageFor({ element: ELEMENT, palette: BWR });
            expect(preview.image).to.equal(undefined);
            await ai.imageFor(send('Sonnig'));
            expect(host.files.has('openepaperlink.0/ai/weather-picture.png')).to.equal(true);
            const shown = await ai.imageFor({ element: ELEMENT, palette: BWR });
            expect(shown.image).to.include({ width: 40, height: 20 });
            const otherPalette = await ai.imageFor({ element: ELEMENT, palette: BW });
            expect(otherPalette.image).to.include({ width: 40, height: 20 });
        });

        it('writes the element file only when asked and only when the picture changed', async () => {
            const host = new FakeHost();
            const { ai } = await service(host);
            await ai.imageFor(send('Sonnig', { writeFile: false }));
            expect(host.files.has('openepaperlink.0/ai/weather-picture.png')).to.equal(false);
            await ai.imageFor(send('Sonnig'));
            const written = host.files.get('openepaperlink.0/ai/weather-picture.png');
            host.files.set('openepaperlink.0/ai/weather-picture.png', 'marker');
            await ai.imageFor(send('Sonnig'));
            expect(host.files.get('openepaperlink.0/ai/weather-picture.png')).to.equal('marker');
            expect(written).to.be.instanceOf(Buffer);
        });
    });

    describe('several tags and stored pictures', () => {
        it('remembers the shown picture per tag: one layout on two tags with two prompts asks once per prompt', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(send('Sonnig', { scope: 'AA01' }));
            await ai.imageFor(send('Regen', { scope: 'AA02' }));
            const again = await ai.imageFor(send('Sonnig', { scope: 'aa01' }));
            await ai.imageFor(send('Regen', { scope: 'AA02' }));
            expect(generate.calls).to.have.length(2);
            expect(again.requested).to.equal(false);
            const shownA = await ai.imageFor({ element: ELEMENT, palette: BWR, scope: 'AA01' });
            const shownB = await ai.imageFor({ element: ELEMENT, palette: BWR, scope: 'AA02' });
            expect(shownA.image!.rgb[0]).to.not.equal(shownB.image!.rgb[0]);
            expect(
                ai.known({ element: ELEMENT, palette: BWR, states: weather('Regen'), scope: 'AA02' }).cached,
            ).to.equal(true);
            expect(
                ai.known({ element: ELEMENT, palette: BWR, states: weather('Regen'), scope: 'AA01' }).cached,
            ).to.equal(true);
            await ai.imageFor(send('Schnee', { scope: 'AA01' }));
            expect(
                ai.known({ element: ELEMENT, palette: BWR, states: weather('Regen'), scope: 'AA01' }).cached,
            ).to.equal(false);
        });

        it('asks once when the same prompt comes again while the first picture is still being stored', async () => {
            const host = new FakeHost();
            let open: (() => void) | undefined;
            const write = host.writeFileAsync.bind(host);
            host.writeFileAsync = (adapter: string, path: string, data: Buffer | string): Promise<void> =>
                path.startsWith('ai/cache/') && path.endsWith('.png') && !open
                    ? new Promise<void>(resolve => {
                          open = () => void write(adapter, path, data).then(resolve);
                      })
                    : write(adapter, path, data);
            const { ai, generate } = await service(host);
            const first = ai.imageFor(send('Sonnig', { scope: 'AA01' }));
            for (let i = 0; i < 20 && !open; i++) {
                await new Promise(resolve => setImmediate(resolve));
            }
            expect(open, 'store write started').to.not.equal(undefined);
            const second = ai.imageFor(send('Sonnig', { scope: 'AA02' }));
            await new Promise(resolve => setImmediate(resolve));
            open!();
            await Promise.all([first, second]);
            expect(generate.calls).to.have.length(1);
            expect(ai.status().requestsToday).to.equal(1);
            expect(Number(host.states.get('ai.costToday')?.val)).to.equal(0.034);
        });

        it('keeps a paid picture and does not block the provider when storing it fails', async () => {
            const host = new FakeHost();
            const write = host.writeFileAsync.bind(host);
            const { ai, generate } = await service(host);
            host.writeFileAsync = (adapter: string, path: string, data: Buffer | string): Promise<void> =>
                path.startsWith('ai/cache/') ? Promise.reject(new Error('disk full')) : write(adapter, path, data);
            const answer = await ai.imageFor(send('Sonnig'));
            expect(answer.image).to.not.equal(undefined);
            expect(answer.requested).to.equal(true);
            expect(ai.status().blockedUntil).to.equal(0);
            expect(host.warnings.join(' ')).to.contain('disk full');
            host.writeFileAsync = write;
            await ai.imageFor(send('Regen'));
            expect(generate.calls).to.have.length(2);
        });

        it('starts even when the store cannot be written', async () => {
            const host = new FakeHost();
            host.writeFileAsync = (): Promise<void> => Promise.reject(new Error('no meta object'));
            const ai = new AiService(host, { now: () => now, generate: fakeGenerate().fn });
            await ai.start();
            expect(host.warnings.join(' ')).to.contain('no meta object');
        });
    });

    describe('fresh picture of a prompt goes to the tags (D18)', () => {
        type Input = Parameters<AiService['imageFor']>[0];
        const button = (text: string, extra: Partial<Input> = {}): Input => send(text, { ...extra });
        const tag = (text: string, mac: string, extra: Partial<Input> = {}): Input =>
            send(text, { scope: mac, ...extra });

        it('reuse off: the button without a tag, then a send to a tag of the same palette asks once', async () => {
            const host = new FakeHost();
            const { ai, generate } = await service(host);
            const made = await ai.imageFor(button('Sonnig', { writeFile: false }));
            expect(host.files.has('openepaperlink.0/ai/weather-picture.png')).to.equal(false);
            const sent = await ai.imageFor(tag('Sonnig', 'AA01'));
            expect(generate.calls).to.have.length(1);
            expect([sent.requested, sent.cached]).to.deep.equal([false, true]);
            expect(sent.image!.rgb[0]).to.equal(made.image!.rgb[0]);
            expect(host.states.get('ai.requestsToday')?.val).to.equal(1);
            expect(host.states.get('ai.costToday')?.val).to.equal(0.034);
            expect(host.files.has('openepaperlink.0/ai/weather-picture.png')).to.equal(true);
            const shown = await ai.imageFor({ element: ELEMENT, palette: BWR, scope: 'AA01' });
            expect(shown.image!.rgb[0]).to.equal(made.image!.rgb[0]);
        });

        it('reuse on: the button, then a send asks once', async () => {
            const element = { ...ELEMENT, ai: { ...ELEMENT.ai!, reuse: true } };
            const { ai, generate } = await service();
            await ai.imageFor(button('Sonnig', { element }));
            await ai.imageFor(tag('Sonnig', 'AA01', { element }));
            expect(generate.calls).to.have.length(1);
        });

        it('the button with tag A, then a send to tag B of the same palette asks once', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(tag('Sonnig', 'AA01'));
            const b = await ai.imageFor(tag('Sonnig', 'AA02'));
            expect(generate.calls).to.have.length(1);
            expect(b.requested).to.equal(false);
        });

        it('another palette or a changed prompt still asks', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(button('Sonnig'));
            await ai.imageFor(tag('Sonnig', 'AA01', { palette: BW }));
            await ai.imageFor(tag('Regen', 'AA02'));
            expect(generate.calls).to.have.length(3);
        });

        it('keeps the picture over a restart', async () => {
            const host = new FakeHost();
            const first = await service(host);
            await first.ai.imageFor(button('Sonnig'));
            const second = await service(host, first.generate);
            const sent = await second.ai.imageFor(tag('Sonnig', 'AA01'));
            expect(first.generate.calls).to.have.length(1);
            expect(sent.requested).to.equal(false);
        });

        it('does not take an older picture once the tag showed another one since', async () => {
            const { ai, generate } = await service();
            await ai.imageFor(button('Sonnig'));
            await ai.imageFor(tag('Regen', 'AA01'));
            const back = await ai.imageFor(tag('Sonnig', 'AA01'));
            expect(back.requested).to.equal(true);
            expect(generate.calls).to.have.length(3);
        });

        it('takes the picture also for a render that will not send, without counting', async () => {
            const host = new FakeHost();
            const { ai, generate } = await service(host);
            const made = await ai.imageFor(button('Sonnig'));
            const sent = await ai.imageFor(tag('Sonnig', 'AA01', { mayGenerate: false }));
            expect(sent.requested).to.equal(false);
            expect(sent.image!.rgb[0]).to.equal(made.image!.rgb[0]);
            expect(generate.calls).to.have.length(1);
            expect(host.states.get('ai.requestsToday')?.val).to.equal(1);
        });

        it('asks when the stored picture is not readable', async () => {
            const host = new FakeHost();
            const { ai, generate } = await service(host);
            await ai.imageFor(button('Sonnig'));
            for (const name of [...host.files.keys()].filter(name => /cache\/[0-9a-f]{16}\.png$/.test(name))) {
                host.files.delete(name);
            }
            const sent = await ai.imageFor(tag('Sonnig', 'AA01'));
            expect(sent.requested).to.equal(true);
            expect(generate.calls).to.have.length(2);
        });

        it('a new motif of the button reaches a tag that showed the same prompt', async () => {
            const { ai } = await service();
            const old = await ai.imageFor(tag('Sonnig', 'AA01'));
            const fresh = await ai.imageFor(button('Sonnig', { fresh: true }));
            const sent = await ai.imageFor(tag('Sonnig', 'AA01'));
            expect(fresh.image!.rgb[0]).not.to.equal(old.image!.rgb[0]);
            expect(sent.image!.rgb[0]).to.equal(fresh.image!.rgb[0]);
        });

        it('shows the taken picture also when remembering it fails, with a warning', async () => {
            const host = new FakeHost();
            const { ai, generate } = await service(host);
            const made = await ai.imageFor(button('Sonnig'));
            const write = host.writeFileAsync.bind(host);
            host.writeFileAsync = (adapter, path, data) =>
                path.endsWith('index.json') ? Promise.reject(new Error('disk full')) : write(adapter, path, data);
            const sent = await ai.imageFor(tag('Sonnig', 'AA01'));
            expect(sent.image!.rgb[0]).to.equal(made.image!.rgb[0]);
            expect(generate.calls).to.have.length(1);
            expect(host.warnings.join()).to.contain('disk full');
        });

        it('tells the editor that the button of tag A would take the picture without a request', async () => {
            const { ai } = await service();
            await ai.imageFor(button('Sonnig'));
            const known = ai.known({ element: ELEMENT, palette: BWR, states: weather('Sonnig'), scope: 'AA01' });
            expect(known.cached).to.equal(true);
        });

        it('takes no picture of a store written by 0.3.0 (no counters)', async () => {
            const host = new FakeHost();
            const first = await service(host);
            await first.ai.imageFor(button('Sonnig'));
            const index = JSON.parse(String(host.files.get('openepaperlink.0/ai/cache/index.json'))) as {
                entries: Record<string, Record<string, unknown>>;
                last: unknown;
                files: unknown;
                rejected: unknown;
            };
            const v030 = { entries: index.entries, last: index.last, files: index.files, rejected: index.rejected };
            for (const entry of Object.values(v030.entries)) {
                delete entry.seq;
            }
            host.files.set('openepaperlink.0/ai/cache/index.json', JSON.stringify(v030));
            const second = await service(host, first.generate);
            const sent = await second.ai.imageFor(tag('Sonnig', 'AA01'));
            expect(sent.requested).to.equal(true);
            const again = await second.ai.imageFor(tag('Sonnig', 'AA02'));
            expect(again.requested).to.equal(false);
        });

        it('takes no old picture after going back to 0.3.0 and forward again', async () => {
            const host = new FakeHost();
            const first = await service(host);
            await first.ai.imageFor(tag('Sonnig', 'AA01'));
            await first.ai.imageFor(tag('Regen', 'AA01'));
            const file = 'openepaperlink.0/ai/cache/index.json';
            const saved = JSON.parse(String(host.files.get(file))) as Record<string, unknown>;
            const v030 = { entries: saved.entries, last: saved.last, files: saved.files, rejected: saved.rejected };
            host.files.set(file, JSON.stringify(v030));
            const back = await service(host, first.generate);
            const sent = await back.ai.imageFor(tag('Sonnig', 'AA01'));
            expect(sent.requested).to.equal(true);
            expect(first.generate.calls).to.have.length(3);
        });

        it('loads a broken order without forgetting the shown pictures', async () => {
            const host = new FakeHost();
            const first = await service(host);
            await first.ai.imageFor(tag('Sonnig', 'AA01'));
            const file = 'openepaperlink.0/ai/cache/index.json';
            const saved = JSON.parse(String(host.files.get(file))) as Record<string, unknown>;
            host.files.set(
                file,
                JSON.stringify({
                    ...saved,
                    entries: { ...(saved.entries as object), nothing: null },
                    shownSeq: { x: 'a' },
                }),
            );
            const second = await service(host, first.generate);
            const again = await second.ai.imageFor(tag('Sonnig', 'AA01'));
            expect(again.requested).to.equal(false);
        });
    });

    describe('daily limit', () => {
        it('counts every request, also failed ones, and stops at the limit', async () => {
            const host = new FakeHost({ aiGeminiKey: GEMINI_KEY, aiMaxRequestsPerDay: 2 });
            const { ai, generate } = await service(host, fakeGenerate([new AiServiceError('response', 'broken')]));
            await ai.imageFor(send('Sonnig'));
            now += 16 * 60_000;
            await ai.imageFor(send('Regen'));
            const third = await ai.imageFor(send('Nebel'));
            expect(generate.calls).to.have.length(2);
            expect(third.error).to.contain('daily limit of 2');
            expect(host.states.get('ai.requestsToday')?.val).to.equal(2);
            expect(host.warnings.filter(text => text.includes('daily limit'))).to.have.length(1);
        });

        it('reserves the place before the request: two parallel requests at limit minus one give one request', async () => {
            const host = new FakeHost({ aiGeminiKey: GEMINI_KEY, aiMaxRequestsPerDay: 1 });
            const { ai, generate } = await service(host);
            await Promise.all([ai.imageFor(send('Sonnig')), ai.imageFor(send('Regen'))]);
            expect(generate.calls).to.have.length(1);
        });

        it('bundles the same prompt of two tags into one request', async () => {
            const { ai, generate } = await service();
            const [a, b] = await Promise.all([ai.imageFor(send('Sonnig')), ai.imageFor(send('Sonnig'))]);
            expect(generate.calls).to.have.length(1);
            expect(a.image!.rgb[0]).to.equal(b.image!.rgb[0]);
            expect(ai.status().requestsToday).to.equal(1);
        });

        it('keeps the count over a restart on the same day and starts again the next day', async () => {
            const host = new FakeHost({ aiGeminiKey: GEMINI_KEY, aiMaxRequestsPerDay: 1 });
            await (await service(host)).ai.imageFor(send('Sonnig'));
            const restarted = await service(host);
            await restarted.ai.imageFor(send('Regen'));
            expect(restarted.generate.calls).to.have.length(0);
            now += 24 * 3600_000;
            const tomorrow = await service(host);
            await tomorrow.ai.imageFor(send('Regen'));
            expect(tomorrow.generate.calls).to.have.length(1);
        });
    });

    describe('errors and blocks', () => {
        it('blocks the provider after a wrong key until restart, keeps the picture and notifies once a day', async () => {
            const generate = fakeGenerate([picture(50), new AiServiceError('key', `bad key ${GEMINI_KEY}`)]);
            const { ai, host } = await service(new FakeHost(), generate);
            await ai.imageFor(send('Sonnig'));
            const failed = await ai.imageFor(send('Regen'));
            expect(failed.errorKind).to.equal('key');
            expect(failed.image!.rgb[0]).to.equal(50);
            now += 48 * 3600_000 - 1;
            await ai.imageFor(send('Nebel'));
            expect(generate.calls).to.have.length(2);
            expect(host.notifications).to.have.length(1);
            expect(String(host.states.get('ai.lastError')?.val)).to.equal('key: bad key ***');
            expect(host.states.get('ai.blockedUntil')?.val).to.equal(-1);
            expect(ai.status().blockedUntil).to.equal(-1);
            expect(host.warnings.join(' ')).not.to.contain(GEMINI_KEY);
        });

        it('tells the editor about a block of the provider, not about the block of a single prompt (UA-18)', async () => {
            const generate = fakeGenerate([new AiServiceError('request', 'bad prompt')]);
            const { ai } = await service(new FakeHost(), generate);
            await ai.imageFor(send('Sonnig'));
            expect(ai.status().blockedUntil).to.equal(-1);
            expect(ai.status().providerBlockedUntil).to.equal(0);
        });

        it('gives -1 as block of the provider after a wrong key (UA-18)', async () => {
            const generate = fakeGenerate([new AiServiceError('key', 'bad key')]);
            const { ai } = await service(new FakeHost(), generate);
            await ai.imageFor(send('Sonnig'));
            expect(ai.status().providerBlockedUntil).to.equal(-1);
        });

        it('gives the latest of the provider and the model block, because both stop a request (UA-18)', async () => {
            const { ai } = await service(new FakeHost(), fakeGenerate([]));
            const status = ai.status();
            const blocks = (ai as unknown as { blocks: Map<string, number> }).blocks;
            blocks.set(status.provider, now + 60_000);
            blocks.set(`${status.provider}/${status.model}`, Number.MAX_SAFE_INTEGER);
            expect(ai.status().providerBlockedUntil).to.equal(-1);
        });

        it('blocks after a rate limit for 15 minutes, without a notification', async () => {
            const generate = fakeGenerate([new AiServiceError('rate', 'slow')]);
            const { ai, host } = await service(new FakeHost(), generate);
            await ai.imageFor(send('Sonnig'));
            await ai.imageFor(send('Regen'));
            expect(generate.calls).to.have.length(1);
            now += 15 * 60_000 + 1;
            await ai.imageFor(send('Regen'));
            expect(generate.calls).to.have.length(2);
            expect(host.notifications).to.have.length(0);
        });

        it('blocks a refused prompt until midnight, other prompts still go', async () => {
            const generate = fakeGenerate([new AiServiceError('rejected', 'no')]);
            const { ai } = await service(new FakeHost(), generate);
            await ai.imageFor(send('Gewitter'));
            await ai.imageFor(send('Gewitter'));
            await ai.imageFor(send('Regen'));
            expect(generate.calls).to.have.length(2);
            now += 20 * 3600_000;
            await ai.imageFor(send('Gewitter'));
            expect(generate.calls).to.have.length(3);
        });

        it('blocks after an exhausted quota until midnight', async () => {
            const generate = fakeGenerate([new AiServiceError('quota', 'empty')]);
            const { ai, host } = await service(new FakeHost(), generate);
            await ai.imageFor(send('Sonnig'));
            now += 18 * 3600_000;
            await ai.imageFor(send('Regen'));
            expect(generate.calls).to.have.length(1);
            expect(host.notifications).to.have.length(1);
            now += 2 * 3600_000;
            await ai.imageFor(send('Regen'));
            expect(generate.calls).to.have.length(2);
        });

        it('aborts running requests on stop', async () => {
            let signal: AbortSignal | undefined;
            const ai = new AiService(new FakeHost(), {
                now: () => now,
                generate: request => {
                    signal = request.signal;
                    return new Promise((_resolve, reject) =>
                        request.signal?.addEventListener('abort', () =>
                            reject(new AiServiceError('unreachable', 'aborted')),
                        ),
                    );
                },
            });
            await ai.start();
            const pending = ai.imageFor(send('Sonnig'));
            await new Promise(resolve => setImmediate(resolve));
            ai.stop();
            expect((await pending).errorKind).to.equal('unreachable');
            expect(signal?.aborted).to.equal(true);
        });
    });

    describe('picture store', () => {
        it('fits a picture by cutting the middle and averaging boxes', () => {
            const rgb = new Uint8Array(4 * 2 * 3);
            [0, 1, 2, 3].forEach(x => [0, 1].forEach(y => rgb.fill(x * 60, (y * 4 + x) * 3, (y * 4 + x) * 3 + 3)));
            const fitted = fitImage({ width: 4, height: 2, rgb }, 1, 1);
            expect(Array.from(fitted.rgb)).to.deep.equal([90, 90, 90]);
            const wide = fitImage({ width: 4, height: 2, rgb }, 2, 1);
            expect([wide.rgb[0], wide.rgb[3]]).to.deep.equal([30, 150]);
        });

        it('cleans up the oldest pictures beyond the byte limit, never one that is shown', async () => {
            const host = new FakeHost();
            const store = new AiImageStore(host, 'openepaperlink.0', 1);
            await store.load();
            const image = { width: 2, height: 2, rgb: new Uint8Array(12) };
            await store.put('aaaaaaaaaaaaaaaa', image, { provider: 'gemini', model: 'm' }, 1);
            await store.show('slot', 'aaaaaaaaaaaaaaaa');
            await store.put('bbbbbbbbbbbbbbbb', image, { provider: 'gemini', model: 'm' }, 2);
            await store.put('cccccccccccccccc', image, { provider: 'gemini', model: 'm' }, 3);
            expect(store.has('aaaaaaaaaaaaaaaa')).to.equal(true);
            expect(store.has('bbbbbbbbbbbbbbbb')).to.equal(false);
            expect(host.files.has('openepaperlink.0/ai/cache/bbbbbbbbbbbbbbbb.png')).to.equal(false);
            const index = String(host.files.get('openepaperlink.0/ai/cache/index.json'));
            expect(index).not.to.contain('Sonnig');
        });
    });
});

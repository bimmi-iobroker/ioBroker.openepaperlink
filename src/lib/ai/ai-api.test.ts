import { expect } from 'chai';
import type { ImageElement } from '../../../packages/render/src/model';
import { AiApi, type AiApiHost } from './ai-api';
import type { AiImageInput, AiStatus } from './ai-service';

const ELEMENT: ImageElement = {
    type: 'image',
    id: 'p',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    adapter: 'openepaperlink.0',
    path: 'ai/l-p.png',
    ai: { rules: [{ prompt: 'A cat.' }] },
};

const STATUS: AiStatus = {
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite-image',
    hasKey: { gemini: true, openai: false },
    requestsToday: 1,
    limit: 6,
    blockedUntil: 0,
    providerBlockedUntil: 0,
    lastError: '',
    lastImage: 0,
};

function host(): AiApiHost & { calls: AiImageInput[] } {
    const calls: AiImageInput[] = [];
    return {
        calls,
        ai: {
            status: () => STATUS,
            known: () => ({ prompt: 'A cat. Use only black, white, and red.', cached: true }),
            imageFor: input => {
                calls.push(input);
                return Promise.resolve({
                    image: { width: 10, height: 10, rgb: new Uint8Array(300) },
                    prompt: 'A cat.',
                    cached: false,
                    requested: true,
                    costUsd: 0.03,
                });
            },
        },
        aiInput: input =>
            input.element === 'p'
                ? Promise.resolve({ element: ELEMENT, palette: {}, states: {} })
                : Promise.reject(new Error('no AI picture element "x" in the layout')),
    };
}

describe('AI picture commands', () => {
    it('answers the status without keys', async () => {
        const answer = await new AiApi(host()).handle('aiStatus', {});
        expect(answer).to.include({ ok: true, provider: 'gemini', requestsToday: 1 });
        expect(JSON.stringify(answer)).not.to.match(/AIza|sk-/);
    });

    it('gives the finished prompt and refuses an unknown element', async () => {
        const api = new AiApi(host());
        expect(await api.handle('aiPrompt', { layout: 'l', element: 'p' })).to.deep.equal({
            ok: true,
            prompt: 'A cat. Use only black, white, and red.',
            cached: true,
        });
        expect(await api.handle('aiPrompt', { layout: 'l', element: 'x' })).to.deep.include({ ok: false });
    });

    it('generates with permission to ask and to write the element file, "fresh" only when given', async () => {
        const fake = host();
        const api = new AiApi(fake);
        const answer = await api.handle('aiGenerate', { layout: 'l', element: 'p' });
        expect(answer).to.deep.equal({ ok: true, prompt: 'A cat.', cached: false, requested: true, costUsd: 0.03 });
        await api.handle('aiGenerate', { layout: 'l', element: 'p', fresh: true, mac: '0000021eaabbccdd' });
        expect(fake.calls.map(call => [call.mayGenerate, call.writeFile, call.fresh, call.scope])).to.deep.equal([
            [true, true, false, undefined],
            [true, true, true, '0000021EAABBCCDD'],
        ]);
    });

    it('ignores other commands', async () => {
        expect(await new AiApi(host()).handle('render', {})).to.equal(undefined);
    });
});

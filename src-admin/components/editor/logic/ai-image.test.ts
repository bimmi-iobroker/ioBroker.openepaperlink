import { expect } from 'chai';
import { describe, it } from 'mocha';
import { AI_WEATHER_RULES } from '../../../../packages/render/src/ai-prompt';
import type { ImageElement, Layout } from '../../../../packages/render/src/model';
import {
    AI_CUSTOM_RULES,
    aiErrorText,
    aiGenerateLocked,
    aiUnlockDelay,
    aiPreviewPrompt,
    aiTemplateOf,
    hasNumericAiValue,
    missingAiPictures,
    newAiElement,
} from './ai-image';

const element = (id: string, extra: Partial<ImageElement> = {}): ImageElement => ({
    type: 'image',
    id,
    x: 0,
    y: 0,
    w: 296,
    h: 128,
    adapter: 'openepaperlink.0',
    path: `ai/l-${id}.png`,
    ai: { source: { state: 'w.0.text' }, rules: AI_WEATHER_RULES },
    ...extra,
});

describe('editor AI picture', () => {
    it('creates an AI picture over the whole label with the weather template, reuse off', () => {
        const created = newAiElement({ w: 384, h: 168 }, 'openepaperlink.1');
        expect(created).to.deep.include({ type: 'image', x: 0, y: 0, w: 384, h: 168, adapter: 'openepaperlink.1' });
        expect(created.ai?.rules).to.deep.equal(AI_WEATHER_RULES);
        expect(created.ai?.reuse).to.equal(undefined);
        expect(created.ai?.source).to.equal(undefined);
    });

    it('knows the template of the rules', () => {
        expect(aiTemplateOf(AI_WEATHER_RULES)).to.equal('weather');
        expect(aiTemplateOf(AI_CUSTOM_RULES)).to.equal('custom');
        expect(aiTemplateOf([{ prompt: 'A dog.' }])).to.equal('custom');
    });

    it('lists AI pictures without a stored picture, never normal images', () => {
        const layout: Layout = {
            schema: 1,
            elements: [
                element('a'),
                element('b'),
                { type: 'group', id: 'g', x: 0, y: 0, elements: [element('c')] },
                { type: 'image', id: 'n', x: 0, y: 0, w: 1, h: 1, adapter: '0_userdata.0', path: 'x.png' },
            ],
        };
        expect(missingAiPictures(layout, { 'openepaperlink.0/ai/l-b.png': {} })).to.deep.equal(['a', 'c']);
        expect(missingAiPictures(layout, undefined)).to.deep.equal([]);
    });

    it('builds the finished prompt in the browser with the palette of the preview, without a tag black, white, red', () => {
        const values = { 'w.0.text': { val: 'Leichter Regen' } };
        const bw = aiPreviewPrompt(element('a'), { white: [255, 255, 255], black: [0, 0, 0] }, values);
        expect(bw).to.contain('children with umbrellas').and.to.contain('black and white');
        expect(aiPreviewPrompt(element('a'), undefined, values)).to.contain('red');
        expect(aiPreviewPrompt(element('a', { ai: { rules: [{ words: 'x', prompt: 'X' }] } }), undefined, {})).to.equal(
            undefined,
        );
    });

    it('gives no prompt while the source has no value', () => {
        const bound = element('a', { ai: { source: { state: '{{param.weather}}' }, rules: AI_WEATHER_RULES } });
        expect(aiPreviewPrompt(bound, undefined, { 'param.weather': { val: 'Leichter Regen' } })).to.equal(undefined);
    });

    it('warns when a state of the prompt holds a number', () => {
        expect(hasNumericAiValue(element('a'), { 'w.0.text': { val: 'Sonnig' } })).to.equal(false);
        expect(hasNumericAiValue(element('a'), { 'w.0.text': { val: 21.5 } })).to.equal(true);
        const withState = element('a', { ai: { rules: [{ prompt: 'It is {{state:t.0.temp}} degrees.' }] } });
        expect(hasNumericAiValue(withState, { 't.0.temp': { val: 3 } })).to.equal(true);
    });
});

describe('lock and error line of "Generate picture now" (UA-18)', () => {
    const t = (key: string, ...args: (string | number)[]): string =>
        args.reduce<string>((text, arg) => text.replace('%s', String(arg)), `T:${key}`);
    const NOW = 1_000_000;

    it('locks the button while the provider or the model is blocked', () => {
        expect(aiGenerateLocked(-1, NOW)).to.equal(true);
        expect(aiGenerateLocked(NOW + 1000, NOW)).to.equal(true);
        expect(aiGenerateLocked(0, NOW)).to.equal(false);
        expect(aiGenerateLocked(NOW - 1, NOW)).to.equal(false);
        expect(aiGenerateLocked(undefined, NOW)).to.equal(false);
    });

    it('gives the time until a timed block ends, so the editor can read the status again', () => {
        expect(aiUnlockDelay(NOW + 60_000, NOW)).to.equal(60_500);
        expect(aiUnlockDelay(-1, NOW)).to.equal(undefined);
        expect(aiUnlockDelay(0, NOW)).to.equal(undefined);
        expect(aiUnlockDelay(NOW - 1, NOW)).to.equal(undefined);
        expect(aiUnlockDelay(undefined, NOW)).to.equal(undefined);
    });

    it('names the kind of the error in words and keeps an unknown kind', () => {
        expect(aiErrorText(t, 'key: Gemini 400 INVALID_ARGUMENT')).to.equal(
            'T:Last error: T:Key not valid: Gemini 400 INVALID_ARGUMENT',
        );
        expect(aiErrorText(t, 'odd: text')).to.equal('T:Last error: odd: text');
    });
});

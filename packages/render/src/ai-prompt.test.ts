import { expect } from 'chai';
import {
    AI_MAX_PROMPT,
    AI_PALETTE_SUFFIX,
    AI_WEATHER_RULES,
    aiColorsRgbText,
    aiColorsText,
    aiImagePath,
    aiPaletteKey,
    aiPaletteNames,
    aiStateIds,
    buildAiPrompt,
    chooseAiRule,
    withAiPaths,
} from './ai-prompt';
import type { Rgb } from './colors';
import type { AiImageOptions, Layout, StateSnapshot } from './model';

const BW: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0] };
const BWR: Record<string, Rgb> = { ...BW, red: [255, 0, 0] };
const BWR_GREY: Record<string, Rgb> = { ...BWR, gray: [150, 150, 150] };
const BWRY: Record<string, Rgb> = { ...BWR, yellow: [255, 255, 0] };
const BWY: Record<string, Rgb> = { ...BW, yellow: [255, 255, 0] };

const WEATHER: AiImageOptions = { source: { state: 'weather.0.text' }, rules: AI_WEATHER_RULES };

function states(text: string): Record<string, StateSnapshot> {
    return { 'weather.0.text': { val: text } };
}

describe('AI picture prompt', () => {
    describe('palette', () => {
        it('names black and white always, red and yellow when the palette has them, never grey', () => {
            expect(aiPaletteNames(BW)).to.deep.equal(['black', 'white']);
            expect(aiPaletteNames(undefined)).to.deep.equal(['black', 'white']);
            expect(aiPaletteNames(BWR)).to.deep.equal(['black', 'white', 'red']);
            expect(aiPaletteNames(BWR_GREY)).to.deep.equal(['black', 'white', 'red']);
            expect(aiPaletteNames(BWRY)).to.deep.equal(['black', 'white', 'red', 'yellow']);
            expect(aiPaletteNames(BWY)).to.deep.equal(['black', 'white', 'yellow']);
            expect(aiPaletteKey(aiPaletteNames(BWR))).to.equal('black-white-red');
        });

        it('writes the colour texts like the original script', () => {
            expect(aiColorsText(['black', 'white'])).to.equal('black and white');
            expect(aiColorsText(['black', 'white', 'red'])).to.equal('black, white, and red');
            expect(aiColorsText(['black', 'white', 'red', 'yellow'])).to.equal('black, white, red, and yellow');
            expect(aiColorsRgbText(['black', 'white', 'red'])).to.equal(
                'three colors: black (0 0 0), white (255 255 255), and red (255 0 0)',
            );
            expect(aiColorsRgbText(['black', 'white'])).to.equal('two colors: black (0 0 0) and white (255 255 255)');
        });
    });

    describe('rule choice', () => {
        const pick = (text: string): string | undefined => chooseAiRule(AI_WEATHER_RULES, text)?.words;

        it('takes the first matching rule in the order of the script', () => {
            expect(pick('Gewitter mit Regen')).to.equal('thunder|gewitter');
            expect(pick('Leichter Regen bei bewölktem Himmel')).to.equal('rain|regen|schauer|shower');
            expect(pick('Teilweise bewölkt')).to.equal('cloud|overcast|wolk|bewölkt|bedeckt');
            expect(pick('Bedeckt')).to.equal('cloud|overcast|wolk|bewölkt|bedeckt');
            expect(pick('Dichter Nebel')).to.equal('mist|fog|nebel|dunst|haze');
            expect(pick('thunderstorm with light rain')).to.equal('thunder|gewitter');
            expect(pick('clear sky')).to.equal('clear|sunny|klar|sonnig|heiter');
        });

        it('falls back to the rule without words', () => {
            expect(chooseAiRule(AI_WEATHER_RULES, 'Sandsturm')?.words).to.equal(undefined);
            expect(chooseAiRule(AI_WEATHER_RULES, 'Sandsturm')?.prompt).to.contain('funny comic');
        });

        it('has no fallback when every rule has words', () => {
            expect(chooseAiRule([{ words: 'a|b', prompt: 'x' }], 'c')).to.equal(undefined);
        });

        it('compares words as plain text, also with characters that mean something in patterns', () => {
            const rules = [{ words: '(a+)+$|.*', prompt: 'odd' }, { prompt: 'fallback' }];
            expect(chooseAiRule(rules, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!')?.prompt).to.equal('fallback');
            expect(chooseAiRule(rules, 'x.*y')?.prompt).to.equal('odd');
        });

        it('looks only at the first 200 characters of the value', () => {
            const rules = [{ words: 'needle', prompt: 'found' }, { prompt: 'fallback' }];
            expect(chooseAiRule(rules, `${'x'.repeat(200)}needle`)?.prompt).to.equal('fallback');
        });
    });

    describe('finished prompt', () => {
        it('gives the prompt of the script for thunder on a black, white and red tag plus the suffix', () => {
            const prompt = buildAiPrompt(WEATHER, states('Gewitter mit Regen'), aiPaletteNames(BWR));
            expect(prompt).to.equal(
                `Create a creepy image that depicts the current weather: Gewitter mit Regen, using only three colors: ` +
                    `black (0 0 0), white (255 255 255), and red (255 0 0).${AI_PALETTE_SUFFIX}`,
            );
        });

        it('names only black and white on a black and white tag', () => {
            const prompt = buildAiPrompt(WEATHER, states('Sonnig'), aiPaletteNames(BW))!;
            expect(prompt).to.contain('Use only black and white.');
            expect(prompt).not.to.contain('red');
        });

        it('appends "Use only" before the suffix when the rule names no colours', () => {
            const ai: AiImageOptions = { rules: [{ prompt: 'A cat.' }] };
            expect(buildAiPrompt(ai, {}, ['black', 'white', 'red'])).to.equal(
                `A cat. Use only black, white, and red.${AI_PALETTE_SUFFIX}`,
            );
        });

        it('fills {{state:}} and {{value}} with shortened values, empty for missing states', () => {
            const ai: AiImageOptions = {
                source: { state: 'a.0.b' },
                rules: [{ prompt: '{{value}} / {{state:c.0.d}} / {{state:missing.0.x}} {{colors}}' }],
            };
            const prompt = buildAiPrompt(ai, { 'a.0.b': { val: 'y'.repeat(300) }, 'c.0.d': { val: 21.5 } }, [
                'black',
                'white',
            ])!;
            expect(prompt).to.equal(`${'y'.repeat(200)} / 21.5 /  black and white${AI_PALETTE_SUFFIX}`);
        });

        it('keeps the finished prompt within the limit, suffix included', () => {
            const ai: AiImageOptions = { rules: [{ prompt: `${'z'.repeat(5000)} {{colors}}` }] };
            const prompt = buildAiPrompt(ai, {}, ['black', 'white'])!;
            expect(prompt.length).to.equal(AI_MAX_PROMPT);
            expect(prompt.endsWith(AI_PALETTE_SUFFIX)).to.equal(true);
        });

        it('gives undefined when the source has no value, so no request is made without a value', () => {
            const ai: AiImageOptions = { source: { state: 'a.0.b' }, rules: [{ prompt: 'Weather: {{value}}.' }] };
            for (const states of [{}, { 'a.0.b': undefined }, { 'a.0.b': { val: null } }, { 'a.0.b': { val: ' ' } }]) {
                expect(buildAiPrompt(ai, states, ['black', 'white'])).to.equal(undefined);
            }
            expect(buildAiPrompt(ai, { 'a.0.b': { val: 0 } }, ['black', 'white'])).to.contain('Weather: 0.');
        });

        it('gives undefined without a source when the chosen rule needs {{value}}, a fixed prompt still works', () => {
            expect(buildAiPrompt({ rules: [{ prompt: 'Weather: {{value}}.' }] }, {}, ['black', 'white'])).to.equal(
                undefined,
            );
            expect(buildAiPrompt({ rules: [{ prompt: 'A cat.' }] }, {}, ['black', 'white'])).to.contain('A cat.');
        });

        it('gives undefined when no rule matches', () => {
            expect(buildAiPrompt({ rules: [{ words: 'x', prompt: 'p' }] }, {}, ['black', 'white'])).to.equal(undefined);
        });
    });

    describe('states and paths', () => {
        it('lists the source and the {{state:}} placeholders of all rules', () => {
            const ai: AiImageOptions = {
                source: { state: 's.0.a' },
                rules: [{ prompt: '{{state:s.0.b}}' }, { prompt: '{{state:s.0.a}} {{state:s.0.c}}' }],
            };
            expect(aiStateIds(ai)).to.deep.equal(['s.0.a', 's.0.b', 's.0.c']);
        });

        it('derives the file of an AI picture from layout and element id', () => {
            expect(aiImagePath('weather', 'picture')).to.equal('ai/weather-picture.png');
            expect(aiImagePath(undefined, 'a b/../c')).to.equal('ai/inline-a_b____c.png');
        });

        it('sets adapter and path of every AI picture, also in groups, and leaves other images alone', () => {
            const layout: Layout = {
                schema: 1,
                id: 'w',
                size: 'tag',
                elements: [
                    { type: 'image', id: 'p', x: 0, y: 0, w: 10, h: 10, adapter: 'x', path: '../y.png', ai: WEATHER },
                    { type: 'image', x: 0, y: 0, w: 10, h: 10, adapter: '0_userdata.0', path: 'a.png' },
                    {
                        type: 'group',
                        x: 0,
                        y: 0,
                        elements: [
                            { type: 'image', id: 'q', x: 0, y: 0, w: 1, h: 1, adapter: '', path: '', ai: WEATHER },
                        ],
                    },
                ],
            };
            const fixed = withAiPaths(layout, 'openepaperlink.0');
            expect(fixed.elements[0]).to.include({ adapter: 'openepaperlink.0', path: 'ai/w-p.png' });
            expect(fixed.elements[1]).to.include({ adapter: '0_userdata.0', path: 'a.png' });
            const group = fixed.elements[2] as { elements: { adapter: string; path: string }[] };
            expect(group.elements[0]).to.include({ adapter: 'openepaperlink.0', path: 'ai/w-q.png' });
            expect((layout.elements[0] as { path: string }).path).to.equal('../y.png');
        });
    });
});

import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstBearing, readFontMetrics } from '../../../packages/render/src/ttf';
import { LIBRARY_FONT_FILES } from './frame';
import { LIBRARY_LANGUAGES, LIBRARY_TEXT_KEYS, libraryLanguage, libraryTexts, type TextKey } from './texts';

const FONTS = Object.values(LIBRARY_FONT_FILES).map(file =>
    readFontMetrics(readFileSync(join(__dirname, '..', '..', '..', 'fonts', file))),
);
const WRAPPED: readonly TextKey[] = [
    'coffee',
    'quoteExample',
    'noticeMessage',
    'pinboardMessage',
    'spaghetti',
    'vegetableSoup',
];
const SIZES = [10, 16, 24, 40, 60];

describe('library texts', () => {
    it('gives the system languages with texts, every other language gets English', () => {
        expect(LIBRARY_LANGUAGES.map(language => libraryLanguage(language))).to.deep.equal([...LIBRARY_LANGUAGES]);
        for (const other of ['ru', 'uk', 'zh-cn', '', undefined, null, { de: 'x' }]) {
            expect(libraryLanguage(other)).to.equal('en');
        }
    });

    it('has every text in every language, without dashes the fonts or the style do not want', () => {
        for (const key of LIBRARY_TEXT_KEYS) {
            for (const language of LIBRARY_LANGUAGES) {
                const texts = libraryTexts(language, key);
                expect(texts.length, `${language} ${key}`).to.be.greaterThan(0);
                for (const text of texts) {
                    expect(text.trim(), `${language} ${key}`).to.not.equal('');
                    expect(text, `${language} ${key}`).to.not.match(/[\u2013\u2014]/);
                }
                expect(new Set(texts).size, `${language} ${key}`).to.equal(texts.length);
            }
        }
    });

    it('uses only letters both library fonts have', () => {
        for (const key of LIBRARY_TEXT_KEYS) {
            for (const language of LIBRARY_LANGUAGES) {
                for (const char of new Set(libraryTexts(language, key).join('').replace('<n>', '1'))) {
                    const missing = FONTS.some(font => char !== ' ' && font.glyphIndex(char.codePointAt(0)!) === 0);
                    expect(missing, `${language} ${key}: ${char}`).to.equal(false);
                }
            }
        }
    });

    it('starts no line with a letter that reaches left of its start point, the AP cuts it', () => {
        const problems: string[] = [];
        for (const key of LIBRARY_TEXT_KEYS) {
            for (const language of LIBRARY_LANGUAGES) {
                for (const text of libraryTexts(language, key)) {
                    for (const word of WRAPPED.includes(key) ? text.split(' ') : [text]) {
                        if (FONTS.some(font => SIZES.some(size => firstBearing(font, word, size) < 0))) {
                            problems.push(`${language} ${key}: ${word}`);
                        }
                    }
                }
            }
        }
        expect(problems).to.deep.equal([]);
    });
});

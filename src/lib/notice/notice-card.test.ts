import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { elementText, textLines } from '../../../packages/render/src/compiler';
import type { Layout } from '../../../packages/render/src/model';
import { renderLayout } from '../../../packages/render/src/render';
import { metricsForEngine, type TextEngine } from '../../../packages/render/src/ttf';
import { PREFERRED_FONT } from '../library/frame';
import { sampleOf, SAMPLE_FONTS } from '../library/sample';
import { TAG_SIZES } from '../library/sizes';
import { TAG_PALETTES, type TagPalette } from '../library/tag-palettes';
import { buildNoticeCard, defaultNoticeTitle, NOTICE_MAX_TEXT } from './notice-card';

const SHORT = 'Doorbell';
const LONG = 'The parcel was left at the neighbours on the second floor, please pick it up today before 6 pm. '
    .repeat(3)
    .slice(0, NOTICE_MAX_TEXT);
const ENGINES: TextEngine[] = ['classic', 'tinyttf'];

/**
 * Height of a text line relative to its size from `hhea` of the font file, independent of the generator.
 *
 * @param font - font name
 */
function lineHeight(font: string): number {
    const data = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'fonts', SAMPLE_FONTS[font]));
    let hhea = -1;
    let head = -1;
    for (let i = 0; i < data.readUInt16BE(4); i++) {
        const tag = data.toString('latin1', 12 + i * 16, 16 + i * 16);
        hhea = tag === 'hhea' ? data.readUInt32BE(20 + i * 16) : hhea;
        head = tag === 'head' ? data.readUInt32BE(20 + i * 16) : head;
    }
    return (data.readInt16BE(hhea + 4) - data.readInt16BE(hhea + 6)) / data.readUInt16BE(head + 18);
}

function problemsOf(layout: Layout, palette: TagPalette, engine: TextEngine, truncated: boolean): string[] {
    const size = layout.size as { w: number; h: number };
    const sample = sampleOf(layout, {
        palette: palette.colors,
        bpp: palette.bpp,
        font: PREFERRED_FONT,
        textEngine: engine,
    });
    const { compile } = renderLayout(sample.layout, sample.context);
    const problems: string[] = [];
    for (const report of compile.reports) {
        if (report.level === 'red') {
            problems.push(`${report.id} red: ${report.reasons.join(', ')}`);
        }
        if (report.reasons.some(reason => reason.includes('text shortened to fit')) && !truncated) {
            problems.push(`${report.id} shortened without the mark`);
        }
    }
    const metrics = metricsForEngine(
        sample.context.fonts[PREFERRED_FONT] as Exclude<(typeof sample.context.fonts)[string], 'vlw'>,
        engine,
    );
    const height = lineHeight(PREFERRED_FONT);
    for (const element of sample.layout.elements ?? []) {
        if (element.type === 'symbol') {
            const left = element.x - element.size / 2;
            if (left < 0 || left + element.size > size.w || element.y < 0 || element.y + element.size > size.h) {
                problems.push('symbol outside');
            }
            continue;
        }
        if (element.type !== 'text') {
            continue;
        }
        const text = elementText(element, sample.context.states, {}, sample.context);
        for (const line of textLines(element, text, metrics, size.w)) {
            const x1 = line.start ?? line.x;
            const x2 = x1 + (line.width ?? 0);
            const y2 = line.y + height * element.size;
            if (x1 < 0 || x2 > size.w || line.y < 0 || y2 > size.h + 0.5) {
                problems.push(`text ${element.id} "${line.text}" outside`);
            }
        }
    }
    return problems;
}

describe('notice card in all tag sizes', function () {
    this.timeout(600_000);
    const sizes = [
        ...TAG_SIZES.map(size => ({ w: size.w, h: size.h, palettes: [...TAG_PALETTES[`${size.w}x${size.h}`]] })),
        ...TAG_SIZES.filter(size => size.w !== size.h).map(size => ({
            w: size.h,
            h: size.w,
            palettes: [TAG_PALETTES[`${size.w}x${size.h}`][0]],
        })),
    ];

    it('fits every size, both mountings, every palette, short and longest text, with and without symbol', () => {
        const problems: string[] = [];
        let truncatedCount = 0;
        for (const size of sizes) {
            for (const text of [SHORT, LONG]) {
                for (const icon of [undefined, 'doorbell']) {
                    const card = buildNoticeCard({ size, title: 'Notice', text, icon });
                    const key = `${size.w}x${size.h} ${text === SHORT ? 'short' : 'long'} ${icon ?? 'no symbol'}`;
                    if (!card) {
                        problems.push(`${key}: no card`);
                        continue;
                    }
                    if (text === SHORT && card.truncated) {
                        problems.push(`${key}: short text shortened`);
                    }
                    truncatedCount += card.truncated ? 1 : 0;
                    const message = card.layout.elements.find(element => element.id === 'message');
                    if (!message || (message as { text?: string }).text !== text) {
                        problems.push(`${key}: text missing`);
                    }
                    for (const [i, palette] of size.palettes.entries()) {
                        for (const line of problemsOf(card.layout, palette, ENGINES[i % 2], card.truncated)) {
                            problems.push(`${key}: ${line}`);
                        }
                    }
                }
            }
        }
        expect(problems).to.deep.equal([]);
        expect(truncatedCount).to.be.greaterThan(0);
    });

    it('marks the symbol in the accent colour and uses the bundled font, no placeholder', () => {
        const card = buildNoticeCard({ size: { w: 296, h: 128 }, title: 'Notice', text: SHORT, icon: 'doorbell' })!;
        const symbol = card.layout.elements.find(element => element.type === 'symbol');
        expect(symbol).to.include({ color: 'accent', symbol: 'doorbell' });
        expect(JSON.stringify(card.layout)).to.not.include('@default');
        const black = buildNoticeCard({
            size: { w: 296, h: 128 },
            title: 'N',
            text: SHORT,
            icon: 'doorbell',
            color: 'black',
        });
        expect(black!.layout.elements.find(element => element.type === 'symbol')).to.include({ color: 'black' });
    });

    it('takes a new symbol from the third symbol font', () => {
        const card = buildNoticeCard({ size: { w: 296, h: 128 }, title: 'Notice', text: SHORT, icon: 'cat' })!;
        expect(card.layout.elements.find(element => element.type === 'symbol')).to.include({
            symbol: 'cat',
            font: 'oepl-mdi-3.ttf',
        });
    });

    it('refuses an unknown symbol', () => {
        expect(() =>
            buildNoticeCard({ size: { w: 296, h: 128 }, title: 'N', text: SHORT, icon: 'no-such-symbol' }),
        ).to.throw(/no bundled subset/);
    });

    it('takes the title from the library texts, English for other languages', () => {
        expect(defaultNoticeTitle('de')).to.equal('Hinweis');
        expect(defaultNoticeTitle('uk')).to.equal('Notice');
    });

    it('counter check: a card for a wrong size is found outside', () => {
        const card = buildNoticeCard({ size: { w: 400, h: 300 }, title: 'Notice', text: LONG, icon: 'doorbell' })!;
        const wrong: Layout = { ...card.layout, size: { w: 200, h: 100 } };
        expect(problemsOf(wrong, TAG_PALETTES['400x300'][0], 'tinyttf', false)).to.not.deep.equal([]);
    });
});

import type { Layout } from '../../../packages/render/src/model';
import { column, row, symbol, text, type Node } from '../library/blocks';
import { placeSpec } from '../library/catalog';
import { PREFERRED_FONT, symbolCode, symbolFontOf, type Measure } from '../library/frame';
import type { TemplateSpec } from '../library/templates';
import { libraryLanguage, libraryTexts } from '../library/texts';
import { replaceLibraryFont } from '../ui/library-api';

/** Longest notice text. */
export const NOTICE_MAX_TEXT = 200;

/** Longest notice title. */
export const NOTICE_MAX_TITLE = 60;

/** What a notice card shows. */
export interface NoticeCardInput {
    size: { w: number; h: number };
    title: string;
    text: string;
    /** MDI symbol of the bundled subsets. */
    icon?: string;
    /** Colour of the symbol: the accent colour of the palette or black. */
    color?: 'accent' | 'black';
    measure?: Measure;
    /** Package folder with the fonts (tests). */
    root?: string;
}

/** A built notice card. */
export interface NoticeCard {
    layout: Layout;
    /** The text did not fit in the smallest font size and ends with "...". */
    truncated: boolean;
}

/** Text the font size of a shortened notice is chosen for (a few words in two lines on the smallest tags). */
const FILL_SAMPLE = 'Notice text with a few words';

function cardSpec(input: NoticeCardInput, fill: boolean): TemplateSpec {
    const portrait = input.size.h > input.size.w;
    const message = text(input.text, {
        id: 'message',
        rank: 1,
        weight: 4,
        align: input.icon && !portrait ? 'left' : 'center',
        wrap: true,
        ...(fill ? { fill: true } : {}),
        alts: [{ sample: fill ? FILL_SAMPLE : input.text }],
    });
    let body: Node = message;
    if (input.icon) {
        const font = symbolFontOf([input.icon], input.root);
        const icon = symbol('icon', input.icon, symbolCode(input.icon, font, input.root), {
            rank: 3,
            weight: 1,
            font,
            color: input.color ?? 'accent',
        });
        body = portrait ? column([icon, message]) : row([icon, message], { arrange: 'row' });
    }
    return {
        params: [],
        testValues: {},
        worstValues: {},
        header: text(input.title, {
            id: 'title',
            rank: 2,
            align: 'center',
            inverse: true,
            bleed: true,
            ellipsis: true,
            alts: [{ sample: input.title }],
        }),
        body: column([body]),
    };
}

/**
 * Layout of a notice in the size of a tag, built like a library template (header with the title, symbol on the left,
 * wrapped text). A text that does not fit even in the smallest font size is shortened with "...".
 *
 * @param input - size, texts and symbol
 * @returns the card, or `undefined` when the size is too small even for a shortened text
 */
export function buildNoticeCard(input: NoticeCardInput): NoticeCard | undefined {
    for (const fill of [false, true]) {
        const elements = placeSpec(cardSpec(input, fill), input.size, input.measure);
        if (elements) {
            const layout: Layout = {
                schema: 1,
                id: 'notice',
                name: 'Notice',
                size: { w: input.size.w, h: input.size.h },
                elements,
            };
            return { layout: replaceLibraryFont(layout, PREFERRED_FONT), truncated: fill };
        }
    }
    return undefined;
}

/**
 * Default title of a notice in the language of the system (texts of the library, English for other languages).
 *
 * @param language - system language
 */
export function defaultNoticeTitle(language: unknown): string {
    return libraryTexts(libraryLanguage(language), 'notice')[0];
}

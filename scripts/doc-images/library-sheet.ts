import * as fs from 'node:fs';
import type { Rgb } from '../../packages/render/src/colors';
import type { Layout } from '../../packages/render/src/model';
import { encodePng } from '../../packages/render/src/node/png';
import { rasterToRgb } from '../../packages/render/src/raster';
import { renderLayout } from '../../packages/render/src/render';
import {
    buildTemplate,
    LIBRARY_KINDS,
    worstValues,
    type LibraryKind,
    type LibrarySize,
} from '../../src/lib/library/catalog';
import { PREFERRED_FONT } from '../../src/lib/library/frame';
import { sampleOf } from '../../src/lib/library/sample';
import { buildNoticeCard, defaultNoticeTitle } from '../../src/lib/notice/notice-card';
import { EXAMPLE_DATE } from '../../src/lib/library/templates';
import { libraryLanguage, type LibraryLanguage } from '../../src/lib/library/texts';

/** One picture of a sheet: a template in a size and palette with a caption. */
export interface SheetCell {
    kind?: LibraryKind;
    layout?: Layout;
    size: LibrarySize;
    palette: Record<string, Rgb>;
    bpp?: number;
    values?: Record<string, unknown>;
    language?: LibraryLanguage;
}

const MARGIN = 12;
const GREY: Rgb = [200, 200, 200];
const BACKGROUND: Rgb = [245, 245, 245];

function render(cell: SheetCell): { width: number; height: number; rgb: Uint8Array } | undefined {
    const built = cell.layout
        ? { available: true, layout: cell.layout }
        : cell.kind
          ? buildTemplate(cell.kind, cell.size, cell.language)
          : { available: false, layout: undefined };
    if (!built.available || !built.layout) {
        return undefined;
    }
    const sample = sampleOf(built.layout, {
        ...(cell.layout ? { font: PREFERRED_FONT } : {}),
        palette: cell.palette,
        bpp: cell.bpp,
        values: cell.values,
        language: cell.language,
    });
    const { raster } = renderLayout(sample.layout, sample.context);
    return { width: raster.width, height: raster.height, rgb: rasterToRgb(raster) };
}

/**
 * Draws templates side by side in rows into one PNG: every picture gets a one pixel grey frame, a template that does
 * not fit its size stays as a grey area with a cross.
 *
 * @param rows - rows of cells
 * @param file - PNG file to write
 */
export function writeSheet(rows: SheetCell[][], file: string): void {
    const pictures = rows.map(row => row.map(cell => ({ cell, image: render(cell) })));
    const rowHeights = rows.map(row => Math.max(...row.map(cell => cell.size.h)) + 2);
    const rowWidths = rows.map(row => row.reduce((sum, cell) => sum + cell.size.w + 2 + MARGIN, MARGIN));
    const width = Math.max(...rowWidths);
    const height = rowHeights.reduce((sum, h) => sum + h + MARGIN, MARGIN);
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
        rgb.set(BACKGROUND, i * 3);
    }
    const put = (x: number, y: number, color: Rgb): void => rgb.set(color, (y * width + x) * 3);
    let top = MARGIN;
    pictures.forEach((row, r) => {
        let left = MARGIN;
        for (const { cell, image } of row) {
            const w = cell.size.w + 2;
            const h = cell.size.h + 2;
            for (let x = 0; x < w; x++) {
                put(left + x, top, GREY);
                put(left + x, top + h - 1, GREY);
            }
            for (let y = 0; y < h; y++) {
                put(left, top + y, GREY);
                put(left + w - 1, top + y, GREY);
            }
            for (let y = 0; y < cell.size.h; y++) {
                for (let x = 0; x < cell.size.w; x++) {
                    let color: Rgb = GREY;
                    if (image) {
                        const at = (y * image.width + x) * 3;
                        color = [image.rgb[at], image.rgb[at + 1], image.rgb[at + 2]];
                    } else if (x === Math.round((y * cell.size.w) / cell.size.h)) {
                        color = [0, 0, 0];
                    }
                    put(left + 1 + x, top + 1 + y, color);
                }
            }
            left += w + MARGIN;
        }
        top += rowHeights[r] + MARGIN;
    });
    fs.writeFileSync(file, encodePng({ width, height, rgb }));
}

const NOTICE_TEXTS = {
    en: {
        door: 'Someone is at the door',
        washer: 'The washing machine is done',
        parcel: 'The parcel is at the neighbours on the second floor, please pick it up before 6 pm.',
    },
    de: {
        door: 'Es hat an der Tür geklingelt',
        washer: 'Die Waschmaschine ist fertig',
        parcel: 'Das Paket liegt bei den Nachbarn im zweiten Stock, bitte bis 18 Uhr abholen.',
    },
} as const;

/** All kinds of the library in their fixed order. */
export const SHEET_KINDS: readonly LibraryKind[] = LIBRARY_KINDS.map(info => info.kind);

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const BWR: Record<string, Rgb> = { white: WHITE, black: BLACK, red: [255, 0, 0] };
const BWY: Record<string, Rgb> = { white: WHITE, black: BLACK, yellow: [255, 255, 0] };

/**
 * Rows of `docs/images/library-sizes.png`: templates in several tag sizes, "Doors and windows" with every contact open
 * on a tag with red and on a tag with yellow.
 *
 * @param language - language of the texts
 */
export function docRows(language: LibraryLanguage = 'en'): SheetCell[][] {
    const open = worstValues('doorsWindows', language);
    const cell = (kind: LibraryKind, w: number, h: number, palette = BWR): SheetCell => ({
        kind,
        size: { w, h },
        palette,
        values: kind === 'doorsWindows' ? open : undefined,
        language,
    });
    return [
        [
            cell('doorsWindows', 152, 200),
            cell('field4', 152, 200),
            cell('valueTrend', 152, 200),
            cell('deviceStatus', 152, 200),
            cell('doorsWindows', 200, 200, BWY),
            cell('level', 200, 200),
            cell('quote', 200, 200),
        ],
        [
            cell('doorsWindows', 296, 128),
            cell('doorsWindows', 296, 128, BWY),
            cell('waterLevel', 296, 128),
            cell('nowPlaying', 296, 128),
        ],
        [cell('greeting', 400, 300), cell('chart', 400, 300), cell('doorsWindows', 400, 300, BWY)],
        [cell('doorsWindows', 800, 480), cell('deviceStatus', 400, 300)],
    ];
}

/**
 * Row of `docs/images/<language>/library-turned.png`: templates for a 296x128 tag mounted turned by 90 degrees.
 *
 * @param language - language of the texts
 */
export function turnedRows(language: LibraryLanguage): SheetCell[][] {
    const kinds: LibraryKind[] = ['shoppingBring', 'wasteAgenda', 'mealPlan', 'doorsWindows', 'weatherDay', 'field4'];
    return [kinds.map(kind => ({ kind, size: { w: 128, h: 296 }, palette: BWR, language }))];
}

/**
 * Row of `examples/acknowledge.png`: the template "Acknowledge" three days after the press and when it is due.
 *
 * @param language - language of the texts
 */
export function acknowledgeRows(language: LibraryLanguage): SheetCell[][] {
    const days = (count: number): Record<string, unknown> => ({
        '{{param.done}}': EXAMPLE_DATE - count * 86_400_000,
        '{{param.dueDays}}': 7,
    });
    return [
        [3, 8].map(count => ({
            kind: 'acknowledge',
            size: { w: 296, h: 128 },
            palette: BWR,
            values: days(count),
            language,
        })),
    ];
}

/**
 * Rows of `docs/images/<lang>/qr-templates.png`: the templates with a QR code, drawn with invented example values.
 *
 * @param language - language of the texts
 */
export function qrRows(language: LibraryLanguage): SheetCell[][] {
    const rows: [number, number][][] = [
        [[250, 122]],
        [[296, 128]],
        [
            [400, 300],
            [128, 296],
        ],
    ];
    const kinds: LibraryKind[] = ['guestWifi', 'qrLink'];
    return rows.map(sizes =>
        sizes.flatMap(([w, h]) => kinds.map(kind => ({ kind, size: { w, h }, palette: BWR, language }))),
    );
}

/** Sizes of the pictures in `docs/images/examples/`: one template per picture, small, medium and large tag. */
export const EXAMPLE_SIZES: readonly (readonly [number, number])[] = [
    [296, 128],
    [400, 300],
    [640, 384],
];

/**
 * Writes `<dir>/<kind>.png` for each kind: the template with its test values in {@link EXAMPLE_SIZES}, red palette.
 *
 * @param dir - folder of the pictures
 * @param kinds - templates to draw
 * @param language - language of the texts
 */
export function writeExamples(dir: string, kinds: readonly LibraryKind[], language: LibraryLanguage = 'en'): void {
    for (const kind of kinds) {
        if (!SHEET_KINDS.includes(kind)) {
            throw new Error(`unknown template ${kind}`);
        }
        const name = kind.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`);
        writeSheet(
            [EXAMPLE_SIZES.map(([w, h]) => ({ kind, size: { w, h }, palette: BWR, language }))],
            `${dir}/${name}.png`,
        );
    }
}

function main(): void {
    const args = process.argv.slice(2);
    const language = libraryLanguage(process.env.LIBRARY_LANGUAGE);
    if (args[0] === '--doc' && args[1]) {
        writeSheet(docRows(language), args[1]);
        return;
    }
    if (args[0] === '--notice' && args[1]) {
        writeSheet(noticeRows(language), args[1]);
        return;
    }
    if (args[0] === '--turned' && args[1]) {
        writeSheet(turnedRows(language), args[1]);
        return;
    }
    if (args[0] === '--acknowledge' && args[1]) {
        writeSheet(acknowledgeRows(language), args[1]);
        return;
    }
    if (args[0] === '--qr' && args[1]) {
        writeSheet(qrRows(language), args[1]);
        return;
    }
    if (args[0] === '--examples' && args[1]) {
        writeExamples(args[1], args.slice(2) as LibraryKind[], language);
        return;
    }
    const [file, ...sizes] = args;
    if (!file || sizes.length === 0) {
        throw new Error(
            'usage: [LIBRARY_LANGUAGE=de] library-sheet.ts --doc <file.png> | --notice <file.png> | --turned <file.png> | --acknowledge <file.png> | --qr <file.png> | --examples <dir> <kind> ... | <file.png> <w>x<h> ...',
        );
    }
    const rows = sizes.map(text => {
        const [w, h] = text.split('x').map(Number);
        return SHEET_KINDS.map(kind => ({ kind, size: { w, h }, palette: BWR, language }));
    });
    writeSheet(rows, file);
}

/**
 * Rows of `docs/images/<lang>/notice.png`: notices built at run time in several tag sizes, one turned and one without a symbol.
 *
 * @param language - language of the texts
 */
export function noticeRows(language: LibraryLanguage): SheetCell[][] {
    const texts = language === 'de' ? NOTICE_TEXTS.de : NOTICE_TEXTS.en;
    const title = defaultNoticeTitle(language);
    const cell = (w: number, h: number, text: string, icon: string | undefined, palette = BWR): SheetCell => {
        const card = buildNoticeCard({ size: { w, h }, title, text, icon });
        if (!card) {
            throw new Error(`no notice card for ${w}x${h}`);
        }
        return { layout: card.layout, size: { w, h }, palette, language };
    };
    return [
        [cell(296, 128, texts.door, 'doorbell'), cell(128, 296, texts.washer, 'washing-machine')],
        [cell(400, 300, texts.washer, 'washing-machine', BWY), cell(640, 384, texts.parcel, undefined)],
    ];
}

if (require.main === module) {
    main();
}

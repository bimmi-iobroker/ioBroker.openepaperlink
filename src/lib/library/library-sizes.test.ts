import { expect } from 'chai';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { accentColor } from '../../../packages/render/src/colors';
import { compileLayout, elementText, textLines, type FirmwareElement } from '../../../packages/render/src/compiler';
import { evaluateCondition } from '../../../packages/render/src/conditions';
import { exportLayout, importLayout } from '../../../packages/render/src/exchange';
import type { Layout, LayoutElement } from '../../../packages/render/src/model';
import { firmwareColorToRgb565, nearestColorIndex, paletteColors } from '../../../packages/render/src/raster';
import { renderLayout } from '../../../packages/render/src/render';
import { sinceText } from '../../../packages/render/src/since';
import { metricsForEngine, type TextEngine } from '../../../packages/render/src/ttf';
import { validateLayout } from '../../../src-admin/components/editor/logic/layout-io';
import { checkLayout } from '../ui/layout-api';
import {
    buildTemplate,
    isTestedSize,
    LIBRARY_KINDS,
    parseLibraryId,
    REASON_SIZE_OUTSIDE,
    REASON_TOO_SMALL,
    worstValues,
    type LibraryKind,
    type LibrarySize,
} from './catalog';
import { sampleOf, SAMPLE_FONTS } from './sample';
import { TAG_SIZES } from './sizes';
import { EXAMPLE_DATE } from './templates';
import { LIBRARY_LANGUAGES, libraryTexts } from './texts';
import { TAG_PALETTES, type TagPalette } from './tag-palettes';

const CHECKSUMS = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'library-checksums.json');
const BWR: TagPalette = { colors: { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] } };
/** Sizes outside the list of tag types: the smallest offered size and a tall size of no exact class. */
const EXTRA_SIZES: (LibrarySize & { palettes: TagPalette[] })[] = [
    { w: 128, h: 64, palettes: [BWR] },
    { w: 100, h: 250, palettes: [BWR] },
];
/** Templates that do not fit a size (decision E2; the extra sizes do not count against its limit). */
const GAPS: readonly string[] = [
    'guestWifi 160x80',
    'qrLink 160x80',
    'guestWifi 212x104',
    'guestWifi 128x64',
    'qrLink 128x64',
    'plantCare 100x250',
    'heatingRooms 100x250',
    'guestWifi 100x250',
];
/** Templates with a QR code; they have their own checksum per language, so that the older ones stay comparable. */
const CODE_KINDS = new Set<LibraryKind>(['guestWifi', 'qrLink']);
/** Sizes too small for a readable QR code. */
const CODE_GAPS = new Set(['guestWifi 160x80', 'qrLink 160x80', 'guestWifi 212x104']);
/** Templates that do not fit a size of a tag mounted turned by 90 degrees. */
const TURNED_GAPS: readonly string[] = [
    'level 80x160',
    'plantCare 80x160',
    'doorsWindows 80x160',
    'deviceStatus 80x160',
    'nowPlaying 80x160',
    'heatingRooms 80x160',
    'grill 80x160',
    'serverStatus 80x160',
    'guestWifi 80x160',
    'qrLink 80x160',
    'plantCare 104x212',
    'heatingRooms 104x212',
    'guestWifi 104x212',
    'plantCare 122x250',
];
const E2_SIZES = new Set(['160x80', '128x128']);
const E2_KINDS = new Set<LibraryKind>(['field4', 'plantCare', 'greeting', 'deviceStatus']);
const ENGINES: TextEngine[] = ['classic', 'tinyttf'];
/** Each font once with each engine would double the time; the texts of the languages differ only in their width. */
const LANGUAGE_RUNS = Object.keys(SAMPLE_FONTS).map((font, i): [string, TextEngine] => [font, ENGINES[i % 2]]);
const TEMPLATE_COLORS = new Set(['white', 'black', 'accent']);
const CODE_REASON = 'QR code needs the image way';
const IMAGE_WAY: Partial<Record<LibraryKind, string>> = {
    aiWeather: 'image needs the image way',
    guestWifi: CODE_REASON,
    qrLink: CODE_REASON,
};
/** Ten texts (title, three symbols, names and OPEN) as in 0.6.1: with every contact open the layout goes the image way. */
const ALL_OPEN_LIMIT = /^estimated render time 5\.5 s, limit 4\.8 s$/;
/**
 * Templates with list rows or wrapped texts of the user: more than eight text lines send the layout the image way
 * (render time of the AP).
 */
const LIST_KINDS = new Set<LibraryKind>([
    'shoppingBring',
    'shoppingAlexa',
    'wasteAgenda',
    'mealPlan',
    'pinboard',
    'weatherDay',
    'batteryWatch',
    'heatingRooms',
    'serverStatus',
]);
const LIST_LIMIT = /^estimated render time \d+(\.\d+)? s, limit 4\.8 s$/;

interface Box {
    id: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

function sizeKey(size: LibrarySize): string {
    return `${size.w}x${size.h}`;
}

function allSizes(): (LibrarySize & { palettes: TagPalette[] })[] {
    return [
        ...TAG_SIZES.map(size => ({ w: size.w, h: size.h, palettes: [...TAG_PALETTES[sizeKey(size)]] })),
        ...EXTRA_SIZES,
    ];
}

function turnedSizes(): (LibrarySize & { palettes: TagPalette[] })[] {
    return TAG_SIZES.filter(size => size.w !== size.h).map(size => ({
        w: size.h,
        h: size.w,
        palettes: [TAG_PALETTES[sizeKey(size)][0]],
    }));
}

function colorsOf(element: LayoutElement): string[] {
    const record = element as unknown as Record<string, unknown>;
    const colors = ['color', 'fill', 'border', 'background']
        .map(key => record[key])
        .filter((value): value is string => typeof value === 'string');
    for (const rule of element.colorIf ?? []) {
        colors.push(rule.color);
    }
    if (element.type === 'chart') {
        colors.push(...element.series.map(series => series.color ?? 'black'));
        if (element.grid?.color) {
            colors.push(element.grid.color);
        }
        if (element.labels?.color) {
            colors.push(element.labels.color);
        }
    }
    return colors;
}

function drawnColors(item: FirmwareElement): (number | string)[] {
    const pick = (values: (number | string)[], ...at: number[]): (number | string)[] =>
        at.filter(i => values[i] !== undefined).map(i => values[i]);
    if (item.text) {
        return pick(item.text, 4);
    }
    if (item.box) {
        return pick(item.box, 4, 5);
    }
    if (item.rbox) {
        return pick(item.rbox, 5, 6);
    }
    if (item.line) {
        return pick(item.line, 4);
    }
    if (item.circle) {
        return pick(item.circle, 3, 4);
    }
    if (item.triangle) {
        return pick(item.triangle, 6);
    }
    return [];
}

function outside(item: FirmwareElement, w: number, h: number): boolean {
    const n = (values: (number | string)[], i: number): number => Number(values[i]);
    const inX = (x: number): boolean => x >= 0 && x <= w;
    const inY = (y: number): boolean => y >= 0 && y <= h;
    const area = item.box ?? item.rbox ?? item.image;
    if (area) {
        return !(inX(n(area, 0)) && inY(n(area, 1)) && inX(n(area, 0) + n(area, 2)) && inY(n(area, 1) + n(area, 3)));
    }
    if (item.line) {
        return !(inX(n(item.line, 0)) && inY(n(item.line, 1)) && inX(n(item.line, 2)) && inY(n(item.line, 3)));
    }
    if (item.circle) {
        const [x, y, r] = [n(item.circle, 0), n(item.circle, 1), n(item.circle, 2)];
        return !(inX(x - r) && inX(x + r) && inY(y - r) && inY(y + r));
    }
    if (item.triangle) {
        return [0, 2, 4].some(i => !inX(n(item.triangle, i)) || !inY(n(item.triangle, i + 1)));
    }
    return false;
}

function overlaps(a: Box, b: Box): boolean {
    return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
}

const lineHeights = new Map<string, number>();

/**
 * Height of a text line relative to its size, read from `hhea` of the font file (ascent minus descent), independent of
 * the measures of the generator.
 *
 * @param font - font name of {@link SAMPLE_FONTS}
 */
function fontLineHeight(font: string): number {
    let result = lineHeights.get(font);
    if (result === undefined) {
        const data = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'fonts', SAMPLE_FONTS[font]));
        const tables = data.readUInt16BE(4);
        let hhea = -1;
        let head = -1;
        for (let i = 0; i < tables; i++) {
            const tag = data.toString('latin1', 12 + i * 16, 16 + i * 16);
            const offset = data.readUInt32BE(20 + i * 16);
            hhea = tag === 'hhea' ? offset : hhea;
            head = tag === 'head' ? offset : head;
        }
        const unitsPerEm = data.readUInt16BE(head + 18);
        result = (data.readInt16BE(hhea + 4) - data.readInt16BE(hhea + 6)) / unitsPerEm;
        lineHeights.set(font, result);
    }
    return result;
}

function checksum(layout: Layout): string {
    return createHash('sha256').update(JSON.stringify(layout)).digest('hex').slice(0, 16);
}

function problemsOf(
    template: Layout,
    kind: LibraryKind,
    palette: TagPalette,
    font: string,
    engine: TextEngine,
    values: Record<string, unknown>,
    worst: boolean,
    draw = true,
    language?: string,
): string[] {
    const problems: string[] = [];
    const size = template.size as LibrarySize;
    const sample = sampleOf(template, {
        palette: palette.colors,
        bpp: palette.bpp,
        font,
        textEngine: engine,
        values,
        language,
    });
    const turned = !TAG_SIZES.some(tag => tag.w === size.w && tag.h === size.h) && isTestedSize(size);
    const context = { ...sample.context, turned };
    const { compile, raster } = draw
        ? renderLayout(sample.layout, context)
        : { compile: compileLayout(sample.layout, context), raster: undefined };
    const shortens = new Set(
        (sample.layout.elements ?? [])
            .filter(element => (element.type === 'text' || element.type === 'value') && element.ellipsis)
            .map(element => element.id),
    );
    for (const report of compile.reports) {
        const allowed = report.level === 'red' && report.reasons.join() === IMAGE_WAY[kind];
        if (report.level === 'red' && !allowed) {
            problems.push(`${report.id} red: ${report.reasons.join(', ')}`);
        }
        for (const reason of report.reasons) {
            const wanted = reason.includes('text shortened to fit') && shortens.has(report.id);
            if ((reason.includes('text shortened to fit') && !wanted) || reason.includes('not in the tag palette')) {
                problems.push(`${report.id}: ${reason}`);
            }
        }
    }
    const limits = compile.reasons.filter(
        reason =>
            !(kind === 'doorsWindows' && worst && ALL_OPEN_LIMIT.test(reason)) &&
            !(LIST_KINDS.has(kind) && LIST_LIMIT.test(reason)),
    );
    if (limits.length > 0) {
        problems.push(`limits: ${limits.join(', ')}`);
    }
    const palette565 = paletteColors(palette.colors).map(color =>
        firmwareColorToRgb565(`#${color.map(c => c.toString(16).padStart(2, '0')).join('')}`),
    );
    for (const item of compile.draw) {
        if (outside(item, size.w, size.h)) {
            problems.push(`outside: ${JSON.stringify(item)}`);
        }
        for (const color of drawnColors(item)) {
            if (!palette565.includes(firmwareColorToRgb565(color))) {
                problems.push(`colour ${color} not in the palette`);
            }
        }
    }
    const metrics = metricsForEngine(
        sample.context.fonts[font] as Exclude<(typeof sample.context.fonts)[string], 'vlw'>,
        engine,
    );
    const boxes: Box[] = [];
    const conditions = {
        states: sample.context.states,
        params: Object.fromEntries((sample.layout.params ?? []).map(param => [param.key, param.default])),
        now: sample.context.now,
    };
    for (const element of sample.layout.elements ?? []) {
        if (element.visibleIf && !evaluateCondition(element.visibleIf, conditions)) {
            continue;
        }
        if (element.type === 'symbol') {
            const left = element.align === 'center' ? element.x - element.size / 2 : element.x;
            boxes.push({
                id: element.id ?? '',
                x1: left,
                y1: element.y,
                x2: left + element.size,
                y2: element.y + element.size,
            });
            continue;
        }
        if (element.type !== 'text' && element.type !== 'value') {
            continue;
        }
        const text = elementText(element, sample.context.states, {}, sample.context);
        for (const line of textLines(element, text, metrics, size.w)) {
            const box = {
                id: element.id ?? '',
                x1: line.start ?? line.x,
                y1: line.y,
                x2: (line.start ?? line.x) + (line.width ?? 0),
                y2: line.y + fontLineHeight(font) * element.size,
            };
            if (box.x1 < 0 || box.x2 > size.w || box.y1 < 0 || box.y2 > size.h + 0.5) {
                problems.push(`text ${box.id} "${line.text}" outside: ${JSON.stringify(box)}`);
            }
            boxes.push(box);
        }
    }
    for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
            if (boxes[i].id !== boxes[j].id && overlaps(boxes[i], boxes[j])) {
                problems.push(`texts ${boxes[i].id} and ${boxes[j].id} overlap`);
            }
        }
    }
    if (raster && kind === 'doorsWindows' && worst) {
        const accent = accentColor(palette.colors, palette.bpp);
        const colors = paletteColors(palette.colors);
        const index = nearestColorIndex(palette.colors[accent], colors);
        if (!raster.indices.includes(index)) {
            problems.push(`no ${accent} pixel for an open contact`);
        }
    }
    return problems;
}

describe('Library in every tag size', function () {
    this.timeout(600_000);
    const checksums: Record<string, string> = fs.existsSync(CHECKSUMS)
        ? (JSON.parse(fs.readFileSync(CHECKSUMS, 'utf8')) as Record<string, string>)
        : {};
    const found: Record<string, string> = {};
    const checkSum = (key: string, sum: string): void => {
        found[key] = sum.slice(0, 16);
        if (process.env.UPDATE_LIBRARY_CHECKSUMS !== '1') {
            expect(found[key], `checksum ${key}`).to.equal(checksums[key]);
        }
    };

    after(() => {
        if (process.env.UPDATE_LIBRARY_CHECKSUMS === '1') {
            fs.writeFileSync(CHECKSUMS, `${JSON.stringify({ ...checksums, ...found }, null, 4)}\n`);
        }
    });

    it('hands out its own copy of a built template', () => {
        for (const size of [
            { w: 296, h: 128 },
            { w: 300, h: 200 },
        ]) {
            const first = buildTemplate('date', size);
            const second = buildTemplate('date', size);
            expect(first.available && second.available).to.equal(true);
            if (first.available && second.available) {
                expect(second.layout).to.not.equal(first.layout);
                first.layout.elements.length = 0;
                expect(buildTemplate('date', size)).to.deep.equal(second);
            }
        }
    });

    it('lists 44 graphic sizes of 113 tag types', () => {
        expect(TAG_SIZES).to.have.length(44);
        expect(TAG_SIZES.reduce((sum, size) => sum + size.types, 0)).to.equal(113);
        expect(TAG_SIZES.every(size => isTestedSize(size))).to.equal(true);
        expect(EXTRA_SIZES.some(size => isTestedSize(size))).to.equal(false);
        expect(Object.keys(TAG_PALETTES).sort()).to.deep.equal(TAG_SIZES.map(size => sizeKey(size)).sort());
        expect(Object.values(TAG_PALETTES).every(palettes => palettes.length > 0)).to.equal(true);
    });

    it('has gaps only where listed and only within the limit of decision E2', () => {
        const gaps: string[] = [];
        for (const size of allSizes()) {
            for (const { kind } of LIBRARY_KINDS) {
                const built = buildTemplate(kind, size);
                if (!built.available) {
                    expect(built.reason).to.equal(REASON_TOO_SMALL);
                    gaps.push(`${kind} ${sizeKey(size)}`);
                }
            }
        }
        expect(gaps).to.deep.equal(GAPS);
        for (const gap of gaps) {
            const [kind, size] = gap.split(' ');
            const tested = TAG_SIZES.some(entry => sizeKey(entry) === size);
            if (tested) {
                expect(CODE_GAPS.has(gap) || (E2_SIZES.has(size) && E2_KINDS.has(kind as LibraryKind)), gap).to.equal(
                    true,
                );
            }
        }
    });

    it('lists 39 sizes of tags mounted turned by 90 degrees as tested, with known gaps', () => {
        const sizes = turnedSizes();
        expect(sizes).to.have.length(39);
        expect(sizes.every(size => isTestedSize(size))).to.equal(true);
        const gaps = sizes.flatMap(size =>
            LIBRARY_KINDS.filter(({ kind }) => !buildTemplate(kind, size).available).map(
                ({ kind }) => `${kind} ${sizeKey(size)}`,
            ),
        );
        expect(gaps).to.deep.equal(TURNED_GAPS);
    });

    it('shows the black bar "due" only from the given number of days on, also when nothing was done yet', () => {
        const built = buildTemplate('acknowledge', { w: 296, h: 128 });
        if (!built.available) {
            throw new Error('not available');
        }
        const shown = (days: number | undefined, dueDays?: number): string[] => {
            const sample = sampleOf(built.layout, {
                palette: BWR.colors,
                values: {
                    '{{param.done}}': days === undefined ? null : EXAMPLE_DATE - days * 24 * 60 * 60_000,
                    '{{param.dueDays}}': dueDays,
                },
            });
            return compileLayout(sample.layout, sample.context).draw.flatMap(item =>
                item.text ? [String(item.text[2])] : [],
            );
        };
        expect(shown(6, 7)).to.deep.equal(['Done', 'last done', '6 days ago']);
        expect(shown(7, 7)).to.deep.equal(['Done', 'last done', '7 days ago', 'due']);
        expect(shown(400)).to.deep.equal(['Done', 'last done', '400 days ago']);
        expect(shown(undefined, 7)).to.deep.equal(['Done', 'last done', 'never']);
    });

    it('measures "time since" with the words the languages really use', () => {
        for (const language of LIBRARY_LANGUAGES) {
            const now = EXAMPLE_DATE;
            const texts = [365, 100, 2, 1, 0].map(days =>
                sinceText(now - days * 24 * 60 * 60_000, 'day', { now, language }),
            );
            const sample = libraryTexts(language, 'daysAgo')[0];
            expect(texts[0]).to.equal(sample);
            expect(Math.max(...texts.map(text => text.length)), language).to.equal(sample.length);
        }
    });

    it('offers no template below 128x64', () => {
        for (const size of [
            { w: 127, h: 64 },
            { w: 128, h: 63 },
            { w: 64, h: 127 },
            { w: 100, h: 60 },
            { w: 0, h: 0 },
        ]) {
            for (const { kind } of LIBRARY_KINDS) {
                const built = buildTemplate(kind, size);
                expect(built.available, `${kind} ${sizeKey(size)}`).to.equal(false);
                expect(built.available ? '' : built.reason).to.equal(REASON_SIZE_OUTSIDE);
            }
        }
        expect(buildTemplate('date', { w: 64, h: 128 }).available).to.equal(true);
    });

    it('resolves library ids up to 0.6.1 and the kind spelling', () => {
        expect(parseLibraryId('doors-windows-296x128')).to.deep.include({ size: { w: 296, h: 128 } });
        expect(parseLibraryId('doors-windows')?.info.kind).to.equal('doorsWindows');
        expect(parseLibraryId('field2-384x168')?.info.kind).to.equal('field2');
        expect(parseLibraryId('unknown-296x128')).to.equal(undefined);
    });

    it('finds broken list rows, wrapped texts and symbols under folder sources (counter-checks)', () => {
        const palette = BWR;
        const font = Object.keys(SAMPLE_FONTS)[0];
        const run = (kind: LibraryKind, size: LibrarySize, change: (elements: LayoutElement[]) => void): string[] => {
            const built = buildTemplate(kind, size);
            expect(built.available).to.equal(true);
            if (!built.available) {
                return [];
            }
            const template = structuredClone(built.layout);
            expect(problemsOf(template, kind, palette, font, 'tinyttf', worstValues(kind), true)).to.deep.equal([]);
            change(template.elements ?? []);
            return problemsOf(template, kind, palette, font, 'tinyttf', worstValues(kind), true);
        };
        const byId = (elements: LayoutElement[], id: string): Record<string, unknown> =>
            elements.find(element => element.id === id) as unknown as Record<string, unknown>;
        const small = { w: 296, h: 128 };
        expect(
            run('shoppingBring', small, elements => {
                byId(elements, 'item2').y = byId(elements, 'item1').y;
            }).join(),
        ).to.include('texts item1 and item2 overlap');
        expect(
            run('shoppingBring', { w: 152, h: 152 }, elements => {
                delete byId(elements, 'item1').ellipsis;
            }).join(),
        ).to.include('item1: text shortened to fit');
        expect(
            run('shoppingBring', small, elements => {
                byId(elements, 'item1').y = small.h - 4;
            }).join(),
        ).to.include('text item1');
        expect(
            run('pinboard', { w: 400, h: 300 }, elements => {
                delete byId(elements, 'text').maxLines;
            }).join(),
        ).to.match(/texts text and (sender|time) overlap|text text .* outside/);
        expect(
            run('wasteAgenda', small, elements => {
                byId(elements, 'waste-icon').y = byId(elements, 'day-info').y;
            }).join(),
        ).to.include('waste-icon and day-info overlap');
        expect(
            run('weatherDay', small, elements => {
                byId(elements, 'ice-text').x = byId(elements, 'rain').x;
            }).join(),
        ).to.match(/texts (rain and ice-text|ice-text and rain) overlap/);
        expect(
            run('countdown', small, elements => {
                byId(elements, 'event').y = byId(elements, 'label').y;
            }).join(),
        ).to.match(/texts (label and event|event and label) overlap/);
        const limit = (kind: LibraryKind): string[] => {
            const built = buildTemplate(kind, { w: 640, h: 384 });
            return built.available
                ? problemsOf(built.layout, 'date', palette, font, 'tinyttf', worstValues(kind), true)
                : [];
        };
        expect(limit('shoppingBring').join()).to.include('estimated render time');
    });

    for (const language of LIBRARY_LANGUAGES.slice(1)) {
        it(`keeps every template and all its parts in every size in ${language}`, () => {
            const problems: string[] = [];
            for (const size of [...allSizes(), ...turnedSizes()]) {
                const sums: string[] = [];
                const codeSums: string[] = [];
                for (const { kind } of LIBRARY_KINDS) {
                    const english = buildTemplate(kind, size);
                    const built = buildTemplate(kind, size, language);
                    (CODE_KINDS.has(kind) ? codeSums : sums).push(built.available ? checksum(built.layout) : '');
                    if (!english.available) {
                        continue;
                    }
                    if (!built.available) {
                        problems.push(`${kind} ${sizeKey(size)} not available`);
                        continue;
                    }
                    const ids = new Set(built.layout.elements.map(element => element.id));
                    const lost = english.layout.elements.filter(element => !ids.has(element.id));
                    if (lost.length > 0) {
                        problems.push(`${kind} ${sizeKey(size)} lacks ${lost.map(element => element.id).join()}`);
                    }
                    if (checkLayout(built.layout).length > 0 || validateLayout(built.layout).length > 0) {
                        problems.push(`${kind} ${sizeKey(size)} not valid`);
                    }
                }
                checkSum(`${language}-${sizeKey(size)}`, createHash('sha256').update(sums.join()).digest('hex'));
                checkSum(
                    `${language}-codes-${sizeKey(size)}`,
                    createHash('sha256').update(codeSums.join()).digest('hex'),
                );
            }
            expect(problems).to.deep.equal([]);
        });

        it(`draws the texts in ${language} without overlap or cut text in every size`, () => {
            const problems = new Set<string>();
            for (const size of [...allSizes(), ...turnedSizes()]) {
                for (const { kind } of LIBRARY_KINDS) {
                    const built = buildTemplate(kind, size, language);
                    if (!built.available) {
                        continue;
                    }
                    for (const [font, engine] of LANGUAGE_RUNS) {
                        for (const worst of [false, true]) {
                            const values = worst ? worstValues(kind, language) : (built.layout.testValues ?? {});
                            for (const problem of problemsOf(
                                built.layout,
                                kind,
                                size.palettes[0],
                                font,
                                engine,
                                values,
                                worst,
                                false,
                                language,
                            )) {
                                problems.add(`${kind} ${sizeKey(size)}${worst ? ' worst' : ''}: ${problem}`);
                            }
                        }
                    }
                }
            }
            expect([...problems].slice(0, 30), `${problems.size} problems`).to.deep.equal([]);
        });
    }

    for (const size of [...allSizes(), ...turnedSizes()]) {
        it(`draws every template in ${sizeKey(size)} with every palette, font, engine and value set`, () => {
            const problems = new Map<string, number>();
            for (const { kind, slug, name } of LIBRARY_KINDS) {
                const built = buildTemplate(kind, size);
                if (!built.available) {
                    continue;
                }
                const template = built.layout;
                const where = `${kind} ${sizeKey(size)}`;
                expect(template.id, where).to.equal(`${slug}-${sizeKey(size)}`);
                expect(template.name, where).to.equal(`${name} ${sizeKey(size)}`);
                expect(checkLayout(template), where).to.deep.equal([]);
                expect(validateLayout(template), where).to.deep.equal([]);
                const back = importLayout(exportLayout(template), []).layout;
                if (JSON.stringify(template.elements).includes('{{param.folder}}.')) {
                    expect(JSON.stringify(back.elements), where).to.not.include('{{param.folder}}');
                    expect(importLayout(exportLayout(back), []).layout.elements, where).to.deep.equal(back.elements);
                } else {
                    expect(back.elements, where).to.deep.equal(template.elements);
                }
                for (const element of template.elements ?? []) {
                    for (const color of colorsOf(element)) {
                        expect(TEMPLATE_COLORS.has(color), `${where} ${element.id} ${color}`).to.equal(true);
                    }
                }
                checkSum(`${kind}-${sizeKey(size)}`, checksum(template));
                const valueSets = [
                    { values: template.testValues ?? {}, worst: false },
                    { values: worstValues(kind), worst: true },
                ];
                for (const palette of size.palettes) {
                    for (const font of Object.keys(SAMPLE_FONTS)) {
                        for (const engine of ENGINES) {
                            for (const { values, worst } of valueSets) {
                                for (const problem of problemsOf(
                                    template,
                                    kind,
                                    palette,
                                    font,
                                    engine,
                                    values,
                                    worst,
                                )) {
                                    const key = `${where}${worst ? ' worst' : ''}: ${problem}`;
                                    problems.set(key, (problems.get(key) ?? 0) + 1);
                                }
                            }
                        }
                    }
                }
            }
            expect([...problems].map(([problem, count]) => `${problem} (${count}x)`)).to.deep.equal([]);
        });
    }
});

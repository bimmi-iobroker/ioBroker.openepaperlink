import { AI_WEATHER_RULES } from '../../../packages/render/src/ai-prompt';
import type {
    Condition,
    LayoutElement,
    ParamDef,
    QrOptions,
    ioBrokerLikeValue,
} from '../../../packages/render/src/model';
import { minQrSide, QR_EXAMPLE_PASSWORD } from '../../../packages/render/src/qr';
import { keepNumberAndUnit } from '../../../packages/render/src/since';
import { MDI_SYMBOL_FONTS } from '../../../packages/render/src/symbol-fonts';
import {
    bar,
    chart,
    column,
    headerWithSymbol,
    list,
    row,
    symbol,
    text,
    trend,
    value,
    type Alt,
    type Frame,
    type Node,
    type TextNode,
    TEMPLATE_FONT,
} from './blocks';
import { INK, type Measure } from './frame';
import { libraryTexts, type LibraryLanguage, type TextKey } from './texts';

/** Kinds of library templates. */
export type LibraryKind =
    | 'date'
    | 'valueTrend'
    | 'field2'
    | 'field4'
    | 'level'
    | 'chart'
    | 'notice'
    | 'waterLevel'
    | 'plantCare'
    | 'greeting'
    | 'quote'
    | 'doorsWindows'
    | 'deviceStatus'
    | 'nowPlaying'
    | 'aiWeather'
    | 'mealPlan'
    | 'shoppingBring'
    | 'shoppingAlexa'
    | 'pinboard'
    | 'wasteAgenda'
    | 'weatherDay'
    | 'countdown'
    | 'pvBoard'
    | 'heatingRooms'
    | 'ventilate'
    | 'batteryWatch'
    | 'grill'
    | 'serverStatus'
    | 'acknowledge'
    | 'guestWifi'
    | 'qrLink';

/** Example values of a template: keys like `{{param.value}}`. */
export type TestValues = Record<string, ioBrokerLikeValue>;

/** Description of a template, built fresh for every size. */
export interface TemplateSpec {
    params: ParamDef[];
    /** Example values shown in the editor preview. */
    testValues: TestValues;
    /** Values that need the most room (all conditions true, widest numbers); used by the size test. */
    worstValues: TestValues;
    /** White title on a black bar over the whole width (a text or a header with symbol and count). */
    header?: Node;
    body?: Node;
    /** Border around the template. */
    frame?: boolean;
    /** Leave out parameters that no element uses after parts were dropped for the size (templates of 0.7.0). */
    pruneParams?: boolean;
    /** QR code that gets its place before all other parts; the texts share the rest. */
    code?: { qr: QrOptions; minSide: number };
    /** Elements placed without the engine (the AI picture). */
    custom?: (frame: Frame, measure: Measure) => LayoutElement[];
}

/** Upper bound of the days in conditions: older versions compare the time stamp itself, which then never counts as due. */
const MAX_DAYS = 100_000;

/** Network name and link the smallest size of a code is measured with (46 and 32 bytes). */
const LONG_NETWORK = 'Beispielnetz';
const LONG_LINK = 'https://example.org/gaeste/karte';

/** Wordings of a library text in the language of the template, longest first. */
export type Words = (key: TextKey) => readonly string[];

/** Date shown in the examples: 15 January 2026, 09:30 UTC. */
export const EXAMPLE_DATE = Date.UTC(2026, 0, 15, 9, 30);
const DAY_MS = 24 * 60 * 60_000;

const param = (key: string): string => `{{param.${key}}}`;
const state = (key: string): { state: string } => ({ state: param(key) });
const isTrue = (key: string): Condition => ({ source: state(key), op: '==', value: true });
/** Second MDI subset with the symbols added in 0.7.0. */
const MDI2 = MDI_SYMBOL_FONTS[1];
/**
 * Source written by an example script into its folder (parameter `folder`).
 *
 * @param name - state name in the folder
 */
const folder = (name: string): string => `{{param.folder}}.${name}`;
const fromFolder = (name: string): { state: string } => ({ state: folder(name) });
const folderParam = (name: string): ParamDef => ({
    key: 'folder',
    type: 'string',
    default: `0_userdata.0.oepl.${name}`,
});
/** Symbols of the meal plan (state `todayIcon`/`tomorrowIcon`), the first is shown for any other name. */
export const MEAL_ICONS: readonly string[] = [
    'silverware-fork-knife',
    'food',
    'pizza',
    'fish',
    'noodles',
    'food-drumstick',
    'bowl-mix',
];
const LIST_SAMPLE = 'Milk';
const LIST_GROW = 'Apples (1 kg), organic';
const LONG_ROW = 'Organic whole grain bread with sunflower seeds, sliced 500 g';

function rowValues(count: number, text: string): TestValues {
    const values: TestValues = {};
    for (let n = 1; n <= 12; n++) {
        values[folder(`item${n}`)] = n <= count ? text : '';
    }
    values[folder('count')] = count;
    return values;
}

function listTestValues(rows: string[]): TestValues {
    const values: TestValues = {};
    for (let n = 1; n <= 12; n++) {
        values[folder(`item${n}`)] = rows[n - 1] ?? '';
    }
    values[folder('count')] = rows.length;
    return values;
}

function examples(t: Words, ...keys: TextKey[]): string[] {
    return keys.map(key => t(key)[0]);
}

function words(...samples: string[]): Alt[] {
    return samples.map(sample => ({ sample }));
}

function choices(key: string, ...samples: string[]): Alt[] {
    return samples.map(sample => ({ sample, params: { [key]: sample } }));
}

function wordings(samples: readonly string[]): Alt[] {
    return samples.map((sample, i) => (i === 0 ? { sample } : { sample, props: { text: sample } }));
}

function prefixes(samples: readonly string[], shown: string, withoutPrefix = false): Alt[] {
    const alts: Alt[] = samples.map((prefix, i) =>
        i === 0 ? { sample: `${prefix}${shown}` } : { sample: `${prefix}${shown}`, props: { prefix } },
    );
    return withoutPrefix ? [...alts, { sample: shown, props: { prefix: '' } }] : alts;
}

function header(key: string, ...samples: string[]): TextNode {
    return text(param(key), {
        id: 'title',
        rank: 2,
        align: 'center',
        inverse: true,
        bleed: true,
        alts: choices(key, ...samples),
    });
}

function field(n: string, label: string[], sample: string, unitKey: string, group: string): Node {
    return column(
        [
            text(param(`label${n}`), {
                id: `label${n}`,
                rank: 2,
                weight: 1,
                group: `${group}-label`,
                alts: choices(`label${n}`, ...label),
            }),
            value({
                id: `value${n}`,
                weight: 3,
                align: 'center',
                group: `${group}-value`,
                source: state(`value${n}`),
                format: { decimals: 1, unit: param(unitKey) },
                alts: words(sample),
            }),
        ],
        { gap: 0 },
    );
}

function numbered(samples: readonly string[], n: number): string[] {
    return samples.map(sample => sample.replace('<n>', String(n)));
}

function fieldParams(n: string, label: string, unit: string): ParamDef[] {
    return [
        { key: `label${n}`, type: 'string', default: label },
        { key: `value${n}`, type: 'state' },
        { key: `unit${n}`, type: 'string', default: unit },
    ];
}

function date(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('date')[0] },
            { key: 'label', type: 'string', default: t('today')[0] },
            { key: 'value', type: 'state' },
            { key: 'dateFormat', type: 'string', default: 'DD.MM.YYYY' },
        ],
        testValues: { [param('value')]: EXAMPLE_DATE },
        worstValues: { [param('value')]: Date.UTC(2026, 11, 28, 9, 30) },
        header: header('title', ...t('date')),
        body: column([
            text(param('label'), { id: 'label', rank: 2, weight: 1, alts: choices('label', ...t('today')) }),
            value({
                id: 'value',
                weight: 3,
                align: 'center',
                source: state('value'),
                format: { date: param('dateFormat') },
                alts: [
                    { sample: '28.12.2026', params: { dateFormat: 'DD.MM.YYYY' } },
                    { sample: '28.12.26', params: { dateFormat: 'DD.MM.YY' } },
                ],
            }),
        ]),
    };
}

function valueTrend(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('temperature')[0] },
            ...fieldParams('', t('livingRoom')[0], ' °C'),
        ],
        testValues: { [param('value')]: 21.4 },
        worstValues: { [param('value')]: -88.8 },
        header: header('title', ...t('temperature')),
        body: column([
            text(param('label'), { id: 'label', rank: 2, weight: 1, alts: choices('label', ...t('livingRoom')) }),
            row(
                [
                    value({
                        id: 'value',
                        weight: 3,
                        align: 'center',
                        source: state('value'),
                        format: { decimals: 1, unit: param('unit') },
                        alts: words('-88.8 °C'),
                    }),
                    trend({
                        id: 'trend',
                        type: 'trend',
                        source: state('value'),
                        mode: 'previous',
                        tolerance: 0.1,
                        style: 'diamond',
                        color: 'black',
                    }),
                ],
                { weight: 3 },
            ),
        ]),
    };
}

function field2(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('overview')[0] },
            ...fieldParams('1', numbered(t('label'), 1)[0], ' °C'),
            ...fieldParams('2', numbered(t('label'), 2)[0], ' %'),
        ],
        testValues: { [param('value1')]: 21.4, [param('value2')]: 54 },
        worstValues: { [param('value1')]: -88.8, [param('value2')]: 100 },
        header: header('title', ...t('overview')),
        body: row(
            [
                field('1', numbered(t('label'), 1), '-88.8 °C', 'unit1', 'field'),
                field('2', numbered(t('label'), 2), '100.0 %', 'unit2', 'field'),
            ],
            { dividers: true },
        ),
    };
}

function field4(t: Words): TemplateSpec {
    const units = [' °C', ' %', ' °C', ' %'];
    const samples = ['-88.8 °C', '100.0 %', '-88.8 °C', '100.0 %'];
    const cell = (i: number): Node =>
        field(String(i + 1), numbered(t('label'), i + 1), samples[i], `unit${i + 1}`, 'field');
    return {
        params: [0, 1, 2, 3].flatMap(i => fieldParams(String(i + 1), numbered(t('label'), i + 1)[0], units[i])),
        testValues: {
            [param('value1')]: 21.4,
            [param('value2')]: 54,
            [param('value3')]: 7.8,
            [param('value4')]: 81,
        },
        worstValues: {
            [param('value1')]: -88.8,
            [param('value2')]: 100,
            [param('value3')]: -88.8,
            [param('value4')]: 100,
        },
        body: column([row([cell(0), cell(1)], { dividers: true }), row([cell(2), cell(3)], { dividers: true })], {
            dividers: true,
        }),
    };
}

function level(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('tank')[0] },
            { key: 'label', type: 'string', default: t('fillLevel')[0] },
            { key: 'value', type: 'state' },
            { key: 'unit', type: 'string', default: ' %' },
        ],
        testValues: { [param('value')]: 72 },
        worstValues: { [param('value')]: 100 },
        header: header('title', ...t('tank')),
        body: column([
            row(
                [
                    text(param('label'), {
                        id: 'label',
                        weight: 1,
                        group: 'line',
                        alts: choices('label', ...t('fillLevel')),
                    }),
                    value({
                        id: 'percent',
                        weight: 1,
                        align: 'right',
                        group: 'line',
                        source: state('value'),
                        format: { decimals: 0, unit: param('unit') },
                        alts: words('100 %'),
                    }),
                ],
                { arrange: 'row', weight: 2 },
            ),
            bar(
                {
                    id: 'bar',
                    type: 'bar',
                    source: state('value'),
                    min: 0,
                    max: 100,
                    direction: 'right',
                    fill: 'black',
                    background: 'white',
                    border: 'black',
                    borderWidth: 1,
                },
                { weight: 2, maxShare: 0.3 },
            ),
        ]),
    };
}

function chartTemplate(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('last24Hours')[0] },
            { key: 'value', type: 'state' },
        ],
        testValues: { [param('value')]: 21.4 },
        worstValues: { [param('value')]: -88.8 },
        header: header('title', ...t('last24Hours')),
        body: chart({
            id: 'chart',
            type: 'chart',
            series: [{ source: state('value'), width: 1, style: 'line' }],
            hours: 24,
            aggregate: 'average',
            grid: { lines: 3, color: 'black' },
            labels: { font: TEMPLATE_FONT, size: 10, color: 'black', decimals: 1 },
        }),
    };
}

function notice(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('notice')[0] },
            { key: 'message', type: 'string', default: t('noticeMessage')[0] },
        ],
        testValues: {},
        worstValues: {},
        header: header('title', ...t('notice')),
        body: text(param('message'), {
            id: 'message',
            align: 'center',
            wrap: true,
            alts: choices('message', ...t('noticeMessage')),
        }),
    };
}

function waterLevel(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('waterLevel')[0] },
            { key: 'value', type: 'state' },
            { key: 'unit', type: 'string', default: ' m' },
        ],
        testValues: { [param('value')]: 3.904 },
        worstValues: { [param('value')]: -88.888 },
        header: header('title', ...t('waterLevel')),
        body: column([
            row(
                [
                    trend(
                        {
                            id: 'trend',
                            type: 'trend',
                            source: state('value'),
                            mode: 'previous',
                            tolerance: 0.001,
                            style: 'arrow',
                            color: 'black',
                        },
                        { rank: 2, weight: 2 },
                    ),
                    value({
                        id: 'level',
                        weight: 4,
                        align: 'right',
                        source: state('value'),
                        format: { decimals: 3, unit: param('unit') },
                        alts: words('-88.888 m'),
                    }),
                ],
                { weight: 3 },
            ),
            value({
                id: 'updated',
                rank: 3,
                weight: 1,
                align: 'center',
                inverse: true,
                bleed: true,
                source: { state: param('value'), use: 'ts' },
                format: { date: 'DD.MM.YYYY hh:mm' },
                prefix: t('updated')[0],
                alts: prefixes(t('updated'), '28.12.2026 23:59', true),
            }),
        ]),
    };
}

function plantCare(t: Words, code: (name: string) => number): TemplateSpec {
    const range = (id: string, label: string, min: string, max: string, unit: string, sample: string): Node =>
        row(
            [
                value({
                    id: `${id}-min`,
                    group: 'range',
                    source: state(min),
                    format: { decimals: 1, unit },
                    prefix: label,
                    alts: words(`${label}${sample}${unit}`),
                }),
                value({
                    id: `${id}-max`,
                    group: 'range',
                    source: state(max),
                    format: { decimals: 1, unit },
                    prefix: t('rangeTo')[0],
                    alts: prefixes(t('rangeTo'), `${sample}${unit}`),
                }),
            ],
            { arrange: 'row' },
        );
    return {
        params: [
            { key: 'title', type: 'string', default: t('hydroponics')[0] },
            { key: 'heading', type: 'string', default: t('optimalValues')[0] },
            { key: 'ecMin', type: 'state' },
            { key: 'ecMax', type: 'state' },
            { key: 'phMin', type: 'state' },
            { key: 'phMax', type: 'state' },
        ],
        testValues: {
            [param('ecMin')]: 0.8,
            [param('ecMax')]: 1.8,
            [param('phMin')]: 5.8,
            [param('phMax')]: 6.8,
        },
        worstValues: {
            [param('ecMin')]: 88.8,
            [param('ecMax')]: 88.8,
            [param('phMin')]: 88.8,
            [param('phMax')]: 88.8,
        },
        header: header('title', ...t('hydroponics')),
        body: row(
            [
                column(
                    [
                        text(param('heading'), {
                            id: 'heading',
                            rank: 3,
                            group: 'range',
                            alts: choices('heading', ...t('optimalValues')),
                        }),
                        range('ec', 'EC: ', 'ecMin', 'ecMax', ' mS', '88.8'),
                        range('ph', 'pH: ', 'phMin', 'phMax', '', '88.8'),
                    ],
                    { weight: 3 },
                ),
                symbol('plant', 'sprout', code('sprout'), { rank: 3, weight: 1 }),
            ],
            {},
        ),
    };
}

function greeting(t: Words, code: (name: string) => number): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('goodMorning')[0] },
            { key: 'message', type: 'string', default: t('coffee')[0] },
            { key: 'reminder', type: 'state' },
            { key: 'reminderText', type: 'string', default: t('descaled')[0] },
        ],
        testValues: { [param('reminder')]: Date.UTC(2026, 0, 3, 8, 0) },
        worstValues: { [param('reminder')]: Date.UTC(2026, 11, 28, 8, 0) },
        body: column([
            text(param('title'), {
                id: 'title',
                weight: 1.3,
                align: 'center',
                alts: choices('title', ...t('goodMorning')),
            }),
            row(
                [
                    symbol('icon', 'weather-sunny', code('weather-sunny'), { rank: 3, weight: 1 }),
                    text(param('message'), {
                        id: 'message',
                        weight: 5,
                        wrap: true,
                        alts: choices('message', ...t('coffee')),
                    }),
                ],
                { weight: 3, arrange: 'row' },
            ),
            value({
                id: 'reminder',
                rank: 2,
                weight: 1,
                align: 'right',
                rule: true,
                source: state('reminder'),
                format: { date: 'DD.MM.YYYY' },
                prefix: param('reminderText'),
                alts: t('descaled').map(reminderText => ({
                    sample: `${reminderText}28.12.2026`,
                    params: { reminderText },
                })),
            }),
        ]),
    };
}

function quote(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('quoteOfTheDay')[0] },
            { key: 'text', type: 'state' },
        ],
        testValues: { [param('text')]: t('quoteExample')[0] },
        worstValues: { [param('text')]: t('quoteExample')[0] },
        frame: true,
        body: column([
            text(param('title'), {
                id: 'title',
                rank: 2,
                weight: 1,
                align: 'center',
                alts: choices('title', ...t('quoteOfTheDay')),
            }),
            value({
                id: 'text',
                weight: 3,
                align: 'center',
                wrap: true,
                fallback: '',
                source: state('text'),
                alts: words(t('quoteExample')[0]),
            }),
        ]),
    };
}

function doorsWindows(t: Words, code: (name: string) => number): TemplateSpec {
    const rows = [
        { n: 1, labels: t('frontDoor'), closed: 'door-closed', open: 'door-open' },
        { n: 2, labels: t('kitchenWindow'), closed: 'window-closed', open: 'window-open' },
        { n: 3, labels: t('garage'), closed: 'garage', open: 'garage-open' },
    ];
    const params: ParamDef[] = [{ key: 'title', type: 'string', default: t('doorsWindows')[0] }];
    for (const entry of rows) {
        params.push(
            { key: `label${entry.n}`, type: 'string', default: entry.labels[0] },
            { key: `open${entry.n}`, type: 'state' },
        );
    }
    return {
        params,
        testValues: { [param('open1')]: false, [param('open2')]: true, [param('open3')]: false },
        worstValues: { [param('open1')]: true, [param('open2')]: true, [param('open3')]: true },
        header: header('title', ...t('doorsWindows')),
        body: column(
            rows.map(entry =>
                row(
                    [
                        symbol(`icon${entry.n}`, entry.closed, code(entry.closed), {
                            rank: 2,
                            weight: 1,
                            variants: [{ when: isTrue(`open${entry.n}`), symbol: entry.open, code: code(entry.open) }],
                            colorIf: [{ prop: 'color', when: isTrue(`open${entry.n}`), color: 'accent' }],
                        }),
                        text(param(`label${entry.n}`), {
                            id: `label${entry.n}`,
                            weight: 5,
                            group: 'rows',
                            alts: choices(`label${entry.n}`, ...entry.labels),
                        }),
                        text(t('open')[0], {
                            id: `open-text${entry.n}`,
                            weight: 2,
                            align: 'right',
                            group: 'open',
                            color: 'accent',
                            visibleIf: isTrue(`open${entry.n}`),
                            alts: wordings(t('open')),
                        }),
                    ],
                    { arrange: 'row' },
                ),
            ),
        ),
    };
}

function deviceStatus(t: Words, code: (name: string) => number): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('washingMachine')[0] },
            { key: 'status', type: 'state' },
            { key: 'progress', type: 'state' },
            { key: 'remaining', type: 'state' },
        ],
        testValues: { [param('status')]: t('spinning')[0], [param('progress')]: 72, [param('remaining')]: 14 },
        worstValues: { [param('status')]: 'Spinning', [param('progress')]: 100, [param('remaining')]: 888 },
        header: header('title', ...t('washingMachine')),
        body: column([
            row(
                [
                    symbol('icon', 'washing-machine', code('washing-machine'), { rank: 3, weight: 1 }),
                    value({
                        id: 'status',
                        weight: 4,
                        group: 'status',
                        ellipsis: true,
                        source: state('status'),
                        alts: words('Spinning'),
                    }),
                    value({
                        id: 'percent',
                        weight: 3,
                        align: 'right',
                        group: 'status',
                        source: state('progress'),
                        format: { decimals: 0, unit: ' %' },
                        alts: words('100 %'),
                    }),
                ],
                { weight: 2, arrange: 'row' },
            ),
            bar(
                {
                    id: 'progress',
                    type: 'bar',
                    source: state('progress'),
                    min: 0,
                    max: 100,
                    direction: 'right',
                    fill: 'black',
                    background: 'white',
                    border: 'black',
                    borderWidth: 1,
                },
                { weight: 1.2, maxShare: 0.15 },
            ),
            value({
                id: 'remaining',
                rank: 2,
                weight: 1.5,
                align: 'center',
                source: state('remaining'),
                format: { decimals: 0, unit: t('minutesLeft')[0] },
                alts: t('minutesLeft').map((unit, i) =>
                    i === 0
                        ? { sample: `888${unit}` }
                        : { sample: `888${unit}`, props: { format: { decimals: 0, unit } } },
                ),
            }),
        ]),
    };
}

function nowPlaying(t: Words): TemplateSpec {
    const pair = (key: string, label: readonly string[], sample: string): Node[] => [
        text(label[0], { id: `${key}-label`, rank: 3, weight: 1, group: 'label', alts: wordings(label) }),
        value({
            id: key,
            weight: 2,
            group: 'value',
            ellipsis: true,
            fallback: '',
            source: state(key),
            alts: words(sample),
        }),
    ];
    return {
        params: [
            { key: 'title', type: 'string', default: t('nowPlaying')[0] },
            { key: 'artist', type: 'state' },
            { key: 'track', type: 'state' },
        ],
        testValues: { [param('artist')]: t('exampleBand')[0], [param('track')]: t('exampleSong')[0] },
        worstValues: { [param('artist')]: 'The Example Band', [param('track')]: 'Sunday Morning Song' },
        header: header('title', ...t('nowPlaying')),
        body: column([
            ...pair('artist', t('artist'), 'The Example Band'),
            ...pair('track', t('track'), 'Sunday Morning Song'),
        ]),
    };
}

function aiWeather(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'weather', type: 'state' },
            { key: 'temperature', type: 'state' },
            { key: 'unit', type: 'string', default: ' °C' },
        ],
        testValues: { [param('weather')]: t('lightRain')[0], [param('temperature')]: 7 },
        worstValues: { [param('weather')]: 'Leichter Regen', [param('temperature')]: -88 },
        custom: (frame, measure) => {
            const short = Math.min(frame.h, frame.w * 0.75);
            const sample = '-88 °C';
            const wanted = Math.max(10, Math.round(short * 0.19));
            const boxW = Math.min(
                frame.w,
                Math.max(Math.round(frame.w * (frame.cls === 'wide' ? 0.34 : 0.5)), 2 * frame.pad + 10),
            );
            const size = measure.fit(sample, boxW - 2 * frame.pad, wanted) || 10;
            const boxH = Math.ceil(size * INK) + 2 * frame.pad;
            return [
                {
                    id: 'picture',
                    type: 'image',
                    x: 0,
                    y: 0,
                    w: frame.w,
                    h: frame.h,
                    adapter: 'openepaperlink.0',
                    path: '',
                    threshold: 128,
                    ai: { source: state('weather'), rules: AI_WEATHER_RULES.map(rule => ({ ...rule })) },
                },
                {
                    id: 'temperature-box',
                    type: 'box',
                    x: frame.w - boxW,
                    y: frame.h - boxH,
                    w: boxW,
                    h: boxH,
                    fill: 'white',
                },
                {
                    id: 'temperature',
                    type: 'value',
                    x: frame.w - frame.pad,
                    y: frame.h - boxH + frame.pad,
                    font: TEMPLATE_FONT,
                    size,
                    color: 'black',
                    align: 'right',
                    source: state('temperature'),
                    format: { decimals: 0, unit: param('unit') },
                    fallback: '--',
                },
            ];
        },
    };
}

function mealDay(
    day: 'today' | 'tomorrow',
    label: readonly string[],
    code: (name: string, font?: string) => number,
): Node {
    const icon = folder(`${day}Icon`);
    return row(
        [
            symbol(`${day}-icon`, MEAL_ICONS[0], code(MEAL_ICONS[0], MDI2), {
                rank: 3,
                weight: 1,
                font: MDI2,
                variants: MEAL_ICONS.slice(1).map(name => ({
                    when: { source: { state: icon }, op: '==' as const, value: name },
                    symbol: name,
                    code: code(name, MDI2),
                })),
            }),
            column(
                [
                    text(param(`${day}Label`), {
                        id: `${day}-label`,
                        rank: 2,
                        weight: 1,
                        group: 'day-label',
                        alts: choices(`${day}Label`, ...label),
                    }),
                    value({
                        id: day,
                        weight: 2,
                        group: 'dish',
                        wrap: true,
                        fill: true,
                        fallback: '-',
                        source: fromFolder(day),
                        alts: words('Spaghetti bolognese with salad'),
                    }),
                ],
                { weight: 5, gap: 0 },
            ),
        ],
        { arrange: 'row' },
    );
}

function mealPlan(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const dish = 'Roast chicken with potatoes, carrots, peas and a herb sauce!';
    return {
        params: [
            { key: 'title', type: 'string', default: t('mealPlan')[0] },
            { key: 'todayLabel', type: 'string', default: t('today')[0] },
            { key: 'tomorrowLabel', type: 'string', default: t('tomorrow')[0] },
            folderParam('meal_plan'),
        ],
        testValues: {
            [folder('today')]: t('spaghetti')[0],
            [folder('tomorrow')]: t('vegetableSoup')[0],
            [folder('todayIcon')]: 'noodles',
            [folder('tomorrowIcon')]: 'bowl-mix',
        },
        worstValues: {
            [folder('today')]: dish,
            [folder('tomorrow')]: dish,
            [folder('todayIcon')]: 'food-drumstick',
            [folder('tomorrowIcon')]: 'silverware-fork-knife',
        },
        header: header('title', ...t('mealPlan')),
        body: column([mealDay('today', t('today'), code), mealDay('tomorrow', t('tomorrow'), code)], {
            dividers: true,
        }),
    };
}

function shopping(t: Words, slug: string, code: (name: string, font?: string) => number): TemplateSpec {
    return {
        params: [{ key: 'title', type: 'string', default: t('shoppingList')[0] }, folderParam(slug)],
        testValues: listTestValues(examples(t, 'milk', 'bread', 'apples', 'coffeeItem', 'butter', 'tomatoes')),
        worstValues: rowValues(12, LONG_ROW),
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('shoppingList')),
            symbol: { name: 'cart', code: code('cart', MDI2), font: MDI2 },
            count: fromFolder('count'),
            countSample: '99',
        }),
        body: list({ id: 'item', source: folder('item<n>'), sample: LIST_SAMPLE, growSample: LIST_GROW }),
    };
}

function pinboard(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const long =
        "Please remember: the plumber comes on Thursday between 8 and 10 o'clock, the key is with the neighbours " +
        'on the second floor, and the parcel for grandma has to go to the post office before Friday noon. Thanks!';
    return {
        params: [
            { key: 'title', type: 'string', default: t('pinboard')[0] },
            { key: 'timeFormat', type: 'string', default: 'DD.MM. hh:mm' },
            folderParam('pinboard'),
        ],
        testValues: {
            [folder('text')]: t('pinboardMessage')[0],
            [folder('sender')]: 'Alex',
            [folder('time')]: EXAMPLE_DATE,
        },
        worstValues: {
            [folder('text')]: long.slice(0, 200),
            [folder('sender')]: 'Alexandra Maximiliane Example',
            [folder('time')]: Date.UTC(2026, 11, 28, 22, 58),
        },
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('pinboard')),
            symbol: { name: 'pin', code: code('pin', MDI2), font: MDI2 },
        }),
        body: column([
            value({
                id: 'text',
                weight: 4,
                wrap: true,
                fill: true,
                fallback: '',
                source: fromFolder('text'),
                alts: words('Back at 6 pm, dinner is in the fridge. Please feed the cat and water the plants.'),
            }),
            row(
                [
                    value({
                        id: 'sender',
                        weight: 3,
                        group: 'footer',
                        ellipsis: true,
                        prefix: t('from')[0],
                        fallback: '',
                        source: fromFolder('sender'),
                        alts: prefixes(t('from'), 'Alex'),
                    }),
                    value({
                        id: 'time',
                        weight: 2,
                        align: 'right',
                        group: 'footer',
                        fallback: '',
                        source: fromFolder('time'),
                        format: { date: param('timeFormat') },
                        alts: [
                            { sample: '28.12. 22:58', params: { timeFormat: 'DD.MM. hh:mm' } },
                            { sample: '22:58', params: { timeFormat: 'hh:mm' } },
                        ],
                    }),
                ],
                { rank: 2, weight: 1, arrange: 'row' },
            ),
        ]),
    };
}

function wasteAgenda(t: Words, code: (name: string) => number): TemplateSpec {
    const waste = { source: fromFolder('wasteTomorrow'), op: '!=' as const, value: '' };
    return {
        params: [{ key: 'title', type: 'string', default: t('appointments')[0] }, folderParam('waste_agenda')],
        testValues: {
            [folder('wasteTomorrow')]: t('paperBin')[0],
            [folder('dayInfo')]: t('schoolHolidays')[0],
            ...listTestValues(examples(t, 'dentist', 'football', 'carService')),
        },
        worstValues: {
            [folder('wasteTomorrow')]: 'Residual waste and organic waste bin',
            [folder('dayInfo')]: 'Public holiday and school holidays',
            ...rowValues(12, LONG_ROW),
        },
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('appointments')),
            symbol: { name: 'calendar', code: code('calendar') },
            count: fromFolder('count'),
            countSample: '99',
        }),
        body: column([
            row(
                [
                    symbol('waste-icon', 'trash-can', code('trash-can'), {
                        rank: 3,
                        weight: 1,
                        visibleIf: waste,
                        colorIf: [{ prop: 'color', when: waste, color: 'accent' }],
                    }),
                    value({
                        id: 'waste',
                        weight: 7,
                        group: 'info',
                        ellipsis: true,
                        fallback: '',
                        color: 'accent',
                        source: fromFolder('wasteTomorrow'),
                        alts: words('Paper bin'),
                    }),
                ],
                { weight: 1, arrange: 'row' },
            ),
            value({
                id: 'day-info',
                rank: 2,
                weight: 1,
                group: 'info',
                ellipsis: true,
                fallback: '',
                source: fromFolder('dayInfo'),
                alts: words('School holidays'),
            }),
            list({ id: 'item', source: folder('item<n>'), sample: LIST_SAMPLE, growSample: LIST_GROW, weight: 4 }),
        ]),
    };
}

function weatherDay(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const rainy: Condition = { source: state('rain'), op: '>=', value: param('rainLimit') };
    const ice = isTrue('ice');
    const temperature = (id: 'max' | 'min', prefix: readonly string[], rank: 1 | 2, weight: number): Node =>
        value({
            id,
            rank,
            weight,
            align: 'center',
            group: id,
            source: state(id),
            format: { decimals: 0, unit: param('unit') },
            prefix: prefix[0],
            fallback: '--',
            alts: prefixes(prefix, '-88 °C', true),
        });
    return {
        params: [
            { key: 'title', type: 'string', default: t('weatherToday')[0] },
            { key: 'max', type: 'state' },
            { key: 'min', type: 'state' },
            { key: 'description', type: 'state' },
            { key: 'rain', type: 'state' },
            { key: 'rainLimit', type: 'number', default: 50 },
            { key: 'ice', type: 'state' },
            { key: 'unit', type: 'string', default: ' °C' },
        ],
        testValues: {
            [param('max')]: 6,
            [param('min')]: -1,
            [param('description')]: t('cloudy')[0],
            [param('rain')]: 70,
            [param('ice')]: false,
        },
        worstValues: {
            [param('max')]: -88,
            [param('min')]: -88,
            [param('description')]: 'Heavy rain showers and thunderstorms in the afternoon, strong wind from the west',
            [param('rain')]: 100,
            [param('ice')]: true,
        },
        header: header('title', ...t('weatherToday')),
        body: column([
            row(
                [
                    symbol('icon', 'weather-partly-cloudy', code('weather-partly-cloudy'), {
                        rank: 2,
                        weight: 2,
                        variants: [{ when: rainy, symbol: 'weather-rainy', code: code('weather-rainy') }],
                    }),
                    column([temperature('max', [''], 1, 3), temperature('min', t('minimum'), 2, 2)], {
                        weight: 3,
                        gap: 0,
                    }),
                ],
                { weight: 3, arrange: 'row' },
            ),
            value({
                id: 'description',
                rank: 2,
                weight: 2,
                align: 'center',
                wrap: true,
                fill: true,
                fallback: '',
                source: state('description'),
                alts: words('Cloudy with light rain'),
            }),
            row(
                [
                    symbol('rain-icon', 'umbrella', code('umbrella'), { rank: 3, weight: 1 }),
                    value({
                        id: 'rain',
                        weight: 2,
                        group: 'footer',
                        source: state('rain'),
                        format: { decimals: 0, unit: ' %' },
                        fallback: '--',
                        alts: words('100 %'),
                    }),
                    symbol('ice-icon', 'snowflake-alert', code('snowflake-alert', MDI2), {
                        rank: 3,
                        weight: 1,
                        font: MDI2,
                        color: 'accent',
                        visibleIf: ice,
                    }),
                    text(t('ice')[0], {
                        id: 'ice-text',
                        weight: 2,
                        group: 'footer',
                        color: 'accent',
                        visibleIf: ice,
                        alts: wordings(t('ice')),
                    }),
                ],
                { rank: 2, weight: 1.5, arrange: 'row' },
            ),
        ]),
    };
}

function countdown(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const shown: Condition = { source: fromFolder('days'), op: '>=', value: 0 };
    return {
        params: [
            { key: 'title', type: 'string', default: t('countdown')[0] },
            { key: 'dateFormat', type: 'string', default: 'DD.MM.YYYY' },
            folderParam('countdown'),
        ],
        testValues: {
            [folder('days')]: 12,
            [folder('label')]: t('daysUntil')[0],
            [folder('title')]: t('summerParty')[0],
            [folder('date')]: Date.UTC(2026, 0, 27, 0, 0),
        },
        worstValues: {
            [folder('days')]: 365,
            [folder('label')]: t('daysUntil')[0],
            [folder('title')]: 'Grandma and grandpa: golden wedding anniversary',
            [folder('date')]: Date.UTC(2026, 11, 28, 0, 0),
        },
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('countdown')),
            symbol: { name: 'timer-sand', code: code('timer-sand') },
        }),
        body: column([
            value({
                id: 'days',
                rank: 1,
                weight: 4,
                align: 'center',
                source: fromFolder('days'),
                format: { decimals: 0 },
                fallback: '',
                visibleIf: shown,
                alts: words('365'),
            }),
            value({
                id: 'label',
                rank: 2,
                weight: 1,
                align: 'center',
                group: 'text',
                fallback: '',
                source: fromFolder('label'),
                alts: words(t('daysUntil')[0]),
            }),
            value({
                id: 'event',
                rank: 2,
                weight: 1.5,
                align: 'center',
                group: 'text',
                ellipsis: true,
                fallback: '',
                source: fromFolder('title'),
                alts: words('Summer party'),
            }),
            value({
                id: 'date',
                rank: 3,
                weight: 1,
                align: 'center',
                fallback: '',
                visibleIf: shown,
                source: fromFolder('date'),
                format: { date: param('dateFormat') },
                alts: [
                    { sample: '28.12.2026', params: { dateFormat: 'DD.MM.YYYY' } },
                    { sample: '28.12.', params: { dateFormat: 'DD.MM.' } },
                ],
            }),
        ]),
    };
}

function pvBoard(t: Words, code: (name: string) => number): TemplateSpec {
    const energy = (id: string, prefix: readonly string[]): Node =>
        value({
            id,
            weight: 1,
            group: 'energy',
            source: state(id),
            format: { decimals: 1, factor: 0.001, unit: param('energyUnit') },
            prefix: prefix[0],
            fallback: '--',
            alts: prefixes(prefix, '888.8 kWh'),
        });
    return {
        params: [
            { key: 'title', type: 'string', default: t('solarPower')[0] },
            { key: 'power', type: 'state' },
            { key: 'yieldToday', type: 'state' },
            { key: 'forecastTomorrow', type: 'state' },
            { key: 'powerUnit', type: 'string', default: ' W' },
            { key: 'energyUnit', type: 'string', default: ' kWh' },
        ],
        testValues: {
            [param('power')]: 1240,
            [param('yieldToday')]: 6400,
            [param('forecastTomorrow')]: 9100,
        },
        worstValues: {
            [param('power')]: 88888,
            [param('yieldToday')]: 888800,
            [param('forecastTomorrow')]: 888800,
        },
        header: header('title', ...t('solarPower')),
        body: column([
            row(
                [
                    symbol('icon', 'solar-power', code('solar-power'), { rank: 3, weight: 1 }),
                    value({
                        id: 'power',
                        weight: 3,
                        align: 'center',
                        source: state('power'),
                        format: { decimals: 0, unit: param('powerUnit') },
                        fallback: '--',
                        alts: words('88888 W'),
                    }),
                ],
                { weight: 3, arrange: 'row' },
            ),
            row([energy('yieldToday', t('energyToday')), energy('forecastTomorrow', t('energyTomorrow'))], {
                rank: 2,
                weight: 1.5,
                arrange: 'row',
            }),
            chart(
                {
                    id: 'chart',
                    type: 'chart',
                    series: [{ source: state('power'), width: 1, style: 'line' }],
                    hours: 24,
                    aggregate: 'average',
                    min: 0,
                    grid: { lines: 2, color: 'black' },
                    labels: { font: TEMPLATE_FONT, size: 10, color: 'black', decimals: 0 },
                },
                { rank: 3, weight: 3 },
            ),
        ]),
    };
}

const ROOMS: readonly TextKey[] = ['heatingLivingRoom', 'kitchen', 'bedroom', 'bathroom'];

function heatingRooms(t: Words, code: (name: string) => number): TemplateSpec {
    const room = (n: number): Node => {
        const open = isTrue(`window${n}`);
        return row(
            [
                symbol(`window-icon${n}`, 'window-closed', code('window-closed'), {
                    rank: 2,
                    weight: 1,
                    variants: [{ when: open, symbol: 'window-open', code: code('window-open') }],
                    colorIf: [{ prop: 'color', when: open, color: 'accent' }],
                }),
                text(param(`label${n}`), {
                    id: `label${n}`,
                    weight: 4,
                    group: 'rooms',
                    ellipsis: true,
                    alts: choices(`label${n}`, ...t(ROOMS[n - 1])),
                }),
                value({
                    id: `actual${n}`,
                    weight: 2,
                    align: 'right',
                    group: 'rooms',
                    source: state(`actual${n}`),
                    format: { decimals: 1, unit: '°' },
                    fallback: '--',
                    colorIf: [{ prop: 'color', when: open, color: 'accent' }],
                    alts: words('-88.8°'),
                }),
                value({
                    id: `target${n}`,
                    rank: 3,
                    weight: 2,
                    align: 'right',
                    group: 'rooms',
                    source: state(`target${n}`),
                    format: { decimals: 0, unit: '°' },
                    prefix: '/ ',
                    fallback: '',
                    alts: [{ sample: '/ 88°' }, { sample: '88°', props: { prefix: '' } }],
                }),
            ],
            { rank: n === 1 ? 1 : n === 2 ? 2 : 3, arrange: 'row' },
        );
    };
    const params: ParamDef[] = [{ key: 'title', type: 'string', default: t('heating')[0] }];
    const testValues: TestValues = {};
    const worstValues: TestValues = {};
    for (let n = 1; n <= 4; n++) {
        params.push(
            { key: `label${n}`, type: 'string', default: t(ROOMS[n - 1])[0] },
            { key: `actual${n}`, type: 'state' },
            { key: `target${n}`, type: 'state' },
            { key: `window${n}`, type: 'state' },
        );
        testValues[param(`actual${n}`)] = [21.4, 20.8, 18.2, 22.6][n - 1];
        testValues[param(`target${n}`)] = [21, 21, 18, 23][n - 1];
        testValues[param(`window${n}`)] = n === 2;
        worstValues[param(`actual${n}`)] = -88.8;
        worstValues[param(`target${n}`)] = 88;
        worstValues[param(`window${n}`)] = true;
    }
    return {
        params,
        pruneParams: true,
        testValues,
        worstValues,
        header: header('title', ...t('heating')),
        body: column([1, 2, 3, 4].map(room), { dividers: true }),
    };
}

function ventilate(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const humid: Condition = { source: state('humidity'), op: '>=', value: param('limit') };
    return {
        params: [
            { key: 'title', type: 'string', default: t('ventilation')[0] },
            { key: 'label', type: 'string', default: t('bathroom')[0] },
            { key: 'humidity', type: 'state' },
            { key: 'limit', type: 'number', default: 65 },
        ],
        testValues: { [param('humidity')]: 71 },
        worstValues: { [param('humidity')]: 100 },
        header: header('title', ...t('ventilation')),
        body: column([
            text(param('label'), {
                id: 'label',
                rank: 2,
                weight: 1,
                align: 'center',
                alts: choices('label', ...t('bathroom')),
            }),
            row(
                [
                    symbol('icon', 'water-percent', code('water-percent', MDI2), {
                        rank: 2,
                        weight: 1,
                        font: MDI2,
                        variants: [
                            { when: humid, symbol: 'water-percent-alert', code: code('water-percent-alert', MDI2) },
                        ],
                        colorIf: [{ prop: 'color', when: humid, color: 'accent' }],
                    }),
                    value({
                        id: 'humidity',
                        weight: 2,
                        align: 'center',
                        source: state('humidity'),
                        format: { decimals: 0, unit: ' %' },
                        fallback: '--',
                        colorIf: [{ prop: 'color', when: humid, color: 'accent' }],
                        alts: words('100 %'),
                    }),
                ],
                { weight: 3, arrange: 'row' },
            ),
            text(t('ventilate')[0], {
                id: 'advice',
                rank: 2,
                weight: 1.5,
                align: 'center',
                color: 'accent',
                visibleIf: humid,
                alts: wordings(t('ventilate')),
            }),
        ]),
    };
}

function batteryWatch(t: Words, code: (name: string) => number): TemplateSpec {
    const counter = (id: string, prefix: readonly string[]): Node => {
        const alarm: Condition = { source: fromFolder(id), op: '>=', value: 1 };
        return value({
            id,
            weight: 1,
            group: 'counter',
            source: fromFolder(id),
            format: { decimals: 0 },
            prefix: prefix[0],
            fallback: '--',
            colorIf: [{ prop: 'color', when: alarm, color: 'accent' }],
            alts: prefixes(prefix, '99'),
        });
    };
    return {
        params: [{ key: 'title', type: 'string', default: t('batteries')[0] }, folderParam('battery_watch')],
        testValues: {
            [folder('lowCount')]: 2,
            [folder('offlineCount')]: 1,
            ...listTestValues(examples(t, 'motionSensorRow', 'bathroomWindowRow', 'gardenSocketRow')),
        },
        worstValues: {
            [folder('lowCount')]: 99,
            [folder('offlineCount')]: 99,
            ...rowValues(12, LONG_ROW),
        },
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('batteries')),
            symbol: { name: 'battery-alert', code: code('battery-alert') },
            count: fromFolder('count'),
            countSample: '99',
        }),
        body: column([
            row([counter('lowCount', t('lowBattery')), counter('offlineCount', t('offline'))], {
                rank: 2,
                weight: 1,
                arrange: 'row',
            }),
            list({ id: 'item', source: folder('item<n>'), sample: LIST_SAMPLE, growSample: LIST_GROW, weight: 4 }),
        ]),
    };
}

function grill(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const probe = (n: number, name: readonly string[]): Node => {
        const done: Condition = { source: state(`temp${n}`), op: '>=', value: param(`target${n}`) };
        return row(
            [
                text(param(`name${n}`), {
                    id: `name${n}`,
                    weight: 3,
                    group: 'name',
                    ellipsis: true,
                    alts: choices(`name${n}`, ...name),
                }),
                value({
                    id: `temp${n}`,
                    weight: 3,
                    align: 'right',
                    group: 'temp',
                    source: state(`temp${n}`),
                    format: { decimals: 0, unit: param('unit') },
                    fallback: '--',
                    colorIf: [{ prop: 'color', when: done, color: 'accent' }],
                    alts: words('888 °C'),
                }),
                text(`/ ${param(`target${n}`)}`, {
                    id: `target${n}`,
                    rank: 3,
                    weight: 2,
                    align: 'right',
                    group: 'target',
                    alts: words('/ 8888'),
                }),
            ],
            { rank: n === 1 ? 1 : 2, arrange: 'row' },
        );
    };
    return {
        params: [
            { key: 'title', type: 'string', default: t('grill')[0] },
            { key: 'name1', type: 'string', default: t('steak')[0] },
            { key: 'temp1', type: 'state' },
            { key: 'target1', type: 'number', default: 56 },
            { key: 'name2', type: 'string', default: t('grillProbe')[0] },
            { key: 'temp2', type: 'state' },
            { key: 'target2', type: 'number', default: 250 },
            { key: 'unit', type: 'string', default: ' °C' },
        ],
        pruneParams: true,
        testValues: { [param('temp1')]: 57, [param('temp2')]: 212 },
        worstValues: { [param('temp1')]: 888, [param('temp2')]: 888 },
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('grill')),
            symbol: { name: 'grill', code: code('grill', MDI2), font: MDI2 },
        }),
        body: column([probe(1, t('steak')), probe(2, t('grillProbe'))], { dividers: true }),
    };
}

function acknowledge(t: Words): TemplateSpec {
    const days = { ...state('done'), use: 'days' } as const;
    const due: Condition = {
        all: [
            { source: { param: 'dueDays' }, op: '>=', value: 1 },
            { source: days, op: '>=', value: param('dueDays') },
            { source: days, op: '<', value: MAX_DAYS },
        ],
    };
    return {
        params: [
            { key: 'title', type: 'string', default: t('done')[0] },
            { key: 'done', type: 'state', suggest: 'events.acknowledged' },
            { key: 'dueDays', type: 'number', default: 0 },
        ],
        testValues: { [param('done')]: EXAMPLE_DATE - 3 * DAY_MS },
        worstValues: { [param('done')]: EXAMPLE_DATE - 365 * DAY_MS, [param('dueDays')]: 7 },
        header: header('title', ...t('done')),
        body: column([
            text(t('lastDone')[0], { id: 'last', rank: 3, weight: 1, align: 'center', alts: wordings(t('lastDone')) }),
            value({
                id: 'since',
                weight: 3,
                align: 'center',
                wrap: true,
                source: state('done'),
                format: { since: 'day', date: 'DD.MM.YYYY' },
                fallback: t('neverDone')[0],
                colorIf: [{ prop: 'color', when: due, color: 'accent' }],
                alts: words(keepNumberAndUnit(t('daysAgo')[0])),
            }),
            text(t('due')[0], {
                id: 'due',
                rank: 2,
                weight: 1.2,
                align: 'center',
                inverse: true,
                bleed: true,
                visibleIf: due,
                alts: wordings(t('due')),
            }),
        ]),
    };
}

function codeSpec(qr: QrOptions, example: string): NonNullable<TemplateSpec['code']> {
    return { qr, minSide: minQrSide(example) };
}

function guestWifi(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('guestWifi')[0] },
            { key: 'ssid', type: 'string' },
            { key: 'security', type: 'string', default: 'WPA' },
            { key: 'password', type: 'string', secret: true },
        ],
        testValues: { 'param.ssid': t('guests')[0] },
        worstValues: { 'param.ssid': LONG_NETWORK },
        code: codeSpec(
            { kind: 'wifi', ssid: param('ssid'), security: param('security'), password: param('password') },
            `WIFI:T:WPA;S:${LONG_NETWORK};P:${QR_EXAMPLE_PASSWORD};;`,
        ),
        body: column([
            text(param('title'), {
                id: 'title',
                rank: 2,
                weight: 1,
                align: 'center',
                wrap: true,
                maxShare: 0.2,
                alts: choices('title', t('guestWifi')[0]),
            }),
            text(param('ssid'), {
                id: 'network',
                rank: 3,
                weight: 1,
                align: 'center',
                ellipsis: true,
                maxShare: 0.2,
                alts: words(LONG_NETWORK),
            }),
        ]),
    };
}

function qrLink(t: Words): TemplateSpec {
    return {
        params: [
            { key: 'title', type: 'string', default: t('learnMore')[0] },
            { key: 'link', type: 'string' },
            { key: 'caption', type: 'string', default: '' },
        ],
        testValues: { 'param.link': 'https://example.org', 'param.caption': 'example.org' },
        worstValues: { 'param.link': LONG_LINK, 'param.caption': 'example.org' },
        code: codeSpec({ kind: 'text', text: param('link') }, LONG_LINK),
        body: column([
            text(param('title'), {
                id: 'title',
                rank: 2,
                weight: 1,
                align: 'center',
                wrap: true,
                maxShare: 0.2,
                alts: choices('title', t('learnMore')[0]),
            }),
            text(param('caption'), {
                id: 'caption',
                rank: 3,
                weight: 1,
                align: 'center',
                ellipsis: true,
                maxShare: 0.2,
                alts: words('example.org'),
            }),
        ]),
    };
}

function serverStatus(t: Words, code: (name: string, font?: string) => number): TemplateSpec {
    const load = (key: string, label: readonly string[]): Node => {
        const high: Condition = { source: state(key), op: '>=', value: 90 };
        return row(
            [
                text(label[0], { id: `${key}-label`, weight: 2, group: 'label', alts: wordings(label) }),
                value({
                    id: key,
                    weight: 2,
                    align: 'right',
                    group: 'value',
                    source: state(key),
                    format: { decimals: 0, unit: ' %' },
                    fallback: '--',
                    colorIf: [{ prop: 'color', when: high, color: 'accent' }],
                    alts: words('100 %'),
                }),
                bar(
                    {
                        id: `${key}-bar`,
                        type: 'bar',
                        source: state(key),
                        min: 0,
                        max: 100,
                        direction: 'right',
                        fill: 'black',
                        background: 'white',
                        border: 'black',
                        borderWidth: 1,
                    },
                    { rank: 3, weight: 3, maxShare: 0.08 },
                ),
            ],
            { arrange: 'row' },
        );
    };
    return {
        params: [
            { key: 'title', type: 'string', default: t('server')[0] },
            { key: 'cpu', type: 'state' },
            { key: 'ram', type: 'state' },
            { key: 'disk', type: 'state' },
            { key: 'lastBackup', type: 'state' },
            { key: 'dateFormat', type: 'string', default: 'DD.MM. hh:mm' },
        ],
        testValues: {
            [param('cpu')]: 12,
            [param('ram')]: 64,
            [param('disk')]: 91,
            [param('lastBackup')]: Date.UTC(2026, 0, 15, 2, 30),
        },
        worstValues: {
            [param('cpu')]: 100,
            [param('ram')]: 100,
            [param('disk')]: 100,
            [param('lastBackup')]: Date.UTC(2026, 11, 28, 22, 30),
        },
        header: headerWithSymbol({
            title: param('title'),
            alts: choices('title', ...t('server')),
            symbol: { name: 'server', code: code('server', MDI2), font: MDI2 },
        }),
        body: column([
            load('cpu', ['CPU']),
            load('ram', ['RAM']),
            load('disk', t('disk')),
            row(
                [
                    symbol('backup-icon', 'harddisk', code('harddisk', MDI2), { rank: 3, weight: 1, font: MDI2 }),
                    value({
                        id: 'lastBackup',
                        weight: 4,
                        align: 'right',
                        source: state('lastBackup'),
                        format: { date: param('dateFormat') },
                        prefix: t('backup')[0],
                        fallback: `${t('backup')[0]}-`,
                        alts: prefixes(t('backup'), '28.12. 22:30', true),
                    }),
                ],
                { rank: 2, arrange: 'row' },
            ),
        ]),
    };
}

/**
 * Fresh description of a template (parts keep state while a size is built).
 *
 * @param kind - template kind
 * @param code - code point of a symbol of a bundled MDI subset (font default: the first subset)
 * @param texts - language of the texts, or the wordings themselves
 */
export function templateSpec(
    kind: LibraryKind,
    code: (name: string, font?: string) => number,
    texts: LibraryLanguage | Words = 'en',
): TemplateSpec {
    const t: Words = typeof texts === 'function' ? texts : key => libraryTexts(texts, key);
    switch (kind) {
        case 'date':
            return date(t);
        case 'valueTrend':
            return valueTrend(t);
        case 'field2':
            return field2(t);
        case 'field4':
            return field4(t);
        case 'level':
            return level(t);
        case 'chart':
            return chartTemplate(t);
        case 'notice':
            return notice(t);
        case 'waterLevel':
            return waterLevel(t);
        case 'plantCare':
            return plantCare(t, code);
        case 'greeting':
            return greeting(t, code);
        case 'quote':
            return quote(t);
        case 'doorsWindows':
            return doorsWindows(t, code);
        case 'deviceStatus':
            return deviceStatus(t, code);
        case 'nowPlaying':
            return nowPlaying(t);
        case 'aiWeather':
            return aiWeather(t);
        case 'mealPlan':
            return mealPlan(t, code);
        case 'shoppingBring':
            return shopping(t, 'shopping_bring', code);
        case 'shoppingAlexa':
            return shopping(t, 'shopping_alexa', code);
        case 'pinboard':
            return pinboard(t, code);
        case 'wasteAgenda':
            return wasteAgenda(t, code);
        case 'weatherDay':
            return weatherDay(t, code);
        case 'countdown':
            return countdown(t, code);
        case 'pvBoard':
            return pvBoard(t, code);
        case 'heatingRooms':
            return heatingRooms(t, code);
        case 'ventilate':
            return ventilate(t, code);
        case 'batteryWatch':
            return batteryWatch(t, code);
        case 'grill':
            return grill(t, code);
        case 'serverStatus':
            return serverStatus(t, code);
        case 'acknowledge':
            return acknowledge(t);
        case 'guestWifi':
            return guestWifi(t);
        case 'qrLink':
            return qrLink(t);
    }
}

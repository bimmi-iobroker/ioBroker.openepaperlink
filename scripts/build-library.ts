import * as fs from 'node:fs';
import * as path from 'node:path';
import { AI_WEATHER_RULES } from '../packages/render/src/ai-prompt';
import type {
    BoxElement,
    ChartElement,
    GroupElement,
    Layout,
    LayoutElement,
    ParamDef,
    TextElement,
} from '../packages/render/src/model';
import { CHAR_WIDTH_ESTIMATE } from '../src-admin/components/editor/logic/geometry';
import { createTile, headerHeight, type TileKind, type TileOptions } from '../src-admin/components/editor/logic/tiles';
import { checkLayout } from '../src/lib/ui/layout-api';
import { LIBRARY_FONT, type LibraryIndexEntry, type LibraryKind } from '../src/lib/ui/library-api';
import { buildDemo, DEMO_NAMES } from './library-demos';

const OUT = path.join(__dirname, '..', 'lib', 'library');
const SIZES = [
    { w: 296, h: 128 },
    { w: 384, h: 168 },
];
const PALETTE = ['white', 'black'];
const PADDING = 4;
const EXAMPLE_DATE = Date.UTC(2026, 0, 15, 9, 30);

interface Built {
    params: ParamDef[];
    elements: LayoutElement[];
    testValues: Record<string, string | number | boolean | null>;
}

const NAMES: Record<LibraryKind, string> = {
    date: 'Date',
    valueTrend: 'Value with trend',
    field2: 'Two fields',
    field4: 'Four fields',
    level: 'Fill level',
    chart: 'Chart',
    notice: 'Notice',
    ...DEMO_NAMES,
    aiWeather: 'AI weather picture with temperature',
};

function options(size: { w: number; h: number }): TileOptions {
    return { width: size.w, height: size.h, font: LIBRARY_FONT, palette: PALETTE };
}

function tile(kind: TileKind, size: { w: number; h: number }, id: string): GroupElement {
    const group = createTile(kind, options(size));
    group.id = id;
    group.elements.forEach((element, index) => {
        element.id = `${id}-${index + 1}`;
    });
    return group;
}

function fullHeightTile(kind: TileKind, size: { w: number; h: number }, id: string): GroupElement {
    let height = size.h;
    while (height - headerHeight(height) < size.h) {
        height++;
    }
    const group = tile(kind, { w: size.w, h: height }, id);
    group.y = 0;
    return group;
}

function header(size: { w: number; h: number }): GroupElement {
    const group = tile('header', size, 'header');
    group.elements[1].id = 'title';
    return group;
}

function children(group: GroupElement, type: LayoutElement['type']): LayoutElement[] {
    return group.elements.filter(element => element.type === type);
}

function bindFields(group: GroupElement, count: number, units: string[]): ParamDef[] {
    const labels = children(group, 'text') as TextElement[];
    const values = children(group, 'value');
    const params: ParamDef[] = [];
    for (let i = 0; i < count; i++) {
        const n = count === 1 ? '' : String(i + 1);
        labels[i].text = `{{param.label${n}}}`;
        labels[i].id = `label${n}`;
        const value = values[i] as Extract<LayoutElement, { type: 'value' }>;
        value.id = `value${n}`;
        value.source = { state: `{{param.value${n}}}` };
        value.format = { decimals: 1, unit: `{{param.unit${n}}}` };
        params.push(
            { key: `label${n}`, type: 'string', default: `Label ${i + 1}` },
            { key: `value${n}`, type: 'state' },
            { key: `unit${n}`, type: 'string', default: units[i] ?? '' },
        );
    }
    return params;
}

function title(defaultTitle: string): ParamDef {
    return { key: 'title', type: 'string', default: defaultTitle };
}

function build(kind: LibraryKind, size: { w: number; h: number }): Built {
    const top = headerHeight(size.h);
    const body = size.h - top;
    switch (kind) {
        case 'date': {
            const field = tile('field1', size, 'date-field');
            bindFields(field, 1, []);
            const value = children(field, 'value')[0] as Extract<LayoutElement, { type: 'value' }>;
            value.format = { date: '{{param.dateFormat}}' };
            value.size = Math.max(
                10,
                Math.min(value.size, Math.floor((size.w - 2 * PADDING) / (CHAR_WIDTH_ESTIMATE * 10))),
            );
            return {
                params: [
                    title('Date'),
                    { key: 'label', type: 'string', default: 'Today' },
                    { key: 'value', type: 'state' },
                    { key: 'dateFormat', type: 'string', default: 'DD.MM.YYYY' },
                ],
                elements: [header(size), field],
                testValues: { '{{param.value}}': EXAMPLE_DATE },
            };
        }
        case 'valueTrend': {
            const group = tile('valueTrend', size, 'value-trend');
            const params = bindFields(group, 1, [' °C']);
            params[0].default = 'Living room';
            const trend = children(group, 'trend')[0] as Extract<LayoutElement, { type: 'trend' }>;
            trend.id = 'trend';
            trend.source = { state: '{{param.value}}' };
            trend.tolerance = 0.1;
            return {
                params: [title('Temperature'), ...params],
                elements: [header(size), group],
                testValues: { '{{param.value}}': 21.4 },
            };
        }
        case 'field2': {
            const group = tile('field2', size, 'fields');
            const params = bindFields(group, 2, [' °C', ' %']);
            const fit = Math.floor((size.w / 2 - 2 * PADDING) / (CHAR_WIDTH_ESTIMATE * 8));
            for (const value of children(group, 'value') as Extract<LayoutElement, { type: 'value' }>[]) {
                value.size = Math.max(10, Math.min(value.size, fit));
            }
            return {
                params: [title('Overview'), ...params],
                elements: [header(size), group],
                testValues: { '{{param.value1}}': 21.4, '{{param.value2}}': 54 },
            };
        }
        case 'field4': {
            const group = fullHeightTile('field4', size, 'fields');
            const params = bindFields(group, 4, [' °C', ' %', ' °C', ' %']);
            return {
                params,
                elements: [group],
                testValues: {
                    '{{param.value1}}': 21.4,
                    '{{param.value2}}': 54,
                    '{{param.value3}}': 7.8,
                    '{{param.value4}}': 81,
                },
            };
        }
        case 'level': {
            const group = tile('level', size, 'level');
            const label = children(group, 'text')[0] as TextElement;
            label.id = 'label';
            label.text = '{{param.label}}';
            const bar = children(group, 'bar')[0] as Extract<LayoutElement, { type: 'bar' }>;
            bar.id = 'bar';
            bar.source = { state: '{{param.value}}' };
            group.elements.push({
                id: 'percent',
                type: 'value',
                x: size.w - PADDING,
                y: label.y,
                font: LIBRARY_FONT,
                size: label.size,
                color: 'black',
                align: 'right',
                source: { state: '{{param.value}}' },
                format: { decimals: 0, unit: '{{param.unit}}' },
                fallback: '--',
            });
            return {
                params: [
                    title('Tank'),
                    { key: 'label', type: 'string', default: 'Fill level' },
                    { key: 'value', type: 'state' },
                    { key: 'unit', type: 'string', default: ' %' },
                ],
                elements: [header(size), group],
                testValues: { '{{param.value}}': 72 },
            };
        }
        case 'chart': {
            const labelSize = Math.max(10, Math.min(14, Math.round(body * 0.12)));
            const chart: ChartElement = {
                id: 'chart',
                type: 'chart',
                x: PADDING,
                y: PADDING,
                w: size.w - 2 * PADDING,
                h: body - 2 * PADDING,
                series: [{ source: { state: '{{param.value}}' }, width: 1, style: 'line' }],
                hours: 24,
                aggregate: 'average',
                grid: { lines: 3, color: 'black' },
                labels: { font: LIBRARY_FONT, size: labelSize, color: 'black', decimals: 1 },
            };
            const group: GroupElement = {
                id: 'chart-tile',
                type: 'group',
                x: 0,
                y: top,
                w: size.w,
                h: body,
                tile: 'chart',
                elements: [chart],
            };
            return {
                params: [title('Last 24 hours'), { key: 'value', type: 'state' }],
                elements: [header(size), group],
                testValues: { '{{param.value}}': 21.4 },
            };
        }
        case 'notice': {
            const textSize = Math.max(16, Math.min(48, Math.round(body * 0.3)));
            const message: TextElement = {
                id: 'message',
                type: 'text',
                x: Math.floor(size.w / 2),
                y: top + Math.max(0, Math.floor((body - textSize) / 2)),
                text: '{{param.message}}',
                font: LIBRARY_FONT,
                size: textSize,
                color: 'black',
                align: 'center',
                maxWidth: size.w - 2 * PADDING,
                ellipsis: true,
            };
            return {
                params: [title('Notice'), { key: 'message', type: 'string', default: 'Back at 3 pm' }],
                elements: [header(size), message],
                testValues: {},
            };
        }
        case 'aiWeather':
            return aiWeather(size);
        default:
            return buildDemo(kind, size);
    }
}

function aiWeather(size: { w: number; h: number }): Built {
    const textSize = size.h >= 168 ? 30 : 24;
    const boxW = Math.round(size.w * 0.34);
    const boxH = textSize + 2 * PADDING;
    const box: BoxElement = {
        id: 'temperature-box',
        type: 'box',
        x: size.w - boxW,
        y: size.h - boxH,
        w: boxW,
        h: boxH,
        fill: 'white',
    };
    return {
        params: [
            { key: 'weather', type: 'state' },
            { key: 'temperature', type: 'state' },
            { key: 'unit', type: 'string', default: ' °C' },
        ],
        elements: [
            {
                id: 'picture',
                type: 'image',
                x: 0,
                y: 0,
                w: size.w,
                h: size.h,
                adapter: 'openepaperlink.0',
                path: '',
                threshold: 128,
                ai: { source: { state: '{{param.weather}}' }, rules: AI_WEATHER_RULES.map(rule => ({ ...rule })) },
            },
            box,
            {
                id: 'temperature',
                type: 'value',
                x: size.w - PADDING,
                y: size.h - boxH + PADDING,
                font: LIBRARY_FONT,
                size: textSize,
                color: 'black',
                align: 'right',
                source: { state: '{{param.temperature}}' },
                format: { decimals: 0, unit: '{{param.unit}}' },
                fallback: '--',
            },
        ],
        testValues: { '{{param.weather}}': 'Leichter Regen', '{{param.temperature}}': 7 },
    };
}

function main(): void {
    fs.mkdirSync(OUT, { recursive: true });
    const index: LibraryIndexEntry[] = [];
    const problems: string[] = [];
    for (const kind of Object.keys(NAMES) as LibraryKind[]) {
        for (const size of SIZES) {
            const slug = kind.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
            const id = `${slug}-${size.w}x${size.h}`;
            const built = build(kind, size);
            const layout: Layout = {
                schema: 1,
                id,
                name: `${NAMES[kind]} ${size.w}x${size.h}`,
                size,
                params: built.params,
                elements: built.elements,
            };
            if (Object.keys(built.testValues).length > 0) {
                layout.testValues = built.testValues;
            }
            const found = checkLayout(layout);
            problems.push(...found.map(problem => `${id}: ${problem}`));
            const file = `${id}.json`;
            fs.writeFileSync(path.join(OUT, file), `${JSON.stringify(layout, null, 4)}\n`);
            index.push({ id, name: NAMES[kind], nameKey: `library_${slug.replace(/-/g, '_')}`, size, kind, file });
        }
    }
    fs.writeFileSync(path.join(OUT, 'index.json'), `${JSON.stringify(index, null, 4)}\n`);
    if (problems.length > 0) {
        throw new Error(`library templates are invalid:\n${problems.join('\n')}`);
    }
    console.log(`library: ${index.length} templates written to ${path.relative(process.cwd(), OUT)}`);
}

main();

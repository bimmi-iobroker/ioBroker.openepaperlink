import { AI_MAX_PROMPT, AI_MAX_RULES, AI_MAX_WORDS } from '../../../../packages/render/src/ai-prompt';
import type { Layout } from '../../../../packages/render/src/model';
import { isPasswordPlaceholder } from '../../../../packages/render/src/qr';
import { secretOutsideCode } from '../../../../packages/render/src/secrets';

/** Problem found when checking a layout; `key` is a translation key, `path` points to the value (e.g. `elements[2].x`). */
export interface LayoutIssue {
    key: LayoutErrorKey;
    path: string;
}

/** Translation keys of the layout check. */
export const LAYOUT_ERROR_KEYS = [
    'editor_error_not_object',
    'editor_error_bad_schema',
    'editor_error_bad_id',
    'editor_error_bad_name',
    'editor_error_bad_size',
    'editor_error_no_elements',
    'editor_error_bad_element',
    'editor_error_unknown_type',
    'editor_error_missing_field',
    'editor_error_bad_number',
    'editor_error_bad_color',
    'editor_error_bad_option',
    'editor_error_bad_points',
    'editor_error_duplicate_element_id',
    'editor_error_plain_password',
    'editor_error_password_outside',
    'editor_error_qr_too_small',
] as const;

/** Translation key of a layout problem. */
export type LayoutErrorKey = (typeof LAYOUT_ERROR_KEYS)[number];

/** Options of the layout check. */
export interface ValidateOptions {
    /** Colour names allowed besides `#rrggbb` (default `DEFAULT_COLOR_NAMES`). */
    colorNames?: readonly string[];
}

/** Colour names of the firmware palettes. */
export const DEFAULT_COLOR_NAMES: readonly string[] = [
    'white',
    'black',
    'red',
    'yellow',
    'lightgray',
    'darkgray',
    'gray',
    'pink',
    'brown',
    'green',
    'blue',
    'orange',
    'accent',
];

/** Element types known to the editor. */
export const ELEMENT_TYPES = [
    'text',
    'value',
    'box',
    'line',
    'circle',
    'polygon',
    'symbol',
    'trend',
    'bar',
    'image',
    'chart',
    'group',
] as const;

const LAYOUT_ID = /^[a-z0-9_-]{1,40}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const COLOR_FIELDS = ['color', 'fill', 'border', 'background'];

const REQUIRED_NUMBERS: Record<string, string[]> = {
    text: ['x', 'y', 'size'],
    value: ['x', 'y', 'size'],
    symbol: ['x', 'y', 'size', 'code'],
    box: ['x', 'y', 'w', 'h'],
    bar: ['x', 'y', 'w', 'h', 'min', 'max'],
    trend: ['x', 'y', 'w', 'h'],
    image: ['x', 'y', 'w', 'h'],
    chart: ['x', 'y', 'w', 'h', 'hours'],
    line: ['x1', 'y1', 'x2', 'y2'],
    circle: ['x', 'y'],
    polygon: [],
    group: ['x', 'y'],
};

const REQUIRED_STRINGS: Record<string, string[]> = {
    text: ['text', 'font'],
    value: ['font'],
    symbol: ['font'],
    image: ['adapter', 'path'],
};

const OPTIONS: Record<string, string[]> = {
    align: ['left', 'center', 'right'],
    direction: ['right', 'left', 'up', 'down'],
    mode: ['bool', 'previous', 'history'],
    style: ['arrow', 'diamond'],
    aggregate: ['average', 'minmax', 'last'],
};

const SERIES_STYLES = ['line', 'step'];
const MAX_SERIES = 2;

/**
 * True for a valid layout id (`a-z`, `0-9`, `_`, `-`, 1 to 40 characters).
 *
 * @param id layout id
 * @returns valid
 */
export function isValidLayoutId(id: string): boolean {
    return LAYOUT_ID.test(id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

class Checker {
    readonly issues: LayoutIssue[] = [];
    private readonly ids = new Set<string>();
    private readonly colorNames: Set<string>;

    constructor(options: ValidateOptions) {
        this.colorNames = new Set((options.colorNames ?? DEFAULT_COLOR_NAMES).map(name => name.toLowerCase()));
    }

    add(key: LayoutErrorKey, path: string): void {
        this.issues.push({ key, path });
    }

    color(value: unknown, path: string): void {
        if (value === undefined) {
            return;
        }
        if (typeof value !== 'string' || !(HEX_COLOR.test(value) || this.colorNames.has(value.toLowerCase()))) {
            this.add('editor_error_bad_color', path);
        }
    }

    numbers(value: unknown, path: string): void {
        if (typeof value === 'number') {
            if (!Number.isFinite(value)) {
                this.add('editor_error_bad_number', path);
            }
        } else if (Array.isArray(value)) {
            value.forEach((item, index) => this.numbers(item, `${path}[${index}]`));
        } else if (isRecord(value)) {
            for (const [key, item] of Object.entries(value)) {
                if (key !== 'elements') {
                    this.numbers(item, `${path}.${key}`);
                }
            }
        }
    }

    elements(value: unknown, path: string): void {
        if (!Array.isArray(value)) {
            this.add('editor_error_no_elements', path);
            return;
        }
        value.forEach((element, index) => this.element(element, `${path}[${index}]`));
    }

    element(element: unknown, path: string): void {
        if (!isRecord(element)) {
            this.add('editor_error_bad_element', path);
            return;
        }
        const type = element.type;
        if (typeof type !== 'string' || !(ELEMENT_TYPES as readonly string[]).includes(type)) {
            this.add('editor_error_unknown_type', `${path}.type`);
            return;
        }
        if (element.id !== undefined) {
            if (typeof element.id !== 'string' || element.id === '') {
                this.add('editor_error_bad_element', `${path}.id`);
            } else if (this.ids.has(element.id)) {
                this.add('editor_error_duplicate_element_id', `${path}.id`);
            } else {
                this.ids.add(element.id);
            }
        }
        this.numbers(element, path);
        for (const field of REQUIRED_NUMBERS[type]) {
            if (typeof element[field] !== 'number') {
                this.add(
                    element[field] === undefined ? 'editor_error_missing_field' : 'editor_error_bad_number',
                    `${path}.${field}`,
                );
            }
        }
        for (const field of REQUIRED_STRINGS[type] ?? []) {
            if (typeof element[field] !== 'string') {
                this.add('editor_error_missing_field', `${path}.${field}`);
            }
        }
        for (const [field, allowed] of Object.entries(OPTIONS)) {
            const option = element[field];
            if (option !== undefined && !allowed.includes(option as string)) {
                this.add('editor_error_bad_option', `${path}.${field}`);
            }
        }
        for (const field of COLOR_FIELDS) {
            this.color(element[field], `${path}.${field}`);
        }
        this.colorLists(element, path);
        this.typeSpecific(type, element, path);
    }

    colorLists(element: Record<string, unknown>, path: string): void {
        for (const field of ['thresholds', 'colorIf']) {
            const list = element[field];
            if (list === undefined) {
                continue;
            }
            if (!Array.isArray(list)) {
                this.add('editor_error_bad_element', `${path}.${field}`);
                continue;
            }
            list.forEach((entry: unknown, index) => {
                this.color(isRecord(entry) ? entry.color : null, `${path}.${field}[${index}].color`);
            });
        }
    }

    history(element: Record<string, unknown>, path: string, positive: string): void {
        const value = element[positive];
        if (value !== undefined && !(isFiniteNumber(value) && value > 0)) {
            this.add('editor_error_bad_number', `${path}.${positive}`);
        }
        if (element.instance !== undefined && (typeof element.instance !== 'string' || element.instance === '')) {
            this.add('editor_error_bad_option', `${path}.instance`);
        }
    }

    chart(element: Record<string, unknown>, path: string): void {
        if (element.aggregate === undefined) {
            this.add('editor_error_missing_field', `${path}.aggregate`);
        }
        const series = element.series;
        if (!Array.isArray(series) || series.length === 0 || series.length > MAX_SERIES) {
            this.add('editor_error_bad_element', `${path}.series`);
        } else {
            series.forEach((entry: unknown, index) => this.series(entry, `${path}.series[${index}]`));
        }
        if (isFiniteNumber(element.min) && isFiniteNumber(element.max) && element.min >= element.max) {
            this.add('editor_error_bad_number', `${path}.max`);
        }
        const grid = element.grid;
        if (grid !== undefined) {
            if (!isRecord(grid)) {
                this.add('editor_error_bad_element', `${path}.grid`);
            } else {
                if (!isFiniteNumber(grid.lines) || grid.lines < 0) {
                    this.add('editor_error_missing_field', `${path}.grid.lines`);
                }
                this.color(grid.color, `${path}.grid.color`);
            }
        }
        const labels = element.labels;
        if (labels !== undefined) {
            if (!isRecord(labels)) {
                this.add('editor_error_bad_element', `${path}.labels`);
            } else {
                if (typeof labels.font !== 'string' || labels.font === '') {
                    this.add('editor_error_missing_field', `${path}.labels.font`);
                }
                if (!isFiniteNumber(labels.size) || labels.size <= 0) {
                    this.add('editor_error_missing_field', `${path}.labels.size`);
                }
                this.color(labels.color, `${path}.labels.color`);
            }
        }
        this.history(element, path, 'hours');
    }

    image(element: Record<string, unknown>, path: string): void {
        if (element.dither !== undefined && typeof element.dither !== 'boolean') {
            this.add('editor_error_bad_option', `${path}.dither`);
        }
        if (element.nearest !== undefined && typeof element.nearest !== 'boolean') {
            this.add('editor_error_bad_option', `${path}.nearest`);
        }
        if (
            element.fit !== undefined &&
            element.fit !== 'stretch' &&
            element.fit !== 'contain' &&
            element.fit !== 'cover'
        ) {
            this.add('editor_error_bad_option', `${path}.fit`);
        }
        if (element.qr !== undefined) {
            this.qr(element.qr, `${path}.qr`);
        }
        const ai = element.ai;
        if (ai === undefined) {
            return;
        }
        if (!isRecord(ai)) {
            this.add('editor_error_bad_element', `${path}.ai`);
            return;
        }
        if (typeof element.id !== 'string' || element.id === '') {
            this.add('editor_error_missing_field', `${path}.id`);
        }
        const rules = ai.rules;
        if (!Array.isArray(rules) || rules.length === 0) {
            this.add('editor_error_missing_field', `${path}.ai.rules`);
        } else if (rules.length > AI_MAX_RULES) {
            this.add('editor_error_bad_element', `${path}.ai.rules`);
        } else {
            rules.forEach((rule: unknown, index) => {
                const ok =
                    isRecord(rule) &&
                    typeof rule.prompt === 'string' &&
                    rule.prompt.length <= AI_MAX_PROMPT &&
                    (rule.words === undefined || (typeof rule.words === 'string' && rule.words.length <= AI_MAX_WORDS));
                if (!ok) {
                    this.add('editor_error_bad_element', `${path}.ai.rules[${index}]`);
                }
            });
        }
        const source = ai.source;
        if (source !== undefined) {
            if (!isRecord(source) || typeof source.state !== 'string') {
                this.add('editor_error_missing_field', `${path}.ai.source`);
            } else if (source.use !== undefined && source.use !== 'val') {
                this.add('editor_error_bad_option', `${path}.ai.source.use`);
            }
        }
        if (ai.reuse !== undefined && typeof ai.reuse !== 'boolean') {
            this.add('editor_error_bad_option', `${path}.ai.reuse`);
        }
    }

    qr(qr: unknown, path: string): void {
        if (!isRecord(qr)) {
            this.add('editor_error_bad_element', path);
            return;
        }
        if (qr.kind !== 'text' && qr.kind !== 'wifi') {
            this.add('editor_error_bad_option', `${path}.kind`);
        }
        for (const field of ['text', 'ssid', 'security', 'password']) {
            if (qr[field] !== undefined && typeof qr[field] !== 'string') {
                this.add('editor_error_bad_element', `${path}.${field}`);
            }
        }
        if (qr.hidden !== undefined && typeof qr.hidden !== 'boolean') {
            this.add('editor_error_bad_option', `${path}.hidden`);
        }
        if (typeof qr.password === 'string' && qr.password !== '' && !isPasswordPlaceholder(qr.password)) {
            this.add('editor_error_plain_password', `${path}.password`);
        }
    }

    series(entry: unknown, path: string): void {
        if (!isRecord(entry)) {
            this.add('editor_error_bad_element', path);
            return;
        }
        if (!isRecord(entry.source) || typeof entry.source.state !== 'string') {
            this.add('editor_error_missing_field', `${path}.source`);
        }
        this.color(entry.color, `${path}.color`);
        if (entry.width !== undefined && ![1, 2, 3].includes(entry.width as number)) {
            this.add('editor_error_bad_option', `${path}.width`);
        }
        if (entry.style !== undefined && !SERIES_STYLES.includes(entry.style as string)) {
            this.add('editor_error_bad_option', `${path}.style`);
        }
    }

    typeSpecific(type: string, element: Record<string, unknown>, path: string): void {
        switch (type) {
            case 'circle': {
                const hasR = isFiniteNumber(element.r);
                const hasAxes = isFiniteNumber(element.rx) || isFiniteNumber(element.ry);
                if (!hasR && !hasAxes) {
                    this.add('editor_error_missing_field', `${path}.r`);
                }
                break;
            }
            case 'polygon': {
                const points = element.points;
                if (
                    !Array.isArray(points) ||
                    points.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(isFiniteNumber))
                ) {
                    this.add('editor_error_bad_points', `${path}.points`);
                }
                break;
            }
            case 'value':
            case 'bar':
            case 'trend': {
                const source = element.source;
                const ok =
                    isRecord(source) && (typeof source.state === 'string' || (type !== 'trend' && 'value' in source));
                if (!ok) {
                    this.add('editor_error_missing_field', `${path}.source`);
                }
                if (type === 'trend' && element.mode === undefined) {
                    this.add('editor_error_missing_field', `${path}.mode`);
                }
                if (type === 'trend' && element.style === undefined) {
                    this.add('editor_error_missing_field', `${path}.style`);
                }
                if (type === 'trend') {
                    this.history(element, path, 'windowMin');
                }
                break;
            }
            case 'chart':
                this.chart(element, path);
                break;
            case 'image':
                this.image(element, path);
                break;
            case 'group':
                this.elements(element.elements, `${path}.elements`);
                break;
            default:
                break;
        }
    }
}

/**
 * Checks a layout before saving: schema 1, id (`a-z0-9_-`, 1 to 40 characters), size, known element types with their
 * required fields, finite numbers, colours as name or `#rrggbb`, unique element ids.
 *
 * @param layout layout to check (any JSON value)
 * @param options allowed colour names
 * @returns problems found (empty when the layout is fine)
 */
export function validateLayout(layout: unknown, options: ValidateOptions = {}): LayoutIssue[] {
    const checker = new Checker(options);
    if (!isRecord(layout)) {
        checker.add('editor_error_not_object', '');
        return checker.issues;
    }
    if (layout.schema !== 1) {
        checker.add('editor_error_bad_schema', 'schema');
    }
    if (typeof layout.id !== 'string' || !isValidLayoutId(layout.id)) {
        checker.add('editor_error_bad_id', 'id');
    }
    if (layout.name !== undefined && typeof layout.name !== 'string') {
        checker.add('editor_error_bad_name', 'name');
    }
    const size = layout.size;
    if (size !== undefined && size !== 'tag') {
        const valid =
            isRecord(size) &&
            [size.w, size.h].every(value => isFiniteNumber(value) && Number.isInteger(value) && value > 0);
        if (!valid) {
            checker.add('editor_error_bad_size', 'size');
        }
    }
    checker.color(layout.background, 'background');
    checker.elements(layout.elements, 'elements');
    if (checker.issues.length === 0 && secretOutsideCode(layout as unknown as Layout)) {
        checker.add('editor_error_password_outside', 'elements');
    }
    return checker.issues;
}

/**
 * New empty layout.
 *
 * @param id layout id
 * @param name display name
 * @param size label size or `tag` (size of the tag it is shown on)
 * @returns layout without elements
 */
export function newLayout(id: string, name: string, size: { w: number; h: number } | 'tag'): Layout {
    return { schema: 1, id, name, size: size === 'tag' ? 'tag' : { w: size.w, h: size.h }, elements: [] };
}

/**
 * Deep copy of a layout with a new id; the stored version is dropped, element ids stay (they are per layout).
 *
 * @param layout layout
 * @param id new layout id
 * @param name new display name (default: the old one)
 * @returns copy
 */
export function copyLayout(layout: Layout, id: string, name?: string): Layout {
    const copy = structuredClone(layout);
    delete copy.version;
    copy.id = id;
    if (name !== undefined) {
        copy.name = name;
    }
    return copy;
}

/**
 * Free id for a copy: `<id>_copy`, `<id>_copy2`, ... shortened to 40 characters.
 *
 * @param id id of the original
 * @param existing ids already used
 * @returns unused valid id
 */
export function suggestCopyId(id: string, existing: Iterable<string>): string {
    const taken = new Set(existing);
    for (let n = 1; ; n++) {
        const suffix = n === 1 ? '_copy' : `_copy${n}`;
        const candidate = `${id.slice(0, 40 - suffix.length)}${suffix}`;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
}

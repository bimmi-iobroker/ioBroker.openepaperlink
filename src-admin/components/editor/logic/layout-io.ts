import type { Layout } from '../../../../packages/render/src/model';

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
    mode: ['bool', 'previous'],
    style: ['arrow', 'diamond'],
};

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
                break;
            }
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

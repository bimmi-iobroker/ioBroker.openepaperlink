import type { Layout, LayoutElement, ParamDef } from '../../../packages/render/src/model';

const POSITION_KEYS = new Set(['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'r', 'rx', 'ry', 'maxWidth']);
const FIXED_STRING_KEYS = new Set(['type', 'font', 'align', 'use', 'op', 'adapter']);
const LABEL_KEYS = new Set(['id', 'name']);

/** Default tolerance for positions in pixels. */
export const POSITION_TOLERANCE = 8;

export interface TemplateResult {
    /** The template: the first view with parameters for every differing text, state, colour or path */
    layout: Layout;
    /** Parameter values per merged layout id */
    paramSets: Record<string, Record<string, string>>;
    /** Positions that differed within the tolerance (taken from the first view) */
    notes: string[];
}

type Json = unknown;

function canonical(elements: LayoutElement[]): LayoutElement[] {
    const key = (element: LayoutElement): [string, number, number] => {
        const e = element as unknown as Record<string, number>;
        return [element.type, Math.round((e.y ?? e.y1 ?? 0) / 4), Math.round((e.x ?? e.x1 ?? 0) / 4)];
    };
    return [...elements].sort((a, b) => {
        const [ta, ya, xa] = key(a);
        const [tb, yb, xb] = key(b);
        return ta.localeCompare(tb) || ya - yb || xa - xb;
    });
}

function compare(
    a: Json,
    b: Json,
    path: string[],
    tolerance: number,
    strings: { path: string[]; a: string; b: string }[],
    positions: string[],
): boolean {
    if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b)) {
        return false;
    }
    if (typeof a === 'string') {
        const key = path[path.length - 1];
        if (a === b || LABEL_KEYS.has(key)) {
            return true;
        }
        if (FIXED_STRING_KEYS.has(key)) {
            return false;
        }
        strings.push({ path, a, b: b as string });
        return true;
    }
    if (typeof a === 'number') {
        if (a === b) {
            return true;
        }
        const key = path[path.length - 1];
        const inPoints = path.includes('points');
        if ((POSITION_KEYS.has(key) || inPoints) && Math.abs(a - (b as number)) <= tolerance) {
            positions.push(path.join('.'));
            return true;
        }
        return false;
    }
    if (Array.isArray(a)) {
        const other = b as Json[];
        return (
            a.length === other.length &&
            a.every((item, index) =>
                compare(item, other[index], [...path, String(index)], tolerance, strings, positions),
            )
        );
    }
    if (a && typeof a === 'object') {
        const left = a as Record<string, Json>;
        const right = b as Record<string, Json>;
        const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
        for (const key of keys) {
            if (LABEL_KEYS.has(key)) {
                continue;
            }
            if (!(key in left) || !(key in right)) {
                return false;
            }
            if (!compare(left[key], right[key], [...path, key], tolerance, strings, positions)) {
                return false;
            }
        }
        return true;
    }
    return a === b;
}

function sameSize(a: Layout, b: Layout): boolean {
    return JSON.stringify(a.size) === JSON.stringify(b.size);
}

/**
 * True when two imported views can share one template (3.13): same size, same elements in the same arrangement
 * (positions within the tolerance), differences only in strings that may take parameters (texts, states, colours,
 * paths). Numbers other than positions (sizes, decimals, comparison values) must be equal.
 *
 * @param a - first layout
 * @param b - second layout
 * @param tolerance - position tolerance in pixels
 */
export function sameStructure(a: Layout, b: Layout, tolerance = POSITION_TOLERANCE): boolean {
    if (!sameSize(a, b) || a.elements.length !== b.elements.length) {
        return false;
    }
    return compare(canonical(a.elements), canonical(b.elements), ['elements'], tolerance, [], []);
}

/**
 * Groups imported views that can share a template. Views without partner stay alone and are not returned.
 *
 * @param layouts - imported layouts
 * @param tolerance - position tolerance in pixels
 */
export function groupViews(layouts: Layout[], tolerance = POSITION_TOLERANCE): Layout[][] {
    const groups: Layout[][] = [];
    for (const layout of layouts) {
        const group = groups.find(candidate => sameStructure(candidate[0], layout, tolerance));
        if (group) {
            group.push(layout);
        } else {
            groups.push([layout]);
        }
    }
    return groups.filter(group => group.length > 1);
}

function paramType(path: string[]): ParamDef['type'] {
    const key = path[path.length - 1];
    if (key === 'state') {
        return 'state';
    }
    if (key === 'color' || key === 'fill' || key === 'border' || key === 'background') {
        return 'color';
    }
    return 'string';
}

function setAt(target: Json, path: string[], value: string): void {
    let node = target as Record<string, Json>;
    for (const key of path.slice(0, -1)) {
        node = node[key] as Record<string, Json>;
    }
    node[path[path.length - 1]] = value;
}

function getAt(target: Json, path: string[]): Json {
    let node = target;
    for (const key of path) {
        node = (node as Record<string, Json>)[key];
    }
    return node;
}

/**
 * Builds a template from views of the same structure: every string that differs between the views becomes a
 * parameter (`state` for states, `color` for colours, `string` otherwise), with one parameter set per view.
 *
 * @param group - layouts of one group (first = model)
 * @param options - id and name of the template
 * @param options.id - layout id of the template
 * @param options.name - name of the template
 * @param tolerance - position tolerance in pixels
 */
export function mergeToTemplate(
    group: Layout[],
    options: { id: string; name: string },
    tolerance = POSITION_TOLERANCE,
): TemplateResult {
    if (group.length < 2 || !group.every(layout => sameStructure(group[0], layout, tolerance))) {
        throw new Error('views of a template must have the same structure');
    }
    const model = group[0];
    const order = canonical(model.elements);
    const realIndex = order.map(element => model.elements.indexOf(element));
    const template = JSON.parse(JSON.stringify(model)) as Layout;
    const places = new Map<string, { path: string[]; values: string[] }>();
    const positions = new Set<string>();
    group.forEach((layout, index) => {
        const strings: { path: string[]; a: string; b: string }[] = [];
        const moved: string[] = [];
        compare(order, canonical(layout.elements), ['elements'], tolerance, strings, moved);
        moved.forEach(place => positions.add(place));
        for (const entry of strings) {
            const key = entry.path.join('.');
            const inModel = [String(realIndex[Number(entry.path[1])]), ...entry.path.slice(2)];
            const place = places.get(key) ?? { path: inModel, values: group.map(() => '') };
            place.values[index] = entry.b;
            places.set(key, place);
        }
    });
    const params: ParamDef[] = [];
    const paramSets: Record<string, Record<string, string>> = Object.fromEntries(
        group.map(layout => [layout.id ?? '', {}]),
    );
    const used = new Set<string>();
    const sorted = [...places.values()].sort(
        (a, b) => Number(a.path[0]) - Number(b.path[0]) || a.path.join('.').localeCompare(b.path.join('.')),
    );
    for (const place of sorted) {
        const first = getAt(template.elements, place.path) as string;
        const element = template.elements[Number(place.path[0])];
        const base = `${(element.id ?? element.type).replace(/[^A-Za-z0-9_]/g, '_')}_${place.path[place.path.length - 1]}`;
        let key = base;
        for (let n = 2; used.has(key); n++) {
            key = `${base}_${n}`;
        }
        used.add(key);
        params.push({ key, type: paramType(place.path) });
        group.forEach((layout, index) => {
            paramSets[layout.id ?? ''][key] = index === 0 ? first : place.values[index];
        });
        setAt(template.elements, place.path, `{{param.${key}}}`);
    }
    template.id = options.id;
    template.name = options.name;
    template.params = [...(model.params ?? []), ...params];
    const notes = positions.size
        ? [`positions differ by up to ${tolerance} px between the views, taken from ${model.name ?? model.id}`]
        : [];
    return { layout: template, paramSets, notes };
}

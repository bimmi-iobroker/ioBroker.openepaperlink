import type { LayoutElement } from '../../../../packages/render/src/model';

/** Offset of an element's coordinate system (sum of the offsets of all enclosing groups). */
export interface Offset {
    x: number;
    y: number;
}

/**
 * Calls `visit` for every element of the tree, parents before children.
 *
 * @param elements top-level elements
 * @param visit callback with the element and the offset of its parent groups
 * @param offset offset of `elements`
 */
export function walkElements(
    elements: readonly LayoutElement[],
    visit: (element: LayoutElement, offset: Offset) => void,
    offset: Offset = { x: 0, y: 0 },
): void {
    for (const element of elements) {
        visit(element, offset);
        if (element.type === 'group') {
            walkElements(element.elements, visit, { x: offset.x + element.x, y: offset.y + element.y });
        }
    }
}

/**
 * All element ids used anywhere in the tree.
 *
 * @param elements top-level elements
 * @returns set of ids
 */
export function collectIds(elements: readonly LayoutElement[]): Set<string> {
    const ids = new Set<string>();
    walkElements(elements, element => {
        if (element.id) {
            ids.add(element.id);
        }
    });
    return ids;
}

/**
 * Chain from the top-level element down to the element with the given id.
 *
 * @param elements top-level elements
 * @param id element id
 * @returns ancestors and the element itself, or undefined
 */
export function findPath(elements: readonly LayoutElement[], id: string): LayoutElement[] | undefined {
    for (const element of elements) {
        if (element.id === id) {
            return [element];
        }
        if (element.type === 'group') {
            const inner = findPath(element.elements, id);
            if (inner) {
                return [element, ...inner];
            }
        }
    }
    return undefined;
}

/**
 * Finds an element anywhere in the tree.
 *
 * @param elements top-level elements
 * @param id element id
 * @returns the element or undefined
 */
export function findElement(elements: readonly LayoutElement[], id: string): LayoutElement | undefined {
    const path = findPath(elements, id);
    return path?.[path.length - 1];
}

/**
 * Offset of the coordinate system an element lives in.
 *
 * @param elements top-level elements
 * @param id element id
 * @returns summed offset of the enclosing groups
 */
export function parentOffset(elements: readonly LayoutElement[], id: string): Offset {
    const path = findPath(elements, id) ?? [];
    let x = 0;
    let y = 0;
    for (const ancestor of path.slice(0, -1)) {
        if (ancestor.type === 'group') {
            x += ancestor.x;
            y += ancestor.y;
        }
    }
    return { x, y };
}

/**
 * True when the element or one of its enclosing groups is locked.
 *
 * @param elements top-level elements
 * @param id element id
 * @returns locked state
 */
export function isLocked(elements: readonly LayoutElement[], id: string): boolean {
    return (findPath(elements, id) ?? []).some(element => element.locked === true);
}

/**
 * Applies `transform` to the elements with the given ids; unchanged branches keep their identity.
 *
 * @param elements top-level elements
 * @param ids ids to transform
 * @param transform replacement function
 * @returns new element list (the same array when nothing changed)
 */
export function updateElements(
    elements: readonly LayoutElement[],
    ids: ReadonlySet<string>,
    transform: (element: LayoutElement) => LayoutElement,
): LayoutElement[] {
    let changed = false;
    const result = elements.map(element => {
        let next = element;
        if (next.type === 'group') {
            const children = updateElements(next.elements, ids, transform);
            if (children !== next.elements) {
                next = { ...next, elements: children };
            }
        }
        if (next.id !== undefined && ids.has(next.id)) {
            next = transform(next);
        }
        if (next !== element) {
            changed = true;
        }
        return next;
    });
    return changed ? result : (elements as LayoutElement[]);
}

/**
 * Applies `transform` to the top-level list and to the child list of every group; unchanged lists keep their identity.
 *
 * @param elements top-level elements
 * @param transform list transformation
 * @returns new element list (the same array when nothing changed)
 */
export function mapChildLists(
    elements: readonly LayoutElement[],
    transform: (list: readonly LayoutElement[]) => readonly LayoutElement[],
): LayoutElement[] {
    let changed = false;
    const inner = elements.map(element => {
        if (element.type !== 'group') {
            return element;
        }
        const children = mapChildLists(element.elements, transform);
        if (children === element.elements) {
            return element;
        }
        changed = true;
        return { ...element, elements: children };
    });
    const base = changed ? inner : elements;
    const result = transform(base);
    return (result === elements ? elements : result) as LayoutElement[];
}

/**
 * Removes the elements with the given ids anywhere in the tree.
 *
 * @param elements top-level elements
 * @param ids ids to remove
 * @returns new element list (the same array when nothing changed)
 */
export function removeElements(elements: readonly LayoutElement[], ids: ReadonlySet<string>): LayoutElement[] {
    return mapChildLists(elements, list => {
        const kept = list.filter(element => element.id === undefined || !ids.has(element.id));
        return kept.length === list.length ? list : kept;
    });
}

/**
 * Creates an id `<prefix>_<n>` that is not in `used` and adds it to `used`.
 *
 * @param prefix id prefix, usually the element type
 * @param used ids already taken
 * @returns new id
 */
export function uniqueId(prefix: string, used: Set<string>): string {
    let n = 1;
    while (used.has(`${prefix}_${n}`)) {
        n++;
    }
    const id = `${prefix}_${n}`;
    used.add(id);
    return id;
}

/**
 * Gives the element and all its children an id. Existing ids are kept unless they are taken already or `fresh` is set.
 *
 * @param element element (not modified)
 * @param used ids already taken; new ids are added
 * @param fresh assign new ids even where one exists (copies)
 * @returns element with ids
 */
export function assignIds<T extends LayoutElement>(element: T, used: Set<string>, fresh = false): T {
    let id = element.id;
    if (fresh || !id || used.has(id)) {
        id = uniqueId(element.type, used);
    } else {
        used.add(id);
    }
    if (element.type === 'group') {
        const children = element.elements.map(child => assignIds(child, used, fresh));
        return { ...element, id, elements: children };
    }
    return id === element.id ? element : { ...element, id };
}

/**
 * Makes all ids of a tree present and unique (used when a layout is loaded). The first element with an id keeps it.
 *
 * @param elements top-level elements
 * @returns element list with ids (the same array when all ids were fine)
 */
export function ensureIds(elements: readonly LayoutElement[]): LayoutElement[] {
    const taken = collectIds(elements);
    const seen = new Set<string>();
    let changed = false;
    const fixed = elements.map(element => {
        const next = fixIds(element, taken, seen);
        changed = changed || next !== element;
        return next;
    });
    return changed ? fixed : (elements as LayoutElement[]);
}

function fixIds(element: LayoutElement, taken: Set<string>, seen: Set<string>): LayoutElement {
    let next = element;
    if (element.id && !seen.has(element.id)) {
        seen.add(element.id);
    } else {
        const id = uniqueId(element.type, taken);
        seen.add(id);
        next = { ...element, id };
    }
    if (next.type === 'group') {
        let changed = false;
        const children = next.elements.map(child => {
            const fixedChild = fixIds(child, taken, seen);
            changed = changed || fixedChild !== child;
            return fixedChild;
        });
        if (changed) {
            next = { ...next, elements: children };
        }
    }
    return next;
}

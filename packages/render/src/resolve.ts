import { aiStateIds } from './ai-prompt';
import { addConditionStateIds, evaluateCondition, type ConditionContext } from './conditions';
import type { ColorRule, GroupElement, LayoutElement } from './model';
import { textStateIds } from './format';
import { qrStateIds } from './qr';

/** Every layout element except `group`. */
export type LeafElement = Exclude<LayoutElement, GroupElement>;

/** A drawable element after resolving groups, offsets and colour rules. */
export interface ResolvedLeaf {
    /** Id of the element; children of groups without own id get `<group id>/<type>-<n>`. */
    id: string;
    element: LeafElement;
}

/** One element of the top level with the drawable elements it stands for. */
export interface ResolvedEntry {
    id: string;
    type: string;
    /** `visibleIf` of the element (or of the group) does not hold. */
    hidden: boolean;
    leaves: ResolvedLeaf[];
}

type ColorProp = ColorRule['prop'];

const COLOR_TARGETS: Record<LeafElement['type'], Partial<Record<ColorProp, string>>> = {
    text: { color: 'color' },
    value: { color: 'color' },
    line: { color: 'color' },
    symbol: { color: 'color' },
    trend: { color: 'color', fill: 'background' },
    box: { fill: 'fill', border: 'border' },
    circle: { fill: 'fill', border: 'border' },
    polygon: { fill: 'fill', border: 'border' },
    bar: { fill: 'fill', border: 'border' },
    image: {},
    chart: {},
};

/**
 * Resolves the top level elements of a layout before compiling: hidden elements (`visibleIf`) are dropped, groups
 * are flattened with their offset added to all children (and-chain of `visibleIf`), colour rules (`colorIf`) are
 * applied. For every property the first matching rule wins; the rules of an element come before those of its
 * enclosing groups, inner groups before outer ones. A matching `color` rule of a `value` element and a matching
 * `fill` rule of a `bar` replace their thresholds. On `trend` elements `fill` sets the background.
 *
 * @param elements - top level elements
 * @param context - states and parameters for the conditions
 */
export function resolveElements(elements: LayoutElement[], context: ConditionContext): ResolvedEntry[] {
    return elements.map((element, index) => {
        const id = element.id ?? `${element.type}-${index + 1}`;
        const entry: ResolvedEntry = { id, type: element.type, hidden: false, leaves: [] };
        if (element.visibleIf && !evaluateCondition(element.visibleIf, context)) {
            entry.hidden = true;
            return entry;
        }
        if (element.type === 'group') {
            flattenGroup(element, element.x, element.y, element.colorIf ?? [], id, context, entry.leaves);
        } else {
            entry.leaves.push({ id, element: applyColorRules(element, element.colorIf ?? [], context) });
        }
        return entry;
    });
}

function flattenGroup(
    group: GroupElement,
    dx: number,
    dy: number,
    rules: ColorRule[],
    groupId: string,
    context: ConditionContext,
    out: ResolvedLeaf[],
): void {
    group.elements.forEach((child, index) => {
        const id = child.id ?? `${groupId}/${child.type}-${index + 1}`;
        if (child.visibleIf && !evaluateCondition(child.visibleIf, context)) {
            return;
        }
        const childRules = [...(child.colorIf ?? []), ...rules];
        if (child.type === 'group') {
            flattenGroup(child, dx + child.x, dy + child.y, childRules, id, context, out);
            return;
        }
        out.push({ id, element: applyColorRules(shiftElement(child, dx, dy), childRules, context) });
    });
}

/**
 * Moves an element by `dx`, `dy` (all coordinates, line end points and polygon points included).
 *
 * @param element - element
 * @param dx - offset in x
 * @param dy - offset in y
 */
export function shiftElement<T extends LayoutElement>(element: T, dx: number, dy: number): T {
    if (dx === 0 && dy === 0) {
        return element;
    }
    switch (element.type) {
        case 'line':
            return { ...element, x1: element.x1 + dx, y1: element.y1 + dy, x2: element.x2 + dx, y2: element.y2 + dy };
        case 'polygon':
            return { ...element, points: element.points.map(([x, y]) => [x + dx, y + dy] as [number, number]) };
        default:
            return { ...element, x: element.x + dx, y: element.y + dy };
    }
}

function applyColorRules(element: LeafElement, rules: ColorRule[], context: ConditionContext): LeafElement {
    if (rules.length === 0) {
        return element;
    }
    const targets = COLOR_TARGETS[element.type];
    let result: Record<string, unknown> | undefined;
    for (const prop of ['color', 'fill', 'border'] as ColorProp[]) {
        const target = targets[prop];
        if (!target) {
            continue;
        }
        const rule = rules.find(candidate => candidate.prop === prop && evaluateCondition(candidate.when, context));
        if (!rule) {
            continue;
        }
        result ??= { ...element };
        result[target] = rule.color;
        if ((element.type === 'value' && prop === 'color') || (element.type === 'bar' && prop === 'fill')) {
            delete result.thresholds;
        }
    }
    return (result as LeafElement | undefined) ?? element;
}

/**
 * Lists the state ids a layout reads (value, trend and bar sources, conditions of `visibleIf`, `colorIf` and symbol
 * variants, also inside groups), so they can be fetched before compiling.
 *
 * @param elements - layout elements
 */
export function elementStateIds(elements: LayoutElement[]): string[] {
    const ids = new Set<string>();
    const visit = (element: LayoutElement): void => {
        switch (element.type) {
            case 'text':
                textStateIds(element.text).forEach(id => ids.add(id));
                break;
            case 'value':
                if ('state' in element.source) {
                    ids.add(element.source.state);
                }
                [element.prefix, element.fallback, element.format?.unit].forEach(text =>
                    textStateIds(text ?? '').forEach(id => ids.add(id)),
                );
                break;
            case 'bar':
                if ('state' in element.source) {
                    ids.add(element.source.state);
                }
                break;
            case 'trend':
                ids.add(element.source.state);
                break;
            case 'symbol':
                element.variants?.forEach(variant => addConditionStateIds(variant.when, ids));
                break;
            case 'image':
                if (element.ai) {
                    aiStateIds(element.ai).forEach(id => ids.add(id));
                }
                if (element.qr) {
                    qrStateIds(element.qr).forEach(id => ids.add(id));
                }
                break;
            case 'group':
                element.elements.forEach(visit);
                break;
            default:
                break;
        }
        addConditionStateIds(element.visibleIf, ids);
        element.colorIf?.forEach(rule => addConditionStateIds(rule.when, ids));
    };
    elements.forEach(visit);
    return [...ids];
}

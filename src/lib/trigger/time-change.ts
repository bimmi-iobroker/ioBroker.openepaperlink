import {
    nextMidnight,
    nextSinceChange,
    snapshotValue,
    timeStampOf,
    type Condition,
    type Layout,
    type LayoutElement,
    type StateSnapshot,
} from '../../../packages/render/src/index';

type States = Record<string, StateSnapshot | undefined>;

function conditionsOf(element: LayoutElement): Condition[] {
    return [
        ...(element.visibleIf ? [element.visibleIf] : []),
        ...(element.colorIf ?? []).map(rule => rule.when),
        ...(element.type === 'symbol' ? (element.variants ?? []).map(variant => variant.when) : []),
    ];
}

/**
 * States whose value counts in days in a condition.
 *
 * @param condition - condition
 */
export function dayStates(condition: Condition): string[] {
    if ('all' in condition) {
        return condition.all.flatMap(dayStates);
    }
    if ('any' in condition) {
        return condition.any.flatMap(dayStates);
    }
    return 'state' in condition.source && condition.source.use === 'days' ? [condition.source.state] : [];
}

/**
 * Time at which a layout looks different only because time passes: the next change of a "time since" text or, for
 * conditions and values in days, the next midnight. `undefined` when nothing depends on the time or no such state has a
 * time stamp.
 *
 * @param elements - elements of the layout after parameter resolution
 * @param states - state values
 * @param now - present time in ms
 */
export function nextTimeChange(elements: LayoutElement[], states: States, now: number): number | undefined {
    const times: number[] = [];
    const addDays = (id: string): void => {
        const at = timeStampOf(states[id]?.val);
        if (at !== undefined) {
            times.push(nextMidnight(Math.max(at, now)));
        }
    };
    for (const element of elements) {
        conditionsOf(element).flatMap(dayStates).forEach(addDays);
        if (element.type === 'group') {
            const inner = nextTimeChange(element.elements, states, now);
            if (inner !== undefined) {
                times.push(inner);
            }
            continue;
        }
        if (!('source' in element) || !element.source || !('state' in element.source)) {
            continue;
        }
        const { state, use } = element.source;
        if (use === 'days') {
            addDays(state);
        } else if (element.type === 'value' && element.format?.since) {
            const at = timeStampOf(snapshotValue(states[state], use));
            if (at !== undefined) {
                times.push(nextSinceChange(at, element.format.since, now));
            }
        }
    }
    return times.length > 0 ? Math.min(...times) : undefined;
}

/**
 * States a "time since" text or a condition in days reads.
 *
 * @param layout - layout after parameter resolution
 */
export function timeStates(layout: Layout): string[] {
    const ids = new Set<string>();
    const add = (elements: LayoutElement[]): void => {
        for (const element of elements) {
            conditionsOf(element)
                .flatMap(dayStates)
                .forEach(id => ids.add(id));
            if (element.type === 'group') {
                add(element.elements);
            } else if ('source' in element && element.source && 'state' in element.source) {
                if (element.source.use === 'days' || (element.type === 'value' && element.format?.since)) {
                    ids.add(element.source.state);
                }
            }
        }
    };
    add(layout.elements);
    return [...ids];
}

import { compareValues, snapshotValue } from './format';
import type { Condition, Operand, StateSnapshot, ioBrokerLikeValue } from './model';

/** Values a condition reads: state snapshots and layout parameters (defaults already applied). */
export interface ConditionContext {
    states?: Record<string, StateSnapshot | undefined>;
    params?: Record<string, unknown>;
    /** Present time in ms for `days`, default the clock of the system. */
    now?: number;
}

/**
 * Value of a condition operand: a state (`val`, `ts`, `lc` or `days`), a layout parameter or a fixed value. Missing states
 * and parameters as well as parameters that are no plain value give `null`.
 *
 * @param operand - operand
 * @param context - states and parameters
 */
export function operandValue(operand: Operand, context: ConditionContext): ioBrokerLikeValue {
    if ('state' in operand) {
        return snapshotValue(context.states?.[operand.state], operand.use, context.now);
    }
    if ('param' in operand) {
        const value = context.params?.[operand.param];
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null;
    }
    return operand.value;
}

/**
 * Evaluates a condition: a comparison like the thresholds of `value` elements, or `all` (and) / `any` (or) of
 * conditions. An empty `all` holds, an empty `any` does not.
 *
 * @param condition - condition
 * @param context - states and parameters
 */
export function evaluateCondition(condition: Condition, context: ConditionContext): boolean {
    if ('all' in condition) {
        return condition.all.every(part => evaluateCondition(part, context));
    }
    if ('any' in condition) {
        return condition.any.some(part => evaluateCondition(part, context));
    }
    return compareValues(operandValue(condition.source, context), condition.op, condition.value);
}

/**
 * Adds the state ids a condition reads to `ids`.
 *
 * @param condition - condition or undefined
 * @param ids - target set
 */
export function addConditionStateIds(condition: Condition | undefined, ids: Set<string>): void {
    if (!condition) {
        return;
    }
    if ('all' in condition) {
        condition.all.forEach(part => addConditionStateIds(part, ids));
    } else if ('any' in condition) {
        condition.any.forEach(part => addConditionStateIds(part, ids));
    } else if ('state' in condition.source) {
        ids.add(condition.source.state);
    }
}

/** States of a layout that have no object or no value at a send. */
export interface StateIssues {
    /** State ids without object. */
    missing: string[];
    /** State ids with object but without value (no state or `null`). */
    noValue: string[];
}

/** Parts of `content.warning`, each written by its own check. */
export interface WarningParts {
    /** Assigned layout that does not exist. */
    layout?: string;
    /** States without object or value. */
    states?: string;
}

/**
 * Part of `content.warning` for the states of a layout: `missing: <id>, <id>; noValue: <id>`, empty without issue.
 *
 * @param issues - states without object or value
 */
export function stateWarningText(issues: StateIssues | undefined): string {
    const parts: string[] = [];
    if (issues?.missing.length) {
        parts.push(`missing: ${issues.missing.join(', ')}`);
    }
    if (issues?.noValue.length) {
        parts.push(`noValue: ${issues.noValue.join(', ')}`);
    }
    return parts.join('; ');
}

/**
 * Part of `content.warning` for an assigned layout that does not exist: `layoutMissing: <id>`.
 *
 * @param layoutId - id of the assigned layout
 */
export function layoutWarningText(layoutId: string): string {
    return `layoutMissing: ${layoutId}`;
}

/**
 * Splits a stored `content.warning` into its parts (to keep the part of the other check after a restart).
 *
 * @param text - stored value
 */
export function parseContentWarning(text: string): WarningParts {
    const parts = text.split('; ').filter(part => part !== '');
    const layout = parts.find(part => part.startsWith('layoutMissing: '));
    return { layout: layout ?? '', states: parts.filter(part => part !== layout).join('; ') };
}

/**
 * Value of `content.warning`: the parts in the order layout, states, joined by `; `; empty without warning.
 *
 * @param parts - parts of the checks
 */
export function contentWarningText(parts: WarningParts): string {
    return [parts.layout, parts.states].filter((part): part is string => !!part).join('; ');
}

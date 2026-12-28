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
    /** QR codes that are missing or hard to read. */
    qr?: string;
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
 * Part of `content.warning` for the QR codes of a layout: `qr: <reason>, <reason>`, empty without reason.
 *
 * @param reasons - reasons, they never name the content of a code
 */
export function qrWarningText(reasons: readonly string[]): string {
    return reasons.length > 0 ? `qr: ${[...new Set(reasons)].join(', ')}` : '';
}

/**
 * Splits a stored `content.warning` into its parts (to keep the part of the other check after a restart).
 *
 * @param text - stored value
 */
export function parseContentWarning(text: string): WarningParts {
    const parts = text.split('; ').filter(part => part !== '');
    const layout = parts.find(part => part.startsWith('layoutMissing: '));
    const qr = parts.find(part => part.startsWith('qr: '));
    const states = parts.filter(part => part !== layout && part !== qr).join('; ');
    return { layout: layout ?? '', states, qr: qr ?? '' };
}

/**
 * Value of `content.warning`: the parts in the order layout, states, QR codes, joined by `; `; empty without warning.
 *
 * @param parts - parts of the checks
 */
export function contentWarningText(parts: WarningParts): string {
    return [parts.layout, parts.states, parts.qr].filter((part): part is string => !!part).join('; ');
}

/**
 * Placeholder of a state in a text: the renderer puts the plain value of the state there.
 *
 * @param id state id
 * @returns `{{state:<id>}}`
 */
export function statePlaceholder(id: string): string {
    return `{{state:${id.trim()}}}`;
}

/**
 * Inserts a text at the caret (replacing a selection); without a known caret it goes to the end.
 *
 * @param text current text
 * @param insert text to insert
 * @param start start of the selection (caret)
 * @param end end of the selection
 * @returns new text and the caret behind the inserted text
 */
export function insertAtCaret(
    text: string,
    insert: string,
    start: number | null | undefined,
    end: number | null | undefined,
): { text: string; caret: number } {
    const from = start === null || start === undefined ? text.length : Math.max(0, Math.min(text.length, start));
    const to = end === null || end === undefined ? from : Math.max(from, Math.min(text.length, end));
    return { text: text.slice(0, from) + insert + text.slice(to), caret: from + insert.length };
}

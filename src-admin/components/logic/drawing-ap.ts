/**
 * AP the interface suggests as drawing AP (3.2): the AP the tag is connected to, when another AP draws today.
 * Without a drawing AP no suggestion is needed, the content goes to the connected AP anyway (E5).
 *
 * @param tag - linked and drawing AP and the APs that know the tag
 * @param tag.linkAp - linked AP
 * @param tag.drawingAp - drawing AP
 * @param tag.knownAt - AP keys that know the tag
 */
export function suggestedDrawingAp(tag: {
    linkAp: string | null;
    drawingAp: string | null;
    knownAt: string[];
}): string | null {
    return tag.linkAp && tag.drawingAp && tag.linkAp !== tag.drawingAp && tag.knownAt.includes(tag.linkAp)
        ? tag.linkAp
        : null;
}

/**
 * Value for `drawingApWanted` when saving: the suggested AP only when the switch was chosen, else empty.
 *
 * @param chosen - the switch "change with the next send" is on
 * @param suggested - suggested AP
 */
export function wantedForSave(chosen: boolean, suggested: string | null): string {
    return chosen && suggested ? suggested : '';
}

/**
 * Hint "radio path changed": a layout tag is drawn by another AP than the one it is connected to.
 *
 * @param tag - content source and APs
 * @param tag.source - content source
 * @param tag.linkAp - linked AP
 * @param tag.drawingAp - drawing AP
 */
export function radioPathChanged(tag: { source: string; linkAp: string | null; drawingAp: string | null }): boolean {
    return tag.source === 'layout' && !!tag.linkAp && !!tag.drawingAp && tag.linkAp !== tag.drawingAp;
}

/**
 * A send went nowhere because another AP than the connected one draws the tag: the content is in error and the
 * drawing AP differs from the AP the tag is connected to. The tag fetches its content only at the AP it is
 * connected to.
 *
 * @param tag - content state, source and APs
 * @param tag.contentState - content state
 * @param tag.source - content source
 * @param tag.linkAp - linked AP
 * @param tag.drawingAp - drawing AP
 */
export function failedAtOtherAp(tag: {
    contentState: string;
    source: string;
    linkAp: string | null;
    drawingAp: string | null;
}): boolean {
    return tag.contentState === 'error' && radioPathChanged(tag);
}

/** Error texts of the adapter (`content.lastError`) and their translation keys. */
export const LAST_ERROR_TEXTS: Record<string, string> = {
    'not shown in time (tag offline or transfer failed)': 'Not shown in time (tag offline or transfer failed)',
    'transfer timeout reported by the AP': 'The AP reported a transfer timeout',
    'a transfer stayed pending too long, the newer result was dropped':
        'A transfer stayed pending too long, the newer result was dropped',
};

/**
 * Translated error text of a tag: known adapter texts are translated, others stay as they are.
 *
 * @param t - translate function
 * @param text - `content.lastError`
 */
export function lastErrorText(t: (key: string, ...args: (string | number)[]) => string, text: string): string {
    const key = LAST_ERROR_TEXTS[text];
    return key ? t(key) : text;
}

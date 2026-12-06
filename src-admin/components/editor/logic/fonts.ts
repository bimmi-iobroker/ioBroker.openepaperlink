import type { GetFontsAnswer } from '../../../../src/lib/ui/ui-types';

/** Fonts the font choice offers. */
export interface FontChoices {
    /** Fonts on all APs that may draw the tag (symbol fonts included; the text font choice leaves them out). */
    onAll: readonly string[];
    /** Fonts shipped with the adapter that are missing on at least one AP. */
    uploadNeeded: readonly string[];
}

/**
 * Fonts of the font choice from the font list of the adapter.
 *
 * @param info - answer of `getFonts`, null while loading
 * @param _targetApKeys - APs that may draw the target tag
 * @returns the choices
 */
export function fontChoicesFor(info: GetFontsAnswer | null, _targetApKeys: readonly string[]): FontChoices {
    return {
        onAll: info?.onAllAps ?? [],
        uploadNeeded: (info?.bundled ?? [])
            .filter(font => font.missingOn.length > 0 || (info?.aps.length ?? 0) === 0)
            .map(font => font.name),
    };
}

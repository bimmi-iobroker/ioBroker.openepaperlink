import { parsePixelVlwFileName } from '../../../../packages/render/src/pixel-vlw';
import type { GetFontsAnswer } from '../../../../src/lib/ui/ui-types';

/** Fonts the font choice offers. */
export interface FontChoices {
    /** Fonts on all APs that may draw the tag (symbol fonts included; the text font choice leaves them out). */
    onAll: readonly string[];
    /** Fonts shipped with the adapter that are missing on an AP that may draw the tag. */
    uploadNeeded: readonly string[];
    /** No target tag: nothing is marked as missing, the traffic light shows it once a target is chosen. */
    neutral?: boolean;
    /** The font lists of the APs have not been read yet (or could not be read): nothing is known to be missing. */
    unknown?: boolean;
}

/**
 * Fonts of the font choice: with a target tag the fonts on the APs that may draw it and the shipped fonts missing there;
 * without a target the fonts on all APs and, neutral, the shipped fonts missing on any AP.
 *
 * @param info - answer of `getFonts`, null while loading
 * @param targetApKeys - APs that may draw the target tag (drawing AP, else the APs that know it), empty without target
 * @returns the choices
 */
export function fontChoicesFor(info: GetFontsAnswer | null, targetApKeys: readonly string[]): FontChoices {
    const aps = (info?.aps ?? []).filter(ap => targetApKeys.includes(ap.apKey));
    if (targetApKeys.length === 0 || aps.length === 0) {
        return {
            onAll: info?.onAllAps ?? [],
            uploadNeeded: (info?.bundled ?? [])
                .filter(font => font.missingOn.length > 0 || (info?.aps.length ?? 0) === 0)
                .map(font => font.name),
            neutral: true,
            unknown: info === null,
        };
    }
    const onAll = aps[0].fonts
        .map(font => font.name)
        .filter(name => !parsePixelVlwFileName(name))
        .filter(name => aps.every(ap => ap.fonts.some(font => font.name === name)))
        .sort();
    return {
        onAll,
        uploadNeeded: (info?.bundled ?? [])
            .filter(font => font.missingOn.some(apKey => targetApKeys.includes(apKey)))
            .map(font => font.name),
        neutral: false,
    };
}

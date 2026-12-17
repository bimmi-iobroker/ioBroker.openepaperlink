import type { CompileLimits, CompileResult } from '../../../../packages/render/src/index';
import { formatBytes } from '../../logic/format';
/** A message pattern of the renderer or importer and the translation key with `%s` for each captured part. */
interface MessagePattern {
    pattern: RegExp;
    key: string;
    /** Captured parts (1-based) that are names or codes and keep their digits as they are. */
    names?: readonly number[];
}

const COMPILE_PATTERNS: MessagePattern[] = [
    { pattern: /^layout size (\S+) differs from tag (\S+)$/, key: 'Layout size %s differs from the tag %s' },
    { pattern: /^hidden by visibleIf$/, key: 'Hidden by the visibility rule' },
    { pattern: /^JSON has (\d+) bytes, limit (\d+)$/, key: 'JSON has %s bytes, limit %s' },
    { pattern: /^(\d+) elements, limit (\d+)$/, key: '%s elements, limit %s' },
    {
        pattern: /^estimated render time (\S+) s, limit (\S+) s$/,
        key: 'Estimated render time %s s, limit %s s',
    },
    { pattern: /^unknown colour (.+)$/, key: 'Unknown colour %s' },
    {
        pattern: /^colour (.+) is not in the tag palette \(the AP dithers it\)$/,
        key: 'Colour %s is not in the tag palette (the AP dithers it)',
    },
    {
        pattern: /^element type (.+) is not supported in the JSON way$/,
        key: 'Element type %s cannot be sent as JSON',
    },
    { pattern: /^font (.+) is missing on at least one AP$/, key: 'Font %s is missing on at least one AP' },
    {
        pattern:
            /^font (.+) has (\d+) composite glyphs the AP firmware cannot read \(nested or scaled components\); the AP would restart, so the layout goes as image$/,
        key: 'Font %s has %s composite glyphs the AP firmware cannot read; the layout goes as image',
    },
    { pattern: /^small text: sharper as image$/, key: 'Small text: sharper as image' },
    { pattern: /^pixel font: drawn as image$/, key: 'Pixel font: drawn as image' },
    { pattern: /^pixel font: JSON way \((\S+)\)$/, key: 'Pixel font: sent as JSON (%s)' },
    {
        pattern: /^pixel font: drawn as image, (\S+) missing on AP (.+)$/,
        key: 'Pixel font: drawn as image, %s is missing on AP %s',
        names: [2],
    },
    {
        pattern: /^pixel font: drawn as image, (\S+) differs on AP (.+)$/,
        key: 'Pixel font: drawn as image, %s differs on AP %s',
        names: [2],
    },
    {
        pattern: /^pixel font: drawn as image, firmware of AP (.+) unknown or below 3\.01$/,
        key: 'Pixel font: drawn as image, firmware of AP %s unknown or below 3.01',
        names: [1],
    },
    {
        pattern: /^pixel font: drawn as image, JSON way only up to (\d+) px$/,
        key: 'Pixel font: drawn as image, as JSON only up to %s px',
    },
    {
        pattern: /^pixel font: drawn as image, pixel fonts of the layout need more than (\S+) MB on the AP$/,
        key: 'Pixel font: drawn as image, the pixel fonts of the layout need more than %s MB on the AP',
    },
    {
        pattern: /^pixel font: drawn as image, no glyph for (.+)$/,
        key: 'Pixel font: drawn as image, no glyph for %s',
    },
    {
        pattern: /^pixel font: drawn as image, another pixel font text cannot go the JSON way$/,
        key: 'Pixel font: drawn as image, another pixel font text cannot be sent as JSON',
    },
    { pattern: /^pixel font: drawn as image, (.+)$/, key: 'Pixel font: drawn as image (%s)' },
    {
        pattern: /^pixel font (\S+) has no (\d+) px, drawn in (\d+) px$/,
        key: 'Pixel font %s has no %s px, drawn in %s px',
    },
    {
        pattern: /^pixel font (\S+) starts at (\d+) px, (\d+) px drawn as TrueType (\S+)$/,
        key: 'Pixel font %s starts at %s px, %s px drawn as TrueType %s',
    },
    { pattern: /^chart needs 1 or 2 series$/, key: 'Chart needs 1 or 2 series' },
    { pattern: /^chart needs a time range above 0 hours$/, key: 'Chart needs a time range above 0 hours' },
    {
        pattern: /^chart has no id, no history data can be assigned \(no id\)$/,
        key: 'Chart has no id, no history data can be assigned',
    },
    { pattern: /^no history data$/, key: 'No history data' },
    { pattern: /^no data in the last (\S+) h$/, key: 'No data in the last %s h' },
    { pattern: /^series (\d+) has no data$/, key: 'Series %s has no data' },
    {
        pattern: /^symbol code (\S+) is outside the basic plane \(U\+0000 to U\+FFFF\)$/,
        key: 'Symbol code %s is outside the basic plane (U+0000 to U+FFFF)',
        names: [1],
    },
    {
        pattern: /^symbol font (.+) is missing on an AP, (.+) drawn as shapes$/,
        key: 'Symbol font %s is missing on an AP, %s drawn as shapes',
    },
    {
        pattern: /^symbol font missing: (.+) is not on all APs and (.+) has no shape replacement$/,
        key: 'Symbol font %s is not on all APs and %s has no shape replacement',
    },
    {
        pattern: /^VLW font (.+) is anti-aliased, the AP dithers the edges$/,
        key: 'VLW font %s is anti-aliased, the AP dithers the edges',
    },
    {
        pattern: /^VLW font (.+) could not be read from the drawing AP, the preview shows no text$/,
        key: 'VLW font %s could not be read from the drawing AP, the preview shows no text',
    },
    {
        pattern: /^VLW font (\S+) has no glyph for (.+), the AP draws a box$/,
        key: 'VLW font %s has no glyph for %s, the AP draws a box',
    },
    {
        pattern: /^firmware of AP (.+) unknown, text set as from firmware 2\.95$/,
        key: 'Firmware of AP %s unknown, text set as from firmware 2.95',
        names: [1],
    },
    {
        pattern: /^AP (.+) reports no firmware version \(before 2\.85\), text set as up to firmware 2\.92$/,
        key: 'AP %s reports no firmware version (before 2.85), text set as up to firmware 2.92',
        names: [1],
    },
    {
        pattern: /^the APs of the tag set text differently \(firmware\), preview as AP (.+)$/,
        key: 'The APs of the tag set text differently (firmware), preview as AP %s',
        names: [1],
    },
    {
        pattern: /^trend from the history has no id, no history value can be assigned \(no id\)$/,
        key: 'Trend from the history has no id, no history value can be assigned',
    },
    { pattern: /^bar needs max greater than min$/, key: 'Bar needs a maximum greater than the minimum' },
    { pattern: /^image needs the image way$/, key: 'An image element is sent as image' },
    { pattern: /^image (.+) is missing$/, key: 'Image %s is missing' },
    { pattern: /^text shortened to fit$/, key: 'Text shortened to fit' },
    {
        pattern: /^text reaches left of its start point and would be cut by the AP$/,
        key: 'Text reaches left of its start point and would be cut by the AP',
    },
    { pattern: /^text longer than 255 characters$/, key: 'Text longer than 255 characters' },
    { pattern: /^text longer than 200 characters$/, key: 'Text longer than 200 characters' },
    { pattern: /^polygon needs at least three points$/, key: 'Polygon needs at least three points' },
    {
        pattern: /^polygon could not be split into triangles \(self-intersecting\)$/,
        key: 'Polygon could not be split into triangles (self-intersecting)',
    },
];

const IMPORT_PATTERNS: MessagePattern[] = [
    { pattern: /^font size "(.*)" not understood, (\S+) px used$/, key: 'Font size "%s" not understood, %s px used' },
    {
        pattern: /^colour (.+) is not in the basic palette, the AP maps it$/,
        key: 'Colour %s is not in the basic palette, the AP maps it',
    },
    {
        pattern: /^visibility condition "(.*)" not supported, element always visible$/,
        key: 'Visibility condition "%s" not supported, element always visible',
    },
    {
        pattern: /^binding (\S+) with formula "(.*)" shows the plain value$/,
        key: 'Binding %s with formula "%s" shows the plain value',
        names: [1, 2],
    },
    {
        pattern:
            /^bindings in one line with mixed fonts placed side by side by the current values, check the positions$/,
        key: 'Bindings in one line with mixed fonts placed side by side by the current values, check the positions',
    },
    {
        pattern: /^background or border colour is not in the basic palette, the AP maps it$/,
        key: 'Background or border colour is not in the basic palette, the AP maps it',
    },
    {
        pattern: /^singular "(.*)" and plural "(.*)" differ, plural used$/,
        key: 'Singular "%s" and plural "%s" differ, plural used',
    },
    { pattern: /^line break in prefix or suffix dropped$/, key: 'Line break in prefix or suffix dropped' },
    { pattern: /^no state and no text, not imported$/, key: 'No data point and no text, not imported' },
    {
        pattern: /^time stamp taken from the time of the value \(ts\)$/,
        key: 'Time stamp taken from the time of the value (ts)',
    },
    { pattern: /^image without source, not imported$/, key: 'Image without source, not imported' },
    { pattern: /^external image (.+) not imported$/, key: 'External image %s not imported' },
    { pattern: /^image path (.+) not readable, not imported$/, key: 'Image path %s not readable, not imported' },
    {
        pattern: /^image (.+) outside the VIS file storage, not imported$/,
        key: 'Image %s outside the VIS file storage, not imported',
    },
    {
        pattern: /^"stretch" ignored, the image is scaled into its frame$/,
        key: '"stretch" ignored, the image is scaled into its frame',
    },
    {
        pattern: /^shape colour is not in the basic palette, the AP maps it$/,
        key: 'Shape colour is not in the basic palette, the AP maps it',
    },
    { pattern: /^shape "(.*)" not supported, not imported$/, key: 'Shape "%s" not supported, not imported' },
    {
        pattern: /^polygon border drawn 1 px wide \(was (\S+) px\)$/,
        key: 'Polygon border drawn 1 px wide (was %s px)',
    },
    { pattern: /^not taken over: (.+)$/, key: 'Not taken over: %s' },
    { pattern: /^view without size, size of the tag used$/, key: 'View without size, size of the tag used' },
    { pattern: /^not a widget, not imported$/, key: 'Not a widget, not imported' },
    { pattern: /^widget kind not supported, not imported$/, key: 'Widget kind not supported, not imported' },
    { pattern: /^outside the view, not imported$/, key: 'Outside the view, not imported' },
    { pattern: /^Barlow is not on all APs, (.+) used$/, key: 'Barlow is not on all APs, %s used' },
    { pattern: /^image (.+) not copied: (.+)$/, key: 'Image %s not copied: %s' },
];

/** Translation keys of all known renderer and importer messages (for the translation files). */
export const MESSAGE_KEYS: readonly string[] = [...COMPILE_PATTERNS, ...IMPORT_PATTERNS].map(entry => entry.key);

type Translate = (key: string, ...args: (string | number)[]) => string;

function numberPart(part: string, lang: string, name: boolean): string {
    return !name && /^\d+(\.\d+)?$/.test(part)
        ? new Intl.NumberFormat(lang, { maximumFractionDigits: 3 }).format(Number(part))
        : part;
}

function translateWith(
    patterns: readonly MessagePattern[],
    t: Translate,
    text: string,
    lang: string,
): string | undefined {
    for (const { pattern, key, names } of patterns) {
        const match = pattern.exec(text);
        if (match) {
            return t(key, ...match.slice(1).map((part, index) => numberPart(part, lang, !!names?.includes(index + 1))));
        }
    }
    return undefined;
}

function translateLabelled(patterns: readonly MessagePattern[], t: Translate, text: string, lang: string): string {
    const whole = translateWith(patterns, t, text, lang);
    if (whole !== undefined) {
        return whole;
    }
    const split = /^(.+?): (.+)$/.exec(text);
    if (split) {
        const rest = translateWith(patterns, t, split[2], lang);
        if (rest !== undefined) {
            return `${split[1]}: ${rest}`;
        }
    }
    return text;
}

/**
 * Translates a reason of the renderer (traffic light, size display); a reason of a group member keeps its
 * `id: ` prefix. Unknown texts stay as they are.
 *
 * @param t translate function of the UI
 * @param reason English reason of the compiler
 * @param lang UI language for the numbers
 * @returns translated text
 */
export function reasonText(t: Translate, reason: string, lang = 'en'): string {
    return translateLabelled(COMPILE_PATTERNS, t, reason, lang);
}

/**
 * Translates a note of the VIS import (`<widget> (<kind>): <text>`); the widget label stays. Unknown texts stay as
 * they are.
 *
 * @param t translate function of the UI
 * @param note English note stored in the layout
 * @param lang UI language for the numbers
 * @returns translated text
 */
export function importNoteText(t: Translate, note: string, lang = 'en'): string {
    return translateLabelled(IMPORT_PATTERNS, t, note, lang);
}

/**
 * Message after a VIS import.
 *
 * @param t translate function of the UI
 * @param result counts of the import
 * @param result.views imported views
 * @param result.templates templates made from views of the same structure
 * @param result.grouped the switch "Combine views of the same structure into templates" was on
 * @returns the message
 */
export function importResultText(t: Translate, result: { views: number; templates: number; grouped: boolean }): string {
    if (result.grouped && result.templates === 0 && result.views > 1) {
        return t('%s views imported. No template: no two views have the same structure.', result.views);
    }
    return t('%s views imported, %s templates', result.views, result.templates);
}

/**
 * Import notes not yet hidden by the user.
 *
 * @param notes notes of the layout
 * @param hidden notes the user has hidden for this layout
 * @returns notes to show
 */
export function visibleNotes(notes: readonly string[] | undefined, hidden: readonly string[]): string[] {
    const set = new Set(hidden);
    return (notes ?? []).filter(note => !set.has(note));
}

function redText(t: Translate, compile: CompileResult): string {
    const red = compile.reports.filter(report => report.level === 'red').map(report => report.id || report.type);
    if (red.length > 1) {
        return t('Image transfer: "%s" and %s more cannot be drawn as JSON', red[0], red.length - 1);
    }
    if (red.length === 1) {
        return t('Image transfer: "%s" cannot be drawn as JSON', red[0]);
    }
    return t('Image: an element cannot be drawn as JSON (red)');
}

function limitsText(t: Translate, compile: CompileResult, limits: CompileLimits, lang: string): string {
    const number = (value: number, digits: number): string =>
        new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);
    const above = (what: string, limit: string): string => t('Image transfer: %s above the AP limit (%s)', what, limit);
    if (compile.renderEstimate > limits.maxRenderSeconds) {
        return above(
            t('render time about %s s', number(compile.renderEstimate, 1)),
            `${number(limits.maxRenderSeconds, 1)} s`,
        );
    }
    if (compile.bytes > limits.maxBytes) {
        return above(t('JSON %s', formatBytes(compile.bytes, lang)), formatBytes(limits.maxBytes, lang));
    }
    if (compile.elements > limits.maxElements) {
        return above(t('%s elements', number(compile.elements, 0)), number(limits.maxElements, 0));
    }
    return t('Image: a limit of the AP is exceeded');
}

/**
 * Text of the way a layout goes, with its reason: on the image way because of red elements their names, because of a
 * limit the value and the limit.
 *
 * @param t translate function of the UI
 * @param compile compile result
 * @param limits limits of the adapter
 * @param lang UI language
 * @returns translated text
 */
export function pathText(t: Translate, compile: CompileResult, limits: CompileLimits, lang: string): string {
    switch (compile.pathReason) {
        case 'json':
            return t('JSON');
        case 'turned':
            return t('Image: turned by 90°');
        case 'pixel':
            return t('Image (pixel font): text in whole pixels');
        case 'sharp':
            return t('Image (sharpness): small text looks sharper as image');
        case 'red':
            return redText(t, compile);
        case 'limits':
            return limitsText(t, compile, limits, lang);
        case 'forced':
            return t('Image: forced');
    }
}

/**
 * JPEG size of the image way in the size display.
 *
 * @param t translate function of the UI
 * @param lang UI language
 * @param jpeg size from `renderPreview`, loading state and the error of the answer
 * @param jpeg.bytes JPEG size in bytes, undefined while unknown
 * @param jpeg.loading the size is being calculated
 * @param jpeg.error error of `renderPreview`
 * @returns the text
 */
export function jpegText(
    t: Translate,
    lang: string,
    jpeg: { bytes?: number; loading: boolean; error?: string },
): string {
    if (jpeg.bytes !== undefined) {
        return t('about %s', formatBytes(jpeg.bytes, lang));
    }
    if (jpeg.loading) {
        return '...';
    }
    return jpeg.error ? t('cannot be calculated: %s', jpeg.error) : '?';
}

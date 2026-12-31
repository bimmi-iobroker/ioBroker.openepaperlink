import type { ContentCardParam, ContentCardView, TagSettings, UiTagCommand } from '../../../src/lib/ui/ui-types';

export type ParamKind = 'text' | 'int' | 'number' | 'select' | 'ro';

export interface FormOption<T = string> {
    value: T;
    label: string;
}

export interface FormParam {
    key: string;
    name: string;
    desc: string;
    type: string;
    kind: ParamKind;
    options: FormOption[];
    defaultValue: string;
}

export interface FormCard {
    id: number;
    name: string;
    desc: string;
    params: FormParam[];
}

export type LayoutParamsResult = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };

export const MSG_WHOLE_NUMBER = 'Whole number required';
export const MSG_NUMBER = 'Number required';
export const MSG_INVALID_CHOICE = 'Invalid choice';
export const MSG_INVALID_JSON = 'Invalid JSON';
export const MSG_JSON_OBJECT = 'A JSON object is required';

export const CONTENT_FORM_MESSAGES = [
    MSG_WHOLE_NUMBER,
    MSG_NUMBER,
    MSG_INVALID_CHOICE,
    MSG_INVALID_JSON,
    MSG_JSON_OBJECT,
];

export const LUT_OPTIONS: FormOption<number>[] = [
    { value: 0, label: 'Default' },
    { value: 1, label: 'Always full refresh' },
    { value: 2, label: 'Fast without red' },
    { value: 3, label: 'Fast' },
];

export const TAG_COMMAND_LABELS: Record<UiTagCommand, string> = {
    refresh: 'Redraw',
    clear: 'Clear queue',
    reboot: 'Reboot',
    scan: 'Scan channel',
    deepsleep: 'Deep sleep',
    reset: 'Reset settings',
    ledflash: 'Flash LED',
    ledflash_long: 'Flash LED long',
    ledflash_stop: 'LED off',
    del: 'Delete',
};

/**
 * Form kind for a parameter type of `content_cards.json`.
 *
 * @param type parameter type of the AP
 * @returns the form kind, text for unknown types
 */
export function paramKind(type: string): ParamKind {
    switch (type) {
        case 'int':
            return 'int';
        case 'select':
            return 'select';
        case 'ro':
            return 'ro';
        case 'chanselect':
            return 'number';
        default:
            return 'text';
    }
}

/**
 * Normalizes one card parameter for the form.
 *
 * @param param parameter as delivered by the backend
 * @returns the parameter with kind, options and default value
 */
export function normalizeParam(param: ContentCardParam): FormParam {
    const kind = paramKind(param.type);
    const options: FormOption[] = [];
    let defaultValue = '';
    if (kind === 'select' && param.options) {
        for (const [value, text] of Object.entries(param.options)) {
            const marked = text.startsWith('-');
            options.push({ value, label: marked ? text.slice(1) : text });
            if (marked && !defaultValue) {
                defaultValue = value;
            }
        }
        if (!defaultValue && options.length) {
            defaultValue = options[0].value;
        }
    }
    return { key: param.key, name: param.name, desc: param.desc ?? '', type: param.type, kind, options, defaultValue };
}

/**
 * Normalizes a content card.
 *
 * @param card card as delivered by the backend
 * @returns the card with normalized parameters
 */
export function normalizeCard(card: ContentCardView): FormCard {
    return { id: card.id, name: card.name, desc: card.desc ?? '', params: (card.param ?? []).map(normalizeParam) };
}

function asText(value: unknown): string {
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'string') {
        return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    return JSON.stringify(value) ?? '';
}

/**
 * Form values from a stored mode config, defaults for missing keys.
 *
 * @param params card parameters
 * @param modeConfig stored config or null
 * @returns one text value per parameter key
 */
export function initialValues(params: FormParam[], modeConfig: Record<string, unknown> | null): Record<string, string> {
    const values: Record<string, string> = {};
    for (const param of params) {
        const stored = modeConfig ? modeConfig[param.key] : undefined;
        values[param.key] = stored === undefined ? param.defaultValue : asText(stored);
    }
    return values;
}

/**
 * Checks one form value.
 *
 * @param param the parameter
 * @param value the entered text
 * @returns an English message key or null
 */
export function validateParam(param: FormParam, value: string): string | null {
    const text = value.trim();
    if (!text) {
        return null;
    }
    if (param.kind === 'int' && !/^-?\d+$/.test(text)) {
        return MSG_WHOLE_NUMBER;
    }
    if (param.kind === 'number' && !Number.isFinite(Number(text))) {
        return MSG_NUMBER;
    }
    if (param.kind === 'select' && param.options.length && !param.options.some(o => o.value === text)) {
        return MSG_INVALID_CHOICE;
    }
    return null;
}

/**
 * Checks all form values.
 *
 * @param params card parameters
 * @param values form values
 * @returns message key per invalid parameter
 */
export function validateValues(params: FormParam[], values: Record<string, string>): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const param of params) {
        const error = validateParam(param, values[param.key] ?? '');
        if (error) {
            errors[param.key] = error;
        }
    }
    return errors;
}

/**
 * Builds the `modeConfig` object sent with `setTagConfig`.
 *
 * @param params card parameters
 * @param values form values
 * @returns object with one trimmed text per parameter
 */
export function buildModeConfig(params: FormParam[], values: Record<string, string>): Record<string, string> {
    const config: Record<string, string> = {};
    for (const param of params) {
        config[param.key] = (values[param.key] ?? param.defaultValue).trim();
    }
    return config;
}

function sameModeConfig(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
    for (const key of keys) {
        if (asText(a?.[key]) !== asText(b?.[key])) {
            return false;
        }
    }
    return true;
}

/**
 * Fields that differ between the stored and the edited settings.
 *
 * @param original settings as read
 * @param edited settings from the form
 * @returns only the changed fields; a new content mode always carries its mode config
 */
export function changedTagFields(original: TagSettings, edited: TagSettings): Partial<TagSettings> {
    const changed: Partial<TagSettings> = {};
    if (edited.alias !== original.alias) {
        changed.alias = edited.alias;
    }
    if (edited.contentMode !== original.contentMode) {
        changed.contentMode = edited.contentMode;
    }
    if (changed.contentMode !== undefined || !sameModeConfig(original.modeConfig, edited.modeConfig)) {
        changed.modeConfig = edited.modeConfig;
    }
    if (edited.rotate !== original.rotate) {
        changed.rotate = edited.rotate;
    }
    if (edited.lut !== original.lut) {
        changed.lut = edited.lut;
    }
    if (edited.invert !== original.invert) {
        changed.invert = edited.invert;
    }
    return changed;
}

/**
 * Label of a rotation value.
 *
 * @param rotation 0 to 3
 * @returns degrees, for example "90°"
 */
export function rotationLabel(rotation: number): string {
    return `${rotation * 90}°`;
}

/** Mounting direction of a tag with a turned layout by rotation of the AP. */
export const MOUNTING_LABELS: Readonly<Record<number, string>> = {
    0: 'Counterclockwise (right edge up)',
    2: 'Clockwise (left edge up)',
};

/**
 * Options for the rotation selection.
 *
 * @param rotations rotations that fit the display
 * @param turned the assigned layout is for a tag mounted turned by 90 degrees: the directions in words (translation keys)
 * @returns value and label per rotation
 */
export function rotationOptions(rotations: number[], turned = false): FormOption<number>[] {
    return rotations.map(value => ({ value, label: (turned && MOUNTING_LABELS[value]) || rotationLabel(value) }));
}

/**
 * Parses the layout parameters entered as JSON.
 *
 * @param text JSON text, empty means no parameters
 * @returns the object or an English message key
 */
export function parseLayoutParams(text: string): LayoutParamsResult {
    if (!text.trim()) {
        return { ok: true, value: {} };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { ok: false, error: MSG_INVALID_JSON };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: MSG_JSON_OBJECT };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
}

/** Answer of `getLayout` for the layout assigned to a tag. */
export interface LayoutRead {
    /** id of the layout */
    id: string;
    answer: { ok: boolean; error?: string; code?: string };
    /** false for a layout that is chosen but not saved yet, default true */
    assigned?: boolean;
}

/**
 * Text for an assigned layout that does not exist any more.
 *
 * @param t - translation function
 * @param id - id of the assigned layout
 * @returns the text
 */
export function missingLayoutText(t: (key: string, ...args: (string | number)[]) => string, id: string): string {
    return t('The assigned layout "%s" does not exist any more. Please choose another one.', id);
}

/**
 * Text of the tag dialog when the layout could not be read, empty when it was read.
 *
 * @param t - translation function
 * @param read - id and answer of `getLayout`
 * @returns the text
 */
export function layoutReadError(t: (key: string, ...args: (string | number)[]) => string, read: LayoutRead): string {
    if (read.answer.ok) {
        return '';
    }
    if (read.answer.code === 'notFound' && read.assigned !== false) {
        return missingLayoutText(t, read.id);
    }
    return t('Layout could not be read: %s', read.answer.error ?? t('Unknown error'));
}

/** Value of the content type "Layout from ioBroker" in the tag dialog. */
export const LAYOUT_CHOICE = 'layout';

/** Entry of the content type menu: the layout of the adapter, a heading or a content mode of the AP. */
export type ContentChoice = { kind: 'layout' } | { kind: 'header' } | { kind: 'card'; value: string; name: string };

/**
 * Entries of the content type menu: the layout of the adapter first, then the heading "Content of the AP" and the
 * content modes of the AP. A current content mode that is not among the cards of the AP stays as extra entry.
 *
 * @param cards - content modes of the AP
 * @param base - current content mode at the AP, undefined when unknown
 * @param baseName - name of the current content mode when it is not among the cards
 * @returns the entries in menu order
 */
export function contentChoices(cards: FormCard[], base: number | undefined, baseName: string): ContentChoice[] {
    const extra: ContentChoice[] =
        base === undefined || cards.some(card => card.id === base)
            ? []
            : [{ kind: 'card', value: String(base), name: baseName || `#${base}` }];
    const modes: ContentChoice[] = cards.map(card => ({ kind: 'card', value: String(card.id), name: card.name }));
    return [{ kind: 'layout' }, { kind: 'header' }, ...extra, ...modes];
}

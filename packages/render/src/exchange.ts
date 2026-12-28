import { checkLayout } from '../../../src/lib/ui/layout-api';
import type { Layout, ParamDef } from './model';
import { PARAM_PLACEHOLDER, placeholderKeys } from './params';
import { qrElements } from './qr';
import { cleanSecrets } from './secrets';

/** Value of `format` in an exported layout file. */
export const EXPORT_FORMAT = 'openepaperlink-layout';

/** Exported layout file: a layout whose state bindings and image paths are parameters without default. */
export interface ExportFile {
    format: typeof EXPORT_FORMAT;
    schema: 1;
    layout: Layout;
}

/** Result of {@link importLayout}. */
export interface ImportResult {
    /** Layout ready to store under `id` (without `version` and `testValues`). */
    layout: Layout;
    id: string;
    /** True when the id of the file was taken and a new one was chosen. */
    renamed: boolean;
}

/** Thrown by {@link importLayout} for files that are no valid layout export. */
export class ExchangeError extends Error {
    /**
     * @param problems - all problems found
     */
    public constructor(public readonly problems: string[]) {
        super(problems.join('; '));
        this.name = 'ExchangeError';
    }
}

const PARAM_KEY = /^[a-zA-Z0-9_]+$/;
const PARAM_TYPES = new Set(['string', 'number', 'state', 'color', 'symbol']);
const MAX_ID_LENGTH = 40;
const IMAGE_FIELDS = ['adapter', 'path'] as const;
const QR_FIELDS = ['text', 'ssid', 'security', 'password'] as const;
const QR_IMAGE = { adapter: 'openepaperlink.0', path: '' };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const WHOLE_PLACEHOLDER = /^\{\{\s*param\.([a-zA-Z0-9_]+)\s*\}\}$/;

function isPlaceholder(value: string): boolean {
    return value.includes('{{');
}

function placeholderKeysOf(text: string): string[] {
    return [...text.matchAll(PARAM_PLACEHOLDER)].map(match => match[1]);
}

function keyBase(text: string): string {
    const cleaned = text
        .replace(/[^a-zA-Z0-9_]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '');
    return cleaned || 'value';
}

class Extractor {
    public readonly bindings: Record<string, string> = {};
    public readonly params: ParamDef[];
    private readonly keys = new Set<string>();
    private readonly byValue = new Map<string, string>();
    private readonly inStateFields = new Set<string>();
    private readonly defaults = new Map<string, string>();

    public constructor(params: ParamDef[]) {
        this.params = params;
        for (const def of params) {
            this.keys.add(def.key);
            if (def.default !== undefined) {
                this.defaults.set(def.key, String(def.default));
            }
            if (def.type === 'state') {
                this.inStateFields.add(def.key);
            }
        }
    }

    public dropStateDefaults(): void {
        for (const def of this.params) {
            if (this.inStateFields.has(def.key) && def.default !== undefined) {
                this.bindings[def.key] = String(def.default);
                delete def.default;
            }
        }
    }

    public elements(elements: unknown): void {
        if (!Array.isArray(elements)) {
            return;
        }
        for (const element of elements) {
            if (!isRecord(element)) {
                continue;
            }
            const base = keyBase(
                typeof element.id === 'string'
                    ? element.id
                    : typeof element.name === 'string'
                      ? element.name
                      : String(element.type),
            );
            delete element.instance;
            if (element.type === 'image' && !isRecord(element.ai) && !isRecord(element.qr)) {
                for (const field of IMAGE_FIELDS) {
                    const value = element[field];
                    if (typeof value === 'string' && !isPlaceholder(value)) {
                        element[field] = this.placeholder(`${field}:${value}`, `${base}_${field}`, 'string', value);
                    }
                }
            }
            if (element.type === 'text' && typeof element.text === 'string') {
                element.text = this.inlineStates(element.text, base);
            }
            if (element.type === 'image' && isRecord(element.ai) && Array.isArray(element.ai.rules)) {
                for (const rule of element.ai.rules) {
                    if (isRecord(rule) && typeof rule.prompt === 'string') {
                        rule.prompt = this.inlineStates(rule.prompt, base);
                    }
                }
            }
            if (element.type === 'image' && isRecord(element.qr)) {
                for (const field of QR_FIELDS) {
                    const value = element.qr[field];
                    if (typeof value === 'string') {
                        element.qr[field] = this.inlineStates(value, `${base}_${field}`);
                    }
                }
            }
            for (const [prop, value] of Object.entries(element)) {
                if (prop !== 'elements') {
                    this.bindingsIn(value, prop === 'source' ? base : `${base}_${keyBase(prop)}`);
                }
            }
            if (element.type === 'group') {
                this.elements(element.elements);
            }
        }
    }

    private inlineStates(text: string, base: string): string {
        return text.replace(
            /\{\{(\s*)state:([^{}\s]+)(\s*)\}\}/g,
            (_match, before: string, id: string, after: string) =>
                `{{${before}state:${this.placeholder(`state:${id}`, `${base}_state`, 'state', id)}${after}}}`,
        );
    }

    private bindingsIn(value: unknown, base: string): void {
        if (Array.isArray(value)) {
            value.forEach(item => this.bindingsIn(item, base));
            return;
        }
        if (!isRecord(value)) {
            return;
        }
        if (typeof value.state === 'string') {
            value.state = this.stateField(value.state, base);
        }
        for (const [key, item] of Object.entries(value)) {
            if (key !== 'state') {
                this.bindingsIn(item, base);
            }
        }
    }

    private stateField(text: string, base: string): string {
        if (!isPlaceholder(text)) {
            return this.placeholder(`state:${text}`, base, 'state', text);
        }
        const keys = placeholderKeysOf(text);
        keys.forEach(key => this.inStateFields.add(key));
        if (WHOLE_PLACEHOLDER.test(text)) {
            return text;
        }
        const filled = text.replace(PARAM_PLACEHOLDER, (match, key: string) => this.defaults.get(key) ?? match);
        return this.placeholder(`state:${text}`, base, 'state', filled);
    }

    private placeholder(identity: string, base: string, type: 'state' | 'string', value: string): string {
        let key = this.byValue.get(identity);
        if (!key) {
            key = base;
            for (let n = 2; this.keys.has(key); n++) {
                key = `${base}_${n}`;
            }
            this.keys.add(key);
            this.byValue.set(identity, key);
            this.params.push({ key, type });
            this.bindings[key] = value;
        }
        return `{{param.${key}}}`;
    }
}

function extract(layout: Layout): { layout: Layout; bindings: Record<string, string> } {
    const copy = structuredClone(cleanSecrets(layout));
    delete copy.testValues;
    delete copy.version;
    delete copy.library;
    const extractor = new Extractor(copy.params ?? []);
    extractor.elements(copy.elements);
    extractor.dropStateDefaults();
    if (extractor.params.length > 0 || copy.params) {
        copy.params = extractor.params;
    }
    return { layout: copy, bindings: extractor.bindings };
}

function sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sortKeys);
    }
    if (isRecord(value)) {
        const result: Record<string, unknown> = {};
        for (const key of Object.keys(value).sort()) {
            if (value[key] !== undefined) {
                result[key] = sortKeys(value[key]);
            }
        }
        return result;
    }
    return value;
}

/**
 * Builds the export file of a layout, to be shared without private paths: every fixed state binding (any object with
 * a string `state`, wherever it is: sources, conditions, symbol variants, chart series) becomes a parameter of type
 * `state` without default (key from element id or name, the same state id gives the same key); a `state` field that
 * only partly is a placeholder (`hm-rpc.0.{{param.dev}}.TEMP`) becomes one such parameter as a whole. Image
 * `adapter`/`path` become `string` parameters without default. Dropped: `default` of state parameters and of every
 * secret parameter and of every
 * parameter used in a `state` field, `instance` of elements, `testValues`, `version`, `library`. Object keys are sorted, so the
 * JSON text is stable.
 *
 * @param layout - layout, not changed
 */
export function exportLayout(layout: Layout): ExportFile {
    return sortKeys({ format: EXPORT_FORMAT, schema: 1, layout: extract(layout).layout }) as ExportFile;
}

/**
 * The values {@link exportLayout} takes out of a layout (state ids, state parameter defaults and image paths) by
 * parameter key, so that the user can assign them locally. They are not part of the export file.
 *
 * @param layout - layout, not changed
 */
export function extractBindings(layout: Layout): Record<string, string> {
    return extract(layout).bindings;
}

function conditionParams(value: unknown, keys: Set<string>): void {
    if (Array.isArray(value)) {
        value.forEach(item => conditionParams(item, keys));
    } else if (isRecord(value)) {
        if (typeof value.param === 'string') {
            keys.add(value.param);
        }
        Object.values(value).forEach(item => conditionParams(item, keys));
    }
}

function resetQrImages(layout: Layout): void {
    const codes = qrElements(layout.elements);
    const before = new Set(codes.flatMap(code => IMAGE_FIELDS.flatMap(field => placeholderKeysOf(code[field]))));
    codes.forEach(code => Object.assign(code, QR_IMAGE));
    if (before.size > 0 && layout.params) {
        const used = new Set(placeholderKeys(layout));
        conditionParams(layout.elements, used);
        layout.params = layout.params.filter(def => used.has(def.key) || !before.has(def.key));
    }
}

function freeId(id: string, taken: Set<string>): string {
    if (!taken.has(id)) {
        return id;
    }
    for (let n = 2; ; n++) {
        const suffix = `-${n}`;
        const candidate = `${id.slice(0, MAX_ID_LENGTH - suffix.length)}${suffix}`;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
}

function paramProblems(params: unknown): string[] {
    if (params === undefined) {
        return [];
    }
    if (!Array.isArray(params)) {
        return ['params must be a list'];
    }
    const problems: string[] = [];
    params.forEach((def: unknown, index) => {
        if (!isRecord(def) || typeof def.key !== 'string' || !PARAM_KEY.test(def.key)) {
            problems.push(`params[${index}].key must be a-z, A-Z, 0-9 or _`);
        } else if (def.type !== undefined && !PARAM_TYPES.has(def.type as string)) {
            problems.push(`params[${index}].type is unknown`);
        } else if (def.default !== undefined && typeof def.default !== 'string' && typeof def.default !== 'number') {
            problems.push(`params[${index}].default must be a string or number`);
        }
    });
    return problems;
}

/**
 * Reads an export file (object or JSON text) and checks it like `saveLayout`. The layout keeps its id unless it is
 * taken; then `<id>-2`, `<id>-3`, ... is used, so an import never overwrites a stored layout. `version`, `testValues`
 * and `library` are dropped, and so are defaults of secret parameters and the picture parameters versions without QR
 * codes make of one.
 *
 * @param file - export file as object or JSON text
 * @param existingIds - ids of the stored layouts
 * @throws {ExchangeError} listing the problems of an invalid file
 */
export function importLayout(file: unknown, existingIds: Iterable<string>): ImportResult {
    let data = file;
    if (typeof data === 'string') {
        try {
            data = JSON.parse(data) as unknown;
        } catch {
            throw new ExchangeError(['file is not valid JSON']);
        }
    }
    if (!isRecord(data)) {
        throw new ExchangeError(['file must be an object']);
    }
    if (data.format !== EXPORT_FORMAT) {
        throw new ExchangeError([`format must be ${EXPORT_FORMAT}`]);
    }
    if (data.schema !== 1) {
        throw new ExchangeError(['schema must be 1']);
    }
    if (!isRecord(data.layout)) {
        throw new ExchangeError(['layout must be an object']);
    }
    const layout = structuredClone(data.layout) as unknown as Layout;
    delete layout.version;
    delete layout.testValues;
    delete layout.library;
    if (layout.id === undefined) {
        layout.id = 'imported';
    }
    const problems = [...checkLayout(layout), ...paramProblems(layout.params)];
    if (problems.length > 0) {
        throw new ExchangeError(problems);
    }
    resetQrImages(layout);
    const original = layout.id;
    const id = freeId(original, new Set(existingIds));
    layout.id = id;
    return { layout: cleanSecrets(layout), id, renamed: id !== original };
}

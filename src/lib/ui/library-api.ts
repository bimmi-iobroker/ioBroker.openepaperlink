import { ExchangeError, exportLayout, extractBindings, importLayout } from '../../../packages/render/src/exchange';
import type { Layout, ParamDef } from '../../../packages/render/src/model';
import {
    buildTemplate,
    DEFAULT_LIBRARY_SIZE,
    isLibrarySize,
    isTestedSize,
    LIBRARY_KINDS,
    parseLibraryId,
    type LibraryKind,
    type LibrarySize,
} from '../library/catalog';
import { TEMPLATE_FONT } from '../library/blocks';
import { FALLBACK_FONT, PREFERRED_FONT } from '../library/frame';
import { TAG_SIZES } from '../library/sizes';
import { markLibraryCopy } from '../library/language-update';
import type { LibraryLanguage } from '../library/texts';
import { LayoutApi, MAX_SIDE, type LayoutHost } from './layout-api';
import { errors } from '../report/reporter';

/** Placeholder font name in library templates, replaced when a template is copied (see {@link libraryFont}). */
export const LIBRARY_FONT = TEMPLATE_FONT;
export { FALLBACK_FONT, PREFERRED_FONT };

const ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
const MAX_ID_LENGTH = 40;

/** Commands answered by {@link handleLibraryMessage}. */
export const LIBRARY_COMMANDS: ReadonlySet<string> = new Set([
    'getLibrary',
    'copyFromLibrary',
    'exportLayout',
    'importLayout',
]);

type Answer = { ok: boolean; error?: string; code?: string } & Record<string, unknown>;

export type { LibraryKind } from '../library/catalog';

/** Library entry as answered by `getLibrary`. */
export interface LibraryItem {
    /** Id of the template in this size (`<kind>-<w>x<h>`), accepted by `copyFromLibrary`. */
    id: string;
    name: string;
    nameKey: string;
    size: { w: number; h: number };
    kind: LibraryKind;
    params: ParamDef[];
    testValues: Record<string, unknown>;
    /** False when the template does not fit this size; `reason` tells why. */
    available: boolean;
    reason?: string;
}

/** Graphic size of the OpenEPaperLink tag types as answered by `getLibrary`. */
export interface LibrarySizeEntry {
    w: number;
    h: number;
    /** Number of tag types with this size. */
    types: number;
}

/** Adapter functions the library commands use. */
export interface LibraryHost {
    readonly namespace: string;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    writeFileAsync(adapter: string, path: string, data: string | Buffer): Promise<void>;
    /** Called after a layout was stored. */
    layoutsChanged?(): void;
    /** Language of the template texts (default English). */
    libraryLanguage?(): Promise<LibraryLanguage>;
}

/**
 * Font for copied templates (3.8): Barlow SemiBold when it is on all APs and approved for the JSON way, else
 * Signika-SB.
 *
 * @param fontsOnAllAps - font files present on every AP
 * @param barlowApproved - Barlow passed the check send
 */
export function libraryFont(fontsOnAllAps: readonly string[], barlowApproved: boolean): string {
    return barlowApproved && fontsOnAllAps.includes(PREFERRED_FONT) ? PREFERRED_FONT : FALLBACK_FONT;
}

/**
 * Replaces the placeholder font {@link LIBRARY_FONT} in every `font` field of a layout (also in groups and nested
 * objects such as chart labels).
 *
 * @param layout - template, not changed
 * @param font - font file to use
 */
export function replaceLibraryFont(layout: Layout, font: string): Layout {
    const visit = (value: unknown): unknown => {
        if (Array.isArray(value)) {
            return value.map(visit);
        }
        if (value && typeof value === 'object') {
            const result: Record<string, unknown> = {};
            for (const [key, item] of Object.entries(value)) {
                result[key] = key === 'font' && item === LIBRARY_FONT ? font : visit(item);
            }
            return result;
        }
        return value;
    };
    return visit(layout) as Layout;
}

function sizeOf(value: unknown): LibrarySize | undefined {
    if (!value || typeof value !== 'object') {
        return undefined;
    }
    const { w, h } = value as Record<string, unknown>;
    return typeof w === 'number' &&
        typeof h === 'number' &&
        Number.isInteger(w) &&
        Number.isInteger(h) &&
        w >= 0 &&
        h >= 0 &&
        w <= MAX_SIDE &&
        h <= MAX_SIDE
        ? { w, h }
        : undefined;
}

type LookupResult = { ok: true; kind: LibraryKind; layout: Layout } | { ok: false; code: string; error: string };

function withSuffix(id: string, n: number): string {
    if (n < 2) {
        return id;
    }
    const suffix = `-${n}`;
    return `${id.slice(0, MAX_ID_LENGTH - suffix.length)}${suffix}`;
}

/**
 * `sendTo` commands of the template library and of layout export/import: list and copy the shipped templates, export
 * a stored layout as shareable file, import such a file as new layout. Stored layouts live in `<namespace>.layouts`
 * like those of the layout editor; nothing is ever overwritten.
 */
export class LibraryApi {
    private readonly layouts: LayoutApi;

    /**
     * @param host - the adapter
     */
    public constructor(private readonly host: LibraryHost) {
        const layoutHost: LayoutHost = {
            namespace: host.namespace,
            readFileAsync: (adapter, path) => host.readFileAsync(adapter, path),
            writeFileAsync: (adapter, path, data) => host.writeFileAsync(adapter, path, data),
            delFileAsync: () => Promise.reject(new Error('not supported')),
            getStatesAsync: () => Promise.resolve({}),
            layoutsChanged: () => host.layoutsChanged?.(),
        };
        this.layouts = new LayoutApi(layoutHost);
    }

    /**
     * Answers a library command, or returns undefined when the command is not a library command.
     *
     * @param command - `getLibrary`, `copyFromLibrary`, `exportLayout` or `importLayout`
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        try {
            switch (command) {
                case 'getLibrary':
                    return await this.getLibrary(message.size);
                case 'copyFromLibrary':
                    return await this.copyFromLibrary(message);
                case 'exportLayout':
                    return await this.exportLayout(message.id);
                case 'importLayout':
                    return await this.importLayout(message.file);
                default:
                    return undefined;
            }
        } catch (error) {
            errors.report('command', error);
            return { ok: false, error: (error as Error).message };
        }
    }

    /**
     * A library template as built (with the placeholder font): the kind (`doors-windows`) with `size`, or an id up to
     * 0.6.1 (`doors-windows-296x128`); undefined when unknown or not available in that size.
     *
     * @param id - library id
     * @param size - tag size (needed with the kind, ignored with an id that names a size)
     * @param language - language of the texts
     */
    public template(id: string, size?: unknown, language: LibraryLanguage = 'en'): Layout | undefined {
        const found = this.lookup(id, size, language);
        return found.ok ? found.layout : undefined;
    }

    private async language(): Promise<LibraryLanguage> {
        return (await this.host.libraryLanguage?.()) ?? 'en';
    }

    private lookup(id: string, size: unknown, language: LibraryLanguage): LookupResult {
        const parsed = parseLibraryId(id);
        if (!parsed) {
            return { ok: false, code: 'notFound', error: `library template ${id} not found` };
        }
        const wanted = parsed.size ?? sizeOf(size);
        if (!wanted) {
            return { ok: false, code: 'invalid', error: 'size missing or invalid' };
        }
        const built = buildTemplate(parsed.info.kind, wanted, language);
        return built.available
            ? { ok: true, kind: parsed.info.kind, layout: built.layout }
            : { ok: false, code: 'notAvailable', error: `library template ${id}: ${built.reason}` };
    }

    private async getLibrary(given: unknown): Promise<Answer> {
        const size = given === undefined ? { ...DEFAULT_LIBRARY_SIZE } : sizeOf(given);
        if (!size) {
            return { ok: false, code: 'invalid', error: 'invalid size' };
        }
        const language = await this.language();
        const items: LibraryItem[] = LIBRARY_KINDS.map(info => {
            const built = buildTemplate(info.kind, size, language);
            const item: LibraryItem = {
                id: `${info.slug}-${size.w}x${size.h}`,
                name: info.name,
                nameKey: info.nameKey,
                size: { w: size.w, h: size.h },
                kind: info.kind,
                params: built.available ? (built.layout.params ?? []) : built.params,
                testValues: built.available ? (built.layout.testValues ?? {}) : built.testValues,
                available: built.available,
            };
            if (!built.available) {
                item.reason = built.reason;
            }
            return item;
        });
        const sizes: LibrarySizeEntry[] = TAG_SIZES.map(entry => ({ w: entry.w, h: entry.h, types: entry.types }));
        return {
            ok: true,
            size,
            offered: isLibrarySize(size),
            tested: isTestedSize(size),
            sizes,
            items,
        };
    }

    private async exists(id: string): Promise<boolean> {
        try {
            await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${id}.json`);
            return true;
        } catch {
            return false;
        }
    }

    private async takenIds(base: string): Promise<string[]> {
        const taken: string[] = [];
        for (let n = 1; ; n++) {
            const candidate = withSuffix(base, n);
            if (!(await this.exists(candidate))) {
                return taken;
            }
            taken.push(candidate);
        }
    }

    private async freeId(base: string): Promise<string> {
        return withSuffix(base, (await this.takenIds(base)).length + 1);
    }

    private async store(layout: Layout): Promise<Answer> {
        const answer = await this.layouts.handle('saveLayout', { layout, create: true });
        return answer ?? { ok: false, error: 'not stored' };
    }

    private async copyFromLibrary(message: Record<string, unknown>): Promise<Answer> {
        const libraryId = typeof message.libraryId === 'string' ? message.libraryId : '';
        const language = await this.language();
        const found = this.lookup(libraryId, message.size, language);
        if (!found.ok) {
            return found;
        }
        const template = found.layout;
        const wanted = message.id;
        if (wanted !== undefined && (typeof wanted !== 'string' || !ID_PATTERN.test(wanted))) {
            return { ok: false, code: 'invalid', error: 'invalid layout id' };
        }
        let id: string;
        if (typeof wanted === 'string') {
            if (await this.exists(wanted)) {
                return { ok: false, code: 'exists', error: `layout ${wanted} exists already` };
            }
            id = wanted;
        } else {
            id = await this.freeId(template.id ?? libraryId);
        }
        const fonts = Array.isArray(message.fontsOnAllAps)
            ? message.fontsOnAllAps.filter((name): name is string => typeof name === 'string')
            : [];
        const font = libraryFont(fonts, message.barlowApproved === true);
        const layout: Layout = {
            ...replaceLibraryFont(template, font),
            id,
            name: typeof message.name === 'string' && message.name ? message.name : template.name,
            library: markLibraryCopy(found.kind, template, language),
        };
        delete layout.version;
        const answer = await this.store(layout);
        return answer.ok ? { ok: true, id, font } : answer;
    }

    private async exportLayout(id: unknown): Promise<Answer> {
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
            return { ok: false, code: 'invalid', error: 'invalid layout id' };
        }
        const layout = await this.layouts.read(id);
        if (!layout) {
            return { ok: false, code: 'notFound', error: `layout ${id} not found` };
        }
        return {
            ok: true,
            file: exportLayout(layout),
            filename: `${id}.layout.json`,
            bindings: extractBindings(layout),
        };
    }

    private async importLayout(file: unknown): Promise<Answer> {
        try {
            const probe = importLayout(file, []);
            const result = importLayout(file, await this.takenIds(probe.id));
            const answer = await this.store(result.layout);
            return answer.ok ? { ok: true, id: result.id, renamed: result.renamed } : answer;
        } catch (error) {
            if (error instanceof ExchangeError) {
                return { ok: false, code: 'invalid', error: error.message, problems: error.problems };
            }
            throw error;
        }
    }
}

/**
 * Entry point for the message handler: answers `getLibrary`, `copyFromLibrary`, `exportLayout` and `importLayout`,
 * or returns undefined for any other command.
 *
 * Messages and answers:
 * - `getLibrary` {size?: {w, h}} gives `{ok, size, offered, tested, sizes: [{w, h, types}], items: [{id, name, nameKey,
 *   size, kind, params, testValues, available, reason?}]}`; without `size` the templates in 296x128 (as up to 0.6.1)
 * - `copyFromLibrary` {libraryId, size?, id?, name?, fontsOnAllAps: string[], barlowApproved: boolean} gives
 *   `{ok, id, font}`; `libraryId` is the kind (`doors-windows`) with `size`, or an id `<kind>-<w>x<h>`
 * - `exportLayout` {id} gives `{ok, file, filename, bindings}`
 * - `importLayout` {file: object or JSON text} gives `{ok, id, renamed}`
 *
 * @param command - command name
 * @param message - message object
 * @param host - the adapter (namespace and file functions)
 */
export function handleLibraryMessage(
    command: string,
    message: Record<string, unknown>,
    host: LibraryHost,
): Promise<Answer | undefined> {
    if (!LIBRARY_COMMANDS.has(command)) {
        return Promise.resolve(undefined);
    }
    return new LibraryApi(host).handle(command, message);
}

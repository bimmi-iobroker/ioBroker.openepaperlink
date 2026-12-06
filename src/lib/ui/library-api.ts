import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ExchangeError, exportLayout, extractBindings, importLayout } from '../../../packages/render/src/exchange';
import type { Layout, ParamDef } from '../../../packages/render/src/model';
import { packageRoot } from '../content/render-input';
import { LayoutApi, type LayoutHost } from './layout-api';
import { errors } from '../report/reporter';

/** Placeholder font name in library templates, replaced when a template is copied (see {@link libraryFont}). */
export const LIBRARY_FONT = '@default';
/** Preferred font of copied templates when it is on all APs and approved. */
export const PREFERRED_FONT = 'Barlow-SemiBold.ttf';
/** Font of copied templates otherwise (part of the AP firmware). */
export const FALLBACK_FONT = 'Signika-SB.ttf';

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

/** Kinds of library templates. */
export type LibraryKind =
    | 'date'
    | 'valueTrend'
    | 'field2'
    | 'field4'
    | 'level'
    | 'chart'
    | 'notice'
    | 'waterLevel'
    | 'plantCare'
    | 'greeting'
    | 'quote'
    | 'doorsWindows'
    | 'deviceStatus'
    | 'nowPlaying'
    | 'aiWeather';

/** Entry of `lib/library/index.json`. */
export interface LibraryIndexEntry {
    id: string;
    /** English name. */
    name: string;
    /** Translation key of the name in the admin i18n files. */
    nameKey: string;
    size: { w: number; h: number };
    kind: LibraryKind;
    /** File name of the template inside the library folder. */
    file: string;
}

/** Library entry as answered by `getLibrary`. */
export interface LibraryItem {
    id: string;
    name: string;
    nameKey: string;
    size: { w: number; h: number };
    kind: LibraryKind;
    params: ParamDef[];
}

/** Adapter functions the library commands use. */
export interface LibraryHost {
    readonly namespace: string;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    writeFileAsync(adapter: string, path: string, data: string | Buffer): Promise<void>;
    /** Called after a layout was stored. */
    layoutsChanged?(): void;
}

/** Options of the library commands. */
export interface LibraryOptions {
    /** Folder with `index.json` and the templates (default `<package>/lib/library`). */
    libraryDir?: string;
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
    private readonly dir: string;
    private index?: Promise<LibraryIndexEntry[]>;

    /**
     * @param host - the adapter
     * @param options - library folder
     */
    public constructor(
        private readonly host: LibraryHost,
        options: LibraryOptions = {},
    ) {
        this.dir = options.libraryDir ?? join(packageRoot(), 'lib', 'library');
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
                    return await this.getLibrary();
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
     * Reads a library template as stored (with the placeholder font).
     *
     * @param id - library id
     */
    public async template(id: string): Promise<Layout | undefined> {
        const entry = (await this.readIndex()).find(item => item.id === id);
        if (!entry) {
            return undefined;
        }
        return JSON.parse(await readFile(join(this.dir, entry.file), 'utf8')) as Layout;
    }

    private readIndex(): Promise<LibraryIndexEntry[]> {
        if (!this.index) {
            this.index = readFile(join(this.dir, 'index.json'), 'utf8').then(
                text => JSON.parse(text) as LibraryIndexEntry[],
            );
            this.index.catch(() => (this.index = undefined));
        }
        return this.index;
    }

    private async getLibrary(): Promise<Answer> {
        const items: LibraryItem[] = [];
        for (const entry of await this.readIndex()) {
            const layout = await this.template(entry.id);
            items.push({
                id: entry.id,
                name: entry.name,
                nameKey: entry.nameKey,
                size: entry.size,
                kind: entry.kind,
                params: layout?.params ?? [],
            });
        }
        return { ok: true, items };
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
        const template = await this.template(libraryId);
        if (!template) {
            return { ok: false, code: 'notFound', error: `library template ${libraryId} not found` };
        }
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
            id = await this.freeId(libraryId);
        }
        const fonts = Array.isArray(message.fontsOnAllAps)
            ? message.fontsOnAllAps.filter((name): name is string => typeof name === 'string')
            : [];
        const font = libraryFont(fonts, message.barlowApproved === true);
        const layout: Layout = {
            ...replaceLibraryFont(template, font),
            id,
            name: typeof message.name === 'string' && message.name ? message.name : template.name,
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
 * - `getLibrary` {} gives `{ok, items: [{id, name, nameKey, size, kind, params}]}`
 * - `copyFromLibrary` {libraryId, id?, name?, fontsOnAllAps: string[], barlowApproved: boolean} gives `{ok, id, font}`
 * - `exportLayout` {id} gives `{ok, file, filename, bindings}`
 * - `importLayout` {file: object or JSON text} gives `{ok, id, renamed}`
 *
 * @param command - command name
 * @param message - message object
 * @param host - the adapter (namespace and file functions)
 * @param options - library folder
 */
export function handleLibraryMessage(
    command: string,
    message: Record<string, unknown>,
    host: LibraryHost,
    options: LibraryOptions = {},
): Promise<Answer | undefined> {
    if (!LIBRARY_COMMANDS.has(command)) {
        return Promise.resolve(undefined);
    }
    return new LibraryApi(host, options).handle(command, message);
}

import type { Layout, LibraryMark } from '../../../packages/render/src/model';
import { buildTemplate, isLibrarySize, LIBRARY_KINDS } from './catalog';
import { libraryMeasure } from './frame';
import type { LibraryKind } from './templates';
import { textFits } from './text-fit';
import { layoutParts, oldTemplateKind, setTextAt, textAt, textPlaces, wordingsOf } from './text-places';
import type { LibraryLanguage } from './texts';

/** State with the language the stored layouts were last brought to; missing until the first run. */
export const LIBRARY_LANGUAGE_STATE = 'info.libraryLanguage';

/** Layout in another language with what was changed. */
export interface LanguageChange {
    layout: Layout;
    changes: { from: string; to: string }[];
    /** Texts that stay because no wording of the language fits. */
    kept: string[];
}

/** Adapter functions the language update uses. */
export interface LanguageUpdateHost {
    readonly namespace: string;
    readonly log: Pick<ioBroker.Logger, 'info' | 'warn'>;
    readDirAsync(adapter: string, path: string): Promise<{ file: string; isDir: boolean }[]>;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer }>;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    /** Stores a layout like the editor, see `saveLayout`. */
    saveLayout(layout: Layout, expectedVersion: number): Promise<{ ok: boolean; code?: string; error?: string }>;
}

/**
 * Mark of a copy of a template: its kind, its language and the texts of the template.
 *
 * @param kind - template kind
 * @param layout - template as built
 * @param language - language it was built in
 */
export function markLibraryCopy(kind: LibraryKind, layout: Layout, language: LibraryLanguage): LibraryMark {
    const texts: Record<string, string> = {};
    for (const place of textPlaces(kind).places.keys()) {
        const text = textAt(layout, place);
        if (text !== undefined) {
            texts[place] = text;
        }
    }
    return { kind, lang: language, texts };
}

function containsTemplate(layout: Layout, kind: LibraryKind): Layout | undefined {
    const size = layout.size;
    if (!size || size === 'tag' || !isLibrarySize(size)) {
        return undefined;
    }
    const built = buildTemplate(kind, { w: size.w, h: size.h });
    if (!built.available) {
        return undefined;
    }
    const have = layoutParts(layout);
    return [...layoutParts(built.layout)].every(part => have.has(part)) ? built.layout : undefined;
}

/**
 * Recognizes a layout without mark as copy of a template of 0.8.0 or before: it holds all elements and parameters of the
 * template in its size (the template with the most parts wins), or exactly those of a template up to 0.6.1.
 *
 * @param layout - stored layout
 * @returns mark with the English texts the template has there, whether or not the layout still has them
 */
export function recognizeTemplate(layout: Layout): LibraryMark | undefined {
    let best: { kind: LibraryKind; template: Layout; parts: number } | undefined;
    for (const { kind } of LIBRARY_KINDS) {
        const template = containsTemplate(layout, kind);
        const parts = template ? layoutParts(template).size : 0;
        if (template && parts > (best?.parts ?? 0)) {
            best = { kind, template, parts };
        }
    }
    if (best) {
        return markLibraryCopy(best.kind, best.template, 'en');
    }
    const kind = oldTemplateKind(layoutParts(layout));
    if (!kind) {
        return undefined;
    }
    const texts = [...textPlaces(kind).places].map(([place, source]) => [place, wordingsOf(source, 'en')[0]]);
    return { kind, lang: 'en', texts: Object.fromEntries(texts) as Record<string, string> };
}

function isTextMap(value: unknown): value is Record<string, string> {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.values(value).every(text => typeof text === 'string')
    );
}

function validMark(mark: unknown): (LibraryMark & { kind: LibraryKind }) | undefined {
    const candidate = mark as Partial<LibraryMark> | null;
    const valid =
        candidate !== null &&
        typeof candidate === 'object' &&
        LIBRARY_KINDS.some(entry => entry.kind === candidate.kind) &&
        typeof candidate.lang === 'string' &&
        isTextMap(candidate.texts) &&
        (candidate.english === undefined || isTextMap(candidate.english));
    return valid ? (candidate as LibraryMark & { kind: LibraryKind }) : undefined;
}

/**
 * Brings the unchanged texts of a library copy to a language. A text counts as unchanged when it is still exactly the one
 * the adapter has set; every other text stays and is no longer tracked.
 *
 * @param layout - layout, not changed
 * @param mark - its mark (stored, or from {@link recognizeTemplate})
 * @param language - wanted language
 * @returns undefined for a mark that is not valid
 */
export function changeLanguage(layout: Layout, mark: unknown, language: LibraryLanguage): LanguageChange | undefined {
    const valid = validMark(mark);
    if (!valid) {
        return undefined;
    }
    const next = structuredClone(layout);
    const size = containsTemplate(layout, valid.kind)?.size as { w: number; h: number } | undefined;
    const built = size ? buildTemplate(valid.kind, size, language) : undefined;
    const { places, samples } = textPlaces(valid.kind);
    const texts: Record<string, string> = {};
    const english: Record<string, string> = {};
    const changes: LanguageChange['changes'] = [];
    const kept: string[] = [];
    for (const [place, expected] of Object.entries(valid.texts)) {
        const source = places.get(place);
        const current = textAt(next, place);
        if (!source || current === undefined || current !== expected) {
            continue;
        }
        const original = valid.lang === 'en' ? current : valid.english?.[place];
        const all = wordingsOf(source, language);
        const chosen = built?.available ? textAt(built.layout, place) : undefined;
        const wanted = chosen === undefined ? all : [chosen, ...all.slice(all.indexOf(chosen) + 1)];
        const text =
            language === 'en' && original !== undefined
                ? original
                : wanted.find(
                      entry => entry === current || textFits(next, place, current, entry, samples, libraryMeasure()),
                  );
        texts[place] = text ?? current;
        if (language !== 'en' && original !== undefined) {
            english[place] = original;
        }
        if (text === undefined) {
            kept.push(current);
        } else if (text !== current) {
            setTextAt(next, place, text);
            changes.push({ from: current, to: text });
        }
    }
    next.library = { kind: valid.kind, lang: language, texts };
    if (Object.keys(english).length > 0) {
        next.library.english = english;
    }
    return { layout: next, changes, kept };
}

/**
 * Brings the texts of the stored library copies to the language of the system, at every start of the instance. The first
 * run also recognizes copies of earlier versions, which carry no mark; later runs leave layouts without mark alone.
 *
 * @param host - the adapter
 * @param language - wanted language
 */
export async function updateLibraryLanguage(host: LanguageUpdateHost, language: LibraryLanguage): Promise<void> {
    const dir = `${host.namespace}.layouts`;
    const done = (await host.getStateAsync(LIBRARY_LANGUAGE_STATE))?.val;
    const first = typeof done !== 'string' || done === '';
    let entries: { file: string; isDir: boolean }[] = [];
    let failed = false;
    try {
        entries = await host.readDirAsync(dir, '');
    } catch (error) {
        const message = (error as Error).message;
        if (!/not exist|not found|ENOENT/i.test(message)) {
            failed = true;
            host.log.warn(`Layouts not readable, their texts stay as they are: ${message}`);
        }
    }
    for (const entry of entries.filter(item => !item.isDir && item.file.endsWith('.json'))) {
        const id = entry.file.slice(0, -'.json'.length);
        try {
            failed = !(await updateLayout(host, dir, id, language, first)) || failed;
        } catch (error) {
            failed = true;
            host.log.warn(`Layout ${id}: texts not changed to ${language}: ${(error as Error).message}`);
        }
    }
    if (!failed && done !== language) {
        await host.setState(LIBRARY_LANGUAGE_STATE, language, true);
    }
}

async function updateLayout(
    host: LanguageUpdateHost,
    dir: string,
    id: string,
    language: LibraryLanguage,
    first: boolean,
): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
        let change: LanguageChange | undefined;
        let version = 0;
        try {
            const file = await host.readFileAsync(dir, `${id}.json`);
            const layout = JSON.parse(file.file.toString()) as Layout;
            if (layout.id !== id || !Array.isArray(layout.elements)) {
                throw new Error('no valid layout');
            }
            if (layout.library === undefined ? !first : !layout.library || layout.library.lang === language) {
                return true;
            }
            version = layout.version ?? 0;
            change = changeLanguage(layout, layout.library ?? recognizeTemplate(layout), language);
        } catch (error) {
            host.log.warn(`Layout ${id} skipped, its texts stay as they are: ${(error as Error).message}`);
            return true;
        }
        if (!change) {
            return true;
        }
        const answer = await host.saveLayout(change.layout, version);
        if (answer.ok) {
            logChange(host, id, language, change);
            return true;
        }
        if (answer.code !== 'conflict') {
            host.log.warn(`Layout ${id} skipped, its texts stay as they are: ${answer.error}`);
            return true;
        }
        if (attempt > 1) {
            host.log.warn(`Layout ${id}: texts not changed to ${language}: ${answer.error}`);
            return false;
        }
    }
}

function logChange(host: LanguageUpdateHost, id: string, language: LibraryLanguage, change: LanguageChange): void {
    if (change.changes.length > 0) {
        const list = change.changes.map(({ from, to }) => `"${from}" to "${to}"`).join(', ');
        host.log.info(`Layout ${id}: unchanged template texts now in ${language}: ${list}`);
    }
    if (change.kept.length > 0) {
        const list = change.kept.map(text => `"${text}"`).join(', ');
        host.log.info(`Layout ${id}: no text in ${language} fits for ${list}, it stays`);
    }
}

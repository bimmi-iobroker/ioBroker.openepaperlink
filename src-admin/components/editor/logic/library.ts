/** Entry of the template library as answered by `getLibrary`. */
export interface LibraryEntry {
    id: string;
    name: string;
    nameKey: string;
    size: { w: number; h: number };
    kind: string;
    params?: { key: string; type?: string }[];
}

/** Value of `format` in an exported layout file. */
export const EXPORT_FORMAT = 'openepaperlink-layout';

/** English display names of the library templates by translation key (`nameKey`); translated with `t`. */
export const LIBRARY_LABELS: Readonly<Record<string, string>> = {
    library_date: 'Date',
    library_value_trend: 'Value with trend',
    library_field2: 'Two fields',
    library_field4: 'Four fields',
    library_level: 'Fill level',
    library_chart: 'Chart',
    library_notice: 'Notice',
    library_water_level: 'Water level',
    library_plant_care: 'Plant care',
    library_greeting: 'Greeting with reminder',
    library_quote: 'Quote of the day',
    library_doors_windows: 'Doors and windows',
    library_device_status: 'Device status',
    library_now_playing: 'Now playing',
    library_ai_weather: 'AI weather picture with temperature',
};

const MSG_INVALID_JSON = 'The file is not valid JSON';
const MSG_NOT_EXPORT = 'The file is not an exported layout';

/** Message keys of the import check (for the translation check). */
export const LIBRARY_MESSAGES = [MSG_INVALID_JSON, MSG_NOT_EXPORT];

/**
 * English display name of a library template, to be passed to `t`: the label of its `nameKey`, else its name.
 *
 * @param entry library entry
 * @returns English name
 */
export function libraryLabel(entry: Pick<LibraryEntry, 'name' | 'nameKey'>): string {
    return LIBRARY_LABELS[entry.nameKey] ?? entry.name;
}

/**
 * Note behind a library template, as translation key: the AI template needs a paid service.
 *
 * @param entry library entry
 * @returns English key or an empty string
 */
export function libraryNote(entry: Pick<LibraryEntry, 'kind'>): string {
    return entry.kind === 'aiWeather' ? 'needs an AI service with costs' : '';
}

/**
 * Library entries in display order: templates of the given size first, then by size and name.
 *
 * @param entries entries of `getLibrary`
 * @param size size of the target tag, if any
 * @param size.w width in pixels
 * @param size.h height in pixels
 * @param t translate function of the UI for the names
 * @returns sorted copy
 */
export function sortLibrary(
    entries: readonly LibraryEntry[],
    size?: { w: number; h: number },
    t: (key: string) => string = key => key,
): LibraryEntry[] {
    const fits = (entry: LibraryEntry): number => (size && entry.size.w === size.w && entry.size.h === size.h ? 0 : 1);
    const paid = (entry: LibraryEntry): number => (libraryNote(entry) ? 1 : 0);
    return [...entries].sort(
        (a, b) =>
            fits(a) - fits(b) ||
            a.size.w * a.size.h - b.size.w * b.size.h ||
            paid(a) - paid(b) ||
            t(libraryLabel(a)).localeCompare(t(libraryLabel(b))) ||
            a.id.localeCompare(b.id),
    );
}

/**
 * Text of the download file of an export (indented JSON with a final line break).
 *
 * @param file `file` of the `exportLayout` answer
 * @returns file content
 */
export function exportFileText(file: unknown): string {
    return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * Safe download name: the name of the answer when it looks like a file name, else `<id>.layout.json`.
 *
 * @param filename `filename` of the answer
 * @param id layout id
 * @returns file name
 */
export function exportFilename(filename: unknown, id: string): string {
    return typeof filename === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(filename) && filename.endsWith('.json')
        ? filename
        : `${id}.layout.json`;
}

/**
 * Bindings taken out of the export as sorted list (parameter key and the local value).
 *
 * @param bindings `bindings` of the answer
 * @returns list of key and value
 */
export function bindingList(bindings: unknown): { key: string; value: string }[] {
    if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) {
        return [];
    }
    return Object.entries(bindings as Record<string, unknown>)
        .map(([key, value]) => ({ key, value: String(value) }))
        .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * First check of a chosen import file before it goes to the adapter (which checks it fully).
 *
 * @param text file content
 * @returns the parsed file, or the message key of the error
 */
export function readImportFile(text: string): { ok: true; file: unknown } | { ok: false; error: string } {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        return { ok: false, error: MSG_INVALID_JSON };
    }
    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data) ||
        (data as Record<string, unknown>).format !== EXPORT_FORMAT
    ) {
        return { ok: false, error: MSG_NOT_EXPORT };
    }
    return { ok: true, file: data };
}

/** Entry of the template library as answered by `getLibrary`. */
export interface LibraryEntry {
    id: string;
    name: string;
    nameKey: string;
    size: { w: number; h: number };
    kind: string;
    params?: { key: string; type?: string }[];
    /** False when the template does not fit the size (answers from 0.7 on; older answers have no field). */
    available?: boolean;
    reason?: string;
}

/** Graphic size of the OpenEPaperLink tag types as answered by `getLibrary`. */
export interface LibrarySizeEntry {
    w: number;
    h: number;
    /** Number of tag types with this size. */
    types: number;
}

/** Size choices of the library dialog: sizes of the user's tags first, then all sizes of the tag types. */
export interface LibrarySizeGroups {
    own: { w: number; h: number; types?: number }[];
    all: LibrarySizeEntry[];
}

/** Translation keys of the size field of the library dialog. */
export const LIBRARY_SIZE_TEXTS = {
    label: 'Size',
    selectedTag: 'Size of the selected tag',
    choose: 'Choose the size of your tag',
    own: 'Your tags',
    all: 'All OpenEPaperLink sizes',
    types: 'Types: %s',
    notAvailable: 'Not available in this size',
    untested: 'Size not in the tested list',
    notOffered: 'No templates for tags smaller than 128x64',
    mounting: 'Mounting',
    upright: 'As designed',
    turned: 'Turned by 90°',
} as const;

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
    library_meal_plan: 'Meal plan',
    library_shopping_bring: 'Shopping list Bring',
    library_shopping_alexa: 'Shopping list Alexa',
    library_pinboard: 'Pinboard',
    library_waste_agenda: 'Waste and appointments',
    library_weather_day: 'Weather of the day',
    library_countdown: 'Countdown',
    library_pv_board: 'Solar power',
    library_heating_rooms: 'Heating by room',
    library_ventilate: 'Ventilation hint',
    library_battery_watch: 'Battery watch',
    library_grill: 'Grill thermometer',
    library_server_status: 'Server status',
    library_acknowledge: 'Acknowledge',
    library_guest_wifi: 'Guest Wi-Fi',
    library_qr_link: 'Link as QR code',
};

const MSG_INVALID_JSON = 'The file is not valid JSON';
const MSG_NOT_EXPORT = 'The file is not an exported layout';

/** Message keys of the import check and the size field (for the translation check). */
export const LIBRARY_MESSAGES = [MSG_INVALID_JSON, MSG_NOT_EXPORT, ...Object.values(LIBRARY_SIZE_TEXTS)];

/**
 * Key of a size in the size field, e.g. `296x128`.
 *
 * @param size size
 * @param size.w width in pixels
 * @param size.h height in pixels
 * @returns key
 */
export function sizeKey(size: { w: number; h: number }): string {
    return `${size.w}x${size.h}`;
}

/**
 * Size of a key of the size field.
 *
 * @param key key like `296x128`
 * @returns size, or undefined for an empty or invalid key
 */
export function parseSizeKey(key: string): { w: number; h: number } | undefined {
    const match = /^(\d{1,4})x(\d{1,4})$/.exec(key);
    return match ? { w: Number(match[1]), h: Number(match[2]) } : undefined;
}

/**
 * Size of the template for a tag: width and height swapped when the tag is mounted turned by 90 degrees.
 *
 * @param key key of the tag size like `296x128`
 * @param turned the tag is mounted turned by 90 degrees
 * @returns size, or undefined for an empty or invalid key
 */
export function templateSize(key: string, turned: boolean): { w: number; h: number } | undefined {
    const size = parseSizeKey(key);
    return size && turned ? { w: size.h, h: size.w } : size;
}

/**
 * Whether the mounting can be chosen: not for square tags and not without a size.
 *
 * @param key key of the tag size
 * @returns true when width and height differ
 */
export function canTurn(key: string): boolean {
    const size = parseSizeKey(key);
    return !!size && size.w !== size.h;
}

/**
 * Choices of the size field: the distinct sizes of the user's tags (smallest first, with the number of tag types when
 * the size is in the list), then all sizes of the list.
 *
 * @param own sizes of the user's tags (zero sizes are left out)
 * @param all sizes of `getLibrary`
 * @returns groups of the size field
 */
export function librarySizeGroups(
    own: readonly { w: number; h: number }[],
    all: readonly LibrarySizeEntry[],
): LibrarySizeGroups {
    const seen = new Set<string>();
    const mine: LibrarySizeGroups['own'] = [];
    for (const size of own) {
        if (size.w > 0 && size.h > 0 && !seen.has(sizeKey(size))) {
            seen.add(sizeKey(size));
            const listed = all.find(entry => entry.w === size.w && entry.h === size.h);
            mine.push(listed ? { ...listed } : { w: size.w, h: size.h });
        }
    }
    mine.sort((a, b) => a.w * a.h - b.w * b.h || a.w - b.w);
    return { own: mine, all: [...all] };
}

/**
 * Kind spelling of a library entry for ids and test ids (`doors-windows`): the id without its size.
 *
 * @param entry library entry
 * @returns kind spelling
 */
export function libraryKindId(entry: Pick<LibraryEntry, 'id'>): string {
    return entry.id.replace(/-\d+x\d+$/, '');
}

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
 * Library entries of one size in display order: templates with costs (AI picture) last, else by translated name.
 *
 * @param entries entries of `getLibrary`
 * @param size size chosen in the dialog; entries of other sizes are left out (answers up to 0.6.1 list two sizes)
 * @param size.w width in pixels
 * @param size.h height in pixels
 * @param t translate function of the UI for the names
 * @returns sorted copy
 */
export function sortLibrary(
    entries: readonly LibraryEntry[],
    size: { w: number; h: number },
    t: (key: string) => string = key => key,
): LibraryEntry[] {
    const paid = (entry: LibraryEntry): number => (libraryNote(entry) ? 1 : 0);
    return entries
        .filter(entry => entry.size.w === size.w && entry.size.h === size.h)
        .sort(
            (a, b) =>
                paid(a) - paid(b) || t(libraryLabel(a)).localeCompare(t(libraryLabel(b))) || a.id.localeCompare(b.id),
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

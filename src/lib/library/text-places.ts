import type { Layout, LayoutElement, TextElement, ValueElement } from '../../../packages/render/src/model';
import { outlineTemplate, type LibrarySize } from './catalog';
import { Measure } from './frame';
import type { LibraryKind } from './templates';
import { libraryTexts, type LibraryLanguage, type TextKey } from './texts';

/** Text of the library at a place of a template; `rest` is the number of a label or what follows the text. */
export interface TextSource {
    key: TextKey;
    rest: string;
}

/** Texts of a template that depend on the language. */
export interface TextPlaces {
    /** By place: `param.<key>` (default of the parameter) or `<element id>.<text|prefix|fallback|unit>`. */
    places: ReadonlyMap<string, TextSource>;
    /** By element id: the widest text of the element, the library text replaced by {@link SAMPLE_TEXT}. */
    samples: ReadonlyMap<string, string>;
}

/** Template up to 0.6.1 that differs from the one built today, recognized by exactly its elements and parameters. */
interface OldTemplate {
    kind: LibraryKind;
    parts: string;
}

const OPEN = '\u0002';
const CLOSE = '\u0003';
/** Stands for the library text in {@link TextPlaces.samples}. */
export const SAMPLE_TEXT = OPEN;
const MARKER = new RegExp(`^${OPEN}(\\w+)${CLOSE}(.*)$`);
const SAMPLE_MARKER = new RegExp(`${OPEN}\\w+${CLOSE}`);
const NUMBERED_LABEL = new RegExp(`^${OPEN}label${CLOSE}\\d+$`);
/** One size per shape class: the parts of a template depend on the shape. */
const OUTLINE_SIZES: readonly LibrarySize[] = [
    { w: 2000, h: 800 },
    { w: 1300, h: 1000 },
    { w: 1400, h: 1400 },
    { w: 1000, h: 2000 },
];

class MarkerMeasure extends Measure {
    public constructor() {
        super([]);
    }

    public override width(): number {
        return 1;
    }

    public override lines(): number {
        return 1;
    }
}

const OLD_TEMPLATES: readonly OldTemplate[] = [
    { kind: 'chart', parts: 'header-1:box title:text chart:chart param.title:string param.value:state' },
    {
        kind: 'date',
        parts: 'header-1:box title:text label:text value:value param.title:string param.label:string param.value:state param.dateFormat:string',
    },
    {
        kind: 'deviceStatus',
        parts: 'header-box:box title:text icon:symbol status:value percent:value progress:bar remaining:value param.title:string param.status:state param.progress:state param.remaining:state',
    },
    {
        kind: 'doorsWindows',
        parts: 'header-box:box title:text icon1:symbol label1:text open-text1:text icon2:symbol label2:text open-text2:text icon3:symbol label3:text open-text3:text param.title:string param.label1:string param.open1:state param.label2:string param.open2:state param.label3:string param.open3:state',
    },
    {
        kind: 'field2',
        parts: 'header-1:box title:text label1:text value1:value fields-3:line label2:text value2:value param.title:string param.label1:string param.value1:state param.unit1:string param.label2:string param.value2:state param.unit2:string',
    },
    {
        kind: 'field4',
        parts: 'header-1:box title:text label1:text value1:value label2:text value2:value label3:text value3:value label4:text value4:value fields-9:line fields-10:line param.title:string param.label1:string param.value1:state param.unit1:string param.label2:string param.value2:state param.unit2:string param.label3:string param.value3:state param.unit3:string param.label4:string param.value4:state param.unit4:string',
    },
    {
        kind: 'field4',
        parts: 'label1:text value1:value label2:text value2:value label3:text value3:value label4:text value4:value fields-9:line fields-10:line param.label1:string param.value1:state param.unit1:string param.label2:string param.value2:state param.unit2:string param.label3:string param.value3:state param.unit3:string param.label4:string param.value4:state param.unit4:string',
    },
    {
        kind: 'greeting',
        parts: 'title:text icon:symbol message:text rule:line reminder:value param.title:string param.message:string param.reminder:state param.reminderText:string',
    },
    {
        kind: 'level',
        parts: 'header-1:box title:text label:text bar:bar percent:value param.title:string param.label:string param.value:state param.unit:string',
    },
    { kind: 'notice', parts: 'header-1:box title:text message:text param.title:string param.message:string' },
    {
        kind: 'nowPlaying',
        parts: 'header-box:box title:text artist-label:text artist:value track-label:text track:value param.title:string param.artist:state param.track:state',
    },
    {
        kind: 'plantCare',
        parts: 'header-box:box title:text heading:text ec-min:value ec-max:value ph-min:value ph-max:value plant:symbol param.title:string param.heading:string param.ecMin:state param.ecMax:state param.phMin:state param.phMax:state',
    },
    {
        kind: 'valueTrend',
        parts: 'header-1:box title:text label:text value:value trend:trend param.title:string param.label:string param.value:state param.unit:string',
    },
    {
        kind: 'waterLevel',
        parts: 'header-box:box title:text trend:trend level:value footer-box:box updated:value param.title:string param.value:state param.unit:string',
    },
];

/** Places only the templates up to 0.6.1 have. */
const OLD_PLACES: Partial<Record<LibraryKind, Record<string, TextKey>>> = {
    field4: { 'param.title': 'overview' },
    doorsWindows: { 'open-text1.text': 'open', 'open-text2.text': 'open', 'open-text3.text': 'open' },
};

/**
 * All elements of a layout, also those inside groups.
 *
 * @param elements - elements
 */
export function flatElements(elements: readonly LayoutElement[]): LayoutElement[] {
    return elements.flatMap(element => (element.type === 'group' ? flatElements(element.elements) : [element]));
}

/**
 * Elements and parameters of a layout with their types.
 *
 * @param layout - layout
 */
export function layoutParts(layout: Pick<Layout, 'elements' | 'params'>): Set<string> {
    return new Set([
        ...flatElements(layout.elements).map(element => `${element.id}:${element.type}`),
        ...(layout.params ?? []).map(def => `param.${def.key}:${def.type ?? 'string'}`),
    ]);
}

/**
 * Kind of a template up to 0.6.1 with exactly these elements and parameters.
 *
 * @param parts - elements and parameters, see {@link layoutParts}
 */
export function oldTemplateKind(parts: ReadonlySet<string>): LibraryKind | undefined {
    return OLD_TEMPLATES.find(entry => {
        const wanted = entry.parts.split(' ');
        return wanted.length === parts.size && wanted.every(part => parts.has(part));
    })?.kind;
}

type TextLike = TextElement | ValueElement;
const FIELDS = ['text', 'prefix', 'fallback', 'unit'] as const;
type TextField = (typeof FIELDS)[number];

function isTextLike(element: LayoutElement): element is TextLike {
    return element.type === 'text' || element.type === 'value';
}

/**
 * Fixed texts of a text or value element by field.
 *
 * @param element - element
 */
export function elementTexts(element: LayoutElement): Partial<Record<TextField, string>> {
    if (!isTextLike(element)) {
        return {};
    }
    const found: Partial<Record<TextField, unknown>> =
        element.type === 'text'
            ? { text: element.text }
            : { prefix: element.prefix, fallback: element.fallback, unit: element.format?.unit };
    return Object.fromEntries(Object.entries(found).filter(([, value]) => typeof value === 'string'));
}

function elementAt(layout: Layout, place: string): { element: TextLike; field: TextField } | undefined {
    const dot = place.lastIndexOf('.');
    const field = FIELDS.find(entry => entry === place.slice(dot + 1));
    const found = flatElements(layout.elements).filter(element => element.id === place.slice(0, dot));
    return field && found.length === 1 && isTextLike(found[0]) ? { element: found[0], field } : undefined;
}

/**
 * Text at a place of a layout; undefined when the place is missing or not unique.
 *
 * @param layout - layout
 * @param place - place, see {@link TextPlaces}
 */
export function textAt(layout: Layout, place: string): string | undefined {
    if (place.startsWith('param.')) {
        const found = (layout.params ?? []).filter(def => `param.${def.key}` === place);
        return found.length === 1 && typeof found[0].default === 'string' ? found[0].default : undefined;
    }
    const found = elementAt(layout, place);
    return found && elementTexts(found.element)[found.field];
}

/**
 * Sets the text at a place of a layout (the layout is changed).
 *
 * @param layout - layout
 * @param place - place, see {@link TextPlaces}
 * @param text - new text
 */
export function setTextAt(layout: Layout, place: string, text: string): void {
    if (place.startsWith('param.')) {
        const def = (layout.params ?? []).find(entry => `param.${entry.key}` === place);
        if (def) {
            def.default = text;
        }
        return;
    }
    const found = elementAt(layout, place);
    if (!found) {
        return;
    }
    if (found.field === 'unit') {
        (found.element as ValueElement).format = { ...(found.element as ValueElement).format, unit: text };
    } else {
        Object.assign(found.element, { [found.field]: text });
    }
}

const known = new Map<LibraryKind, TextPlaces>();

/**
 * Places of a template whose texts depend on the language, over all shapes and including the templates up to 0.6.1.
 *
 * @param kind - template kind
 */
export function textPlaces(kind: LibraryKind): TextPlaces {
    const remembered = known.get(kind);
    if (remembered) {
        return remembered;
    }
    const places = new Map<string, TextSource>();
    const samples = new Map<string, string>();
    const add = (place: string, text: unknown): void => {
        const match = typeof text === 'string' ? MARKER.exec(text) : null;
        if (match) {
            places.set(place, { key: match[1] as TextKey, rest: match[2] });
        }
    };
    const words = (key: TextKey): string[] => [`${OPEN}${key}${CLOSE}${key === 'label' ? '<n>' : ''}`];
    for (const size of OUTLINE_SIZES) {
        const outline = outlineTemplate(kind, size, words, new MarkerMeasure());
        if (!outline) {
            continue;
        }
        outline.params.forEach(def => add(`param.${def.key}`, def.default));
        for (const element of flatElements(outline.elements)) {
            for (const [field, text] of Object.entries(elementTexts(element))) {
                add(`${element.id}.${field}`, text);
            }
        }
        for (const [id, sample] of outline.samples) {
            const numbered = NUMBERED_LABEL.test(sample);
            samples.set(id, numbered ? SAMPLE_TEXT : sample.replace(SAMPLE_MARKER, SAMPLE_TEXT));
        }
    }
    for (const [place, key] of Object.entries(OLD_PLACES[kind] ?? {})) {
        if (!places.has(place)) {
            places.set(place, { key, rest: '' });
        }
    }
    const result = { places, samples };
    known.set(kind, result);
    return result;
}

/**
 * Wordings of a text at its place, longest first.
 *
 * @param source - text
 * @param language - language
 */
export function wordingsOf(source: TextSource, language: LibraryLanguage): string[] {
    return libraryTexts(language, source.key).map(text =>
        source.key === 'label' ? text.replace('<n>', source.rest) : `${text}${source.rest}`,
    );
}

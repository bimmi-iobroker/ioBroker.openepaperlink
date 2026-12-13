import type { Layout, LayoutElement, ParamDef } from '../../../packages/render/src/model';
import { MAX_SIDE } from '../ui/layout-api';
import { placeholderKeys } from '../../../packages/render/src/params';
import { allNodes, finish, frameOf, type Build, type Frame, type Node } from './blocks';
import { libraryMeasure, MIN_FONT, symbolCode, type Measure } from './frame';
import { TAG_SIZES } from './sizes';
import { templateSpec, type LibraryKind, type TemplateSpec } from './templates';

export type { LibraryKind } from './templates';

/** Size of a tag in pixels. */
export interface LibrarySize {
    w: number;
    h: number;
}

/** Kind of the library with its English name and translation key. */
export interface LibraryKindInfo {
    kind: LibraryKind;
    /** Spelling in ids and commands (`doors-windows`). */
    slug: string;
    name: string;
    nameKey: string;
}

/** Result of building a template in one size. */
export type BuiltTemplate =
    | { available: true; layout: Layout }
    | { available: false; reason: string; params: ParamDef[]; testValues: Record<string, unknown> };

/** Reason of a template that does not fit a size. */
export const REASON_TOO_SMALL = 'not available in this size';
/** Reason of a size outside the sizes the library offers (see {@link isLibrarySize}). */
export const REASON_SIZE_OUTSIDE = 'size outside the library sizes (128x64 up to 2048 pixels per side)';
/** Smallest long and short side the library offers templates for. */
export const LIBRARY_MIN_SIZE: Readonly<LibrarySize> = { w: 128, h: 64 };
/** Size of the list of `getLibrary` when the command names none (the size of the library up to 0.6.1). */
export const DEFAULT_LIBRARY_SIZE: Readonly<LibrarySize> = { w: 296, h: 128 };

const NAMES: Record<LibraryKind, string> = {
    date: 'Date',
    valueTrend: 'Value with trend',
    field2: 'Two fields',
    field4: 'Four fields',
    level: 'Fill level',
    chart: 'Chart',
    notice: 'Notice',
    waterLevel: 'Water level',
    plantCare: 'Plant care',
    greeting: 'Greeting with reminder',
    quote: 'Quote of the day',
    doorsWindows: 'Doors and windows',
    deviceStatus: 'Device status',
    nowPlaying: 'Now playing',
    aiWeather: 'AI weather picture with temperature',
    mealPlan: 'Meal plan',
    shoppingBring: 'Shopping list Bring',
    shoppingAlexa: 'Shopping list Alexa',
    pinboard: 'Pinboard',
    wasteAgenda: 'Waste and appointments',
    weatherDay: 'Weather of the day',
    countdown: 'Countdown',
    pvBoard: 'Solar power',
    heatingRooms: 'Heating by room',
    ventilate: 'Ventilation hint',
    batteryWatch: 'Battery watch',
    grill: 'Grill thermometer',
    serverStatus: 'Server status',
};

/** All kinds of the library in their fixed order. */
export const LIBRARY_KINDS: readonly LibraryKindInfo[] = (Object.keys(NAMES) as LibraryKind[]).map(kind => {
    const slug = kind.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    return { kind, slug, name: NAMES[kind], nameKey: `library_${slug.replace(/-/g, '_')}` };
});

/**
 * Whether the library offers templates for a size: long side at least 128, short side at least 64 pixels.
 *
 * @param size - tag size
 */
export function isLibrarySize(size: LibrarySize): boolean {
    const long = Math.max(size.w, size.h);
    const short = Math.min(size.w, size.h);
    return (
        Number.isInteger(size.w) &&
        Number.isInteger(size.h) &&
        long >= LIBRARY_MIN_SIZE.w &&
        short >= LIBRARY_MIN_SIZE.h &&
        long <= MAX_SIDE
    );
}

/**
 * Whether a size is one of the graphic sizes of the OpenEPaperLink tag types.
 *
 * @param size - tag size
 */
export function isTestedSize(size: LibrarySize): boolean {
    return TAG_SIZES.some(entry => entry.w === size.w && entry.h === size.h);
}

/**
 * Kind of a library id: the kind spelling (`doors-windows`) or an id up to 0.6.1 (`doors-windows-296x128`).
 *
 * @param id - library id
 */
export function parseLibraryId(id: string): { info: LibraryKindInfo; size?: LibrarySize } | undefined {
    const direct = LIBRARY_KINDS.find(info => info.slug === id);
    if (direct) {
        return { info: direct };
    }
    const match = /^(.+)-(\d{2,4})x(\d{2,4})$/.exec(id);
    const info = match ? LIBRARY_KINDS.find(entry => entry.slug === match[1]) : undefined;
    return info && match ? { info, size: { w: Number(match[2]), h: Number(match[3]) } } : undefined;
}

function headerHeight(frame: Frame, header: Node, build: Build): number {
    return Math.max(header.min(frame.w - 2 * frame.pad, build), Math.round(Math.min(frame.h * 0.18, frame.w * 0.2)));
}

interface Attempt {
    elements: LayoutElement[];
    params: Record<string, string>;
}

function place(spec: TemplateSpec, frame: Frame, measure: Measure, withHeader: boolean): Attempt | undefined {
    const build: Build = { frame, measure, params: {}, drafts: [] };
    const border = spec.frame ? Math.max(1, Math.round(frame.pad / 3)) : 0;
    const inset = frame.pad + border;
    let top = inset;
    if (spec.header && withHeader) {
        const height = headerHeight(frame, spec.header, build);
        spec.header.place({ x: frame.pad, y: 0, w: frame.w - 2 * frame.pad, h: height }, build);
        top = height + frame.pad;
    }
    const body = { x: inset, y: top, w: frame.w - 2 * inset, h: frame.h - top - inset };
    if (!spec.body || body.h <= 0 || spec.body.min(body.w, build) > body.h) {
        return undefined;
    }
    spec.body.place(body, build);
    if (build.drafts.some(draft => draft.kind === 'text' && draft.size < MIN_FONT)) {
        return undefined;
    }
    const elements = finish(build);
    if (border > 0) {
        elements.unshift({
            id: 'frame',
            type: 'box',
            x: 0,
            y: 0,
            w: frame.w,
            h: frame.h,
            border: 'black',
            borderWidth: border,
        });
    }
    return { elements, params: build.params };
}

function arrange(spec: TemplateSpec, frame: Frame, measure: Measure): Attempt | undefined {
    if (spec.custom) {
        return { elements: spec.custom(frame, measure), params: {} };
    }
    const nodes = spec.body ? allNodes(spec.body) : [];
    const steps: (Node | 'header')[] = [
        ...nodes.filter(node => node.rank === 3).reverse(),
        ...(spec.header ? (['header'] as const) : []),
        ...nodes.filter(node => node.rank === 2).reverse(),
    ];
    let withHeader = spec.header !== undefined;
    for (let step = 0; ; step++) {
        const attempt = place(spec, frame, measure, withHeader);
        if (attempt) {
            return attempt;
        }
        const next = steps[step];
        if (next === undefined) {
            return undefined;
        }
        if (next === 'header') {
            withHeader = false;
        } else {
            next.dropped = true;
        }
    }
}

const RECENT_SIZES = 16;
const testedCache = new Map<string, BuiltTemplate>();
const recentCache = new Map<string, Map<LibraryKind, BuiltTemplate>>();

function cached(kind: LibraryKind, size: LibrarySize): BuiltTemplate | undefined {
    const key = `${size.w}x${size.h}`;
    if (isTestedSize(size)) {
        return testedCache.get(`${kind}-${key}`);
    }
    const entry = recentCache.get(key);
    if (entry) {
        recentCache.delete(key);
        recentCache.set(key, entry);
    }
    return entry?.get(kind);
}

function remember(kind: LibraryKind, size: LibrarySize, result: BuiltTemplate): void {
    const key = `${size.w}x${size.h}`;
    if (isTestedSize(size)) {
        testedCache.set(`${kind}-${key}`, result);
        return;
    }
    const entry = recentCache.get(key) ?? new Map<LibraryKind, BuiltTemplate>();
    entry.set(kind, result);
    recentCache.delete(key);
    recentCache.set(key, entry);
    while (recentCache.size > RECENT_SIZES) {
        recentCache.delete(recentCache.keys().next().value as string);
    }
}

/**
 * Builds a library template in a size: the layout with the placeholder font `@default`, or the reason why the template
 * does not fit. Results of the tested sizes stay in memory, of other sizes only for the last 16; every call returns its
 * own copy.
 *
 * @param kind - template kind
 * @param size - tag size
 * @param measure - text measure (default: the library fonts of the package)
 */
export function buildTemplate(kind: LibraryKind, size: LibrarySize, measure?: Measure): BuiltTemplate {
    const info = LIBRARY_KINDS.find(entry => entry.kind === kind);
    if (!info) {
        throw new Error(`unknown library kind ${kind}`);
    }
    const spec = templateSpec(kind, (name, font) => symbolCode(name, font));
    if (!isLibrarySize(size)) {
        return { available: false, reason: REASON_SIZE_OUTSIDE, params: spec.params, testValues: spec.testValues };
    }
    const known = measure ? undefined : cached(kind, size);
    if (known) {
        return structuredClone(known);
    }
    const attempt = arrange(spec, frameOf(size), measure ?? libraryMeasure());
    let result: BuiltTemplate;
    if (!attempt) {
        result = { available: false, reason: REASON_TOO_SMALL, params: spec.params, testValues: spec.testValues };
    } else {
        const used = spec.pruneParams ? new Set(placeholderKeys({ elements: attempt.elements } as Layout)) : undefined;
        const params = spec.params
            .filter(param => !used || used.has(param.key))
            .map(param =>
                attempt.params[param.key] !== undefined ? { ...param, default: attempt.params[param.key] } : param,
            );
        const layout: Layout = {
            schema: 1,
            id: `${info.slug}-${size.w}x${size.h}`,
            name: `${info.name} ${size.w}x${size.h}`,
            size: { w: size.w, h: size.h },
            params,
            elements: attempt.elements,
        };
        if (Object.keys(spec.testValues).length > 0) {
            layout.testValues = spec.testValues;
        }
        result = { available: true, layout };
    }
    if (!measure) {
        remember(kind, size, structuredClone(result));
    }
    return result;
}

/**
 * Example values of a template that need the most room (all conditions true, widest numbers), for tests.
 *
 * @param kind - template kind
 */
export function worstValues(kind: LibraryKind): Record<string, unknown> {
    return templateSpec(kind, () => 0).worstValues;
}

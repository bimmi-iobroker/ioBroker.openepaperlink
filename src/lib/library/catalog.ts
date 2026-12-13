import type { Layout, LayoutElement, ParamDef } from '../../../packages/render/src/model';
import { MAX_SIDE } from '../ui/layout-api';
import { allNodes, finish, frameOf, type Build, type Frame, type Node, type TextNode } from './blocks';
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
/** Reason of a size below the smallest size the library offers. */
export const REASON_SIZE_TOO_SMALL = 'size too small for the library';
/** Smallest long and short side the library offers templates for. */
export const LIBRARY_MIN_SIZE: Readonly<LibrarySize> = { w: 128, h: 64 };
/** Size of the templates when a command names none (the size of the library up to 0.6.1). */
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

function headerHeight(frame: Frame, header: TextNode, build: Build): number {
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

const cache = new Map<string, BuiltTemplate>();

/**
 * Builds a library template in a size (kept in memory per kind and size): the layout with the placeholder font
 * `@default`, or the reason why the template does not fit.
 *
 * @param kind - template kind
 * @param size - tag size
 * @param measure - text measure (default: the library fonts of the package)
 */
export function buildTemplate(kind: LibraryKind, size: LibrarySize, measure?: Measure): BuiltTemplate {
    const key = `${kind}-${size.w}x${size.h}`;
    const known = measure ? undefined : cache.get(key);
    if (known) {
        return known;
    }
    const info = LIBRARY_KINDS.find(entry => entry.kind === kind);
    if (!info) {
        throw new Error(`unknown library kind ${kind}`);
    }
    const spec = templateSpec(kind, name => symbolCode(name));
    let result: BuiltTemplate;
    if (!isLibrarySize(size)) {
        result = { available: false, reason: REASON_SIZE_TOO_SMALL, params: spec.params, testValues: spec.testValues };
    } else {
        const attempt = arrange(spec, frameOf(size), measure ?? libraryMeasure());
        if (!attempt) {
            result = { available: false, reason: REASON_TOO_SMALL, params: spec.params, testValues: spec.testValues };
        } else {
            const params = spec.params.map(param =>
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
    }
    if (!measure) {
        cache.set(key, result);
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

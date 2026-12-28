import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withAiPaths } from '../../../packages/render/src/ai-prompt';
import type { Rgb } from '../../../packages/render/src/colors';
import { loadFont, type RenderFont } from '../../../packages/render/src/font';
import type { ChartPoint, Layout, StateSnapshot } from '../../../packages/render/src/model';
import { instantiate } from '../../../packages/render/src/params';
import { withExamplePassword } from '../../../packages/render/src/qr';
import type { RgbImageLike } from '../../../packages/render/src/raster';
import type { RenderContext } from '../../../packages/render/src/render';
import type { TextEngine } from '../../../packages/render/src/ttf';
import { packageRoot } from '../content/render-input';
import { replaceLibraryFont } from '../ui/library-api';
import { MDI_SYMBOL_FONTS } from '../../../packages/render/src/symbol-fonts';
import { LIBRARY_FONT_FILES } from './frame';
import { EXAMPLE_DATE } from './templates';

/** Font files of copied templates (see `libraryFont`) by name. */
export const SAMPLE_FONTS = LIBRARY_FONT_FILES;

const ADAPTER = 'openepaperlink.0';
const loaded = new Map<string, RenderFont>();

function font(name: string, file: string, root: string): RenderFont {
    let result = loaded.get(name);
    if (!result) {
        result = loadFont(name, readFileSync(join(root, 'fonts', file)));
        loaded.set(name, result);
    }
    return result;
}

/** Template ready to render: the instantiated layout and its render context. */
export interface Sample {
    layout: Layout;
    context: RenderContext;
}

/** Options of {@link sampleOf}. */
export interface SampleOptions {
    palette: Record<string, Rgb>;
    bpp?: number;
    /** Text font of the copy (default Signika-SB). */
    font?: string;
    textEngine?: TextEngine;
    /** Values by `{{param.<key>}}` (default: the test values of the layout). */
    values?: Record<string, unknown>;
    /** Language of "time since" texts (default English). */
    language?: string;
    /** Package folder (default: the adapter package). */
    root?: string;
}

/**
 * Sample points of the last 24 hours: a temperature curve, or a day curve up to the value from 100 on (power).
 *
 * @param current - sample value of the first series
 */
function chartSeries(current: unknown): ChartPoint[][] {
    const peak = typeof current === 'number' && current >= 100 ? current : undefined;
    const points: ChartPoint[] = [];
    for (let i = 0; i <= 48; i++) {
        const val =
            peak === undefined
                ? 18 + 3 * Math.sin(i / 6) + i / 24
                : Math.round(peak * Math.max(0, Math.sin((Math.PI * (i - 24)) / 40)));
        points.push({ ts: EXAMPLE_DATE - (48 - i) * 30 * 60_000, val });
    }
    return [points];
}

function greyPicture(w: number, h: number): RgbImageLike {
    const rgb = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const shade = Math.round((255 * (x + y)) / (w + h));
            rgb.set([shade, shade, shade], (y * w + x) * 3);
        }
    }
    return { width: w, height: h, rgb };
}

const FOLDER_KEY = /\{\{param\.([a-zA-Z0-9_]+)\}\}/g;

/**
 * Binds every `string` parameter used as folder of a state (`{{param.folder}}.item1`, templates fed by a script) to a
 * sample folder and adds the values given under such keys as states.
 *
 * @param template - library template
 * @param values - values by key
 * @param params - parameter values to add to
 * @param states - sample states to add to
 */
function addFolderStates(
    template: Layout,
    values: Record<string, unknown>,
    params: Record<string, unknown>,
    states: Record<string, StateSnapshot>,
): void {
    const strings = new Set((template.params ?? []).filter(def => def.type === 'string').map(def => def.key));
    for (const [key, value] of Object.entries(values)) {
        const used = [...key.matchAll(FOLDER_KEY)].map(match => match[1]);
        if (used.length === 0 || /^\{\{param\.[a-zA-Z0-9_]+\}\}$/.test(key) || !used.every(k => strings.has(k))) {
            continue;
        }
        for (const k of used) {
            params[k] = `library.0.${k}`;
        }
        const id = key.replace(FOLDER_KEY, (_match, k: string) => `library.0.${k}`);
        states[id] = { val: (value ?? null) as StateSnapshot['val'], ts: EXAMPLE_DATE, lc: EXAMPLE_DATE };
    }
}

/**
 * Prepares a library template for rendering as a copy would be: font placeholder replaced, every state parameter
 * bound to a sample state with the given value, chart points and a grey picture for the AI picture.
 *
 * @param template - library template (with the placeholder font)
 * @param options - palette, font, engine and values
 */
export function sampleOf(template: Layout, options: SampleOptions): Sample {
    const root = options.root ?? packageRoot();
    const size = template.size && template.size !== 'tag' ? template.size : { w: 0, h: 0 };
    const textFont = options.font ?? 'Signika-SB.ttf';
    const values = options.values ?? template.testValues ?? {};
    const params: Record<string, unknown> = {};
    const states: Record<string, StateSnapshot> = {};
    for (const param of template.params ?? []) {
        if (param.type === 'state') {
            const id = `library.0.${param.key}`;
            params[param.key] = id;
            const value = values[`{{param.${param.key}}}`];
            states[id] = { val: (value ?? null) as StateSnapshot['val'], ts: EXAMPLE_DATE, lc: EXAMPLE_DATE };
        } else {
            const value = values[`{{param.${param.key}}}`] ?? values[`param.${param.key}`];
            if (value !== undefined) {
                params[param.key] = value;
            }
        }
    }
    addFolderStates(template, values, params, states);
    const layout = withExamplePassword(
        withAiPaths(instantiate(replaceLibraryFont(template, textFont), params), ADAPTER),
    );
    const renderFonts: Record<string, RenderFont> = {
        [textFont]: font(textFont, SAMPLE_FONTS[textFont], root),
        ...Object.fromEntries(MDI_SYMBOL_FONTS.map(name => [name, font(name, `mdi/${name}`, root)])),
    };
    const images: RenderContext['images'] = {};
    const series: RenderContext['series'] = {};
    for (const element of layout.elements ?? []) {
        if (element.type === 'image' && !element.qr) {
            images[`${element.adapter}/${element.path}`] = greyPicture(element.w, element.h);
        }
        if (element.type === 'chart') {
            const source = element.series[0]?.source;
            const current = source && 'state' in source ? states[source.state]?.val : undefined;
            series[element.id ?? 'chart'] = chartSeries(current);
        }
    }
    return {
        layout,
        context: {
            width: size.w,
            height: size.h,
            palette: options.palette,
            bpp: options.bpp,
            fonts: Object.fromEntries(Object.entries(renderFonts).map(([name, item]) => [name, item.metrics])),
            renderFonts,
            states,
            images,
            series,
            textEngine: options.textEngine,
            now: EXAMPLE_DATE,
            language: options.language,
        },
    };
}

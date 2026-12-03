import type { Rgb } from './colors';
import type { CompileLimits, TrendMemory } from './compiler';
import type { RenderFont } from './font';
import type { ChartPoint, Layout, StateSnapshot } from './model';
import type { RgbImageLike } from './raster';
import { renderLayout, type RenderResult } from './render';
import type { TextEngine } from './ttf';

/**
 * Everything about the target that a render needs besides the layout and the values: size, palette, which fonts lie
 * on all APs that may draw the tag, limits and the small text threshold. The adapter builds it before sending; the
 * editor gets the same object from the adapter, so both render alike.
 */
export interface RenderSetup {
    width: number;
    height: number;
    palette: Record<string, Rgb>;
    bpp?: number;
    /** Fonts on all APs of the tag: TrueType (`ttf`) or VLW (`vlw`). */
    onAll: Record<string, 'ttf' | 'vlw'>;
    limits?: Partial<CompileLimits>;
    sharpTextBelowPx?: number;
    previous?: Record<string, number | TrendMemory>;
    /** Text engine of the drawing AP (from its firmware); default `classic`. */
    textEngine?: TextEngine;
    /** Notes about the target, e.g. an unknown firmware; they appear as `notes` of the compile result. */
    notes?: string[];
}

/** Values and resources of one render. */
export interface RenderInput {
    renderFonts: Record<string, RenderFont>;
    params?: Record<string, unknown>;
    states?: Record<string, StateSnapshot | undefined>;
    forceImage?: boolean;
    images?: Record<string, RgbImageLike>;
    /** History points of `chart` elements by element id, one list per series. */
    series?: Record<string, ChartPoint[][]>;
    /** Values before the window of `trend` elements with mode `history`, by element id. */
    historyValues?: Record<string, number | null>;
    /** End of the chart time ranges in ms. */
    now?: number;
}

/**
 * Renders a layout for a target described by a `RenderSetup`: the JSON way may only use fonts on all APs, the image
 * way draws with every loaded TrueType font. Loaded pixel fonts are always usable (they need no file on the APs and
 * make the layout go the image way). A VLW font on all APs that was loaded (read from the drawing AP) is measured and
 * drawn from its file, otherwise only known by name.
 *
 * @param layout - layout
 * @param setup - target description
 * @param input - fonts, parameters, state values, forced image way, images
 */
export function renderWithSetup(layout: Layout, setup: RenderSetup, input: RenderInput): RenderResult {
    const fonts: Record<string, NonNullable<RenderFont['metrics']> | 'vlw'> = {};
    for (const [name, kind] of Object.entries(setup.onAll)) {
        if (kind === 'vlw') {
            fonts[name] = input.renderFonts[name]?.metrics.vlw ? input.renderFonts[name].metrics : 'vlw';
        } else if (input.renderFonts[name]) {
            fonts[name] = input.renderFonts[name].metrics;
        }
    }
    for (const [name, font] of Object.entries(input.renderFonts)) {
        if (font.metrics.pixel) {
            fonts[name] = font.metrics;
        }
    }
    return renderLayout(layout, {
        width: setup.width,
        height: setup.height,
        palette: setup.palette,
        fonts,
        params: input.params ?? {},
        states: input.states ?? {},
        limits: setup.limits,
        renderFonts: input.renderFonts,
        bpp: setup.bpp,
        forceImage: input.forceImage === true,
        sharpTextBelowPx: setup.sharpTextBelowPx,
        previous: setup.previous,
        textEngine: setup.textEngine,
        notes: setup.notes,
        images: input.images,
        series: input.series,
        historyValues: input.historyValues,
        now: input.now,
    });
}

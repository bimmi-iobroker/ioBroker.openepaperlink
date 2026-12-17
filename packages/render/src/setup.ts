import type { Rgb } from './colors';
import type { CompileLimits, PixelJsonContext, TrendMemory } from './compiler';
import type { RenderFont } from './font';
import type { ChartPoint, Layout, StateSnapshot } from './model';
import { parsePixelVlwFileName, pixelVlwRenderFont } from './pixel-vlw';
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
    /** Pixel VLW files usable on the JSON way and why others are not; unset: pixel fonts go the image way. */
    pixelJson?: PixelJsonContext;
    /** The layout is for a tag mounted turned by 90 degrees; `width` and `height` are those of the layout. */
    turned?: boolean;
    /** Language of "time since" texts; default English. */
    language?: string;
}

/**
 * Whether a layout is made for the tag mounted turned by 90 degrees: its fixed size is the swapped size of a tag that
 * is not square.
 *
 * @param layout - layout
 * @param layout.size - size of the layout
 * @param width - width of the tag type
 * @param height - height of the tag type
 */
export function isTurnedLayout(layout: Pick<Layout, 'size'>, width: number, height: number): boolean {
    const size = layout.size;
    return !!size && size !== 'tag' && width !== height && size.w === height && size.h === width;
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
 * way draws with every loaded TrueType font. Loaded pixel fonts are always usable: on the image way they are stamped,
 * on the JSON way (`setup.pixelJson`) the VLW file of each available size is built from them and measured and drawn
 * like the AP does. A VLW font on all APs that was loaded (read from the drawing AP) is measured and drawn from its
 * file, otherwise only known by name.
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
    const renderFonts = { ...input.renderFonts };
    for (const [name, font] of Object.entries(input.renderFonts)) {
        if (font.metrics.pixel) {
            fonts[name] = font.metrics;
        }
    }
    for (const name of setup.pixelJson?.available ?? []) {
        const info = parsePixelVlwFileName(`${name}.vlw.gz`);
        const pixelFont = info ? input.renderFonts[info.font]?.pixelFont : undefined;
        const vlw = pixelFont && info ? pixelVlwRenderFont(pixelFont, info.size) : undefined;
        if (vlw) {
            fonts[vlw.name] = vlw.metrics;
            renderFonts[vlw.name] = vlw;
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
        renderFonts,
        bpp: setup.bpp,
        forceImage: input.forceImage === true,
        sharpTextBelowPx: setup.sharpTextBelowPx,
        previous: setup.previous,
        textEngine: setup.textEngine,
        notes: setup.notes,
        pixelJson: setup.pixelJson,
        turned: setup.turned,
        images: input.images,
        series: input.series,
        historyValues: input.historyValues,
        now: input.now,
        language: setup.language,
    });
}

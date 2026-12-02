import type { ChartPoint } from '../../../packages/render/src/model';
import {
    collectStateIds,
    loadAnyFont,
    renderWithSetup,
    type Layout,
    type Raster,
    type RenderFont,
    type RenderResult,
    type RenderSetup,
    type RgbImageLike,
    type StateSnapshot,
} from '../../../packages/render/src/index';

/** Answer of the adapter command `previewSetup`. */
export interface PreviewSetupAnswer {
    ok: boolean;
    error?: string;
    setup?: RenderSetup;
    fontSources?: Record<string, string>;
    images?: Record<string, { width: number; height: number; rgb: string; alpha?: string }>;
}

/** A value of the preview: test value or live state. */
export interface PreviewValue {
    val: StateSnapshot['val'];
    ts?: number;
    lc?: number;
}

/**
 * Decodes base64 into bytes without Node modules.
 *
 * @param text - base64 text
 * @returns bytes
 */
export function fromBase64(text: string): Uint8Array {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}

/**
 * Cache of render fonts per file name and source (`ap:<key>`, `shipped`, or `pixel:<sizes>` for the sizes of a pixel
 * font), filled through a loader that asks the adapter (`getFont`), so the editor draws with the bytes the adapter
 * uses.
 */
export class FontCache {
    private readonly fonts = new Map<string, Promise<RenderFont | undefined>>();

    /**
     * @param load - loads the font file bytes
     */
    public constructor(private readonly load: (name: string, source: string) => Promise<Uint8Array | undefined>) {}

    /**
     * Loads all fonts named in `sources`.
     *
     * @param sources - font file name to source
     * @returns loaded fonts by name
     */
    public async fontsFor(sources: Record<string, string>): Promise<Record<string, RenderFont>> {
        const result: Record<string, RenderFont> = {};
        for (const [name, source] of Object.entries(sources)) {
            const key = `${source}|${name}`;
            let cached = this.fonts.get(key);
            if (!cached) {
                cached = this.load(name, source).then(data => (data ? loadAnyFont(name, data) : undefined));
                this.fonts.set(key, cached);
            }
            const font = await cached;
            if (font) {
                result[name] = font;
            } else {
                this.fonts.delete(key);
            }
        }
        return result;
    }
}

/** History data of `chart` and `trend` (mode `history`) elements for the preview. */
export interface PreviewHistory {
    series: Record<string, ChartPoint[][]>;
    historyValues: Record<string, number | null>;
    now: number;
}

/**
 * Renders the editor preview with the setup of the adapter: values by state id, parameters as `param.<key>`,
 * history data of charts and trends.
 *
 * @param layout - layout
 * @param answer - answer of `previewSetup`
 * @param fonts - loaded fonts
 * @param values - test or live values
 * @param forceImage - force the image way
 * @param history - history data (series, old trend values, end of the time range)
 * @returns compile result and raster
 */
export function renderEditorPreview(
    layout: Layout,
    answer: PreviewSetupAnswer,
    fonts: Record<string, RenderFont>,
    values: Record<string, PreviewValue | undefined>,
    forceImage = false,
    history?: PreviewHistory,
): RenderResult {
    if (!answer.setup) {
        throw new Error(answer.error ?? 'no preview setup');
    }
    const params: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
        if (key.startsWith('param.') && value) {
            params[key.slice(6)] = value.val;
        }
    }
    const states: Record<string, StateSnapshot | undefined> = {};
    for (const id of collectStateIds(layout)) {
        const value = values[id];
        states[id] = value ? { val: value.val, ts: value.ts ?? 0, lc: value.lc ?? 0 } : undefined;
    }
    const images: Record<string, RgbImageLike> = {};
    for (const [key, image] of Object.entries(answer.images ?? {})) {
        images[key] = {
            width: image.width,
            height: image.height,
            rgb: fromBase64(image.rgb),
            ...(image.alpha ? { alpha: fromBase64(image.alpha) } : {}),
        };
    }
    return renderWithSetup(layout, answer.setup, {
        renderFonts: fonts,
        params,
        states,
        forceImage,
        images,
        series: history?.series,
        historyValues: history?.historyValues,
        now: history?.now,
    });
}

/**
 * Converts a raster into RGBA pixels for a canvas `ImageData`.
 *
 * @param raster - raster
 * @returns RGBA bytes
 */
export function rasterToRgba(raster: Raster): Uint8ClampedArray<ArrayBuffer> {
    const out = new Uint8ClampedArray(raster.width * raster.height * 4);
    for (let i = 0; i < raster.indices.length; i++) {
        const color = raster.colors[raster.indices[i]];
        out[i * 4] = color[0];
        out[i * 4 + 1] = color[1];
        out[i * 4 + 2] = color[2];
        out[i * 4 + 3] = 255;
    }
    return out;
}

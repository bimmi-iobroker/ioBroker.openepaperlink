import {
    isVlwFontName,
    ParamError,
    type Layout,
    type RenderSetup,
    type RgbImageLike,
} from '../../../packages/render/src/index';
import type { PreviewResult } from '../content/content-service';
import { packageRoot } from '../content/render-input';
import { SYMBOL_FONTS } from '../../../packages/render/src/symbol-fonts';
import type { SymbolCatalog } from '../content/template';
import { mdiCodes, readCatalogFile, weatherCodes, type SymbolGroup } from '../library/symbol-catalog';
import type { MergedTag, TagRegistry } from '../tags/tag-registry';
import { checkLayout } from './layout-api';
import { errors } from '../report/reporter';

type Answer = { ok: boolean; error?: string; code?: string } & Record<string, unknown>;

/** What the symbol choice of the editor needs besides the code points: groups of the MDI names and search terms. */
export interface SymbolSearchData {
    groups: SymbolGroup[];
    terms: { mdi: Record<string, string>; weather: Record<string, string> };
}

let symbolData: { catalog: SymbolCatalog; search: SymbolSearchData } | undefined;

function readSymbolData(): { catalog: SymbolCatalog; search: SymbolSearchData } {
    const root = packageRoot();
    const catalog: SymbolCatalog = Object.fromEntries(SYMBOL_FONTS.map(font => [font, {}]));
    const search: SymbolSearchData = { groups: [], terms: { mdi: {}, weather: {} } };
    try {
        const file = readCatalogFile(root);
        Object.assign(catalog, mdiCodes(file));
        search.groups = file.groups;
        search.terms = { mdi: file.terms, weather: file.weatherTerms };
    } catch (error) {
        errors.report('package', error, 'all');
    }
    try {
        Object.assign(catalog, weatherCodes(root));
    } catch (error) {
        errors.report('package', error, 'all');
    }
    return { catalog, search };
}

/**
 * Symbol name lists of the shipped symbol fonts (code point by font file and name), read once; a list that cannot be
 * read is empty.
 */
export function loadSymbolCatalog(): Promise<SymbolCatalog> {
    symbolData ??= readSymbolData();
    return Promise.resolve(symbolData.catalog);
}

/** Groups and search terms of the symbols, read once with the catalogue. */
export function loadSymbolSearch(): SymbolSearchData {
    symbolData ??= readSymbolData();
    return symbolData.search;
}

/** Adapter functions the editor commands use. */
export interface EditorHost {
    readonly registry: TagRegistry;
    writeTarget(merged: MergedTag): string | undefined;
    contentTarget?(merged: MergedTag): string | undefined;
    readonly content: {
        preview(input: {
            layout: Layout;
            mac?: string;
            size?: { w: number; h: number };
            values?: Record<string, ioBroker.StateValue>;
            forceImage?: boolean;
        }): Promise<PreviewResult>;
        fontFile(name: string, apKey?: string): Promise<{ data: Uint8Array; source: string } | undefined>;
        pixelFontData(name: string, sizes?: number[]): Promise<Uint8Array | undefined>;
        vlwFile(name: string, apKey: string | undefined): Promise<Uint8Array | undefined>;
        previewSetup(input: { layout: Layout; mac?: string; size?: { w: number; h: number } }): Promise<{
            setup: RenderSetup;
            fontSources: Record<string, string>;
            images: Record<string, RgbImageLike>;
        }>;
    };
}

/**
 * `sendTo` commands of the layout editor that need the renderer of the adapter: preview with the send path, font
 * files exactly as the renderer uses them, and the symbol name lists.
 */
export class EditorApi {
    /**
     * @param host - the adapter
     */
    public constructor(private readonly host: EditorHost) {}

    /**
     * Answers an editor command, or returns undefined when the command is not an editor command.
     *
     * @param command - command name
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        switch (command) {
            case 'renderPreview':
                return this.renderPreview(message);
            case 'getFont':
                return this.getFont(message);
            case 'previewSetup':
                return this.previewSetup(message);
            case 'getSymbols':
                return { ok: true, symbols: await loadSymbolCatalog(), ...loadSymbolSearch() };
            default:
                return undefined;
        }
    }

    private async renderPreview(message: Record<string, unknown>): Promise<Answer> {
        const problems = checkLayout({ id: 'preview', ...(message.layout as object), schema: 1 }, true);
        if (problems.length > 0) {
            return { ok: false, code: 'invalid', error: problems.join('; ') };
        }
        const mac = typeof message.mac === 'string' ? message.mac : undefined;
        const size = message.size as { w?: unknown; h?: unknown } | undefined;
        try {
            const result = await this.host.content.preview({
                layout: message.layout as Layout,
                mac,
                size:
                    size && typeof size.w === 'number' && typeof size.h === 'number'
                        ? { w: size.w, h: size.h }
                        : undefined,
                values: (message.values ?? {}) as Record<string, ioBroker.StateValue>,
                forceImage: message.forceImage === true,
            });
            const raster = result.raster;
            return {
                ok: true,
                width: result.width,
                height: result.height,
                palette: result.palette,
                bpp: result.bpp,
                fonts: result.fonts,
                missingFonts: result.missingFonts,
                path: result.path,
                pathReason: result.result.pathReason,
                level: result.result.level,
                reasons: result.result.reasons,
                reports: result.result.reports,
                bytes: result.result.bytes,
                elements: result.result.elements,
                renderEstimate: result.result.renderEstimate,
                jpegBytes: result.jpegBytes,
                json: result.result.json,
                colors: raster?.colors,
                indices: raster ? Buffer.from(raster.indices).toString('base64') : undefined,
            };
        } catch (error) {
            if (error instanceof ParamError) {
                return {
                    ok: false,
                    code: 'params',
                    error: `parameters not usable: ${error.message}`,
                    problems: error.problems,
                };
            }
            return { ok: false, error: (error as Error).message };
        }
    }

    private async previewSetup(message: Record<string, unknown>): Promise<Answer> {
        const problems = checkLayout({ id: 'preview', ...(message.layout as object), schema: 1 }, true);
        if (problems.length > 0) {
            return { ok: false, code: 'invalid', error: problems.join('; ') };
        }
        const size = message.size as { w?: unknown; h?: unknown } | undefined;
        try {
            const result = await this.host.content.previewSetup({
                layout: message.layout as Layout,
                mac: typeof message.mac === 'string' ? message.mac : undefined,
                size:
                    size && typeof size.w === 'number' && typeof size.h === 'number'
                        ? { w: size.w, h: size.h }
                        : undefined,
            });
            const images: Record<string, { width: number; height: number; rgb: string; alpha?: string }> = {};
            for (const [key, image] of Object.entries(result.images)) {
                images[key] = {
                    width: image.width,
                    height: image.height,
                    rgb: Buffer.from(image.rgb).toString('base64'),
                    ...(image.alpha ? { alpha: Buffer.from(image.alpha).toString('base64') } : {}),
                };
            }
            return { ok: true, setup: result.setup, fontSources: result.fontSources, images };
        } catch (error) {
            errors.report('command', error);
            return { ok: false, error: (error as Error).message };
        }
    }

    private async getFont(message: Record<string, unknown>): Promise<Answer> {
        const name = typeof message.name === 'string' ? message.name : '';
        if (/^[A-Za-z0-9]+Pixel-[A-Za-z0-9]+$/.test(name)) {
            const sizes = Array.isArray(message.sizes)
                ? message.sizes.filter((size): size is number => typeof size === 'number' && Number.isInteger(size))
                : undefined;
            const data = await this.host.content.pixelFontData(name, sizes);
            if (!data) {
                return { ok: false, code: 'notFound', error: `font ${name} not available` };
            }
            return { ok: true, name, source: 'pixel', data: Buffer.from(data).toString('base64') };
        }
        const vlw = isVlwFontName(name) || !name.includes('.');
        if (!/^[A-Za-z0-9._-]{1,40}$/.test(name) || (!vlw && !name.endsWith('.ttf'))) {
            return { ok: false, code: 'invalid', error: 'invalid font name' };
        }
        let apKey = typeof message.ap === 'string' ? message.ap : undefined;
        if (!apKey && typeof message.mac === 'string') {
            const merged = this.host.registry.get(message.mac.toUpperCase());
            apKey = merged ? (this.host.contentTarget?.(merged) ?? this.host.writeTarget(merged)) : undefined;
        }
        if (vlw) {
            const data = await this.host.content.vlwFile(name, apKey);
            if (!data) {
                return { ok: false, code: 'notFound', error: `font ${name} not available` };
            }
            return { ok: true, name, source: `ap:${apKey}`, data: Buffer.from(data).toString('base64') };
        }
        const file = await this.host.content.fontFile(name, apKey);
        if (!file) {
            return { ok: false, code: 'notFound', error: `font ${name} not available` };
        }
        return { ok: true, name, source: file.source, data: Buffer.from(file.data).toString('base64') };
    }
}

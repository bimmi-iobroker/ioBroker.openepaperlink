import { gunzipSync } from 'node:zlib';
import {
    loadFont,
    parseVlw,
    renderFirmwareElements,
    vlwRenderFont,
    type FirmwareElement,
    type RenderFont,
    type Rgb,
} from '../../packages/render/src/index';
import type { TagType } from '../../src/lib/ap/types';

/** Files of a mock AP by path, e.g. `/fonts/Barlow-Regular.ttf`. */
export type MockFiles = Map<string, Buffer>;

/** What the mock renderer did with the fonts of a JSON template, for checks in tests. */
export interface MockJsonLog {
    /** Font names the firmware could not load: their texts appear in the 6x8 system font on a real AP. */
    unloaded: string[];
    /** Unpacked bytes of all fonts held at once while drawing. */
    fontBytes: number;
}

function fontOf(name: string, files: MockFiles): { font: RenderFont; bytes: number } | undefined {
    if (name.toLowerCase().endsWith('.ttf')) {
        const data = files.get(`/fonts/${name}`);
        return data && data.length > 0 ? { font: loadFont(name, new Uint8Array(data)), bytes: data.length } : undefined;
    }
    const base = name.toLowerCase().endsWith('.vlw') ? name.slice(0, -4) : name;
    const plain = files.get(`/fonts/${base}.vlw`);
    const packed = files.get(`/fonts/${base}.vlw.gz`);
    try {
        const data = plain ?? (packed ? gunzipSync(packed) : undefined);
        if (!data || data.length === 0) {
            return undefined;
        }
        return { font: vlwRenderFont(`${base}.vlw`, parseVlw(new Uint8Array(data))), bytes: data.length };
    } catch {
        return undefined;
    }
}

/**
 * JSON drawing of the mock AP like firmware 3.01: fonts from the AP's own `/fonts` (a name without `.ttf` is a VLW
 * font, `<name>.vlw` before `<name>.vlw.gz`), texts with the renderer of the adapter for the `tinyttf` engine. A text
 * whose font cannot be loaded is left out here and reported in `log.unloaded` (the real AP draws it in its 6x8 system
 * font).
 *
 * @param json - JSON template as uploaded
 * @param type - tag type (size, palette)
 * @param files - files of the drawing mock AP
 * @param log - filled with what happened to the fonts
 */
export function renderMockJson(
    json: string,
    type: TagType | undefined,
    files: MockFiles,
    log?: MockJsonLog,
): Uint8Array | undefined {
    if (!type?.width || !type.height) {
        return undefined;
    }
    let elements: FirmwareElement[];
    try {
        elements = JSON.parse(json) as FirmwareElement[];
    } catch {
        return undefined;
    }
    const renderFonts: Record<string, RenderFont> = {};
    const unloaded = new Set<string>();
    let fontBytes = 0;
    for (const element of elements) {
        if (!Array.isArray(element.text)) {
            continue;
        }
        const name = String(element.text[3] ?? '');
        if (renderFonts[name] || unloaded.has(name)) {
            continue;
        }
        const loaded = fontOf(name, files);
        if (loaded) {
            renderFonts[name] = loaded.font;
            fontBytes += loaded.bytes;
        } else {
            unloaded.add(name);
        }
    }
    if (log) {
        log.unloaded = [...unloaded].sort();
        log.fontBytes = fontBytes;
    }
    const palette: Record<string, Rgb> =
        type.colortable && Object.keys(type.colortable).length > 0
            ? type.colortable
            : { white: [255, 255, 255], black: [0, 0, 0] };
    return renderFirmwareElements(elements, {
        width: type.width,
        height: type.height,
        palette,
        renderFonts,
        bpp: Number(type.bpp ?? 0) || undefined,
        textEngine: 'tinyttf',
    }).indices;
}

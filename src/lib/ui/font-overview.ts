import {
    parsePixelVlwFileName,
    pixelFallbackName,
    pixelFontSizes,
    type Layout,
    type LayoutElement,
} from '../../../packages/render/src/index';
import type {
    ApFontFile,
    ApFontsView,
    BundledFontView,
    FontOverviewAp,
    FontOverviewRow,
    LayoutRef,
    PixelFileView,
} from './ui-types';

const VLW_ENDING = /\.vlw(\.gz)?$/i;

/**
 * Name of a font without folder and `.vlw`/`.vlw.gz`: the AP uses both files the same way, layouts name either form.
 *
 * @param name - font of a layout or file on an AP
 */
export function fontKey(name: string): string {
    return name.slice(name.lastIndexOf('/') + 1).replace(VLW_ENDING, '');
}

function layoutFonts(elements: LayoutElement[], found: Set<string>): void {
    for (const element of elements) {
        if (element.type === 'group') {
            layoutFonts(element.elements ?? [], found);
        } else if (element.type === 'text' || element.type === 'value' || element.type === 'symbol') {
            found.add(element.font);
        } else if (element.type === 'chart' && element.labels) {
            found.add(element.labels.font);
        }
    }
}

/**
 * Stored layouts by the fonts they use, also inside groups and as chart labels. A pixel font counts for its TrueType
 * substitute as well, which is used below the smallest pixel size.
 *
 * @param layouts - stored layouts
 * @returns layouts by `fontKey`
 */
export function layoutsByFont(layouts: Layout[]): Map<string, LayoutRef[]> {
    const result = new Map<string, LayoutRef[]>();
    for (const layout of layouts) {
        const elements = layout.elements ?? [];
        const fonts = new Set<string>();
        layoutFonts(elements, fonts);
        for (const pixel of Object.keys(pixelFontSizes(elements))) {
            fonts.add(pixelFallbackName(pixel));
        }
        const id = String(layout.id ?? '');
        const ref: LayoutRef = { id, name: layout.name || id };
        for (const key of new Set([...fonts].filter(font => typeof font === 'string').map(fontKey))) {
            result.set(key, [...(result.get(key) ?? []), ref]);
        }
    }
    return result;
}

function sizeDiffers(file: ApFontFile, reference: number | null | undefined): boolean {
    return typeof file.size === 'number' && typeof reference === 'number' && file.size !== reference;
}

function overviewRow(
    base: Omit<FontOverviewRow, 'aps' | 'differs'>,
    aps: ApFontsView[],
    options: { files: (ap: ApFontsView) => ApFontFile[]; differs: (file: ApFontFile) => boolean },
): FontOverviewRow {
    const cells = aps.map((ap): FontOverviewAp => {
        const files = options.files(ap);
        if (!ap.known) {
            return { apKey: ap.apKey, state: 'unknown', files: [] };
        }
        if (files.length === 0) {
            return { apKey: ap.apKey, state: 'missing', files };
        }
        if (base.outdated) {
            return { apKey: ap.apKey, state: 'outdated', files };
        }
        return { apKey: ap.apKey, state: files.some(options.differs) ? 'different' : 'ok', files };
    });
    return {
        ...base,
        aps: cells,
        differs: !base.outdated && cells.some(cell => cell.state === 'missing' || cell.state === 'different'),
    };
}

/**
 * All fonts of the APs side by side: the fonts shipped with the adapter, the pixel font files it builds and the other
 * files on the APs, with the layouts that use them. Compared by name and size only; an upload checks the MD5.
 *
 * @param aps - fonts per AP
 * @param bundled - fonts shipped with the adapter
 * @param pixelFiles - pixel font files needed by layouts or present on an AP
 * @param layouts - stored layouts
 */
export function fontOverview(
    aps: ApFontsView[],
    bundled: BundledFontView[],
    pixelFiles: PixelFileView[],
    layouts: Layout[],
): FontOverviewRow[] {
    const users = layoutsByFont(layouts);
    const refs = new Map(layouts.map(layout => [String(layout.id ?? ''), layout.name || String(layout.id ?? '')]));
    const rows: FontOverviewRow[] = [];
    for (const font of bundled) {
        rows.push(
            overviewRow(
                {
                    name: font.name,
                    kind: 'bundled',
                    bytes: font.bytes,
                    outdated: false,
                    uploadable: true,
                    usedBy: users.get(font.name) ?? [],
                },
                aps,
                {
                    files: ap => ap.fonts.filter(file => file.name === font.name),
                    differs: file => sizeDiffers(file, font.bytes),
                },
            ),
        );
    }
    for (const pixel of pixelFiles) {
        rows.push(
            overviewRow(
                {
                    name: pixel.name,
                    kind: 'generated',
                    bytes: pixel.bytes,
                    outdated: pixel.outdated,
                    uploadable: !pixel.outdated && pixel.bytes !== null,
                    usedBy: pixel.neededBy.map(id => ({ id, name: refs.get(id) ?? id })),
                },
                aps,
                { files: ap => ap.fonts.filter(file => file.name === pixel.name), differs: () => false },
            ),
        );
    }
    const shipped = new Set(bundled.map(font => font.name));
    const isForeign = (file: ApFontFile): boolean => !shipped.has(file.name) && !parsePixelVlwFileName(file.name);
    const foreign = [...new Set(aps.flatMap(ap => ap.fonts.filter(isForeign).map(file => fontKey(file.name))))].sort();
    for (const name of foreign) {
        const filesOf = (ap: ApFontsView): ApFontFile[] =>
            ap.fonts.filter(file => isForeign(file) && fontKey(file.name) === name);
        const reference = new Map<string, number | null>();
        for (const file of aps.flatMap(filesOf)) {
            if (!reference.has(file.name)) {
                reference.set(file.name, file.size);
            }
        }
        rows.push(
            overviewRow(
                {
                    name,
                    kind: 'foreign',
                    bytes: aps.flatMap(filesOf)[0]?.size ?? null,
                    outdated: false,
                    uploadable: false,
                    usedBy: users.get(name) ?? [],
                },
                aps,
                { files: filesOf, differs: file => sizeDiffers(file, reference.get(file.name)) },
            ),
        );
    }
    return rows;
}

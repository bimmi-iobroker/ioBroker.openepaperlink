import { QR_MIN_SCALE, QR_QUIET, type QrReport } from '../../../packages/render/src/qr';
import { rotateClockwise, type DecodedImage } from '../preview/raw-decoder';

/** Place of a Wi-Fi code in an image as it was sent, without its content. */
export interface QrArea {
    /** Size of the image. */
    w: number;
    h: number;
    /** Corner of the code with its margin. */
    x: number;
    y: number;
    /** Modules per side without margin. */
    size: number;
    /** Pixels per module. */
    scale: number;
}

/** Part of an image to cover. */
export interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** What is known about the Wi-Fi codes a tag ever got. */
export interface KnownAreas {
    areas: QrArea[];
    /** Places may be missing: a part of a code is enough to cover the image. */
    search?: true;
}

/** Storage of the areas per tag. */
export interface AreaFiles {
    read(mac: string): Promise<string | undefined>;
    write(mac: string, text: string): Promise<void>;
}

const FINDER = 7;
const FINDER_ROWS = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
/** Share of equal modules from which on a corner counts as the finder pattern of a code. */
const FINDER_SHARE = 0.75;
/** Same for the search in the whole image, where every pixel is a candidate. */
const SEARCH_SHARE = 0.95;
const FINDERS_PER_CODE = 3;
const DARK_BELOW = 128;
const LETTER_GAP = 1;
const LETTERS = [
    '01110011110',
    '10001010001',
    '10001010001',
    '10001011110',
    '10101010100',
    '10010010010',
    '01101010001',
];

function areaSide(area: QrArea): number {
    return (area.size + 2 * QR_QUIET) * area.scale;
}

function turnArea(area: QrArea): QrArea {
    return { ...area, w: area.h, h: area.w, x: area.h - area.y - areaSide(area), y: area.x };
}

/**
 * Areas of the drawn Wi-Fi codes in the image as it is sent.
 *
 * @param codes - codes of the compile result
 * @param width - width of the layout
 * @param height - height of the layout
 * @param turned - the image is sent turned clockwise by 90 degrees (tag mounted turned)
 */
export function wifiAreas(
    codes: readonly QrReport[] | undefined,
    width: number,
    height: number,
    turned: boolean,
): QrArea[] {
    return (codes ?? []).flatMap(({ kind, x, y, size, scale }) => {
        if (kind !== 'wifi' || x === undefined || y === undefined || !size || !scale) {
            return [];
        }
        const area = { w: width, h: height, x, y, size, scale };
        return [turned ? turnArea(area) : area];
    });
}

/**
 * Parts of the image the areas take, whatever they show.
 *
 * @param areas - areas of the image
 */
export function areaBoxes(areas: readonly QrArea[]): Box[] {
    return areas.map(area => ({ x: area.x, y: area.y, w: areaSide(area), h: areaSide(area) }));
}

function isDark(image: DecodedImage, x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) {
        return false;
    }
    const i = (y * image.width + x) * 3;
    return 0.299 * image.rgb[i] + 0.587 * image.rgb[i + 1] + 0.114 * image.rgb[i + 2] < DARK_BELOW;
}

function finderShare(image: DecodedImage, x: number, y: number, scale: number): number {
    let equal = 0;
    const middle = Math.floor(scale / 2);
    for (let row = 0; row < FINDER; row++) {
        for (let col = 0; col < FINDER; col++) {
            const dark = isDark(image, x + col * scale + middle, y + row * scale + middle);
            equal += dark === (FINDER_ROWS[row][col] === '1') ? 1 : 0;
        }
    }
    const share = equal / (FINDER * FINDER);
    return Math.max(share, 1 - share);
}

/**
 * Known areas that show a code in the image, whatever way it is turned and also with swapped colours. The finder
 * patterns decide, which every QR code has in three corners; one of them is enough.
 *
 * @param image - image of the tag
 * @param areas - places codes were sent to
 */
export function codesAt(image: DecodedImage, areas: readonly QrArea[]): Box[] {
    const boxes: Box[] = [];
    for (const known of areas) {
        let area = known;
        for (let turn = 0; turn < 4; turn++, area = turnArea(area)) {
            if (area.w !== image.width || area.h !== image.height) {
                continue;
            }
            const start = QR_QUIET * area.scale;
            const far = start + (area.size - FINDER) * area.scale;
            const corners = [start, far].flatMap(dx => [start, far].map(dy => [area.x + dx, area.y + dy]));
            if (corners.some(([x, y]) => finderShare(image, x, y, area.scale) >= FINDER_SHARE)) {
                boxes.push(...areaBoxes([area]));
            }
        }
    }
    return boxes;
}

function finderStarts(image: DecodedImage, y: number): { x: number; scale: number }[] {
    const starts = [0];
    for (let x = 1; x < image.width; x++) {
        if (isDark(image, x, y) !== isDark(image, x - 1, y)) {
            starts.push(x);
        }
    }
    starts.push(image.width);
    const result: { x: number; scale: number }[] = [];
    for (let i = 0; i + 5 < starts.length; i++) {
        const scale = starts[i + 2] - starts[i + 1];
        const fits = [1, 1, 3, 1, 1].every((count, k) => {
            const length = starts[i + k + 1] - starts[i + k];
            return k === 0 || k === 4 ? length >= scale : length === count * scale;
        });
        if (fits) {
            result.push({ x: starts[i + 1] - scale, scale });
        }
    }
    return result;
}

/**
 * Looks for QR codes in the whole image. Three finder patterns of the same size give the place of a code.
 *
 * @param image - image of the tag
 * @param partial - with fewer finder patterns the whole image counts as a code, for tags whose areas are lost
 */
export function findCodes(image: DecodedImage, partial = false): Box[] {
    const found = new Map<number, { x: number; y: number }[]>();
    for (let y = 0; y < image.height; y++) {
        for (const { x, scale } of finderStarts(image, y)) {
            const top = y - 2 * scale;
            if (scale >= QR_MIN_SCALE && finderShare(image, x, top, scale) >= SEARCH_SHARE) {
                const list = found.get(scale) ?? [];
                if (!list.some(other => Math.abs(other.x - x) < scale && Math.abs(other.y - top) < scale)) {
                    list.push({ x, y: top });
                }
                found.set(scale, list);
            }
        }
    }
    return [...found].flatMap(([scale, list]) => {
        if (list.length < FINDERS_PER_CODE) {
            return partial ? [{ x: 0, y: 0, w: image.width, h: image.height }] : [];
        }
        const margin = QR_QUIET * scale;
        const left = Math.max(0, Math.min(...list.map(item => item.x)) - margin);
        const top = Math.max(0, Math.min(...list.map(item => item.y)) - margin);
        const right = Math.min(image.width, Math.max(...list.map(item => item.x)) + FINDER * scale + margin);
        const bottom = Math.min(image.height, Math.max(...list.map(item => item.y)) + FINDER * scale + margin);
        return [{ x: left, y: top, w: right - left, h: bottom - top }];
    });
}

function stamp(width: number, height: number): DecodedImage {
    const rgb = new Uint8Array(width * height * 3).fill(255);
    const dark = (x: number, y: number): void => {
        rgb.fill(0, (y * width + x) * 3, (y * width + x + 1) * 3);
    };
    const letterWidth = LETTERS[0].length;
    const zoom = Math.floor(Math.min(width, height) / (letterWidth + 2 * (LETTER_GAP + 1)));
    const left = Math.floor((width - letterWidth * zoom) / 2);
    const top = Math.floor((height - LETTERS.length * zoom) / 2);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
            const letter = zoom > 0 && LETTERS[Math.floor((y - top) / zoom)]?.[Math.floor((x - left) / zoom)] === '1';
            if (edge || letter) {
                dark(x, y);
            }
        }
    }
    return { width, height, rgb };
}

/**
 * Copy of an image with a white field and the letters "QR" over every box.
 *
 * @param image - image, not changed
 * @param boxes - parts to cover
 * @param turned - the image is turned clockwise by 90 degrees, the letters then too
 */
export function coverBoxes(image: DecodedImage, boxes: readonly Box[], turned: boolean): DecodedImage {
    const result = { ...image, rgb: Uint8Array.from(image.rgb) };
    for (const box of boxes) {
        const field = turned ? rotateClockwise(stamp(box.h, box.w), 1) : stamp(box.w, box.h);
        for (let y = 0; y < box.h; y++) {
            const row = field.rgb.subarray(y * box.w * 3, (y + 1) * box.w * 3);
            result.rgb.set(row, ((box.y + y) * image.width + box.x) * 3);
        }
    }
    return result;
}

function isArea(value: unknown): value is QrArea {
    const area = value as Partial<Record<keyof QrArea, unknown>> | null;
    return (
        typeof area === 'object' &&
        area !== null &&
        [area.w, area.h, area.x, area.y, area.size, area.scale].every(Number.isInteger)
    );
}

const sameArea = (a: QrArea, b: QrArea): boolean =>
    a.w === b.w && a.h === b.h && a.x === b.x && a.y === b.y && a.size === b.size && a.scale === b.scale;

/** Remembers per tag where Wi-Fi codes were sent to. A place is never forgotten, an AP may keep an old image for long. */
export class QrMemory {
    private readonly known = new Map<string, KnownAreas>();

    /**
     * @param files - storage per tag
     */
    public constructor(private readonly files: AreaFiles) {}

    /**
     * Known areas of a tag, `undefined` when there is no file.
     *
     * @param mac - tag MAC
     */
    public async load(mac: string): Promise<KnownAreas | undefined> {
        const known = this.known.get(mac);
        if (known) {
            return known;
        }
        let result: KnownAreas;
        try {
            const text = await this.files.read(mac);
            if (text === undefined) {
                return undefined;
            }
            const stored = JSON.parse(text) as { areas?: unknown; search?: unknown };
            const areas = Array.isArray(stored.areas) ? stored.areas : [null];
            result = areas.every(isArea)
                ? { areas, ...(stored.search === true ? { search: true } : {}) }
                : { areas: areas.filter(isArea), search: true };
        } catch {
            return { areas: [], search: true };
        }
        this.known.set(mac, result);
        return result;
    }

    /**
     * Stores the areas of an image before it goes to an AP.
     *
     * @param mac - tag MAC
     * @param areas - areas of the image
     * @throws {Error} when the areas could not be stored; the image must not be sent then
     */
    public async remember(mac: string, areas: readonly QrArea[]): Promise<void> {
        const before = (await this.load(mac)) ?? { areas: [], search: true as const };
        const added = areas.filter(area => !before.areas.some(other => sameArea(area, other)));
        if (added.length === 0 && this.known.has(mac)) {
            return;
        }
        const next: KnownAreas = { ...before, areas: [...before.areas, ...added] };
        await this.files.write(mac, JSON.stringify(next));
        this.known.set(mac, next);
    }
}

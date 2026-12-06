import { encodePng } from '../../../packages/render/src/node/png';
import type { RgbImageLike } from '../../../packages/render/src/raster';
import { decodeImage } from '../content/render-input';

/** File access of the store (the adapter). */
export interface ImageStoreHost {
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer }>;
    writeFileAsync(adapter: string, path: string, data: Buffer | string): Promise<void>;
    delFileAsync(adapter: string, path: string): Promise<void>;
}

/** One stored picture. */
export interface CacheEntry {
    ts: number;
    provider: string;
    model: string;
    w: number;
    h: number;
    costUsd?: number;
    bytes: number;
    /** Order of storing, see {@link AiImageStore.isNewerThanShown}; missing in stores of 0.3.0. */
    seq?: number;
}

interface Index {
    entries: Record<string, CacheEntry>;
    /** Key of the picture shown per slot (`<element file>#<palette>`). */
    last: Record<string, string>;
    /** Key of the picture in the element file per path. */
    files: Record<string, string>;
    /** Keys refused by the provider, with the end of the block. */
    rejected: Record<string, number>;
    /** Order of the last change of the key per slot; missing in stores of 0.3.0. */
    shownSeq: Record<string, number>;
    /** Last number given to an entry or a slot. */
    seq: number;
}

function emptyIndex(): Index {
    return { entries: {}, last: {}, files: {}, rejected: {}, shownSeq: {}, seq: 0 };
}

function record<T>(value: unknown): Record<string, T> {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Most bytes kept in the cache. */
export const AI_CACHE_MAX_BYTES = 20 * 1024 * 1024;

const CACHE_DIR = 'ai/cache';
const INDEX_FILE = `${CACHE_DIR}/index.json`;
const KEY = /^[0-9a-f]{16}$/;

/**
 * Cuts the middle of a picture to the side ratio of `width` x `height` and scales it with a box filter (area mean)
 * to exactly that size, so that drawing takes every pixel once.
 *
 * @param image - picture of the provider
 * @param width - element width
 * @param height - element height
 */
export function fitImage(image: RgbImageLike, width: number, height: number): RgbImageLike {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    let cropW = image.width;
    let cropH = Math.round((image.width * h) / w);
    if (cropH > image.height) {
        cropH = image.height;
        cropW = Math.round((image.height * w) / h);
    }
    const left = (image.width - cropW) / 2;
    const top = (image.height - cropH) / 2;
    const rgb = new Uint8Array(w * h * 3);
    const sum = new Float64Array(3);
    for (let y = 0; y < h; y++) {
        const y0 = top + (y * cropH) / h;
        const y1 = top + ((y + 1) * cropH) / h;
        for (let x = 0; x < w; x++) {
            const x0 = left + (x * cropW) / w;
            const x1 = left + ((x + 1) * cropW) / w;
            sum.fill(0);
            let area = 0;
            for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
                const fy = Math.min(y1, sy + 1) - Math.max(y0, sy);
                for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
                    const weight = fy * (Math.min(x1, sx + 1) - Math.max(x0, sx));
                    const p = (Math.min(image.height - 1, sy) * image.width + Math.min(image.width - 1, sx)) * 3;
                    sum[0] += image.rgb[p] * weight;
                    sum[1] += image.rgb[p + 1] * weight;
                    sum[2] += image.rgb[p + 2] * weight;
                    area += weight;
                }
            }
            const o = (y * w + x) * 3;
            for (let c = 0; c < 3; c++) {
                rgb[o + c] = Math.round(sum[c] / Math.max(area, 1e-9));
            }
        }
    }
    return { width: w, height: h, rgb };
}

/**
 * Pictures of the AI picture element below the instance: the cache (`ai/cache/<key>.png` plus `index.json` without
 * prompts), the picture shown per element and palette, and the element file `ai/<layout>-<element>.png` that the
 * preview and older adapter versions read.
 */
export class AiImageStore {
    private index: Index = emptyIndex();
    private writing: Promise<void> = Promise.resolve();

    /**
     * @param host - file access
     * @param adapter - instance folder, e.g. `openepaperlink.0`
     * @param maxBytes - most bytes kept in the cache
     */
    public constructor(
        private readonly host: ImageStoreHost,
        private readonly adapter: string,
        private readonly maxBytes = AI_CACHE_MAX_BYTES,
    ) {}

    /** Reads the index; a missing or broken index starts empty. */
    public async load(): Promise<void> {
        try {
            const file = await this.host.readFileAsync(this.adapter, INDEX_FILE);
            const data = JSON.parse(file.file.toString()) as Partial<Index>;
            const entries = Object.fromEntries(
                Object.entries(record<unknown>(data.entries)).filter(
                    (pair): pair is [string, CacheEntry] => record<unknown>(pair[1]) === pair[1],
                ),
            );
            const savedByThisVersion = isCount(data.seq);
            for (const entry of Object.values(entries)) {
                if (!savedByThisVersion || !isCount(entry.seq)) {
                    delete entry.seq;
                }
            }
            const shownSeq = Object.fromEntries(
                Object.entries(savedByThisVersion ? record<unknown>(data.shownSeq) : {}).filter(
                    (pair): pair is [string, number] => isCount(pair[1]),
                ),
            );
            const numbers = [
                ...Object.values(entries).map(entry => entry.seq),
                ...Object.values(shownSeq),
                data.seq,
            ].filter(isCount);
            this.index = {
                entries,
                last: record<string>(data.last),
                files: record<string>(data.files),
                rejected: record<number>(data.rejected),
                shownSeq,
                seq: Math.max(0, ...numbers),
            };
        } catch {
            this.index = emptyIndex();
        }
    }

    /**
     * True when the cache has a picture for the key.
     *
     * @param key - cache key
     */
    public has(key: string): boolean {
        return this.index.entries[key] !== undefined;
    }

    /**
     * Key of the picture shown in a slot.
     *
     * @param slot - `<element file>#<palette>`
     */
    public lastKey(slot: string): string | undefined {
        return this.index.last[slot];
    }

    /**
     * True when the picture of the key was stored after the slot got the picture it shows now (or the slot shows
     * none). Stores last saved by 0.3.0 have no order: their pictures never count as newer.
     *
     * @param key - cache key
     * @param slot - `<element file>#<palette>[@<MAC>]`
     */
    public isNewerThanShown(key: string, slot: string): boolean {
        const stored = this.index.entries[key]?.seq;
        return typeof stored === 'number' && stored > (this.index.shownSeq[slot] ?? 0);
    }

    /**
     * End of the block of a refused key, 0 when none.
     *
     * @param key - cache key
     */
    public rejectedUntil(key: string): number {
        return this.index.rejected[key] ?? 0;
    }

    /**
     * Notes a key the provider refused.
     *
     * @param key - cache key
     * @param until - end of the block
     */
    public async reject(key: string, until: number): Promise<void> {
        this.index.rejected[key] = until;
        await this.saveIndex();
    }

    /**
     * Reads a cached picture; undefined when it is missing or unreadable.
     *
     * @param key - cache key
     */
    public async get(key: string | undefined): Promise<RgbImageLike | undefined> {
        if (!key || !KEY.test(key) || !this.has(key)) {
            return undefined;
        }
        try {
            const file = await this.host.readFileAsync(this.adapter, `${CACHE_DIR}/${key}.png`);
            return decodeImage(Buffer.isBuffer(file.file) ? file.file : Buffer.from(file.file, 'binary'));
        } catch {
            return undefined;
        }
    }

    /**
     * Reads the element file (picture of an older adapter version or of the last send).
     *
     * @param path - element file path
     */
    public async elementFile(path: string): Promise<RgbImageLike | undefined> {
        try {
            const file = await this.host.readFileAsync(this.adapter, path);
            return decodeImage(Buffer.isBuffer(file.file) ? file.file : Buffer.from(file.file, 'binary'));
        } catch {
            return undefined;
        }
    }

    /**
     * Stores a fitted picture under its key (replacing an older one) and cleans up the cache.
     *
     * @param key - cache key
     * @param image - fitted picture
     * @param meta - provider, model, cost
     * @param meta.provider - provider
     * @param meta.model - model
     * @param meta.costUsd - estimated cost
     * @param now - time stamp
     */
    public async put(
        key: string,
        image: RgbImageLike,
        meta: { provider: string; model: string; costUsd?: number },
        now: number,
    ): Promise<void> {
        const png = encodePng({ width: image.width, height: image.height, rgb: image.rgb });
        await this.host.writeFileAsync(this.adapter, `${CACHE_DIR}/${key}.png`, png);
        this.index.entries[key] = {
            ts: now,
            ...meta,
            w: image.width,
            h: image.height,
            bytes: png.length,
            seq: ++this.index.seq,
        };
        delete this.index.rejected[key];
        await this.cleanUp(now, key);
    }

    /**
     * Sets the picture shown in a slot and, when asked, writes it to the element file if that holds another one.
     *
     * @param slot - `<element file>#<palette>`
     * @param key - cache key
     * @param path - element file path, undefined to leave the file alone
     */
    public async show(slot: string, key: string, path?: string): Promise<void> {
        const changed = this.index.last[slot] !== key;
        this.index.last[slot] = key;
        if (changed) {
            this.index.shownSeq[slot] = ++this.index.seq;
        }
        if (path && this.index.files[path] !== key) {
            try {
                const file = await this.host.readFileAsync(this.adapter, `${CACHE_DIR}/${key}.png`);
                await this.host.writeFileAsync(this.adapter, path, file.file);
                this.index.files[path] = key;
                await this.saveIndex();
                return;
            } catch {
                return;
            }
        }
        if (changed) {
            await this.saveIndex();
        }
    }

    /** Bytes of all cached pictures. */
    public get bytes(): number {
        return Object.values(this.index.entries).reduce((sum, entry) => sum + entry.bytes, 0);
    }

    /**
     * Removes the oldest pictures beyond the byte limit, never one shown in a slot or the one just stored, and old
     * refusals.
     *
     * @param now - time stamp
     * @param keep - key that stays
     */
    public async cleanUp(now = Date.now(), keep?: string): Promise<void> {
        const shown = new Set(Object.values(this.index.last));
        if (keep) {
            shown.add(keep);
        }
        const oldest = Object.entries(this.index.entries)
            .filter(([key]) => !shown.has(key))
            .sort((a, b) => a[1].ts - b[1].ts);
        let total = this.bytes;
        for (const [key, entry] of oldest) {
            if (total <= this.maxBytes) {
                break;
            }
            total -= entry.bytes;
            delete this.index.entries[key];
            await this.host.delFileAsync(this.adapter, `${CACHE_DIR}/${key}.png`).catch(() => undefined);
        }
        for (const [key, until] of Object.entries(this.index.rejected)) {
            if (until <= now) {
                delete this.index.rejected[key];
            }
        }
        await this.saveIndex();
    }

    private saveIndex(): Promise<void> {
        const data = JSON.stringify(this.index);
        this.writing = this.writing
            .catch(() => undefined)
            .then(() => this.host.writeFileAsync(this.adapter, INDEX_FILE, data));
        return this.writing;
    }
}

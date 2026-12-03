import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { buildPixelVlw, parsePixelFont, parsePixelVlwFileName, pixelStrike } from '../../../packages/render/src/index';
import { unpackVlwFile } from '../../../packages/render/src/node/vlw-file';
import type { ApFileCheck } from '../ap/ap-client';
import { readShippedPixelFont } from './render-input';

/** A pixel VLW file as the adapter builds it: packed bytes for the AP and the unpacked content they stand for. */
export interface PixelVlwSource {
    /** File name, e.g. `BarlowPx1-SB-16.vlw.gz`. */
    name: string;
    apPath: string;
    data: Buffer;
    md5: string;
    raw: Uint8Array;
}

/** Result of comparing a pixel VLW file on an AP with the content this adapter builds. */
export type PixelVlwCheck = 'same' | 'missing' | 'differs';

/** AP functions the content check needs. */
export interface PixelVlwReader {
    checkFile(path: string): Promise<ApFileCheck>;
    getFile(path: string): Promise<Buffer>;
}

function md5Of(data: Uint8Array): string {
    return createHash('md5').update(data).digest('hex');
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(b);
}

/**
 * Pixel font VLW files for the JSON way (3.4, 3.8): built from the shipped pixel fonts when first needed and kept for
 * the run (the packed bytes, and so their MD5, stay the same while the adapter runs; another host may pack them
 * differently, so a file on the AP counts as present when its unpacked content is the same). Content checks of files
 * on the APs are kept per AP, name and MD5 until `forget` (restart of the AP, new firmware read).
 */
export class PixelVlwFiles {
    private readonly sources = new Map<string, Promise<PixelVlwSource | undefined>>();
    private readonly checked = new Map<string, boolean>();

    /**
     * @param readPixelFont - reader of a shipped pixel font (uncompressed `OEPF`), replaceable in tests
     */
    public constructor(
        private readonly readPixelFont: (name: string) => Promise<Uint8Array | undefined> = name =>
            readShippedPixelFont(name),
    ) {}

    /**
     * The file this adapter builds for a pixel VLW file name of the current version; undefined for other names.
     *
     * @param name - file name, e.g. `BarlowPx1-SB-16.vlw.gz`
     */
    public source(name: string): Promise<PixelVlwSource | undefined> {
        let cached = this.sources.get(name);
        if (!cached) {
            cached = this.build(name);
            this.sources.set(name, cached);
        }
        return cached;
    }

    /**
     * Compares a pixel VLW file on an AP with the content this adapter builds: `/check_file` first; the same MD5 as the
     * own packed file, or a content compared before for this MD5, answers at once; otherwise the file is read and
     * unpacked once.
     *
     * @param apKey - AP key
     * @param client - AP client
     * @param name - file name, e.g. `BarlowPx1-SB-16.vlw.gz`
     */
    public async check(apKey: string, client: PixelVlwReader, name: string): Promise<PixelVlwCheck> {
        const source = await this.source(name);
        if (!source) {
            return 'differs';
        }
        const found = await client.checkFile(source.apPath);
        if (!(found.filesize > 0)) {
            return 'missing';
        }
        if (found.md5 === source.md5) {
            return 'same';
        }
        const key = `${apKey}|${name}|${found.md5}`;
        let same = this.checked.get(key);
        if (same === undefined) {
            same = await this.sameContent(client, source);
            this.checked.set(key, same);
        }
        return same ? 'same' : 'differs';
    }

    /**
     * Compares a file read from an AP with the content this adapter builds (unpacked).
     *
     * @param source - own file
     * @param data - file read from the AP
     */
    public static sameUnpacked(source: PixelVlwSource, data: Uint8Array): boolean {
        try {
            return sameBytes(unpackVlwFile(data), source.raw);
        } catch {
            return false;
        }
    }

    /**
     * Drops the content checks of an AP (it restarted or its firmware was read again).
     *
     * @param apKey - AP key
     */
    public forget(apKey: string): void {
        for (const key of [...this.checked.keys()]) {
            if (key.startsWith(`${apKey}|`)) {
                this.checked.delete(key);
            }
        }
    }

    private async sameContent(client: PixelVlwReader, source: PixelVlwSource): Promise<boolean> {
        return PixelVlwFiles.sameUnpacked(source, new Uint8Array(await client.getFile(source.apPath)));
    }

    private async build(name: string): Promise<PixelVlwSource | undefined> {
        const info = parsePixelVlwFileName(name);
        if (!info?.current) {
            return undefined;
        }
        const raw = await this.readPixelFont(info.font);
        if (!raw) {
            return undefined;
        }
        const strike = pixelStrike(parsePixelFont(raw), info.size);
        if (!strike || strike.size !== info.size) {
            return undefined;
        }
        const vlw = buildPixelVlw(strike);
        const data = gzipSync(vlw, { level: 9 });
        return { name, apPath: `/fonts/${name}`, data, md5: md5Of(data), raw: vlw };
    }
}

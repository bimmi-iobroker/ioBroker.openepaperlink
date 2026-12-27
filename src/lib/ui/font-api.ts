import {
    PIXEL_VLW_MAX_SIZE,
    parsePixelVlwFileName,
    pixelFontSizes,
    pixelVlwFileName,
    type Layout,
} from '../../../packages/render/src/index';
import type { PixelVlwFiles } from '../content/pixel-vlw-files';
import { packageRoot } from '../content/render-input';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { WriteBlockedError, isAllowedApFilePath, type ApClient, type ApFileCheck } from '../ap/ap-client';
import type { WriteGuard } from '../ap/write-guard';
import { fontOverview } from './font-overview';
import type {
    ApFontFile,
    ApFontsView,
    BundledFontView,
    FontPlanAp,
    FontUploadApResult,
    GetFontsAnswer,
    PixelFileView,
    PlanFontUploadAnswer,
    UiAnswer,
    UploadFontAnswer,
} from './ui-types';

export const FONT_COMMANDS = ['getFonts', 'planFontUpload', 'uploadFont'] as const;
export const MIN_FREE_AFTER_UPLOAD = 512 * 1024;
const TOKEN_TTL_MS = 10 * 60_000;
// The AP measures its free space only every 5 minutes and repeats the last measurement in between: until then the
// reported value does not know the last uploads.
const SPACE_MEASURE_MS = 6 * 60_000;
// Earlier versions shipped by the adapter that may be replaced: Barlow 1.408 as published, with nested composite
// glyphs the AP firmware cannot read (measured 01.12.2026). Any other file of the same name is never touched.
const EARLIER_VERSIONS: Record<string, string[]> = {
    'Barlow-Regular.ttf': ['90af7baeeb14e5434bc8ea30bc25d340'],
    'Barlow-SemiBold.ttf': ['e1f2fbfbe3cc8b18508d1fffe5e14f76'],
};
const LICENSE_FILE = /^(OFL|LICENSE|NOTICE|README)/i;
const GUARD_TEXT = /blocked by write guard/;

type Answer = UiAnswer & Record<string, unknown>;

/** Adapter functions the font commands use. */
export interface FontHost {
    readonly clients: Map<string, ApClient>;
    readonly guard: WriteGuard;
    readonly log: ioBroker.Logger;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    refreshApFonts(apKey: string): Promise<void>;
    /** Pixel VLW files of the adapter; without it pixel font files are neither listed nor uploaded. */
    readonly pixelVlw?: PixelVlwFiles;
    /** Stored layouts, for the pixel font files they need. */
    storedLayouts?(): Promise<Layout[]>;
}

/** Options of `FontApi`, replaceable in tests. */
export interface FontApiOptions {
    fontsDir: string;
    minFreeAfter: number;
}

interface BundledFile {
    name: string;
    file: string;
    licenseDir: string;
    licenseFiles: string[];
}

interface UploadSource {
    name: string;
    apPath: string;
    data: Buffer;
    md5: string;
    /** Set for a pixel VLW file: a file on the AP with another MD5 but the same unpacked content counts as present. */
    pixel?: PixelVlwFiles;
}

function md5Of(data: Uint8Array): string {
    return createHash('md5').update(data).digest('hex');
}

function baseName(name: string): string {
    return name.slice(name.lastIndexOf('/') + 1);
}

function isEarlierVersion(name: string, md5: string): boolean {
    return (EARLIER_VERSIONS[name] ?? []).includes(md5);
}

function present(check: ApFileCheck | null): check is ApFileCheck {
    return !!check && check.filesize > 0;
}

/**
 * `sendTo` commands for the fonts on the APs (3.8): list fonts per AP and the fonts bundled with the adapter, plan an
 * upload and upload a bundled font after confirmation to every AP, with overwrite protection, a free space limit,
 * the development write guard and a check of size and MD5 afterwards.
 */
export class FontApi {
    private readonly options: FontApiOptions;
    private uploading = false;
    private readonly freeAfterUploads = new Map<string, { free: number; until: number }>();
    private readonly tokens = new Map<string, { name: string; md5: string; apKeys: string; expires: number }>();

    /**
     * @param host - the adapter
     * @param options - fonts folder and free space limit
     */
    public constructor(
        private readonly host: FontHost,
        options: Partial<FontApiOptions> = {},
    ) {
        this.options = { fontsDir: path.join(packageRoot(), 'fonts'), minFreeAfter: MIN_FREE_AFTER_UPLOAD, ...options };
    }

    /**
     * Answers a font command, or returns undefined for other commands.
     *
     * @param command - command name
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        const name = typeof message.name === 'string' ? message.name : '';
        switch (command) {
            case 'getFonts':
                return (await this.getFonts()) as unknown as Answer;
            case 'planFontUpload':
                return (await this.planFontUpload(name)) as Answer;
            case 'uploadFont':
                return (await this.uploadFont(name, typeof message.token === 'string' ? message.token : '')) as Answer;
            default:
                return undefined;
        }
    }

    /** Fonts per AP, fonts on all APs and the bundled fonts with the APs they are missing on. */
    public async getFonts(): Promise<GetFontsAnswer> {
        const aps: ApFontsView[] = [];
        for (const apKey of this.host.clients.keys()) {
            const fonts = await this.apFonts(apKey);
            aps.push({ apKey, fonts: fonts ?? [], fsFree: await this.fsFree(apKey), known: fonts !== undefined });
        }
        const onAllAps =
            aps.length === 0
                ? []
                : aps[0].fonts
                      .map(font => font.name)
                      .filter(name => !parsePixelVlwFileName(name))
                      .filter(name => aps.every(ap => ap.fonts.some(font => font.name === name)))
                      .sort();
        const bundled: BundledFontView[] = [];
        for (const font of this.bundledFiles()) {
            const data = fs.readFileSync(font.file);
            const onAp = (ap: ApFontsView): ApFontFile | undefined => ap.fonts.find(entry => entry.name === font.name);
            bundled.push({
                name: font.name,
                bytes: data.length,
                md5: md5Of(data),
                licenseDir: font.licenseDir,
                licenseFiles: font.licenseFiles,
                missingOn: aps.filter(ap => !onAp(ap)).map(ap => ap.apKey),
                differentOn: aps
                    .filter(ap => {
                        const size = onAp(ap)?.size;
                        return typeof size === 'number' && size !== data.length;
                    })
                    .map(ap => ap.apKey),
            });
        }
        const layouts = (await this.host.storedLayouts?.()) ?? [];
        const pixelFiles = await this.pixelFiles(aps, layouts);
        return {
            ok: true,
            aps,
            onAllAps,
            bundled,
            pixelFiles,
            overview: fontOverview(aps, bundled, pixelFiles, layouts),
        };
    }

    /**
     * Pixel VLW files on the APs and the ones stored layouts need: per file the APs it is missing on (from the font
     * lists, without reading the files) and whether it is of an older version.
     *
     * @param aps - fonts per AP
     * @param layouts - stored layouts
     */
    private async pixelFiles(aps: ApFontsView[], layouts: Layout[]): Promise<PixelFileView[]> {
        const pixel = this.host.pixelVlw;
        if (!pixel) {
            return [];
        }
        const needed = new Map<string, string[]>();
        for (const layout of layouts) {
            const id = String(layout.id ?? '');
            for (const [font, sizes] of Object.entries(pixelFontSizes(layout.elements ?? []))) {
                for (const size of sizes) {
                    const name = await this.pixelFileFor(font, size);
                    if (name) {
                        const list = needed.get(name) ?? [];
                        if (!list.includes(id)) {
                            list.push(id);
                        }
                        needed.set(name, list);
                    }
                }
            }
        }
        const names = new Set(needed.keys());
        for (const ap of aps) {
            for (const font of ap.fonts) {
                if (parsePixelVlwFileName(font.name)) {
                    names.add(font.name);
                }
            }
        }
        const result: PixelFileView[] = [];
        for (const name of [...names].sort()) {
            const info = parsePixelVlwFileName(name)!;
            const source = info.current ? await pixel.source(name) : undefined;
            result.push({
                name,
                font: info.font,
                size: info.size,
                outdated: !info.current,
                bytes: source?.data.length ?? null,
                unpackedBytes: source?.raw.length ?? null,
                neededBy: (needed.get(name) ?? []).sort(),
                presentOn: aps.filter(ap => ap.fonts.some(font => font.name === name)).map(ap => ap.apKey),
                missingOn: aps.filter(ap => !ap.fonts.some(font => font.name === name)).map(ap => ap.apKey),
            });
        }
        return result;
    }

    private async pixelFileFor(font: string, size: number): Promise<string | undefined> {
        if (!(size <= PIXEL_VLW_MAX_SIZE)) {
            return undefined;
        }
        for (let candidate = Math.floor(size); candidate >= 10; candidate--) {
            const name = pixelVlwFileName(font, candidate);
            if (!name) {
                return undefined;
            }
            if (await this.host.pixelVlw!.source(name)) {
                return name;
            }
        }
        return undefined;
    }

    /**
     * What an upload of a bundled font would do on every AP: bytes, MD5, free space before and after, conflicts.
     *
     * @param name - file name of a bundled font, e.g. `oepl-mdi.ttf`
     */
    public async planFontUpload(name: string): Promise<PlanFontUploadAnswer | UiAnswer> {
        const source = await this.source(name);
        if ('error' in source) {
            return { ok: false, code: 'invalid', error: source.error };
        }
        const notReady = this.checkTargets();
        if (notReady) {
            return notReady;
        }
        const aps: FontPlanAp[] = [];
        for (const [apKey, client] of this.host.clients) {
            const existing = await client.checkFile(source.apPath);
            const fsFree = await this.fsFree(apKey);
            const freed = present(existing) && isEarlierVersion(source.name, existing.md5) ? existing.filesize : 0;
            const same = present(existing) && (await this.sameAs(apKey, client, source, existing));
            const fsFreeAfter = fsFree === null ? null : fsFree + freed - source.data.length;
            aps.push({
                apKey,
                fsFree,
                fsFreeAfter,
                existing: present(existing) ? existing : null,
                state: this.planState(apKey, source, existing, fsFreeAfter, same),
            });
        }
        const token = randomUUID();
        const now = Date.now();
        for (const [key, entry] of this.tokens) {
            if (entry.expires < now) {
                this.tokens.delete(key);
            }
        }
        this.tokens.set(token, {
            name: source.name,
            md5: source.md5,
            apKeys: [...this.host.clients.keys()].join(','),
            expires: now + TOKEN_TTL_MS,
        });
        return {
            ok: true,
            name: source.name,
            path: source.apPath,
            bytes: source.data.length,
            md5: source.md5,
            minFreeAfter: this.options.minFreeAfter,
            aps,
            token,
        };
    }

    /**
     * Uploads a bundled font to every AP after confirmation: the token of a `planFontUpload` for the same font and the
     * same APs, used once. All APs are checked first (write guard, overwrite protection, free space limit); if one of
     * them cannot take the font, nothing is written. Then per AP: upload, check of size and MD5, new font list.
     *
     * @param name - file name of a bundled font
     * @param token - token from `planFontUpload`
     */
    public async uploadFont(name: string, token: string): Promise<UploadFontAnswer | UiAnswer> {
        const source = await this.source(name);
        if ('error' in source) {
            return { ok: false, code: 'invalid', error: source.error };
        }
        const notReady = this.checkTargets();
        if (notReady) {
            return notReady;
        }
        const confirmation = this.tokens.get(token);
        this.tokens.delete(token);
        if (
            !confirmation ||
            confirmation.expires < Date.now() ||
            confirmation.name !== source.name ||
            confirmation.md5 !== source.md5 ||
            confirmation.apKeys !== [...this.host.clients.keys()].join(',')
        ) {
            return {
                ok: false,
                code: 'confirm',
                error: 'font upload needs a confirmed, current plan (planFontUpload)',
            };
        }
        if (this.uploading) {
            return { ok: false, code: 'failed', error: 'another font upload is running' };
        }
        this.uploading = true;
        const results: FontUploadApResult[] = [];
        try {
            const checks: FontUploadApResult[] = [];
            for (const [apKey, client] of this.host.clients) {
                checks.push(await this.precheck(apKey, client, source));
            }
            const refused = checks.filter(entry => entry.result !== 'uploaded' && entry.result !== 'present');
            if (refused.length > 0) {
                results.push(
                    ...checks.map(entry =>
                        entry.result === 'uploaded' || entry.result === 'present'
                            ? {
                                  apKey: entry.apKey,
                                  result: 'skipped' as const,
                                  message: 'not written: not every AP can take the font',
                              }
                            : entry,
                    ),
                );
            } else {
                for (const [apKey, client] of this.host.clients) {
                    const check = checks.find(entry => entry.apKey === apKey)!;
                    results.push(
                        check.result === 'present'
                            ? check
                            : await this.uploadTo(apKey, client, source, check.replaced === true),
                    );
                }
            }
        } finally {
            this.uploading = false;
        }
        const failed = results.filter(entry => entry.result !== 'uploaded' && entry.result !== 'present');
        const answer: UploadFontAnswer = {
            ok: failed.length === 0,
            name: source.name,
            path: source.apPath,
            bytes: source.data.length,
            md5: source.md5,
            results,
        };
        if (failed.length > 0) {
            answer.code = failed.every(entry => entry.result === 'blocked' || entry.result === 'skipped')
                ? 'blocked'
                : 'failed';
            answer.error = failed.map(entry => `${entry.apKey}: ${entry.message ?? entry.result}`).join('; ');
        }
        return answer;
    }

    private async precheck(apKey: string, client: ApClient, source: UploadSource): Promise<FontUploadApResult> {
        if (!this.host.guard.allowFile(apKey, source.apPath)) {
            return { apKey, result: 'blocked', message: `${source.apPath} blocked by write guard` };
        }
        try {
            const existing = await client.checkFile(source.apPath);
            const replace = present(existing) && isEarlierVersion(source.name, existing.md5);
            if (present(existing) && !replace) {
                if (await this.sameAs(apKey, client, source, existing)) {
                    return { apKey, result: 'present', message: 'already present' };
                }
                const partial = existing.filesize < source.data.length;
                return {
                    apKey,
                    result: 'conflict',
                    message: partial
                        ? `${source.name} on the AP is incomplete (${existing.filesize} bytes), probably from an interrupted upload; remove it on the AP first`
                        : `a different ${source.name} is on the AP (${existing.filesize} bytes), not overwritten`,
                };
            }
            const fsFree = await this.fsFree(apKey);
            if (fsFree === null) {
                return { apKey, result: 'noSpace', message: 'free space of the AP unknown' };
            }
            const freed = replace ? existing.filesize : 0;
            if (fsFree + freed - source.data.length < this.options.minFreeAfter) {
                return {
                    apKey,
                    result: 'noSpace',
                    message: `${fsFree + freed - source.data.length} bytes free afterwards, at least ${this.options.minFreeAfter} needed`,
                };
            }
            return replace ? { apKey, result: 'uploaded', replaced: true } : { apKey, result: 'uploaded' };
        } catch (error) {
            return { apKey, result: 'error', message: (error as Error).message };
        }
    }

    private async uploadTo(
        apKey: string,
        client: ApClient,
        source: UploadSource,
        replace: boolean,
    ): Promise<FontUploadApResult> {
        try {
            if (replace) {
                await client.deleteFile(source.apPath);
                const gone = await client.checkFile(source.apPath);
                if (present(gone)) {
                    return { apKey, result: 'error', message: `earlier ${source.name} still on the AP after delete` };
                }
                this.host.log.info(`Earlier ${source.apPath} deleted on AP ${apKey}`);
            }
            const freeBefore = await this.fsFree(apKey);
            await client.putFile(source.apPath, source.data);
            this.noteUpload(apKey, freeBefore, source.data.length);
            const written = await client.checkFile(source.apPath);
            if (written.filesize !== source.data.length || written.md5 !== source.md5) {
                return {
                    apKey,
                    result: 'error',
                    message: `check failed: ${written.filesize} bytes, MD5 ${written.md5 || '-'} instead of ${source.data.length} bytes, MD5 ${source.md5}`,
                };
            }
            this.host.log.info(`Font ${source.apPath} written to AP ${apKey} (${source.data.length} bytes)`);
            await this.host.refreshApFonts(apKey);
            return replace ? { apKey, result: 'uploaded', replaced: true } : { apKey, result: 'uploaded' };
        } catch (error) {
            const message = (error as Error).message;
            const blocked = error instanceof WriteBlockedError && GUARD_TEXT.test(message);
            this.host.log.warn(`Font upload of ${source.apPath} to AP ${apKey} failed: ${message}`);
            return { apKey, result: blocked ? 'blocked' : 'error', message };
        }
    }

    private async sameAs(
        apKey: string,
        client: ApClient,
        source: UploadSource,
        existing: ApFileCheck,
    ): Promise<boolean> {
        if (existing.md5 === source.md5) {
            return true;
        }
        return source.pixel ? (await source.pixel.check(apKey, client, source.name)) === 'same' : false;
    }

    private planState(
        apKey: string,
        source: UploadSource,
        existing: ApFileCheck,
        fsFreeAfter: number | null,
        same: boolean,
    ): FontPlanAp['state'] {
        const replace = present(existing) && isEarlierVersion(source.name, existing.md5);
        if (present(existing) && !replace) {
            return same ? 'present' : 'conflict';
        }
        if (!this.host.guard.allowFile(apKey, source.apPath)) {
            return 'blocked';
        }
        if (replace) {
            return fsFreeAfter === null
                ? 'unknownSpace'
                : fsFreeAfter < this.options.minFreeAfter
                  ? 'noSpace'
                  : 'replace';
        }
        if (fsFreeAfter === null) {
            return 'unknownSpace';
        }
        return fsFreeAfter < this.options.minFreeAfter ? 'noSpace' : 'upload';
    }

    private checkTargets(): UiAnswer | undefined {
        if (this.host.clients.size === 0) {
            return { ok: false, code: 'failed', error: 'no AP configured' };
        }
        const stopped = [...this.host.clients].filter(([, client]) => !client.writable).map(([apKey]) => apKey);
        if (stopped.length > 0) {
            return { ok: false, code: 'failed', error: `AP not in run state: ${stopped.join(', ')}` };
        }
        return undefined;
    }

    private async source(name: string): Promise<UploadSource | { error: string }> {
        const apPath = `/fonts/${name}`;
        if (!isAllowedApFilePath(apPath)) {
            return { error: `font name not allowed: ${name}` };
        }
        const info = parsePixelVlwFileName(name);
        if (info) {
            const built = info.current ? await this.host.pixelVlw?.source(name) : undefined;
            if (!built) {
                return { error: `${name} is not a pixel font file of this adapter version` };
            }
            return { name, apPath, data: built.data, md5: built.md5, pixel: this.host.pixelVlw };
        }
        const font = this.bundledFiles().find(entry => entry.name === name);
        if (!font) {
            return { error: `${name} is not a bundled font` };
        }
        const data = fs.readFileSync(font.file);
        return { name, apPath, data, md5: md5Of(data) };
    }

    private bundledFiles(): BundledFile[] {
        const result: BundledFile[] = [];
        let folders: fs.Dirent[];
        try {
            folders = fs.readdirSync(this.options.fontsDir, { withFileTypes: true });
        } catch {
            return result;
        }
        for (const folder of folders
            .filter(entry => entry.isDirectory())
            .sort((a, b) => a.name.localeCompare(b.name))) {
            const dir = path.join(this.options.fontsDir, folder.name);
            const files = fs.readdirSync(dir).sort();
            const licenseFiles = files.filter(file => LICENSE_FILE.test(file));
            for (const file of files.filter(entry => entry.toLowerCase().endsWith('.ttf'))) {
                if (!result.some(entry => entry.name === file)) {
                    result.push({
                        name: file,
                        file: path.join(dir, file),
                        licenseDir: `fonts/${folder.name}`,
                        licenseFiles,
                    });
                }
            }
        }
        return result;
    }

    private async apFonts(apKey: string): Promise<ApFontFile[] | undefined> {
        const state = await this.host.getStateAsync(`aps.${apKey}.info.fonts`);
        if (typeof state?.val !== 'string' || state.val === '') {
            return undefined;
        }
        try {
            const parsed = JSON.parse(state.val) as unknown;
            if (!Array.isArray(parsed)) {
                return undefined;
            }
            return parsed
                .filter((entry): entry is { name: string; size?: unknown } => typeof entry?.name === 'string')
                .map(entry => ({
                    name: baseName(entry.name),
                    size: typeof entry.size === 'number' ? entry.size : null,
                }));
        } catch {
            return undefined;
        }
    }

    private noteUpload(apKey: string, before: number | null, bytes: number): void {
        if (before !== null) {
            this.freeAfterUploads.set(apKey, {
                free: Math.max(0, before - bytes),
                until: Date.now() + SPACE_MEASURE_MS,
            });
        }
    }

    private async fsFree(apKey: string): Promise<number | null> {
        const reported = await this.reportedFree(apKey);
        const expected = this.freeAfterUploads.get(apKey);
        return reported === null || !expected || expected.until <= Date.now()
            ? reported
            : Math.min(reported, expected.free);
    }

    private async reportedFree(apKey: string): Promise<number | null> {
        const live = this.host.clients.get(apKey)?.lastSys?.littlefsfree;
        if (typeof live === 'number') {
            return live;
        }
        const state = await this.host.getStateAsync(`aps.${apKey}.info.fsFree`);
        return typeof state?.val === 'number' ? state.val : null;
    }
}

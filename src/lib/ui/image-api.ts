import { randomBytes } from 'node:crypto';
import { decodeImage } from '../content/render-input';
import type { UiAnswer } from './ui-types';

export const IMAGE_COMMANDS = ['uploadImage'] as const;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const UPLOAD_FOLDER = 'uploads';
const MAX_NAME_LENGTH = 60;
const MAX_VARIANTS = 99;
const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

type Answer = UiAnswer & Record<string, unknown>;

/** Adapter functions the image commands use. */
export interface ImageHost {
    readonly namespace: string;
    writeFileAsync(adapter: string, path: string, data: Buffer): Promise<void>;
    fileExistsAsync(adapter: string, path: string): Promise<boolean>;
}

/**
 * Safe file name stem from the name of a picked file: ASCII letters, digits, `-` and `_` only, never a Windows
 * device name.
 *
 * @param name file name as picked, with or without extension
 */
export function safeImageStem(name: string): string {
    const stem = name
        .replace(/\.[A-Za-z0-9]{1,5}$/, '')
        .replace(/[äöüÄÖÜß]/g, letter => UMLAUTS[letter])
        .normalize('NFKD')
        .replace(/[^\w-]+/g, '-')
        .slice(0, MAX_NAME_LENGTH)
        .replace(/^-+|-+$/g, '');
    if (!stem) {
        return 'image';
    }
    return WINDOWS_DEVICE.test(stem) ? `image-${stem}` : stem;
}

/**
 * Extension of a picture by its first bytes, or undefined when it is neither PNG nor JPEG.
 *
 * @param data file content
 */
export function imageExtension(data: Buffer): 'png' | 'jpg' | undefined {
    if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return 'png';
    }
    if (data[0] === 0xff && data[1] === 0xd8) {
        return 'jpg';
    }
    return undefined;
}

/** Uploads of pictures for image elements of layouts. */
export class ImageApi {
    private queue: Promise<unknown> = Promise.resolve();

    /** @param host the adapter */
    public constructor(private readonly host: ImageHost) {}

    /**
     * Answers an image command, or returns undefined for other commands.
     *
     * @param command command name
     * @param message message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        if (command !== 'uploadImage') {
            return undefined;
        }
        return this.uploadImage(
            typeof message.name === 'string' ? message.name : '',
            typeof message.data === 'string' ? message.data : '',
        );
    }

    /**
     * Stores a picture below `<namespace>.images/uploads/`; an existing file is never replaced (a number is added).
     *
     * @param name file name as picked
     * @param base64 file content, base64
     */
    public async uploadImage(name: string, base64: string): Promise<Answer> {
        if (base64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4) {
            return { ok: false, error: `picture is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` };
        }
        const data = Buffer.from(base64, 'base64');
        if (data.length === 0) {
            return { ok: false, error: 'empty file' };
        }
        if (data.length > MAX_UPLOAD_BYTES) {
            return { ok: false, error: `picture is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` };
        }
        const extension = imageExtension(data);
        if (!extension) {
            return { ok: false, error: 'only PNG and JPEG pictures are supported' };
        }
        let size: { width: number; height: number };
        try {
            const image = decodeImage(data);
            size = { width: image.width, height: image.height };
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        const adapter = `${this.host.namespace}.images`;
        const stored = this.queue.then(() => this.store(adapter, safeImageStem(name), extension, data));
        this.queue = stored.catch(() => undefined);
        const file = await stored;
        return { ok: true, adapter, path: file, ...size, bytes: data.length };
    }

    private async store(adapter: string, stem: string, extension: string, data: Buffer): Promise<string> {
        for (let variant = 1; variant <= MAX_VARIANTS; variant++) {
            const file = `${UPLOAD_FOLDER}/${stem}${variant === 1 ? '' : `-${variant}`}.${extension}`;
            if (!(await this.host.fileExistsAsync(adapter, file))) {
                await this.host.writeFileAsync(adapter, file, data);
                return file;
            }
        }
        const unique = `${UPLOAD_FOLDER}/${stem}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}.${extension}`;
        await this.host.writeFileAsync(adapter, unique, data);
        return unique;
    }
}

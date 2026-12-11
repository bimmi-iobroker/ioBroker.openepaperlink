import { decodeImage } from '../content/render-input';
import type { UiAnswer } from './ui-types';

export const IMAGE_COMMANDS = ['uploadImage'] as const;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const UPLOAD_FOLDER = 'uploads';
const MAX_NAME_LENGTH = 60;
const MAX_VARIANTS = 99;

type Answer = UiAnswer & Record<string, unknown>;

/** Adapter functions the image commands use. */
export interface ImageHost {
    readonly namespace: string;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    writeFileAsync(adapter: string, path: string, data: Buffer): Promise<void>;
}

/**
 * Safe file name stem from the name of a picked file: ASCII letters, digits, `-` and `_` only.
 *
 * @param name file name as picked, with or without extension
 */
export function safeImageStem(name: string): string {
    const stem = name
        .replace(/\.[A-Za-z0-9]{1,5}$/, '')
        .normalize('NFKD')
        .replace(/[^\w-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, MAX_NAME_LENGTH);
    return stem || 'image';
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
        const stem = safeImageStem(name);
        for (let variant = 1; variant <= MAX_VARIANTS; variant++) {
            const file = `${UPLOAD_FOLDER}/${stem}${variant === 1 ? '' : `-${variant}`}.${extension}`;
            if (await this.exists(adapter, file)) {
                continue;
            }
            await this.host.writeFileAsync(adapter, file, data);
            return { ok: true, adapter, path: file, ...size, bytes: data.length };
        }
        return { ok: false, error: 'too many pictures with this name' };
    }

    private async exists(adapter: string, file: string): Promise<boolean> {
        try {
            await this.host.readFileAsync(adapter, file);
            return true;
        } catch {
            return false;
        }
    }
}

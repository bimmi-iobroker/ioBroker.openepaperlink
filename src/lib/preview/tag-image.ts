import { encodePng } from '../../../packages/render/src/node/png';
import type { DecodedImage } from './raw-decoder';

/** Longest side of a tag image after scaling (like the largest layout side). */
export const TAG_IMAGE_MAX_SIDE = 2048;
/** Scale of a tag image without `scale`. */
export const DEFAULT_TAG_IMAGE_SCALE = 2;

/** What `getTagImage` needs from the adapter. */
export interface TagImageHost {
    namespace: string;
    /** Name (alias) of a tag; `undefined` for an unknown tag or an AP display. */
    tagName(mac: string): string | undefined;
    /** `content.state` of the tag. */
    contentState(mac: string): Promise<ioBroker.StateValue | undefined>;
    lastImage(mac: string): { image: DecodedImage; at: number } | undefined;
    /** Reads the image at the AP without side effects on `preview.*`. */
    read(
        mac: string,
    ): Promise<{ ok: true; upright: DecodedImage; at: number } | { ok: false; error: string } | undefined>;
    /** Writes a file of the file storage `<namespace>.previews`. */
    writeFile(name: string, data: Buffer): Promise<void>;
    /** Writes a file of the instance data folder and returns its absolute path. */
    writeDataFile(name: string, data: Buffer): Promise<string>;
}

/**
 * Pixels of an image repeated `scale` times in both directions, without smoothing.
 *
 * @param image - RGB image
 * @param scale - whole factor from 1
 */
export function scaleImage(image: DecodedImage, scale: number): DecodedImage {
    if (scale === 1) {
        return image;
    }
    const width = image.width * scale;
    const height = image.height * scale;
    const rgb = new Uint8Array(width * height * 3);
    for (let y = 0; y < height; y++) {
        const from = Math.floor(y / scale) * image.width;
        for (let x = 0; x < width; x++) {
            const source = (from + Math.floor(x / scale)) * 3;
            const target = (y * width + x) * 3;
            rgb[target] = image.rgb[source];
            rgb[target + 1] = image.rgb[source + 1];
            rgb[target + 2] = image.rgb[source + 2];
        }
    }
    return { width, height, rgb };
}

/**
 * `sendTo('getTagImage')`: the image the tag shows after the last transfer, read from the AP, scaled up and stored
 * as PNG in the file storage and the instance data folder, so that a messenger can send it.
 *
 * @param host - adapter
 * @param mac - tag MAC
 * @param message - `{scale?, fresh?, data?}`
 */
export async function getTagImage(
    host: TagImageHost,
    mac: string,
    message: Record<string, unknown>,
): Promise<Record<string, unknown>> {
    const name = host.tagName(mac);
    if (name === undefined) {
        return { ok: false, error: `unknown tag ${mac}` };
    }
    const wanted = message.scale === undefined ? DEFAULT_TAG_IMAGE_SCALE : Number(message.scale);
    if (typeof message.scale === 'boolean' || !Number.isInteger(wanted) || wanted < 1 || wanted > 4) {
        return { ok: false, error: 'scale must be a whole number from 1 to 4' };
    }
    const state = await host.contentState(mac);
    const onTheWay = state === 'sent' || state === 'waiting';
    let image = host.lastImage(mac);
    if ((message.fresh === true && !onTheWay) || (!image && !onTheWay)) {
        const read = await host.read(mac);
        if (!read) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        if (!read.ok) {
            return { ok: false, error: read.error };
        }
        image = { image: read.upright, at: read.at };
    }
    if (!image) {
        return { ok: false, error: 'no image of this tag yet' };
    }
    const longest = Math.max(image.image.width, image.image.height);
    const scale = Math.max(1, Math.min(wanted, Math.floor(TAG_IMAGE_MAX_SIDE / longest)));
    const scaled = scaleImage(image.image, scale);
    const png = Buffer.from(encodePng(scaled));
    const file = `${mac}-image-${scale}.png`;
    await host.writeFile(file, png);
    const path = await host.writeDataFile(`tag-image/${mac}-${scale}.png`, png);
    return {
        ok: true,
        mac,
        name,
        width: scaled.width,
        height: scaled.height,
        scale,
        readAt: image.at,
        state: state ?? null,
        file: `iobfile://${host.namespace}.previews/${file}`,
        path,
        url: `/files/${host.namespace}.previews/${file}`,
        ...(message.data === true ? { data: png.toString('base64') } : {}),
    };
}

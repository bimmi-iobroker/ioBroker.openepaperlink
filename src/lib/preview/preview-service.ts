import type { ApClient } from '../ap/ap-client';
import type { TagType } from '../ap/types';
import type { TagRegistry } from '../tags/tag-registry';
import { encodePng } from '../../../packages/render/src/node/png';
import { decodePreview, rotateClockwise, type DecodedImage } from './raw-decoder';
import { errors } from '../report/reporter';
import { tagLabel } from '../ap/health-texts';

export interface PreviewHost {
    namespace: string;
    log: ioBroker.Logger;
    clients: Map<string, ApClient>;
    registry: TagRegistry;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    writeFileAsync(adapter: string, path: string, data: Buffer | string): Promise<void>;
    tagType(hwType: number, preferredAp?: string): Promise<TagType | undefined>;
    setTimeout: (callback: () => void, ms: number) => ioBroker.Timeout | undefined;
    /** The tag shows an image for a tag mounted turned by 90 degrees: the stored preview is turned upright. */
    showsTurned?(mac: string): Promise<boolean>;
    /** Copy of the image with Wi-Fi codes covered; stored and handed out images always go through it. */
    coverCodes?(mac: string, image: DecodedImage): Promise<DecodedImage>;
    onPreviewDecoded?(mac: string, result: { image?: DecodedImage; error?: string }): Promise<void>;
}

/**
 * Fetches the AP preview after a transfer, decodes it and stores it as PNG in the file storage.
 */
export class PreviewService {
    private readonly reported = new Map<string, string>();
    private readonly images = new Map<string, { image: DecodedImage; at: number }>();

    /**
     * @param host - adapter
     */
    public constructor(private readonly host: PreviewHost) {}

    /**
     * Updates the AP preview of a tag, a moment after "xfer complete".
     *
     * @param mac - tag MAC
     */
    public onTransferComplete(mac: string): Promise<void> {
        this.host.setTimeout(() => void this.update(mac), 1000);
        return Promise.resolve();
    }

    /**
     * Reads the AP previews of all tags one after the other, for example after the start of the adapter.
     *
     * @param macs - tag MACs
     */
    public async updateAll(macs: string[]): Promise<void> {
        for (const mac of macs) {
            try {
                await this.update(mac);
            } catch (error) {
                this.host.log.debug(`Tag ${mac}: preview not updated: ${(error as Error).message}`);
            }
        }
    }

    /**
     * Reads, decodes and stores the AP preview of a tag. A failure clears `preview.apUrl` (an old picture would no longer
     * match the tag), writes the reason to `preview.apError` and is logged as warning once per tag and reason.
     *
     * @param mac - tag MAC
     */
    public async update(mac: string): Promise<string | undefined> {
        const read = await this.read(mac);
        if (!read) {
            return undefined;
        }
        if (!read.ok) {
            return this.fail(mac, read.error, read.expected);
        }
        const file = `${mac}-ap.png`;
        await this.host.writeFileAsync(`${this.host.namespace}.previews`, file, encodePng(read.upright));
        const url = `/files/${this.host.namespace}.previews/${file}`;
        await this.host.setState(`tags.${mac}.preview.apUrl`, url, true);
        await this.host.setState(`tags.${mac}.preview.apError`, '', true);
        this.reported.delete(mac);
        await this.host.onPreviewDecoded?.(mac, { image: read.image });
        return url;
    }

    /**
     * Image of the tag the service read last from an AP, upright, with the time it was read.
     *
     * @param mac - tag MAC
     */
    public lastImage(mac: string): { image: DecodedImage; at: number } | undefined {
        return this.images.get(mac);
    }

    /**
     * Reads and decodes the image of a tag at the AP (`/current/<MAC>.raw`) without touching `preview.*`; the image
     * is remembered for {@link lastImage}. `image` is the image as the AP has it, only for the self test; `upright` is
     * the one to show, with Wi-Fi codes covered.
     *
     * @param mac - tag MAC
     * @returns `undefined` for an unknown tag or an AP display
     */
    public async read(
        mac: string,
    ): Promise<
        | { ok: true; image: DecodedImage; upright: DecodedImage; at: number }
        | { ok: false; error: string; expected?: boolean }
        | undefined
    > {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return undefined;
        }
        const order = [merged.linkAp, merged.drawingAp, ...merged.entries.keys()].filter(
            (key, index, list): key is string => !!key && list.indexOf(key) === index,
        );
        const settings = merged.settings;
        const type = await this.host.tagType(merged.measurement.hwType, merged.drawingAp ?? merged.linkAp);
        if (!type) {
            return { ok: false, error: `no tag type for hardware type ${merged.measurement.hwType}` };
        }
        const unreadable: string[] = [];
        for (const apKey of order) {
            const client = this.host.clients.get(apKey);
            if (!client) {
                continue;
            }
            let raw: Buffer;
            try {
                raw = await client.getPreviewRaw(mac);
            } catch (error) {
                unreadable.push(`${apKey}: ${(error as Error).message}`);
                continue;
            }
            let image: DecodedImage;
            try {
                image = decodePreview(raw, {
                    tagType: type,
                    tagFirmware: Number(merged.measurement.ver ?? 0),
                    rotate: Number(settings.rotate ?? 0),
                    invert: Number(settings.invert ?? 0) === 1,
                });
            } catch (error) {
                errors.report('decode', error, 'all');
                return { ok: false, error: `not decoded (AP ${apKey}): ${(error as Error).message}` };
            }
            let covered: DecodedImage;
            try {
                covered = (await this.host.coverCodes?.(mac, image)) ?? image;
            } catch (error) {
                errors.report('decode', error);
                return { ok: false, error: 'QR codes in the image could not be covered' };
            }
            const upright = (await this.host.showsTurned?.(mac)) ? rotateClockwise(covered, 3) : covered;
            const at = Date.now();
            this.images.set(mac, { image: upright, at });
            return { ok: true, image, upright, at };
        }
        const expected =
            !merged.drawingAp && unreadable.length > 0 && unreadable.every(line => line.endsWith(': HTTP 404'));
        return {
            ok: false,
            error: unreadable.length > 0 ? `not readable (${unreadable.join('; ')})` : 'no AP knows the tag',
            expected,
        };
    }

    /**
     * Forgets the remembered image of a removed tag.
     *
     * @param mac - tag MAC
     */
    public forget(mac: string): void {
        this.images.delete(mac);
        this.reported.delete(mac);
    }

    /**
     * Stores the reason of a failed preview. A tag without drawing AP has no picture at the AP, so HTTP 404 from every AP
     * is expected and only logged on debug.
     *
     * @param mac - tag MAC
     * @param reason - reason for `preview.apError`
     * @param expected - true when the failure is expected
     */
    private async fail(mac: string, reason: string, expected = false): Promise<undefined> {
        const line = `Tag ${tagLabel(mac, this.host.registry.get(mac)?.alias ?? '')}: AP preview ${reason}`;
        if (expected) {
            this.host.log.debug(line);
        } else if (this.reported.get(mac) !== reason) {
            this.reported.set(mac, reason);
            this.host.log.warn(line);
        }
        await this.host.setState(`tags.${mac}.preview.apUrl`, '', true);
        await this.host.setState(`tags.${mac}.preview.apError`, reason, true);
        await this.host.onPreviewDecoded?.(mac, { error: reason });
        return undefined;
    }
}

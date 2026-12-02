import type { ApClient } from '../ap/ap-client';
import type { TagType } from '../ap/types';
import type { TagRegistry } from '../tags/tag-registry';
import { encodePng } from '../../../packages/render/src/node/png';
import { decodePreview, type DecodedImage } from './raw-decoder';

export interface PreviewHost {
    namespace: string;
    log: ioBroker.Logger;
    clients: Map<string, ApClient>;
    registry: TagRegistry;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    writeFileAsync(adapter: string, path: string, data: Buffer | string): Promise<void>;
    tagType(hwType: number, preferredAp?: string): Promise<TagType | undefined>;
    setTimeout: (callback: () => void, ms: number) => ioBroker.Timeout | undefined;
    onPreviewDecoded?(mac: string, result: { image?: DecodedImage; error?: string }): Promise<void>;
}

/**
 * Fetches the AP preview after a transfer, decodes it and stores it as PNG in the file storage.
 */
export class PreviewService {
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
     * Reads, decodes and stores the AP preview of a tag.
     *
     * @param mac - tag MAC
     */
    public async update(mac: string): Promise<string | undefined> {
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
            this.host.log.debug(`Tag ${mac}: no tag type, preview not decoded`);
            await this.host.onPreviewDecoded?.(mac, { error: 'no tag type' });
            return undefined;
        }
        for (const apKey of order) {
            const client = this.host.clients.get(apKey);
            if (!client) {
                continue;
            }
            let raw: Buffer;
            try {
                raw = await client.getPreviewRaw(mac);
            } catch {
                continue;
            }
            try {
                const image = decodePreview(raw, {
                    tagType: type,
                    tagFirmware: Number(merged.measurement.ver ?? 0),
                    rotate: Number(settings.rotate ?? 0),
                    invert: Number(settings.invert ?? 0) === 1,
                });
                const file = `${mac}-ap.png`;
                await this.host.writeFileAsync(`${this.host.namespace}.previews`, file, encodePng(image));
                const url = `/files/${this.host.namespace}.previews/${file}`;
                await this.host.setState(`tags.${mac}.preview.apUrl`, url, true);
                await this.host.onPreviewDecoded?.(mac, { image });
                return url;
            } catch (error) {
                this.host.log.debug(`Tag ${mac}: preview from AP ${apKey} not decoded: ${(error as Error).message}`);
                await this.host.onPreviewDecoded?.(mac, { error: (error as Error).message });
                return undefined;
            }
        }
        await this.host.onPreviewDecoded?.(mac, { error: 'no AP preview readable' });
        return undefined;
    }
}

import type { ApEntry } from '../ap/ap-config';
import { toIdPart } from '../objects/object-defs';

/**
 * Name of an AP in own monitoring messages: the key, or `1`, `2`, ... (position in the settings) when the key comes
 * from the address of the AP, so that no address or host name reaches a messenger.
 *
 * @param aps - configured APs
 * @param apKey - AP key
 */
export function apLabel(aps: ApEntry[], apKey: string): string {
    const index = aps.findIndex(ap => ap.key === apKey);
    if (index < 0) {
        return apKey;
    }
    const host = aps[index].host.replace(/:\d+$/, '');
    const fromAddress = [toIdPart(aps[index].host), toIdPart(host), host].some(
        base => apKey === base || apKey.startsWith(`${base}_`),
    );
    return fromAddress ? String(index + 1) : apKey;
}

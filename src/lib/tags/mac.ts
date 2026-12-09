const TAG_MAC_PATTERN = /^[0-9A-F]{16}$/;

/**
 * Returns the tag MAC in upper case if it consists of exactly 16 hex digits, otherwise undefined. Only such MACs
 * become object IDs (`tags.<MAC>`), so a malformed AP answer never creates objects with unexpected characters.
 *
 * @param value - MAC as reported by the access point
 */
export function normalizeTagMac(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const mac = value.trim().toUpperCase();
    return TAG_MAC_PATTERN.test(mac) ? mac : undefined;
}

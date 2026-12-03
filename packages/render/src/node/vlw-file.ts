import { gunzipSync } from 'node:zlib';

/** Largest unpacked VLW file accepted (a full Latin font at 80 px is below 2 MB). */
export const MAX_VLW_BYTES = 8 * 1024 * 1024;

/**
 * Unpacks a VLW file read from an AP: `.vlw.gz` files (gzip) are unpacked, plain `.vlw` files returned as they are.
 * Throws when the unpacked file would exceed `MAX_VLW_BYTES`.
 *
 * @param data - file content
 */
export function unpackVlwFile(data: Uint8Array): Uint8Array {
    if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) {
        return new Uint8Array(gunzipSync(data, { maxOutputLength: MAX_VLW_BYTES }));
    }
    return data;
}

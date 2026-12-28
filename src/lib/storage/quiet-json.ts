/** Message of {@link parseJsonQuiet}; the one of `JSON.parse` quotes a part of the text. */
export const NOT_VALID_JSON = 'not valid JSON';

/**
 * `JSON.parse` whose error never repeats a part of the text, which may hold a password (parameters of a layout).
 *
 * @param text - JSON text
 */
export function parseJsonQuiet(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        throw new Error(NOT_VALID_JSON);
    }
}

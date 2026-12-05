const KEY_PATTERNS = [/sk-[A-Za-z0-9_-]{8,}/g, /AIza[0-9A-Za-z_-]{20,}/g];
const MIN_SECRET_LENGTH = 8;

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Removes API keys from a text: first the configured keys exactly, then everything that looks like an OpenAI or
 * Google key.
 *
 * @param text - text, e.g. an error message of a provider
 * @param keys - configured keys
 */
export function redactSecrets(text: string, keys: readonly string[] = []): string {
    let result = text;
    const known = [...new Set(keys.map(key => key.trim()).filter(key => key.length >= MIN_SECRET_LENGTH))];
    known.sort((a, b) => b.length - a.length);
    for (const key of known) {
        result = result.replace(new RegExp(escapeRegExp(key), 'g'), '***');
    }
    for (const pattern of KEY_PATTERNS) {
        result = result.replace(pattern, '***');
    }
    return result;
}

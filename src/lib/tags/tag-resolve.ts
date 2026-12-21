import { normalizeTagMac } from './mac';

/** A tag with the names it is known by. */
export interface NamedTag {
    mac: string;
    names: readonly string[];
}

/** Result of {@link resolveTag}. */
export type TagResolution = { ok: true; mac: string } | { ok: false; error: string };

function fold(text: string): string {
    return text.trim().toLocaleLowerCase();
}

/**
 * Finds a tag by MAC or by name (alias), without regard to case and surrounding spaces. An empty name never matches.
 *
 * @param input - value of `tag` in a message
 * @param tags - known tags with their names
 */
export function resolveTag(input: unknown, tags: readonly NamedTag[]): TagResolution {
    if (typeof input !== 'string' || !input.trim()) {
        return { ok: false, error: 'tag must be a MAC or the name of a tag' };
    }
    const mac = normalizeTagMac(input);
    if (mac && tags.some(tag => tag.mac === mac)) {
        return { ok: true, mac };
    }
    const wanted = fold(input);
    const found = tags.filter(tag => tag.names.some(name => name.trim() !== '' && fold(name) === wanted));
    if (found.length === 1) {
        return { ok: true, mac: found[0].mac };
    }
    if (found.length > 1) {
        return { ok: false, error: `tag name is not unique: ${found.length} tags` };
    }
    return mac ? { ok: true, mac } : { ok: false, error: `unknown tag ${input.trim()}` };
}

/**
 * Message with `mac` taken from `tag`; `mac` wins when both are given, a message without `tag` stays as it is.
 *
 * @param message - message of `sendTo`
 * @param tags - known tags, asked only when the message has a `tag`
 */
export async function withTagMac(
    message: Record<string, unknown>,
    tags: () => Promise<readonly NamedTag[]>,
): Promise<{ ok: true; message: Record<string, unknown> } | { ok: false; error: string }> {
    if (message.tag === undefined || (typeof message.mac === 'string' && message.mac.trim())) {
        return { ok: true, message };
    }
    const resolved = resolveTag(message.tag, await tags());
    return resolved.ok ? { ok: true, message: { ...message, mac: resolved.mac } } : resolved;
}

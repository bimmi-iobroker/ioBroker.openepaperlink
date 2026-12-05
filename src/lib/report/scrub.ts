/** Values of the running instance that must never leave it, replaced before any pattern rule. */
export interface KnownValues {
    /** AP hosts, addresses and names */
    aps: readonly string[];
    /** tag MACs */
    macs: readonly string[];
    /** tag names and aliases */
    names: readonly string[];
    /** state IDs used by triggers */
    ids: readonly string[];
    /** API keys of the AI picture */
    secrets?: readonly string[];
}

/** Known values that are empty. */
export const NO_KNOWN_VALUES: KnownValues = { aps: [], macs: [], names: [], ids: [] };

/** Name of the adapter package, kept in frame file names so that the Sentry plugin recognises them. */
export const PACKAGE_NAME = 'iobroker.openepaperlink';

/** Maximum length of a scrubbed text. */
export const MAX_TEXT_LENGTH = 500;

const MIN_KNOWN_LENGTH = 3;
const PROTECT_START = '\u0000';
const PROTECT_END = '\u0001';

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceKnown(text: string, values: readonly string[], placeholder: string): string {
    const usable = [...new Set(values.map(value => value.trim()).filter(value => value.length >= MIN_KNOWN_LENGTH))];
    usable.sort((a, b) => b.length - a.length);
    let result = text;
    for (const value of usable) {
        result = result.replace(new RegExp(escapeRegExp(value), 'gi'), placeholder);
    }
    return result;
}

function macVariants(mac: string): string[] {
    const plain = mac.replace(/[^0-9a-f]/gi, '');
    if (plain.length < 12) {
        return [mac];
    }
    const pairs = plain.match(/.{2}/g) ?? [];
    return [mac, plain, pairs.join(':'), pairs.join('-')];
}

function replaceJsonBlocks(text: string): string {
    let result = '';
    let index = 0;
    while (index < text.length) {
        const start = text.indexOf('{', index);
        if (start < 0) {
            result += text.slice(index);
            break;
        }
        result += text.slice(index, start);
        let depth = 0;
        let end = text.length;
        for (let i = start; i < text.length; i++) {
            if (text[i] === '{') {
                depth++;
            } else if (text[i] === '}') {
                depth--;
                if (depth === 0) {
                    end = i + 1;
                    break;
                }
            }
        }
        result += '<json>';
        index = end;
    }
    return result;
}

function isIdLike(match: string): boolean {
    const parts = match.split('.');
    return parts[0] !== 'this' && parts.length >= 3 && parts.filter(part => /\p{L}/u.test(part)).length >= 2;
}

function isCodeName(name: string): boolean {
    return /^[a-z_$][\w$]{0,39}$/.test(name) && !/^[0-9a-f]{12,}$/i.test(name);
}

/** Longest text that {@link scrubText} works on; longer input is cut first at a word boundary. */
export const MAX_INPUT_LENGTH = 4000;

const NODE_INTERNAL_FILE = /^(node:|internal\/|native\b|<anonymous>$)/;
const FILE_EXTENSION = /\.(?:[cm]?[jt]sx?|json|node)$/;

/**
 * Whether a frame file name, as Sentry parsed it from the stack, names a real file: a Node.js internal, an absolute
 * path or a file name with a script extension. Other names come from message lines that look like stack lines.
 *
 * @param fileName - file name of a frame before scrubbing
 */
export function isRealFrameFile(fileName: string): boolean {
    const name = fileName.replace(/\\/g, '/').replace(/^file:\/\//, '');
    return (
        NODE_INTERNAL_FILE.test(name) ||
        name.startsWith('/') ||
        /^[A-Za-z]:\//.test(name) ||
        (/^[\w./-]+$/.test(name) && FILE_EXTENSION.test(name))
    );
}

/**
 * Keeps a function name of a frame only if it looks like code (identifier, optionally with `async`/`new`, `[as x]`
 * and `(index n)`), otherwise gives `undefined`.
 *
 * @param name - function name of a frame
 */
export function scrubFunctionName(name: string): string | undefined {
    return /^(?:async |new )?[\w$.<>]+(?: \[as [\w$.<>]+\])?(?: \(index \d+\))?$/.test(name) ? name : undefined;
}

/**
 * Removes personal and installation data from a text before it is sent: known values of the instance first, then
 * data URLs, Base64 and JSON, quoted text, URLs, e-mail addresses, IPv4 addresses, MACs and long hex strings, IPv6
 * addresses, local host names, ioBroker IDs and file paths; the result is cut to {@link MAX_TEXT_LENGTH} characters.
 *
 * @param text - text of an error message
 * @param known - values of the running instance
 */
export function scrubText(text: string, known: KnownValues = NO_KNOWN_VALUES): string {
    let result = String(text);
    if (result.length > MAX_INPUT_LENGTH) {
        result = `${result.slice(0, MAX_INPUT_LENGTH).replace(/\S*$/, '')} …`;
    }
    result = replaceKnown(result, known.secrets ?? [], '<secret>');
    result = result.replace(/sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}/g, '<secret>');
    result = replaceKnown(result, known.ids, '<id>');
    result = replaceKnown(result, known.macs.flatMap(macVariants), '<mac>');
    result = replaceKnown(result, known.aps, '<ap>');
    result = replaceKnown(result, known.names, '<name>');
    result = result.replace(/data:[^\s'"`]*/gi, '<data>');
    result = result.replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '<data>');
    result = replaceJsonBlocks(result);
    const protectedNames: string[] = [];
    result = result.replace(
        /\((reading|setting) '([A-Za-z_$][\w$]{0,63})'\)/g,
        (match: string, verb: string, name: string) => {
            if (!isCodeName(name)) {
                return match;
            }
            protectedNames.push(`(${verb} '${name}')`);
            return `${PROTECT_START}${protectedNames.length - 1}${PROTECT_END}`;
        },
    );
    result = result.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '<value>');
    result = result.replace(/\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s'"`]*[^\s'"`.,;:)\]])?/gi, '<url>');
    result = result.replace(/[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu, '<email>');
    result = result.replace(/\[?\b(?:\d{1,3}\.){3}\d{1,3}\b\]?(?::\d{1,5}\b)?/g, '<ip>');
    result = result.replace(/(?<![0-9a-z])[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5,7}(?![0-9a-z])/gi, '<hex>');
    result = result.replace(/(?<![0-9a-z])[0-9a-f]{12,}(?![0-9a-z])/gi, '<hex>');
    result = result.replace(
        /(?<![\w:])(?=[0-9a-f:]*[a-f][0-9a-f:]*(?![\w:])|[0-9a-f:]*::)(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:%\w+)?(?![\w:])/gi,
        '<ip>',
    );
    result = result.replace(/(getaddrinfo \w+ )\S+/g, '$1<host>');
    result = result.replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:local|lan|home|box|internal|localdomain)\b/gi, '<host>');
    result = result.replace(/(?<![\p{L}\p{N}_.-])[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+){2,}/gu, match =>
        isIdLike(match) ? '<id>' : match,
    );
    result = result.replace(/(?<![\w.<>-])(?:[A-Za-z]:[\\/]|\\\\|\/)[^\s'"`<>]*[\\/][^\s'"`<>]*/g, '<path>');
    result = result.replace(
        new RegExp(`${PROTECT_START}(\\d+)${PROTECT_END}`, 'g'),
        (_match, index: string) => protectedNames[Number(index)] ?? '',
    );
    return result.length > MAX_TEXT_LENGTH ? `${result.slice(0, MAX_TEXT_LENGTH - 1)}…` : result;
}

/**
 * Shortens the file name of a stack frame: below the adapter folder to `iobroker.openepaperlink/<relative path>`,
 * below `node_modules/` from the last `node_modules/` on, Node.js internals unchanged, every other path `<path>`.
 *
 * @param fileName - file name of a frame, absolute or as given by Node.js
 * @param adapterRootOf - gives the adapter folder that contains a path, if any
 */
export function scrubFilename(fileName: string, adapterRootOf: (path: string) => string | undefined): string {
    let name = fileName.replace(/\\/g, '/').replace(/^file:\/\//, '');
    if (NODE_INTERNAL_FILE.test(name)) {
        return name;
    }
    const modules = name.lastIndexOf('/node_modules/');
    if (modules >= 0) {
        return name.slice(modules + '/node_modules/'.length);
    }
    if (/^\/[A-Za-z]:\//.test(name)) {
        name = name.slice(1);
    }
    const isAbsolute = name.startsWith('/') || /^[A-Za-z]:\//.test(name);
    if (!isAbsolute) {
        return /^[\w.-]+$/.test(name) && FILE_EXTENSION.test(name) ? name : '<path>';
    }
    const root = adapterRootOf(name);
    if (root !== undefined) {
        const normalizedRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
        if (name.startsWith(`${normalizedRoot}/`)) {
            return `${PACKAGE_NAME}/${name.slice(normalizedRoot.length + 1)}`;
        }
    }
    return '<path>';
}

/**
 * Whether a scrubbed frame file name belongs to the adapter's own code (not to one of its dependencies).
 *
 * @param scrubbedName - result of {@link scrubFilename}
 */
export function isAdapterFrame(scrubbedName: string): boolean {
    return scrubbedName.startsWith(`${PACKAGE_NAME}/`);
}

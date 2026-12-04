import {
    PACKAGE_NAME,
    isAdapterFrame,
    isRealFrameFile,
    scrubFilename,
    scrubFunctionName,
    scrubText,
    type KnownValues,
} from './scrub';

/** Frame of a Sentry stack trace, as far as it is used here. */
export interface SentryFrame {
    filename?: string;
    abs_path?: string;
    module?: string;
    function?: string;
    lineno?: number;
    colno?: number;
    in_app?: boolean;
    [key: string]: unknown;
}

/** Exception of a Sentry event, as far as it is used here. */
export interface SentryException {
    type?: string;
    value?: string;
    mechanism?: Record<string, unknown>;
    stacktrace?: { frames?: SentryFrame[] };
    [key: string]: unknown;
}

/** Sentry error event (same shape in Sentry 7 and 10), as far as it is used here. */
export interface SentryEvent {
    type?: string;
    exception?: { values?: SentryException[] };
    message?: string;
    logentry?: { message?: string; params?: unknown[] };
    tags?: Record<string, unknown>;
    contexts?: Record<string, Record<string, unknown> | undefined>;
    user?: Record<string, unknown>;
    sdk?: Record<string, unknown>;
    fingerprint?: unknown[];
    [key: string]: unknown;
}

/** Settings for {@link rebuildEvent}. */
export interface RebuildOptions {
    /** `production` or `development` */
    environment: string;
    /** values of the running instance */
    known: KnownValues;
    /** gives the adapter folder that contains a path, if any */
    adapterRootOf: (path: string) => string | undefined;
    /** original exception, whose full messages replace the values that Sentry may have cut */
    original?: unknown;
}

const KEPT_FIELDS = ['event_id', 'timestamp', 'platform', 'level', 'release', 'dist'] as const;
const KEPT_TAGS = [
    'version',
    'jsControllerVersion',
    'osPlatform',
    'nodejsVersion',
    'plugin-sentry',
    'objectDBType',
    'statesDBType',
    'area',
] as const;
const KEPT_MECHANISM = ['type', 'handled', 'source', 'exception_id', 'parent_id', 'is_exception_group'] as const;
const MAX_FUNCTION_LENGTH = 200;
const MAX_TYPE_LENGTH = 100;

function text(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
}

function pick<T extends string>(
    source: Record<string, unknown> | undefined,
    keys: readonly T[],
): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const key of keys) {
        const value = source?.[key];
        if (value !== undefined && (typeof value !== 'object' || value === null)) {
            result[key] = value;
        }
    }
    return result;
}

/**
 * Kind of installation from the `installedFrom` tag of the Sentry plugin, without the path or URL itself.
 *
 * @param value - tag value
 */
export function installedFromKind(value: unknown): string {
    const source = text(value) ?? '';
    if (/github/i.test(source)) {
        return 'github';
    }
    if (/^https?:/i.test(source)) {
        return 'url';
    }
    if (/^\d+\.\d+\.\d+/.test(source) || /^iobroker\.openepaperlink@/.test(source)) {
        return 'npm';
    }
    return source ? 'file' : 'unknown';
}

function rebuildFrame(frame: SentryFrame, options: RebuildOptions): SentryFrame {
    const filename = frame.filename ?? frame.abs_path;
    const real = filename !== undefined && isRealFrameFile(filename);
    const scrubbed =
        filename !== undefined ? (real ? scrubFilename(filename, options.adapterRootOf) : '<path>') : undefined;
    const result: SentryFrame = {};
    if (scrubbed !== undefined) {
        result.filename = scrubbed;
        result.in_app = isAdapterFrame(scrubbed);
    }
    const name = text(frame.function);
    const kept = name !== undefined && (real || filename === undefined) ? scrubFunctionName(name) : undefined;
    if (kept !== undefined) {
        result.function = scrubText(kept, options.known).slice(0, MAX_FUNCTION_LENGTH);
    }
    if (typeof frame.lineno === 'number') {
        result.lineno = frame.lineno;
    }
    if (typeof frame.colno === 'number') {
        result.colno = frame.colno;
    }
    return result;
}

function withoutCutToken(value: string | undefined): string | undefined {
    return value?.endsWith('...') ? value.replace(/\S*\.\.\.$/, '…') : value;
}

/**
 * Whether an event, as Sentry prepared it, has a stack frame in the adapter's own code; looks only at the frame file
 * names, so that foreign events in a shared process pass without further work.
 *
 * @param event - event as prepared by Sentry
 * @param adapterRootOf - gives the adapter folder that contains a path, if any
 */
export function hasOwnRawFrame(event: SentryEvent, adapterRootOf: (path: string) => string | undefined): boolean {
    return (event.exception?.values ?? []).some(exception =>
        (exception.stacktrace?.frames ?? []).some(frame => {
            const name = frame.filename ?? frame.abs_path;
            return typeof name === 'string' && isAdapterFrame(scrubFilename(name, adapterRootOf));
        }),
    );
}

function originalChain(original: unknown, count: number): Array<Error | undefined> {
    const chain: Array<Error | undefined> = new Array<Error | undefined>(count).fill(undefined);
    let current = original;
    for (let index = count - 1; index >= 0 && current instanceof Error; index--) {
        chain[index] = current;
        current = (current as { cause?: unknown }).cause;
    }
    return chain;
}

function rebuildException(
    exception: SentryException,
    options: RebuildOptions,
    original: Error | undefined,
): SentryException {
    const result: SentryException = {};
    const type = text(exception.type);
    if (type !== undefined) {
        result.type = scrubText(type, options.known).slice(0, MAX_TYPE_LENGTH);
    }
    const sameError = original !== undefined && (original.name === type || original.constructor?.name === type);
    const value = sameError ? original.message : withoutCutToken(text(exception.value));
    if (value !== undefined) {
        result.value = scrubText(value, options.known);
    }
    if (exception.mechanism) {
        result.mechanism = pick(exception.mechanism, KEPT_MECHANISM);
    }
    const frames = exception.stacktrace?.frames;
    if (Array.isArray(frames)) {
        result.stacktrace = { frames: frames.map(frame => rebuildFrame(frame, options)) };
    }
    return result;
}

/**
 * Builds a new Sentry event from an allow list: kept are identity, level, release, the scrubbed exceptions with
 * shortened frames, the scrubbed message, a few tags, operating system, runtime, trace and the anonymous installation
 * ID. Everything else (host name, breadcrumbs, request, modules, device, culture, system error context, extra data)
 * is left out. Gives `null` for events that are not errors.
 *
 * @param event - event as prepared by Sentry
 * @param options - environment, known values, adapter folder
 */
export function rebuildEvent(event: SentryEvent, options: RebuildOptions): SentryEvent | null {
    if (event.type !== undefined) {
        return null;
    }
    const result: SentryEvent = pick(event, KEPT_FIELDS);
    result.environment = options.environment;
    const values = event.exception?.values;
    if (Array.isArray(values)) {
        const chain = originalChain(options.original, values.length);
        result.exception = {
            values: values.map((exception, index) => rebuildException(exception, options, chain[index])),
        };
    }
    const message = text(event.message);
    if (message !== undefined) {
        result.message = scrubText(message, options.known);
    }
    const logentry = text(event.logentry?.message);
    if (logentry !== undefined) {
        result.logentry = { message: scrubText(logentry, options.known) };
    }
    const tags = pick(event.tags, KEPT_TAGS);
    if (event.tags && 'installedFrom' in event.tags) {
        tags.installedFrom = installedFromKind(event.tags.installedFrom);
    }
    result.tags = tags;
    const contexts: Record<string, Record<string, unknown>> = {};
    if (event.contexts?.os) {
        contexts.os = pick(event.contexts.os, ['name', 'version']);
    }
    if (event.contexts?.runtime) {
        contexts.runtime = pick(event.contexts.runtime, ['name', 'version']);
    }
    if (event.contexts?.trace) {
        contexts.trace = pick(event.contexts.trace, ['trace_id', 'span_id']);
    }
    result.contexts = contexts;
    const userId = text(event.user?.id);
    result.user = userId === undefined ? { geo: {} } : { id: userId, geo: {} };
    result.sdk = { ...pick(event.sdk, ['name', 'version']), settings: { infer_ip: 'never' } };
    if (Array.isArray(event.fingerprint) && event.fingerprint.every(part => typeof part === 'string')) {
        result.fingerprint = event.fingerprint.map(part => scrubText(part, options.known));
    }
    return result;
}

/**
 * Whether a rebuilt event has a frame of the adapter's own code.
 *
 * @param event - result of {@link rebuildEvent}
 */
export function hasAdapterFrame(event: SentryEvent): boolean {
    return (event.exception?.values ?? []).some(exception =>
        (exception.stacktrace?.frames ?? []).some(
            frame => frame.filename !== undefined && isAdapterFrame(frame.filename),
        ),
    );
}

/**
 * Key of an error for the budget: area, type, message without digits and the innermost frame of the adapter.
 *
 * @param event - result of {@link rebuildEvent}
 */
export function errorKey(event: SentryEvent): string {
    const values = event.exception?.values ?? [];
    const outer = values[values.length - 1];
    const frames = outer?.stacktrace?.frames ?? [];
    const own = [...frames].reverse().find(frame => frame.filename !== undefined && isAdapterFrame(frame.filename));
    return [
        text(event.tags?.area) ?? '',
        outer?.type ?? '',
        (outer?.value ?? event.message ?? '').replace(/\d+/g, ''),
        own ? `${own.filename}:${own.function ?? ''}` : '',
    ].join('|');
}

/**
 * Whether the frame check of the Sentry plugin of ioBroker lets a rebuilt event through: the first exception needs a
 * frame of the adapter, and its innermost frame must not be a Node.js internal (plugin-sentry `build/index.js`).
 *
 * @param event - result of {@link rebuildEvent}
 */
export function passesPluginFrameCheck(event: SentryEvent): boolean {
    const first = event.exception?.values?.[0];
    if (!first) {
        return true;
    }
    if (first.type === 'SyntaxError') {
        return false;
    }
    const frames = first.stacktrace?.frames;
    if (!Array.isArray(frames) || frames.length === 0) {
        return true;
    }
    const innermost = frames[frames.length - 1].filename;
    if (innermost && (innermost.startsWith('internal/') || innermost.startsWith('Module.'))) {
        return false;
    }
    return frames.some(
        frame =>
            !frame.function?.startsWith('Module.') &&
            !frame.filename?.startsWith('internal/') &&
            (frame.filename === undefined || frame.filename.includes(PACKAGE_NAME)),
    );
}

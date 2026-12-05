import { ExchangeError } from '../../../packages/render/src/exchange';
import { ParamError } from '../../../packages/render/src/params';
import { WriteBlockedError } from '../ap/ap-client';
import { HttpStatusError, HttpTimeoutError } from '../ap/http';

const NETWORK_CODES = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EHOSTDOWN',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
    'ECONNABORTED',
]);

const EXPECTED_NAMES = new Set([
    'HttpTimeoutError',
    'HttpStatusError',
    'WriteBlockedError',
    'TimeoutError',
    'AbortError',
    'AiServiceError',
]);

const EXPECTED_MESSAGES = new Set(['queue closed']);

const FILE_SYSTEM_CODES = ['EROFS', 'ENOSPC', 'ENOMEM', 'EIO', 'ENXIO', 'EMFILE', 'ENFILE', 'EBADF'];

function codeOf(value: unknown): string | undefined {
    if (value && typeof value === 'object' && 'code' in value) {
        const code = (value as { code?: unknown }).code;
        return typeof code === 'string' ? code : undefined;
    }
    return undefined;
}

function isNetworkCode(code: string | undefined): boolean {
    return code !== undefined && (NETWORK_CODES.has(code) || code.startsWith('UND_ERR'));
}

/**
 * Whether an error is an expected condition that is never reported: network and time-outs (also as `cause` of a
 * failed `fetch`), write guards, user input and layouts, a closed queue at shutdown.
 *
 * @param error - caught value
 */
export function isExpectedError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false;
    }
    if (
        error instanceof HttpTimeoutError ||
        error instanceof HttpStatusError ||
        error instanceof WriteBlockedError ||
        error instanceof ParamError ||
        error instanceof ExchangeError ||
        EXPECTED_NAMES.has(error.name) ||
        EXPECTED_MESSAGES.has(error.message)
    ) {
        return true;
    }
    if (isNetworkCode(codeOf(error))) {
        return true;
    }
    const cause = (error as { cause?: unknown }).cause;
    return isNetworkCode(codeOf(cause)) || (cause instanceof Error && EXPECTED_NAMES.has(cause.name));
}

/**
 * Whether an error is a programming error (`TypeError`, `ReferenceError`, `RangeError`) and not expected.
 *
 * @param error - caught value
 */
export function isProgrammingError(error: unknown): boolean {
    return (
        (error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError) &&
        !isExpectedError(error)
    );
}

/**
 * Whether the Sentry plugin of ioBroker drops an error regardless of its frames: `SyntaxError` and file system
 * errors such as `ENOSPC` (plugin-sentry `build/index.js`, event processor).
 *
 * @param error - original exception of the event
 */
export function isDroppedByPlugin(error: unknown): boolean {
    if (error instanceof SyntaxError) {
        return true;
    }
    const text = codeOf(error) ?? (error instanceof Error ? error.message : typeof error === 'string' ? error : '');
    return FILE_SYSTEM_CODES.some(fsCode => text.includes(fsCode));
}

import type { RgbImageLike } from '../../../packages/render/src/raster';
import { decodeImage } from '../content/render-input';
import { redactSecrets } from './redact';

/** Image AI services the adapter can ask. */
export type AiProvider = 'gemini' | 'openai';

/** Classes of failed requests; they decide how long the adapter waits before the next try. */
export type AiErrorKind = 'key' | 'quota' | 'rate' | 'rejected' | 'model' | 'request' | 'response' | 'unreachable';

/** A failed request to an image AI service (an expected condition, no program error). */
export class AiServiceError extends Error {
    /**
     * @param kind - class of the failure
     * @param message - cleaned message without keys
     * @param retryAfterMs - wait time the service asked for
     */
    public constructor(
        public readonly kind: AiErrorKind,
        message: string,
        public readonly retryAfterMs?: number,
    ) {
        super(message);
        this.name = 'AiServiceError';
    }
}

/** One picture request. */
export interface AiImageRequest {
    provider: AiProvider;
    model: string;
    /** OpenAI only: `low`, `medium` or `high`. */
    quality?: string;
    prompt: string;
    /** Size of the image element; the request size is derived from it. */
    width: number;
    height: number;
    key: string;
    /** Abort, e.g. when the instance stops. */
    signal?: AbortSignal;
    /** Replacement of the global `fetch`, for tests. */
    fetch?: typeof fetch;
    timeoutMs?: number;
}

/** Answer of a picture request. */
export interface AiImageResult {
    image: RgbImageLike;
    /** Estimated cost in USD from the token counts, undefined for an unknown model. */
    costUsd?: number;
}

/** Largest answer body read, in bytes. */
export const AI_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/** Largest side of a returned picture, in pixels. */
export const AI_MAX_IMAGE_SIDE = 2048;
/** Default wait for a picture, in milliseconds. */
export const AI_TIMEOUT_MS = 180_000;

/**
 * Prices in USD per million tokens (checked 05.12.2026 on the price pages of the providers). `image` is the price of
 * picture output tokens, `text` of other output tokens (including thinking), `input` of prompt tokens.
 */
export const AI_PRICES: Record<string, { input: number; text: number; image: number }> = {
    'gemini-3.1-flash-lite-image': { input: 0.25, text: 1.5, image: 30 },
    'gpt-image-2.6-flare': { input: 5, text: 5, image: 30 },
};

/** Typical cost of one picture in USD, for the confirmation in the editor. */
export const AI_TYPICAL_COST_USD: Record<string, number> = {
    'gemini-3.1-flash-lite-image': 0.034,
    'gpt-image-2.6-flare': 0.02,
};

const GEMINI_RATIOS = ['1:1', '3:2', '2:3', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
const OPENAI_MIN_AREA = 655_360;
const MODEL_ID = /^[\w.-]{1,80}$/;
const OPENAI_QUOTA_CODES = /^(credit_balance_exhausted|.*_spend_limit_exceeded|.*_usage_limit_exceeded)$/;
const GEMINI_REJECTED = new Set([
    'SAFETY',
    'PROHIBITED_CONTENT',
    'SPII',
    'BLOCKLIST',
    'IMAGE_SAFETY',
    'IMAGE_PROHIBITED_CONTENT',
    'IMAGE_OTHER',
    'IMAGE_RECITATION',
    'NO_IMAGE',
    'RECITATION',
]);
const MAX_MESSAGE = 200;

/**
 * Request size for OpenAI: edges multiples of 16, at least 655 360 pixels, side ratio of the element limited to 1:3
 * to 3:1, as small as possible.
 *
 * @param width - element width
 * @param height - element height
 */
export function openaiSize(width: number, height: number): { width: number; height: number } {
    const ratio = Math.min(3, Math.max(1 / 3, width / Math.max(1, height)));
    const h = Math.ceil(Math.sqrt(OPENAI_MIN_AREA / ratio) / 16) * 16;
    let w = Math.floor((h * ratio) / 16) * 16;
    if (w * h < OPENAI_MIN_AREA) {
        w += 16;
    }
    return { width: w, height: h };
}

/**
 * Aspect ratio for Gemini nearest to the element (smallest distance of the logarithms).
 *
 * @param width - element width
 * @param height - element height
 */
export function geminiAspect(width: number, height: number): string {
    const target = Math.log(width / Math.max(1, height));
    let best = GEMINI_RATIOS[0];
    let bestDistance = Infinity;
    for (const ratio of GEMINI_RATIOS) {
        const [a, b] = ratio.split(':').map(Number);
        const distance = Math.abs(Math.log(a / b) - target);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = ratio;
        }
    }
    return best;
}

/**
 * Size or ratio sent to the provider, part of the cache key.
 *
 * @param provider - provider
 * @param width - element width
 * @param height - element height
 */
export function requestSizeOf(provider: AiProvider, width: number, height: number): string {
    if (provider === 'openai') {
        const size = openaiSize(width, height);
        return `${size.width}x${size.height}`;
    }
    return geminiAspect(width, height);
}

function clean(text: string, key: string): string {
    const redacted = redactSecrets(text, [key]).replace(/\s+/g, ' ').trim();
    return redacted.length > MAX_MESSAGE ? `${redacted.slice(0, MAX_MESSAGE)}...` : redacted;
}

async function readLimited(response: Response): Promise<string> {
    const length = Number(response.headers.get('content-length') ?? NaN);
    if (Number.isFinite(length) && length > AI_MAX_RESPONSE_BYTES) {
        throw new AiServiceError('response', `answer has ${length} bytes, at most ${AI_MAX_RESPONSE_BYTES}`);
    }
    if (!response.body) {
        return '';
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) {
            break;
        }
        total += value.length;
        if (total > AI_MAX_RESPONSE_BYTES) {
            await reader.cancel();
            throw new AiServiceError('response', `answer is larger than ${AI_MAX_RESPONSE_BYTES} bytes`);
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
}

function parse(text: string): Record<string, unknown> | undefined {
    try {
        const value: unknown = JSON.parse(text);
        return value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : undefined;
    } catch {
        return undefined;
    }
}

function record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function retryAfter(response: Response): number | undefined {
    const seconds = Number(response.headers.get('retry-after') ?? NaN);
    return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 24 * 3600) * 1000 : undefined;
}

function decode(base64: unknown, key: string): RgbImageLike {
    if (typeof base64 !== 'string' || base64 === '') {
        throw new AiServiceError('response', 'answer without picture data');
    }
    const data = Buffer.from(base64, 'base64');
    const png = data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const jpeg = data[0] === 0xff && data[1] === 0xd8;
    if (!png && !jpeg) {
        throw new AiServiceError('response', 'picture is neither PNG nor JPEG');
    }
    try {
        return decodeImage(data, AI_MAX_IMAGE_SIDE);
    } catch (error) {
        throw new AiServiceError('response', clean(`picture not readable: ${(error as Error).message}`, key));
    }
}

function cost(model: string, input: number, text: number, image: number): number | undefined {
    const price = AI_PRICES[model];
    if (!price) {
        return undefined;
    }
    return Math.round(((input * price.input + text * price.text + image * price.image) / 1_000_000) * 1e6) / 1e6;
}

function num(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function openaiError(
    status: number,
    body: Record<string, unknown> | undefined,
    text: string,
    response: Response,
    key: string,
): AiServiceError {
    const error = record(body?.error);
    const code = typeof error.code === 'string' ? error.code : '';
    const type = typeof error.type === 'string' ? error.type : '';
    const message = clean(`OpenAI ${status}: ${typeof error.message === 'string' ? error.message : text}`, key);
    if (code === 'moderation_blocked') {
        return new AiServiceError('rejected', message);
    }
    if (status === 401) {
        return new AiServiceError('key', message);
    }
    if (status === 429) {
        return OPENAI_QUOTA_CODES.test(code) || type === 'insufficient_quota'
            ? new AiServiceError('quota', message)
            : new AiServiceError('rate', message, retryAfter(response));
    }
    if (status === 403) {
        if (/country|region|territory/i.test(message)) {
            return new AiServiceError('request', message);
        }
        return /verif/i.test(message) ? new AiServiceError('model', message) : new AiServiceError('key', message);
    }
    if (status === 404 || code === 'model_not_found') {
        return new AiServiceError('model', message);
    }
    if (status >= 500) {
        return new AiServiceError('unreachable', message);
    }
    return new AiServiceError('request', message);
}

function geminiError(
    status: number,
    body: Record<string, unknown> | undefined,
    text: string,
    response: Response,
    key: string,
): AiServiceError {
    const error = record(body?.error);
    const state = typeof error.status === 'string' ? error.status : '';
    const raw = typeof error.message === 'string' ? error.message : text;
    const details = JSON.stringify(error.details ?? []);
    const message = clean(`Gemini ${status}${state ? ` ${state}` : ''}: ${raw}`, key);
    if (status === 401 || details.includes('API_KEY_INVALID') || /api key not valid/i.test(raw)) {
        return new AiServiceError('key', message);
    }
    if (status === 402) {
        return new AiServiceError('quota', message);
    }
    if (status === 403) {
        return /billing|payment|prepay|credit|verif/i.test(raw)
            ? new AiServiceError('quota', message)
            : new AiServiceError('key', message);
    }
    if (status === 404) {
        return new AiServiceError('model', message);
    }
    if (status === 429) {
        if (/PerDay|prepay|credit|billing/i.test(details + raw)) {
            return new AiServiceError('quota', message);
        }
        const delay = /"retryDelay":"(\d+)s"/.exec(details);
        return new AiServiceError('rate', message, delay ? Number(delay[1]) * 1000 : retryAfter(response));
    }
    if (status >= 500) {
        return new AiServiceError('unreachable', message);
    }
    if (state === 'FAILED_PRECONDITION' && !/location|region|country/i.test(raw)) {
        return new AiServiceError('quota', message);
    }
    return new AiServiceError('request', message);
}

async function post(
    request: AiImageRequest,
    url: string,
    headers: Record<string, string>,
    body: unknown,
): Promise<{ status: number; text: string; json?: Record<string, unknown>; response: Response }> {
    const signals = [AbortSignal.timeout(request.timeoutMs ?? AI_TIMEOUT_MS)];
    if (request.signal) {
        signals.push(request.signal);
    }
    let response: Response;
    try {
        response = await (request.fetch ?? fetch)(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body),
            signal: AbortSignal.any(signals),
        });
    } catch (error) {
        const name = (error as Error).name;
        const why =
            name === 'TimeoutError'
                ? 'no answer in time'
                : name === 'AbortError'
                  ? 'aborted'
                  : (error as Error).message;
        throw new AiServiceError('unreachable', clean(`${request.provider} not reachable: ${why}`, request.key));
    }
    let text: string;
    try {
        text = await readLimited(response);
    } catch (error) {
        if (error instanceof AiServiceError) {
            throw error;
        }
        throw new AiServiceError(
            'unreachable',
            clean(`${request.provider} answer broke off: ${(error as Error).message}`, request.key),
        );
    }
    return { status: response.status, text, json: parse(text), response };
}

async function openai(request: AiImageRequest): Promise<AiImageResult> {
    const size = openaiSize(request.width, request.height);
    const answer = await post(
        request,
        'https://api.openai.com/v1/images/generations',
        { Authorization: `Bearer ${request.key}` },
        {
            model: request.model,
            prompt: request.prompt,
            size: `${size.width}x${size.height}`,
            quality: request.quality ?? 'low',
            n: 1,
            output_format: 'png',
        },
    );
    if (answer.status !== 200) {
        throw openaiError(answer.status, answer.json, answer.text, answer.response, request.key);
    }
    if (!answer.json) {
        throw new AiServiceError('response', 'OpenAI answer is no JSON');
    }
    const data = Array.isArray(answer.json.data) ? answer.json.data : [];
    const image = decode(record(data[0]).b64_json, request.key);
    const usage = record(answer.json.usage);
    const inputDetails = record(usage.input_tokens_details);
    const input = num(inputDetails.text_tokens) || num(usage.input_tokens);
    return { image, costUsd: cost(request.model, input, 0, num(usage.output_tokens)) };
}

async function gemini(request: AiImageRequest): Promise<AiImageResult> {
    const answer = await post(
        request,
        `https://generativelanguage.googleapis.com/v1beta/models/${request.model}:generateContent`,
        { 'x-goog-api-key': request.key },
        {
            contents: [{ parts: [{ text: request.prompt }] }],
            generationConfig: {
                responseModalities: ['IMAGE'],
                imageConfig: { aspectRatio: geminiAspect(request.width, request.height) },
            },
        },
    );
    if (answer.status !== 200) {
        throw geminiError(answer.status, answer.json, answer.text, answer.response, request.key);
    }
    if (!answer.json) {
        throw new AiServiceError('response', 'Gemini answer is no JSON');
    }
    const feedback = record(answer.json.promptFeedback);
    if (typeof feedback.blockReason === 'string') {
        throw new AiServiceError('rejected', `Gemini refused the prompt: ${feedback.blockReason}`);
    }
    const candidates = Array.isArray(answer.json.candidates) ? answer.json.candidates : [];
    const candidate = record(candidates[0]);
    const reason = typeof candidate.finishReason === 'string' ? candidate.finishReason : '';
    const parts = Array.isArray(record(candidate.content).parts) ? (record(candidate.content).parts as unknown[]) : [];
    const inline = parts.map(part => record(record(part).inlineData)).find(data => typeof data.data === 'string');
    if (!inline) {
        throw new AiServiceError('rejected', `Gemini gave no picture${reason ? ` (${reason})` : ''}`);
    }
    if (GEMINI_REJECTED.has(reason)) {
        throw new AiServiceError('rejected', `Gemini refused the picture: ${reason}`);
    }
    const image = decode(inline.data, request.key);
    const usage = record(answer.json.usageMetadata);
    const imageTokens = (Array.isArray(usage.candidatesTokensDetails) ? usage.candidatesTokensDetails : [])
        .map(record)
        .filter(detail => detail.modality === 'IMAGE')
        .reduce((sum, detail) => sum + num(detail.tokenCount), 0);
    const textTokens = Math.max(0, num(usage.candidatesTokenCount) - imageTokens) + num(usage.thoughtsTokenCount);
    return { image, costUsd: cost(request.model, num(usage.promptTokenCount), textTokens, imageTokens) };
}

/**
 * Asks an image AI service for one picture. The key goes only into a header. Every failure is an
 * {@link AiServiceError} with a cleaned message.
 *
 * @param request - provider, model, prompt, size and key
 */
export async function generateAiImage(request: AiImageRequest): Promise<AiImageResult> {
    if (!MODEL_ID.test(request.model)) {
        throw new AiServiceError('model', `model name "${clean(request.model, request.key)}" is not valid`);
    }
    return request.provider === 'openai' ? openai(request) : gemini(request);
}

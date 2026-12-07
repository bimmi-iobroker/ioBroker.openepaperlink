import { createHash } from 'node:crypto';
import { aiPaletteKey, aiPaletteNames, buildAiPrompt } from '../../../packages/render/src/ai-prompt';
import type { Rgb } from '../../../packages/render/src/colors';
import type { ImageElement, StateSnapshot } from '../../../packages/render/src/model';
import type { RgbImageLike } from '../../../packages/render/src/raster';
import { AiImageStore, fitImage, type ImageStoreHost } from './image-store';
import {
    AI_TYPICAL_COST_USD,
    AiServiceError,
    generateAiImage,
    requestSizeOf,
    type AiErrorKind,
    type AiProvider,
} from './providers';
import { redactSecrets } from './redact';

/** Instance settings of the AI picture. */
export interface AiConfig {
    aiProvider?: string;
    aiGeminiKey?: string;
    aiGeminiModel?: string;
    aiOpenaiKey?: string;
    aiOpenaiModel?: string;
    aiOpenaiQuality?: string;
    aiMaxRequestsPerDay?: number | string;
}

/** What the service needs from the adapter. */
export interface AiHost extends ImageStoreHost {
    namespace: string;
    config: AiConfig;
    log: { warn(text: string): void; info(text: string): void; debug(text: string): void };
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    /** Sends an ioBroker notification of the category `aiImage`. */
    notify?(message: string): void;
}

/** Options of the service. */
export interface AiServiceOptions {
    now?: () => number;
    /** Replacement of the request, for tests. */
    generate?: typeof generateAiImage;
}

/** Input of {@link AiService.imageFor}. */
export interface AiImageInput {
    element: ImageElement;
    palette: Record<string, Rgb>;
    /** State values for the prompt; without them only the picture shown so far is given. */
    states?: Record<string, StateSnapshot | undefined>;
    /** A new picture may be requested (a send follows or the user asked for it). */
    mayGenerate?: boolean;
    /** New motif even for a known prompt (button "new motif"). */
    fresh?: boolean;
    /** Write the picture to the element file (sends and the button). */
    writeFile?: boolean;
    /** Tag MAC: the shown picture is remembered per tag, so one layout on several tags keeps a picture for each. */
    scope?: string;
}

/** Answer of {@link AiService.imageFor}. */
export interface AiImageAnswer {
    image?: RgbImageLike;
    prompt?: string;
    /** The picture came from the cache or is the one shown before, without a request. */
    cached: boolean;
    /** A request was sent. */
    requested: boolean;
    costUsd?: number;
    error?: string;
    errorKind?: AiErrorKind;
}

/** Answer of `aiStatus`. */
export interface AiStatus {
    provider: AiProvider;
    model: string;
    hasKey: { gemini: boolean; openai: boolean };
    requestsToday: number;
    limit: number;
    blockedUntil: number;
    /** Block of the provider or the model in use (no block of a single prompt): 0 none, -1 until restart. */
    providerBlockedUntil: number;
    lastError: string;
    lastImage: number;
    typicalCostUsd?: number;
}

const DEFAULT_MODELS: Record<AiProvider, string> = {
    gemini: 'gemini-3.1-flash-lite-image',
    openai: 'gpt-image-2.6-flare',
};
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 100;
const SHORT_BLOCK_MS = 15 * 60_000;
const NOTIFIED_KINDS = new Set<AiErrorKind>(['key', 'quota', 'model']);
const FOREVER = Number.MAX_SAFE_INTEGER;
const HOUR_MS = 3600_000;

/** Result of a request after fitting and storing, shared by all callers of the same key. */
interface StoredResult {
    image: RgbImageLike;
    costUsd?: number;
    at: number;
    stored: boolean;
}

function slotOf(path: string, names: Parameters<typeof aiPaletteKey>[0], scope?: string): string {
    const slot = `${path}#${aiPaletteKey(names)}`;
    return scope ? `${slot}@${scope.toUpperCase()}` : slot;
}

function dayOf(ms: number): string {
    const date = new Date(ms);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function nextMidnight(ms: number): number {
    const date = new Date(ms);
    date.setHours(24, 0, 0, 0);
    return date.getTime();
}

/**
 * Cache key of a picture: provider, model, quality, request size, element size and finished prompt (which holds the
 * palette), as 16 hex characters.
 *
 * @param parts - parts of the key
 */
export function aiCacheKey(parts: (string | number)[]): string {
    return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);
}

/**
 * Pictures of AI picture elements: decides between the picture shown so far, the cache and a new request (switch
 * `reuse`), keeps the daily limit over restarts, blocks a provider after errors and never sends a request without
 * a key.
 */
export class AiService {
    private readonly store: AiImageStore;
    private readonly now: () => number;
    private readonly generate: typeof generateAiImage;
    private readonly blocks = new Map<string, number>();
    private readonly inFlight = new Map<string, Promise<StoredResult>>();
    private readonly abort = new AbortController();
    private readonly warned = new Map<string, number>();
    private readonly notified = new Map<string, string>();
    private day = '';
    private requestsToday = 0;
    private costToday = 0;
    private lastError = '';
    private lastImage = 0;

    /**
     * @param host - the adapter
     * @param options - clock and request replacement
     */
    public constructor(
        private readonly host: AiHost,
        options: AiServiceOptions = {},
    ) {
        this.now = options.now ?? Date.now;
        this.generate = options.generate ?? generateAiImage;
        this.store = new AiImageStore(host, host.namespace);
    }

    /** Loads the cache index and today's counters, cleans up the cache. */
    public async start(): Promise<void> {
        try {
            await this.startStore();
        } catch (error) {
            this.host.log.warn(`AI picture store not usable: ${redactSecrets((error as Error).message, this.keys)}`);
        }
    }

    private async startStore(): Promise<void> {
        await this.store.load();
        this.day = dayOf(this.now());
        const today = async (id: string): Promise<number> => {
            const state = await this.host.getStateAsync(id);
            return state && typeof state.val === 'number' && dayOf(state.ts) === this.day ? state.val : 0;
        };
        this.requestsToday = await today('ai.requestsToday');
        this.costToday = await today('ai.costToday');
        const last = await this.host.getStateAsync('ai.lastImage');
        this.lastImage = typeof last?.val === 'number' ? last.val : 0;
        await this.store.cleanUp(this.now());
        await this.writeStates();
    }

    /** Aborts running requests. */
    public stop(): void {
        this.abort.abort();
    }

    /** Provider chosen in the instance settings. */
    public get provider(): AiProvider {
        return this.host.config.aiProvider === 'openai' ? 'openai' : 'gemini';
    }

    /** Model of the chosen provider. */
    public get model(): string {
        const value = this.provider === 'openai' ? this.host.config.aiOpenaiModel : this.host.config.aiGeminiModel;
        return typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_MODELS[this.provider];
    }

    private get quality(): string {
        const value = this.host.config.aiOpenaiQuality;
        return value === 'medium' || value === 'high' ? value : 'low';
    }

    private keyOf(provider: AiProvider): string {
        const value = provider === 'openai' ? this.host.config.aiOpenaiKey : this.host.config.aiGeminiKey;
        return typeof value === 'string' ? value.trim() : '';
    }

    private get keys(): string[] {
        return [this.keyOf('gemini'), this.keyOf('openai')].filter(key => key !== '');
    }

    /** Daily limit of requests. */
    public get limit(): number {
        const value = Number(this.host.config.aiMaxRequestsPerDay);
        return Number.isFinite(value) && value >= 1 ? Math.min(MAX_LIMIT, Math.floor(value)) : DEFAULT_LIMIT;
    }

    /** State for the editor and scripts, without keys. */
    public status(): AiStatus {
        this.rollDay();
        return {
            provider: this.provider,
            model: this.model,
            hasKey: { gemini: this.keyOf('gemini') !== '', openai: this.keyOf('openai') !== '' },
            requestsToday: this.requestsToday,
            limit: this.limit,
            blockedUntil: this.blockedUntil() >= FOREVER ? -1 : this.blockedUntil(),
            providerBlockedUntil: this.providerBlockedUntil(),
            lastError: this.lastError,
            lastImage: this.lastImage,
            typicalCostUsd: AI_TYPICAL_COST_USD[this.model],
        };
    }

    /**
     * Finished prompt of an element and whether {@link imageFor} would answer it without a request (same prompt as
     * the shown picture, or a cached one with `reuse`), for the question "same prompt: new motif?" of the editor.
     *
     * @param input - element, palette and states
     * @param input.element - AI picture element
     * @param input.palette - tag palette
     * @param input.states - state values
     * @param input.scope - tag MAC, see {@link AiImageInput.scope}
     */
    public known(input: {
        element: ImageElement;
        palette: Record<string, Rgb>;
        states: Record<string, StateSnapshot | undefined>;
        scope?: string;
    }): { prompt?: string; cached: boolean } {
        const plan = this.plan(input.element, input.palette, input.states, input.scope);
        if (!plan) {
            return { cached: false };
        }
        const cached =
            this.store.has(plan.key) &&
            (this.store.lastKey(plan.slot) === plan.key ||
                input.element.ai?.reuse === true ||
                this.store.isNewerThanShown(plan.key, plan.slot));
        return { prompt: plan.prompt, cached };
    }

    private plan(
        element: ImageElement,
        palette: Record<string, Rgb>,
        states: Record<string, StateSnapshot | undefined>,
        scope?: string,
    ): { slot: string; prompt: string; key: string; provider: AiProvider; model: string; quality: string } | undefined {
        if (!element.ai) {
            return undefined;
        }
        const names = aiPaletteNames(palette);
        const slot = slotOf(element.path, names, scope);
        const prompt = buildAiPrompt(element.ai, states, names);
        if (!prompt) {
            return undefined;
        }
        const provider = this.provider;
        const model = this.model;
        const quality = provider === 'openai' ? this.quality : '';
        const w = Math.max(1, Math.round(element.w));
        const h = Math.max(1, Math.round(element.h));
        const key = aiCacheKey([provider, model, quality, requestSizeOf(provider, w, h), w, h, prompt]);
        return { slot, prompt, key, provider, model, quality };
    }

    /**
     * The picture of an AI picture element for a palette. Without states only the picture shown so far (or the
     * element file). With states: the shown picture when the prompt is unchanged; otherwise without `reuse` a cached
     * picture of this prompt stored after the slot got its picture (the editor button or another tag asked for it
     * just before), with `reuse` any cached one, else (or when there is none) a new request if `mayGenerate`, a key,
     * the daily limit and no block allow it. A failure keeps the shown picture.
     *
     * @param input - element, palette, states and permissions
     */
    public async imageFor(input: AiImageInput): Promise<AiImageAnswer> {
        const { element } = input;
        const slot = slotOf(element.path, aiPaletteNames(input.palette), input.scope);
        const shownKey = this.store.lastKey(slot);
        const shown = async (extra: Partial<AiImageAnswer> = {}): Promise<AiImageAnswer> => ({
            image:
                (await this.store.get(shownKey)) ??
                (input.states ? undefined : await this.store.elementFile(element.path)),
            cached: true,
            requested: false,
            ...extra,
        });
        if (!element.ai || !input.states) {
            return shown();
        }
        const plan = this.plan(element, input.palette, input.states, input.scope);
        if (!plan) {
            return shown({ error: 'no prompt: the source has no value or no rule matches' });
        }
        const { prompt, key, provider, model, quality } = plan;
        const w = Math.max(1, Math.round(element.w));
        const h = Math.max(1, Math.round(element.h));
        const path = input.writeFile ? element.path : undefined;
        if (!input.fresh && shownKey === key) {
            const image = await this.store.get(key);
            if (image) {
                if (path) {
                    await this.store.show(slot, key, path);
                }
                return { image, prompt, cached: true, requested: false };
            }
        }
        if (!input.fresh && element.ai.reuse !== true && this.store.isNewerThanShown(key, slot)) {
            const image = await this.store.get(key);
            if (image) {
                await this.store.show(slot, key, path).catch((error: Error) => this.storeWarning(error));
                return { image, prompt, cached: true, requested: false };
            }
        }
        if (!input.fresh && element.ai.reuse === true && this.store.has(key)) {
            const image = await this.store.get(key);
            if (image) {
                await this.store.show(slot, key, path);
                return { image, prompt, cached: true, requested: false };
            }
        }
        if (!input.mayGenerate) {
            return shown({ prompt });
        }
        const joining = this.inFlight.has(key);
        const refused = joining ? undefined : this.gate(provider, model, key);
        if (refused) {
            return shown({ prompt, error: refused.message, errorKind: refused.kind });
        }
        const pending = this.request(key, { provider, model, quality, prompt, w, h });
        pending.catch(() => undefined);
        if (!joining) {
            this.requestsToday++;
            await this.writeStates();
        }
        try {
            const result = await pending;
            if (result.stored) {
                await this.store.show(slot, key, path).catch((error: Error) => this.storeWarning(error));
            }
            if (!joining) {
                this.costToday = Math.round((this.costToday + (result.costUsd ?? 0)) * 1e6) / 1e6;
                this.lastImage = result.at;
                this.lastError = '';
                await this.writeStates();
            }
            return { image: result.image, prompt, cached: false, requested: true, costUsd: result.costUsd };
        } catch (error) {
            const failure =
                error instanceof AiServiceError
                    ? error
                    : new AiServiceError('response', redactSecrets((error as Error).message, this.keys));
            await this.onFailure(failure, provider, model, key);
            return shown({ prompt, requested: true, error: failure.message, errorKind: failure.kind });
        }
    }

    private request(
        key: string,
        input: { provider: AiProvider; model: string; quality: string; prompt: string; w: number; h: number },
    ): Promise<StoredResult> {
        const running = this.inFlight.get(key);
        if (running) {
            return running;
        }
        const promise = this.generate({
            provider: input.provider,
            model: input.model,
            quality: input.quality || undefined,
            prompt: input.prompt,
            width: input.w,
            height: input.h,
            key: this.keyOf(input.provider),
            signal: this.abort.signal,
        })
            .then(async result => {
                const image = fitImage(result.image, input.w, input.h);
                const at = this.now();
                const meta = { provider: input.provider, model: input.model, costUsd: result.costUsd };
                const stored = await this.store.put(key, image, meta, at).then(
                    () => true,
                    (error: Error) => this.storeWarning(error),
                );
                return { image, costUsd: result.costUsd, at, stored };
            })
            .finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, promise);
        return promise;
    }

    private storeWarning(error: Error): false {
        this.warnOnce('store', `AI picture store: ${redactSecrets(error.message, this.keys)}`, HOUR_MS);
        return false;
    }

    private rollDay(): void {
        const today = dayOf(this.now());
        if (today !== this.day) {
            this.day = today;
            this.requestsToday = 0;
            this.costToday = 0;
        }
    }

    private gate(provider: AiProvider, model: string, key: string): AiServiceError | undefined {
        this.rollDay();
        if (this.keyOf(provider) === '') {
            return new AiServiceError('key', `no API key for ${provider} set`);
        }
        const now = this.now();
        for (const [scope, label] of [
            [provider, provider],
            [`${provider}/${model}`, `model ${model}`],
            [`key:${key}`, 'this prompt'],
        ]) {
            const until = this.blocks.get(scope) ?? 0;
            if (until > now) {
                return new AiServiceError('rate', `${label} blocked after an error until ${this.untilText(until)}`);
            }
        }
        if (this.store.rejectedUntil(key) > now) {
            return new AiServiceError('rejected', 'this prompt was refused by the provider today');
        }
        if (this.requestsToday >= this.limit) {
            const text = `daily limit of ${this.limit} AI picture requests reached`;
            this.warnOnce('limit', text, 24 * HOUR_MS);
            return new AiServiceError('quota', text);
        }
        return undefined;
    }

    private untilText(until: number): string {
        return until >= FOREVER ? 'the instance restarts' : new Date(until).toLocaleTimeString();
    }

    private async onFailure(error: AiServiceError, provider: AiProvider, model: string, key: string): Promise<void> {
        const now = this.now();
        const shortUntil = now + (error.retryAfterMs ?? SHORT_BLOCK_MS);
        switch (error.kind) {
            case 'key':
                this.blocks.set(provider, FOREVER);
                break;
            case 'quota':
                this.blocks.set(provider, nextMidnight(now));
                break;
            case 'rate':
                this.blocks.set(provider, shortUntil);
                break;
            case 'rejected':
                await this.store.reject(key, nextMidnight(now));
                break;
            case 'model':
                this.blocks.set(`${provider}/${model}`, FOREVER);
                break;
            case 'request':
                this.blocks.set(`key:${key}`, FOREVER);
                break;
            default:
                this.blocks.set(provider, now + SHORT_BLOCK_MS);
                break;
        }
        const message = redactSecrets(error.message, this.keys);
        this.lastError = `${error.kind}: ${message}`;
        await this.writeStates();
        this.warnOnce(`kind:${error.kind}`, `AI picture: ${message}`, HOUR_MS);
        if (NOTIFIED_KINDS.has(error.kind) && this.notified.get(error.kind) !== this.day) {
            this.notified.set(error.kind, this.day);
            this.host.notify?.(`AI picture (${provider}): ${message}`);
        }
    }

    private warnOnce(id: string, text: string, everyMs: number): void {
        const now = this.now();
        if ((this.warned.get(id) ?? 0) + everyMs > now) {
            this.host.log.debug(text);
            return;
        }
        this.warned.set(id, now);
        this.host.log.warn(text);
    }

    private providerBlockedUntil(): number {
        const now = this.now();
        const ends = [this.blocks.get(this.provider), this.blocks.get(`${this.provider}/${this.model}`)].filter(
            (until): until is number => until !== undefined && until > now,
        );
        const until = ends.length > 0 ? Math.max(...ends) : 0;
        return until >= FOREVER ? -1 : until;
    }

    private blockedUntil(): number {
        const now = this.now();
        const ends = [...this.blocks.values()].filter(until => until > now);
        return ends.length > 0 ? Math.min(...ends) : 0;
    }

    private async writeStates(): Promise<void> {
        const until = this.blockedUntil();
        await this.host.setState('ai.requestsToday', this.requestsToday, true);
        await this.host.setState('ai.costToday', this.costToday, true);
        await this.host.setState('ai.lastImage', this.lastImage, true);
        await this.host.setState('ai.lastError', this.lastError, true);
        await this.host.setState('ai.blockedUntil', until >= FOREVER ? -1 : until, true);
    }
}

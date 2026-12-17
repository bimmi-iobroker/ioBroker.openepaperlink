import { runtimeTimers, type Timers } from '../timers';
import { HttpStatusError, httpRequest, type HttpRequestOptions, type HttpResponse, type MultipartBody } from './http';

export interface QueueTiming {
    timeoutMs: number;
    backoffMs: number[];
    uploadGapMs: number;
}

export const DEFAULT_TIMING: QueueTiming = {
    timeoutMs: 30_000,
    backoffMs: [2_000, 4_000, 8_000],
    uploadGapMs: 1_000,
};

export interface QueuedRequest {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    form?: Record<string, string | number>;
    multipart?: MultipartBody;
    upload?: boolean;
    maxConflictRetries?: number;
    headersOnly?: boolean;
    /** Never repeat the request after a failure, also not a GET: it starts something at the AP. */
    once?: boolean;
}

export interface RequestAttempt {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    upload: boolean;
    mac?: string;
    attempt: number;
    outcome: 'ok' | 'conflict' | 'error';
    detail?: string;
}

export type Transport = (address: string, options: HttpRequestOptions) => Promise<HttpResponse>;

/**
 * Serial request queue for one AP: one request at a time, a pause after uploads, timeouts and backoff.
 * GET requests are retried on any failure; POST requests only after a 409 "come back later", because after
 * a timeout it is unknown whether the AP already executed them. The same goes for a GET marked `once`.
 */
export class HttpQueue {
    private tail: Promise<unknown> = Promise.resolve();
    private closed = false;
    private readonly timing: QueueTiming;

    /**
     * @param address - AP address ("host" or "host:port")
     * @param timing - timeouts and backoff
     * @param onAttempt - called for every single attempt, used for accounting of uploads
     * @param transport - HTTP transport, replaceable in tests
     * @param timers - timers for timeouts, pauses and backoff
     */
    public constructor(
        private readonly address: string,
        timing: Partial<QueueTiming> = {},
        private readonly onAttempt?: (attempt: RequestAttempt) => void,
        private readonly transport: Transport = httpRequest,
        private readonly timers: Timers = runtimeTimers,
    ) {
        this.timing = { ...DEFAULT_TIMING, ...timing };
    }

    /**
     * Adds a request to the queue and resolves with the successful response.
     *
     * @param request - request description
     */
    public enqueue(request: QueuedRequest): Promise<HttpResponse> {
        if (this.closed) {
            return Promise.reject(new Error('queue closed'));
        }
        const run = this.tail.then(() => this.execute(request));
        this.tail = run.then(
            () => this.pauseAfter(request),
            () => this.pauseAfter(request),
        );
        return run;
    }

    /** Stops the queue: no new requests, no further retries. */
    public close(): void {
        this.closed = true;
    }

    private async pauseAfter(request: QueuedRequest): Promise<void> {
        if (request.upload && !this.closed) {
            await this.timers.delay(this.timing.uploadGapMs);
        }
    }

    private async execute(request: QueuedRequest): Promise<HttpResponse> {
        const maxConflict = request.maxConflictRetries ?? (request.upload ? 1 : this.timing.backoffMs.length);
        let conflicts = 0;
        let failures = 0;
        for (let attempt = 1; ; attempt++) {
            if (this.closed) {
                throw new Error('queue closed');
            }
            try {
                const response = await this.transport(this.address, {
                    method: request.method,
                    path: request.path,
                    form: request.form,
                    multipart: request.multipart,
                    timeoutMs: this.timing.timeoutMs,
                    timers: this.timers,
                    headersOnly: request.headersOnly,
                });
                if (response.status === 409) {
                    this.report(request, attempt, 'conflict', '409');
                    if (conflicts >= maxConflict) {
                        throw new HttpStatusError(409, response.body.toString('utf8'));
                    }
                    await this.timers.delay(
                        this.timing.backoffMs[Math.min(conflicts, this.timing.backoffMs.length - 1)],
                    );
                    conflicts++;
                    continue;
                }
                if (response.status >= 400) {
                    this.report(request, attempt, 'error', String(response.status));
                    throw new HttpStatusError(response.status, response.body.toString('utf8'));
                }
                this.report(request, attempt, 'ok');
                return response;
            } catch (error) {
                if (error instanceof HttpStatusError) {
                    throw error;
                }
                this.report(request, attempt, 'error', (error as Error).message);
                if (request.method !== 'GET' || request.once || failures >= this.timing.backoffMs.length) {
                    throw error;
                }
                await this.timers.delay(this.timing.backoffMs[failures]);
                failures++;
            }
        }
    }

    private report(request: QueuedRequest, attempt: number, outcome: RequestAttempt['outcome'], detail?: string): void {
        this.onAttempt?.({
            method: request.method,
            path: request.path,
            upload: !!request.upload,
            mac: requestMac(request),
            attempt,
            outcome,
            detail,
        });
    }
}

function requestMac(request: QueuedRequest): string | undefined {
    const fromForm = request.form?.mac;
    if (fromForm !== undefined) {
        return String(fromForm);
    }
    return request.multipart?.fields.find(([name]) => name === 'mac')?.[1];
}

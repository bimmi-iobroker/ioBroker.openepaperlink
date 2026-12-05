import { expect } from 'chai';
import { encodePng } from '../../../packages/render/src/node/png';
import {
    AI_MAX_RESPONSE_BYTES,
    AiServiceError,
    generateAiImage,
    geminiAspect,
    openaiSize,
    requestSizeOf,
    type AiImageRequest,
} from './providers';
import { redactSecrets } from './redact';

const OPENAI_KEY = ['sk', 'proj', 'x'.repeat(40)].join('-');
const GEMINI_KEY = `AI` + `za${'y'.repeat(35)}`;

const PNG = encodePng({ width: 4, height: 2, rgb: new Uint8Array(24).fill(200) }).toString('base64');

/** Body of a real answer (05.12.2026, OpenAI account without credit). */
const OPENAI_NO_CREDIT = {
    error: {
        message:
            'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.',
        type: 'insufficient_quota',
        param: null,
        code: 'credit_balance_exhausted',
    },
};

/** Shape of a real Gemini answer (05.12.2026, picture data replaced, usage as measured). */
const GEMINI_OK = {
    candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }] }, finishReason: 'STOP' }],
    usageMetadata: {
        promptTokenCount: 43,
        candidatesTokenCount: 1495,
        totalTokenCount: 1538,
        candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }],
    },
    modelVersion: 'gemini-3.1-flash-lite-image',
};

interface Call {
    url: string;
    init: RequestInit;
}

function fakeFetch(
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
): { fetch: typeof fetch; calls: Call[] } {
    const calls: Call[] = [];
    const fn = (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
        calls.push({ url: url as string, init: init ?? {} });
        const text = typeof body === 'string' ? body : JSON.stringify(body);
        return Promise.resolve(new Response(text, { status, headers }));
    };
    return { fetch: fn, calls };
}

function request(
    provider: 'gemini' | 'openai',
    fetchFn: typeof fetch,
    extra: Partial<AiImageRequest> = {},
): AiImageRequest {
    return {
        provider,
        model: provider === 'openai' ? 'gpt-image-2.6-flare' : 'gemini-3.1-flash-lite-image',
        quality: 'low',
        prompt: 'A cat.',
        width: 640,
        height: 384,
        key: provider === 'openai' ? OPENAI_KEY : GEMINI_KEY,
        fetch: fetchFn,
        ...extra,
    };
}

async function failure(promise: Promise<unknown>): Promise<AiServiceError> {
    try {
        await promise;
    } catch (error) {
        expect(error).to.be.instanceOf(AiServiceError);
        return error as AiServiceError;
    }
    throw new Error('no error');
}

describe('AI picture providers', () => {
    describe('sizes', () => {
        it('takes the smallest OpenAI size of at least 655 360 pixels, edges multiples of 16', () => {
            expect(openaiSize(640, 384)).to.deep.equal({ width: 1056, height: 640 });
            expect(openaiSize(296, 128)).to.deep.equal({ width: 1248, height: 544 });
            expect(openaiSize(900, 100)).to.deep.equal({ width: 1440, height: 480 });
            expect(openaiSize(100, 900)).to.deep.equal({ width: 480, height: 1408 });
            for (const [w, h] of [
                [640, 384],
                [296, 128],
                [128, 296],
                [200, 200],
                [900, 100],
            ]) {
                const size = openaiSize(w, h);
                expect(size.width % 16).to.equal(0);
                expect(size.height % 16).to.equal(0);
                expect(size.width * size.height).to.be.at.least(655_360);
            }
        });

        it('takes the nearest Gemini aspect ratio', () => {
            expect(geminiAspect(640, 384)).to.equal('16:9');
            expect(geminiAspect(296, 128)).to.equal('21:9');
            expect(geminiAspect(200, 200)).to.equal('1:1');
            expect(geminiAspect(128, 296)).to.equal('9:16');
            expect(requestSizeOf('gemini', 640, 384)).to.equal('16:9');
            expect(requestSizeOf('openai', 640, 384)).to.equal('1056x640');
        });
    });

    describe('Gemini', () => {
        it('sends the key only in the header, asks for a picture in the nearest ratio and estimates the cost', async () => {
            const fake = fakeFetch(200, GEMINI_OK);
            const result = await generateAiImage(request('gemini', fake.fetch));
            expect(result.image).to.include({ width: 4, height: 2 });
            expect(result.costUsd).to.be.closeTo(0.0341, 0.0002);
            const call = fake.calls[0];
            expect(call.url).to.equal(
                'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-image:generateContent',
            );
            expect(call.url).not.to.contain(GEMINI_KEY);
            expect((call.init.headers as Record<string, string>)['x-goog-api-key']).to.equal(GEMINI_KEY);
            const body = JSON.parse(call.init.body as string) as Record<string, unknown>;
            expect(body).to.deep.equal({
                contents: [{ parts: [{ text: 'A cat.' }] }],
                generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } },
            });
        });

        const cases: [string, number, unknown, string][] = [
            [
                'key (after docs)',
                400,
                {
                    error: {
                        status: 'INVALID_ARGUMENT',
                        message: 'API key not valid. Please pass a valid API key.',
                        details: [{ reason: 'API_KEY_INVALID' }],
                    },
                },
                'key',
            ],
            ['prepay empty (after docs)', 402, { error: { message: 'Prepay credits depleted' } }, 'quota'],
            [
                'billing (after docs)',
                403,
                { error: { status: 'PERMISSION_DENIED', message: 'Billing account not active' } },
                'quota',
            ],
            [
                'forbidden (after docs)',
                403,
                { error: { status: 'PERMISSION_DENIED', message: 'Method not allowed for this key' } },
                'key',
            ],
            [
                'daily quota (after docs)',
                429,
                {
                    error: {
                        status: 'RESOURCE_EXHAUSTED',
                        message: 'Quota exceeded',
                        details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }],
                    },
                },
                'quota',
            ],
            [
                'rate (after docs)',
                429,
                {
                    error: {
                        status: 'RESOURCE_EXHAUSTED',
                        message: 'Quota exceeded',
                        details: [{ retryDelay: '30s' }],
                    },
                },
                'rate',
            ],
            ['model (after docs)', 404, { error: { status: 'NOT_FOUND', message: 'models/x is not found' } }, 'model'],
            [
                'region (after docs)',
                400,
                {
                    error: {
                        status: 'FAILED_PRECONDITION',
                        message: 'User location is not supported for the API use.',
                    },
                },
                'request',
            ],
            [
                'precondition (after docs)',
                400,
                { error: { status: 'FAILED_PRECONDITION', message: 'Free tier not available for this model' } },
                'quota',
            ],
            [
                'bad request (after docs)',
                400,
                { error: { status: 'INVALID_ARGUMENT', message: 'Invalid aspect ratio' } },
                'request',
            ],
            ['server (after docs)', 503, { error: { status: 'UNAVAILABLE', message: 'overloaded' } }, 'unreachable'],
            ['blocked prompt (after docs)', 200, { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }, 'rejected'],
            [
                'no picture (after docs)',
                200,
                { candidates: [{ finishReason: 'NO_IMAGE', content: { parts: [{ text: 'no' }] } }] },
                'rejected',
            ],
            ['picture safety (after docs)', 200, { candidates: [{ finishReason: 'IMAGE_SAFETY' }] }, 'rejected'],
            ['no JSON', 200, '<html>', 'response'],
            [
                'not a picture',
                200,
                {
                    candidates: [
                        { content: { parts: [{ inlineData: { data: Buffer.from('GIF89a').toString('base64') } }] } },
                    ],
                },
                'response',
            ],
        ];
        for (const [name, status, body, kind] of cases) {
            it(`classes ${name} as ${kind}`, async () => {
                const error = await failure(generateAiImage(request('gemini', fakeFetch(status, body).fetch)));
                expect(error.kind).to.equal(kind);
                expect(error.message.length).to.be.at.most(204);
            });
        }

        it('takes the retry delay of a rate limit', async () => {
            const error = await failure(generateAiImage(request('gemini', fakeFetch(429, cases[5][2]).fetch)));
            expect(error.retryAfterMs).to.equal(30_000);
        });
    });

    describe('OpenAI', () => {
        it('sends the key only in the header and asks for a PNG in the derived size', async () => {
            const fake = fakeFetch(200, {
                data: [{ b64_json: PNG }],
                usage: { input_tokens: 50, output_tokens: 400, input_tokens_details: { text_tokens: 50 } },
            });
            const result = await generateAiImage(request('openai', fake.fetch));
            expect(result.costUsd).to.be.closeTo((50 * 5 + 400 * 30) / 1e6, 1e-6);
            const call = fake.calls[0];
            expect(call.url).to.equal('https://api.openai.com/v1/images/generations');
            expect((call.init.headers as Record<string, string>).Authorization).to.equal(`Bearer ${OPENAI_KEY}`);
            expect(JSON.parse(call.init.body as string)).to.deep.equal({
                model: 'gpt-image-2.6-flare',
                prompt: 'A cat.',
                size: '1056x640',
                quality: 'low',
                n: 1,
                output_format: 'png',
            });
        });

        it('classes the real answer of an account without credit as quota', async () => {
            const error = await failure(generateAiImage(request('openai', fakeFetch(429, OPENAI_NO_CREDIT).fetch)));
            expect(error.kind).to.equal('quota');
            expect(error.message).to.contain('no credits remaining');
        });

        const cases: [string, number, unknown, string][] = [
            [
                'wrong key (after docs)',
                401,
                {
                    error: {
                        message: `Incorrect API key provided: ${OPENAI_KEY.slice(0, 12)}...`,
                        code: 'invalid_api_key',
                    },
                },
                'key',
            ],
            [
                'spend limit (after docs)',
                429,
                { error: { code: 'org_spend_limit_exceeded', message: 'limit' } },
                'quota',
            ],
            ['rate (after docs)', 429, { error: { code: 'rate_limit_exceeded', message: 'slow down' } }, 'rate'],
            ['moderation (after docs)', 400, { error: { code: 'moderation_blocked', message: 'blocked' } }, 'rejected'],
            [
                'region (after docs)',
                403,
                {
                    error: {
                        code: 'unsupported_country_region_territory',
                        message: 'Country, region, or territory not supported',
                    },
                },
                'request',
            ],
            [
                'verification (after docs)',
                403,
                { error: { message: 'Your organization must be verified to use the model' } },
                'model',
            ],
            [
                'model (after docs)',
                404,
                { error: { code: 'model_not_found', message: 'The model does not exist' } },
                'model',
            ],
            ['bad request (after docs)', 400, { error: { code: 'invalid_value', message: 'Invalid size' } }, 'request'],
            ['server (after docs)', 500, { error: { message: 'server error' } }, 'unreachable'],
            ['answer without picture', 200, { data: [{}] }, 'response'],
        ];
        for (const [name, status, body, kind] of cases) {
            it(`classes ${name} as ${kind}`, async () => {
                const error = await failure(generateAiImage(request('openai', fakeFetch(status, body).fetch)));
                expect(error.kind).to.equal(kind);
                expect(error.message).not.to.contain(OPENAI_KEY.slice(0, 12));
            });
        }

        it('takes Retry-After of a rate limit', async () => {
            const fake = fakeFetch(429, { error: { code: 'rate_limit_exceeded' } }, { 'retry-after': '20' });
            expect((await failure(generateAiImage(request('openai', fake.fetch)))).retryAfterMs).to.equal(20_000);
        });
    });

    describe('limits', () => {
        it('refuses an answer above the size limit before reading it', async () => {
            const fake = fakeFetch(200, '{}', { 'content-length': String(AI_MAX_RESPONSE_BYTES + 1) });
            expect((await failure(generateAiImage(request('gemini', fake.fetch)))).kind).to.equal('response');
        });

        it('stops reading a body without length above the limit', async () => {
            const big = 'x'.repeat(AI_MAX_RESPONSE_BYTES + 10);
            expect((await failure(generateAiImage(request('gemini', fakeFetch(200, big).fetch)))).kind).to.equal(
                'response',
            );
        });

        it('refuses a picture larger than 2048 pixels per side', async () => {
            const wide = encodePng({ width: 2049, height: 1, rgb: new Uint8Array(2049 * 3) }).toString('base64');
            const body = { candidates: [{ content: { parts: [{ inlineData: { data: wide } }] } }] };
            expect((await failure(generateAiImage(request('gemini', fakeFetch(200, body).fetch)))).kind).to.equal(
                'response',
            );
        });

        it('reports a timeout and an abort as unreachable', async () => {
            const hanging = ((_url: string, init?: RequestInit) =>
                new Promise((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
                })) as typeof fetch;
            const timeout = await failure(generateAiImage(request('gemini', hanging, { timeoutMs: 20 })));
            expect(timeout.kind).to.equal('unreachable');
            expect(timeout.message).to.contain('no answer in time');
            const controller = new AbortController();
            const pending = generateAiImage(request('gemini', hanging, { signal: controller.signal }));
            controller.abort();
            expect((await failure(pending)).kind).to.equal('unreachable');
        });

        it('refuses a model name that could change the address', async () => {
            const fake = fakeFetch(200, GEMINI_OK);
            const error = await failure(generateAiImage(request('gemini', fake.fetch, { model: '../x?y' })));
            expect(error.kind).to.equal('model');
            expect(fake.calls).to.have.length(0);
        });
    });

    describe('redaction', () => {
        it('removes the configured keys exactly and key-like texts by pattern', () => {
            const foreign = `sk` + `-${'z'.repeat(20)}`;
            expect(redactSecrets(`a ${OPENAI_KEY} b ${GEMINI_KEY} c ${foreign}`, [OPENAI_KEY])).to.equal(
                'a *** b *** c ***',
            );
            expect(redactSecrets('custom-secret-value here', ['custom-secret-value'])).to.equal('*** here');
            expect(redactSecrets('short', ['abc'])).to.equal('short');
        });
    });
});

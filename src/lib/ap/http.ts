import { runtimeTimers, type Timers } from '../timers';
import * as http from 'node:http';
import { gunzipSync } from 'node:zlib';

export interface HttpResponse {
    status: number;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
}

export class HttpTimeoutError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = 'HttpTimeoutError';
    }
}

export class HttpStatusError extends Error {
    public constructor(
        public readonly status: number,
        public readonly body: string,
    ) {
        super(`HTTP ${status}${body ? `: ${body.slice(0, 200)}` : ''}`);
        this.name = 'HttpStatusError';
    }
}

export interface MultipartFile {
    field: string;
    filename: string;
    contentType: string;
    data: Uint8Array;
}

export interface MultipartBody {
    fields: [string, string][];
    file: MultipartFile;
}

export interface HttpRequestOptions {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    form?: Record<string, string | number>;
    multipart?: MultipartBody;
    timeoutMs: number;
    timers?: Timers;
    /** Resolve with status and headers only (empty body) and close the connection without reading the body. */
    headersOnly?: boolean;
}

/**
 * Builds a multipart/form-data body; the fields come first in the given order, the file last.
 *
 * @param body - fields and file
 * @param boundary - boundary text
 */
export function buildMultipart(body: MultipartBody, boundary: string): Buffer {
    const parts: Buffer[] = [];
    for (const [name, value] of body.fields) {
        parts.push(
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'),
        );
    }
    const file = body.file;
    parts.push(
        Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
            'utf8',
        ),
        Buffer.from(file.data),
        Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
    );
    return Buffer.concat(parts);
}

/**
 * Splits "host" or "host:port" into its parts.
 *
 * @param address - AP address as configured
 */
export function parseHostPort(address: string): { host: string; port: number } {
    const trimmed = address
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, '');
    const match = /^(.+?)(?::(\d+))?$/.exec(trimmed);
    if (!match) {
        throw new Error(`Invalid AP address: ${address}`);
    }
    return { host: match[1], port: match[2] ? Number(match[2]) : 80 };
}

/**
 * Sends a single HTTP request on its own socket. The AP firmware may answer a request twice on the same socket,
 * so the first complete response wins and anything after it is ignored.
 *
 * @param address - AP address ("host" or "host:port")
 * @param options - request options
 */
export function httpRequest(address: string, options: HttpRequestOptions): Promise<HttpResponse> {
    const { host, port } = parseHostPort(address);
    const boundary = `----oepl${Date.now().toString(16)}${Math.floor(Math.random() * 0xffffff).toString(16)}`;
    const body: string | Buffer | undefined = options.multipart
        ? buildMultipart(options.multipart, boundary)
        : options.form
          ? new URLSearchParams(stringifyForm(options.form)).toString()
          : undefined;
    const contentType = options.multipart
        ? `multipart/form-data; boundary=${boundary}`
        : 'application/x-www-form-urlencoded';
    const timers = options.timers ?? runtimeTimers;
    return new Promise((resolve, reject) => {
        let settled = false;
        let timer: unknown = undefined;
        const finish = (error: Error | null, response?: HttpResponse): void => {
            if (settled) {
                return;
            }
            settled = true;
            timers.clearTimeout(timer);
            if (error) {
                reject(error);
            } else {
                resolve(response!);
            }
        };
        const req = http.request(
            {
                host,
                port,
                path: options.path,
                method: options.method,
                agent: false,
                headers: {
                    Connection: 'close',
                    'Accept-Encoding': 'gzip',
                    ...(body !== undefined
                        ? {
                              'Content-Type': contentType,
                              'Content-Length': Buffer.byteLength(body),
                          }
                        : {}),
                },
            },
            res => {
                if (options.headersOnly) {
                    finish(null, { status: res.statusCode ?? 0, headers: res.headers, body: Buffer.alloc(0) });
                    req.destroy();
                    return;
                }
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('end', () => {
                    let data = Buffer.concat(chunks);
                    if (res.headers['content-encoding'] === 'gzip' || (data[0] === 0x1f && data[1] === 0x8b)) {
                        try {
                            data = gunzipSync(data);
                        } catch (error) {
                            finish(error as Error);
                            return;
                        }
                    }
                    finish(null, { status: res.statusCode ?? 0, headers: res.headers, body: data });
                    req.destroy();
                });
                res.on('error', error => finish(error));
            },
        );
        timer = timers.setTimeout(() => {
            finish(new HttpTimeoutError(`${options.method} ${options.path} timed out after ${options.timeoutMs} ms`));
            req.destroy();
        }, options.timeoutMs);
        req.on('error', error => finish(error));
        if (body !== undefined) {
            req.write(body);
        }
        req.end();
    });
}

function stringifyForm(form: Record<string, string | number>): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(form)) {
        result[key] = String(value);
    }
    return result;
}

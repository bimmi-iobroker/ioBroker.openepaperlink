import { AiServiceError } from '../ai/providers';
import { expect } from 'chai';
import { ExchangeError } from '../../../packages/render/src/exchange';
import { ParamError } from '../../../packages/render/src/params';
import { WriteBlockedError } from '../ap/ap-client';
import { HttpStatusError, HttpTimeoutError } from '../ap/http';
import { isDroppedByPlugin, isExpectedError, isProgrammingError } from './expected';

const withCode = (error: Error, code: string): Error => Object.assign(error, { code });

describe('isExpectedError', () => {
    it('treats network codes as expected, also as cause of a failed fetch', () => {
        for (const code of [
            'ECONNREFUSED',
            'ECONNRESET',
            'ETIMEDOUT',
            'EHOSTUNREACH',
            'ENOTFOUND',
            'EAI_AGAIN',
            'EPIPE',
        ]) {
            expect(isExpectedError(withCode(new Error(code), code)), code).to.equal(true);
        }
        expect(isExpectedError(withCode(new Error('x'), 'UND_ERR_SOCKET'))).to.equal(true);
        const fetchFailed = new TypeError('fetch failed', { cause: withCode(new Error('connect'), 'ECONNREFUSED') });
        expect(isExpectedError(fetchFailed)).to.equal(true);
        expect(isProgrammingError(fetchFailed)).to.equal(false);
    });

    it('treats time-outs, aborts and own error classes as expected', () => {
        const timeout = new Error('t');
        timeout.name = 'TimeoutError';
        const abort = new Error('a');
        abort.name = 'AbortError';
        const errors = [
            new HttpTimeoutError('slow'),
            new HttpStatusError(500, 'x'),
            new WriteBlockedError('blocked'),
            new ParamError([]),
            new ExchangeError([]),
            new AiServiceError('quota', 'no credit'),
            timeout,
            abort,
            new Error('queue closed'),
            new TypeError('fetch failed', { cause: timeout }),
        ];
        for (const error of errors) {
            expect(isExpectedError(error), error.name).to.equal(true);
        }
    });

    it('does not treat other errors as expected', () => {
        expect(isExpectedError(new TypeError('x is undefined'))).to.equal(false);
        expect(isExpectedError(new Error('something'))).to.equal(false);
        expect(isExpectedError('text')).to.equal(false);
        expect(isExpectedError(undefined)).to.equal(false);
    });
});

describe('isProgrammingError', () => {
    it('accepts TypeError, ReferenceError and RangeError only', () => {
        expect(isProgrammingError(new TypeError('x'))).to.equal(true);
        expect(isProgrammingError(new ReferenceError('x'))).to.equal(true);
        expect(isProgrammingError(new RangeError('x'))).to.equal(true);
        expect(isProgrammingError(new Error('x'))).to.equal(false);
        expect(isProgrammingError(new SyntaxError('x'))).to.equal(false);
        expect(isProgrammingError('x')).to.equal(false);
    });
});

describe('isDroppedByPlugin', () => {
    it('drops syntax and file system errors like the Sentry plugin', () => {
        expect(isDroppedByPlugin(new SyntaxError('Unexpected token'))).to.equal(true);
        expect(isDroppedByPlugin(withCode(new Error('write'), 'ENOSPC'))).to.equal(true);
        expect(isDroppedByPlugin(new Error('EROFS: read-only file system'))).to.equal(true);
        expect(isDroppedByPlugin('EMFILE')).to.equal(true);
        expect(isDroppedByPlugin(new TypeError('x'))).to.equal(false);
        expect(isDroppedByPlugin(undefined)).to.equal(false);
    });
});

import { expect } from 'chai';
import { probeSummary } from './probe-status';

const t = (key: string, ...args: (string | number)[]): string =>
    args.reduce<string>((text, arg) => text.replace('%s', String(arg)), `T:${key}`);
const NOW = Date.UTC(2026, 11, 6, 17, 0, 0);

describe('probe status', () => {
    it('reports a blocked, failed or skipped probe', () => {
        expect(probeSummary(t, { ok: false, code: 'blocked' }, NOW, 'en')).to.deep.equal({
            severity: 'warning',
            text: 'T:Writing blocked',
        });
        expect(probeSummary(t, { ok: false, error: 'upload failed' }, NOW, 'en')).to.deep.equal({
            severity: 'error',
            text: 'upload failed',
        });
        expect(probeSummary(t, { ok: true, skipped: 'unchanged' }, NOW, 'en')).to.deep.equal({
            severity: 'warning',
            text: 'T:Not sent: unchanged',
        });
    });

    it('waits for the next check-in, with the expected time when known', () => {
        expect(probeSummary(t, { ok: true }, NOW, 'en').text).to.equal('T:Waiting for the next check-in');
        expect(probeSummary(t, { ok: true, expectedAt: NOW + 44_000 }, NOW, 'en').text).to.match(
            /^T:Waiting for the next check-in, expected in 44 sec\. \(/,
        );
    });
});

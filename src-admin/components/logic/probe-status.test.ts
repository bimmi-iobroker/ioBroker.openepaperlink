import { expect } from 'chai';
import { formatBytes } from './format';
import type { LayoutRead } from './content-form';
import { contentWarningLines, dialogWarnings, probeLock, probeProgress, probeSummary } from './probe-status';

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
            text: 'T:Not sent: the tag already shows this content. The data point cmd.send sends it again.',
        });
    });

    it('keeps an unknown reason as it is (UA-21)', () => {
        expect(probeSummary(t, { ok: true, skipped: 'apSleep' }, NOW, 'en').text).to.equal('T:Not sent: apSleep');
    });
});

describe('probe status with way, size and time (UA-05)', () => {
    it('names the way, the size and the estimated render time of a sent probe', () => {
        expect(probeSummary(t, { ok: true, path: 'json', bytes: 307, renderEstimate: 0.42 }, NOW, 'en')).to.deep.equal({
            severity: 'info',
            text: `T:Sent as JSON (${formatBytes(307, 'en')}, about 0.4 s at the AP)`,
        });
        expect(
            probeSummary(t, { ok: true, path: 'image', bytes: 900, jpegBytes: 12_300, renderEstimate: 2.08 }, NOW, 'de')
                .text,
        ).to.equal(`T:Sent as image (JPEG ${formatBytes(12_300, 'de')}, about 2,1 s at the AP)`);
    });

    it('says that a queued probe goes out after the running transfer', () => {
        expect(probeSummary(t, { ok: true, queued: true }, NOW, 'en').text).to.equal(
            'T:Queued, goes out after the running transfer',
        );
    });
});

describe('probe progress (UA-05)', () => {
    const SENT = NOW - 60_000;

    it('waits with the expected time, then reports shown after the send or the error', () => {
        const waiting = { contentState: 'waiting', lastShown: SENT, lastError: '', expectedAt: NOW + 44_000 };
        expect(probeProgress(t, waiting, SENT, NOW, 'en')).to.include({ severity: 'info', done: false });
        expect(probeProgress(t, waiting, SENT, NOW, 'en').text).to.match(
            /^T:Waiting for the next check-in, expected in 44 sec\./,
        );
        expect(probeProgress(t, { ...waiting, expectedAt: null }, SENT, NOW, 'en').text).to.equal(
            'T:Waiting for the next check-in',
        );
        expect(probeProgress(t, { ...waiting, contentState: 'shown' }, SENT, NOW, 'en').done).to.equal(false);
        const shown = probeProgress(t, { ...waiting, contentState: 'shown', lastShown: NOW }, SENT, NOW, 'en');
        expect(shown).to.include({ severity: 'success', done: true });
        expect(shown.text).to.match(/^T:Shown at /);
        expect(probeProgress(t, { ...waiting, contentState: 'shown', lastShown: NOW }, null, NOW, 'en').done).to.equal(
            true,
        );
        expect(
            probeProgress(t, { ...waiting, contentState: 'error', lastError: 'upload failed' }, SENT, NOW, 'en'),
        ).to.deep.equal({
            severity: 'error',
            text: 'T:Error: upload failed',
            done: true,
        });
    });
});

describe('content warning in the tag dialog (UA-08)', () => {
    it('translates every part and keeps an unknown one', () => {
        expect(contentWarningLines(t, 'missing: a.0.x, a.0.y; noValue: b.0.z; other')).to.deep.equal([
            'T:States that do not exist: a.0.x, a.0.y',
            'T:States without a value yet: b.0.z',
            'other',
        ]);
        expect(contentWarningLines(t, '')).to.deep.equal([]);
    });
});

describe('warnings of the tag dialog with a missing layout (D27, D32)', () => {
    const MISSING = 'T:The assigned layout "kitchen" does not exist any more. Please choose another one.';
    const warning = 'layoutMissing: kitchen; missing: a.0.x; noValue: b.0.z';
    const notFound = (id: string): LayoutRead['answer'] => ({
        ok: false,
        code: 'notFound',
        error: `layout ${id} not found`,
    });

    it('names the missing layout once and leaves no empty warning', () => {
        expect(
            dialogWarnings(t, { warning, saved: 'kitchen', chosen: 'kitchen', answer: notFound('kitchen') }),
        ).to.deep.equal({ layout: [MISSING], content: undefined });
    });

    it('names the missing layout before the answer of the adapter and before the check of the adapter', () => {
        expect(dialogWarnings(t, { warning, saved: 'kitchen', chosen: 'kitchen' }).layout).to.deep.equal([MISSING]);
        expect(
            dialogWarnings(t, { warning: '', saved: 'kitchen', chosen: 'kitchen', answer: notFound('kitchen') }).layout,
        ).to.deep.equal([MISSING]);
    });

    it('keeps the warning of the saved layout while another unreadable layout is chosen', () => {
        expect(
            dialogWarnings(t, { warning, saved: 'kitchen', chosen: 'hall', answer: notFound('hall') }),
        ).to.deep.equal({ layout: [MISSING, 'T:Layout could not be read: layout hall not found'], content: undefined });
    });

    it('keeps the warning without a check of the adapter (content of the AP) when the dialog has found it missing', () => {
        const state = { warning: '', saved: 'kitchen', gone: 'kitchen' };
        expect(dialogWarnings(t, { ...state, chosen: 'hall', answer: { ok: true } }).layout).to.deep.equal([MISSING]);
        expect(dialogWarnings(t, { ...state, chosen: 'kitchen', answer: notFound('kitchen') }).layout).to.deep.equal([
            MISSING,
        ]);
        expect(dialogWarnings(t, { ...state, saved: 'hall', chosen: 'hall', answer: { ok: true } }).layout).to.equal(
            undefined,
        );
    });

    it('keeps the warning of the saved layout while a readable layout is chosen', () => {
        expect(dialogWarnings(t, { warning, saved: 'kitchen', chosen: 'hall', answer: { ok: true } })).to.deep.equal({
            layout: [MISSING],
            content: undefined,
        });
    });

    it('drops the warning of the old layout with saving, also the states of the old layout', () => {
        expect(dialogWarnings(t, { warning, saved: 'hall', chosen: 'hall', answer: { ok: true } })).to.deep.equal({
            layout: undefined,
            content: undefined,
        });
        expect(
            dialogWarnings(t, { warning, saved: 'hall', chosen: 'hall', answer: notFound('hall') }).layout,
        ).to.deep.equal(['T:The assigned layout "hall" does not exist any more. Please choose another one.']);
    });

    it('keeps the other parts of the warning', () => {
        expect(
            dialogWarnings(t, { warning: 'missing: a.0.x', saved: 'hall', chosen: 'hall', answer: { ok: true } }),
        ).to.deep.equal({ layout: undefined, content: ['T:States that do not exist: a.0.x'] });
        expect(
            dialogWarnings(t, { warning: `${warning}; other`, saved: 'kitchen', chosen: 'kitchen' }).content,
        ).to.deep.equal(['other']);
    });
});

describe('lock of "Send probe" with a reason (D28)', () => {
    it('says that unsaved changes must be saved first', () => {
        expect(probeLock(t, { busy: false, dirty: true, savedLayout: 'a' })).to.deep.equal({
            locked: true,
            reason: 'T:Save the assignment first; the probe sends the saved assignment.',
        });
    });

    it('says that a layout must be assigned and saved first', () => {
        expect(probeLock(t, { busy: false, dirty: false, savedLayout: '' })).to.deep.equal({
            locked: true,
            reason: 'T:Assign and save a layout first.',
        });
    });

    it('gives no reason while an action runs and none when the probe can go', () => {
        expect(probeLock(t, { busy: true, dirty: false, savedLayout: 'a' })).to.deep.equal({
            locked: true,
            reason: '',
        });
        expect(probeLock(t, { busy: false, dirty: false, savedLayout: 'a' })).to.deep.equal({
            locked: false,
            reason: '',
        });
    });
});

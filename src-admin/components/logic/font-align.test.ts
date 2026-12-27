import { expect } from 'chai';
import type {
    ApFontsView,
    ApView,
    FontOverviewRow,
    FontPlanAp,
    FontPlanState,
    PlanFontUploadAnswer,
} from '../../../src/lib/ui/ui-types';
import {
    alignItem,
    alignRows,
    apsNotReady,
    runAlignment,
    sortedRows,
    spaceAfter,
    type FontRequest,
} from './font-align';

const MIN = 512;

function row(name: string, extra: Partial<FontOverviewRow> = {}): FontOverviewRow {
    return {
        name,
        kind: 'bundled',
        bytes: 100,
        outdated: false,
        uploadable: true,
        usedBy: [],
        aps: [],
        differs: true,
        ...extra,
    };
}

function planAp(apKey: string, state: FontPlanState, fsFree = 1000, filesize = 100): FontPlanAp {
    const existing = state === 'present' || state === 'replace' || state === 'conflict' ? { filesize, md5: 'm' } : null;
    return { apKey, fsFree, fsFreeAfter: fsFree - 100, existing, state };
}

function plan(name: string, states: FontPlanState[], token = `t-${name}`, fsFree = 1000): PlanFontUploadAnswer {
    return {
        ok: true,
        name,
        path: '',
        bytes: 100,
        md5: 'x',
        minFreeAfter: MIN,
        aps: states.map((state, i) => planAp(`ap${i + 1}`, state, fsFree)),
        token,
    };
}

const USED = { usedBy: [{ id: 'l', name: 'L' }] };

/** Adapter that answers `uploadFont` by name and notes what was asked. */
function adapter(
    uploads: Record<string, object[]>,
    plans: Record<string, object> = {},
): { request: FontRequest; calls: string[] } {
    const calls: string[] = [];
    const request = ((command: string, message: { name: string; token?: string }) => {
        calls.push(`${command} ${message.name} ${message.token ?? ''}`.trim());
        return Promise.resolve(command === 'uploadFont' ? uploads[message.name].shift() : plans[message.name]);
    }) as unknown as FontRequest;
    return { request, calls };
}

const answer = (results: string[]): object => ({
    ok: results.every(result => result === 'uploaded' || result === 'present'),
    results: results.map((result, i) => ({ apKey: `ap${i + 1}`, result })),
});

describe('font alignment', () => {
    it('plans only files the adapter has and an AP lacks', () => {
        const rows = [row('a'), row('b', { uploadable: false }), row('c', { differs: false })];
        expect(alignRows(rows).map(entry => entry.name)).to.deep.equal(['a']);
    });

    it('suggests fonts a layout uses or another AP has, and nothing an AP refuses', () => {
        expect(alignItem(row('a', USED), plan('a', ['upload', 'upload']))?.suggested).to.equal(true);
        expect(alignItem(row('a'), plan('a', ['present', 'upload']))?.suggested).to.equal(true);
        expect(alignItem(row('a'), plan('a', ['upload', 'upload']))?.suggested).to.equal(false);
        expect(alignItem(row('a', USED), plan('a', ['conflict', 'upload']))).to.deep.include({
            refusal: 'conflict',
            suggested: false,
        });
        expect(alignItem(row('a', USED), plan('a', ['noSpace', 'upload']))?.refusal).to.equal('noSpace');
        expect(alignItem(row('a'), plan('a', ['present', 'present']))).to.equal(undefined);
        expect(alignItem(row('a'), { ok: false, error: 'no' })).to.deep.include({ refusal: 'planFailed', error: 'no' });
    });

    it('is held back by an AP that is offline or whose list was never read', () => {
        const fonts = [
            { apKey: 'a', known: true },
            { apKey: 'b', known: false },
            { apKey: 'c', known: true },
        ] as ApFontsView[];
        const aps = [
            { key: 'a', online: true },
            { key: 'b', online: true },
            { key: 'c', online: false },
        ] as ApView[];
        expect(apsNotReady(fonts, aps)).to.deep.equal(['b', 'c']);
        expect(apsNotReady(fonts.slice(0, 1), aps)).to.deep.equal([]);
    });

    it('adds up the space of all chosen fonts', () => {
        const items = ['a', 'b'].map(name => alignItem(row(name, USED), plan(name, ['upload', 'present'], '', 700))!);
        expect(spaceAfter(items, new Set(['a']))).to.deep.equal({ free: { ap1: 600, ap2: 700 }, tooLittle: [] });
        expect(spaceAfter(items, new Set(['a', 'b']))).to.deep.equal({
            free: { ap1: 500, ap2: 700 },
            tooLittle: ['ap1'],
        });
        const replaced = alignItem(row('c'), plan('c', ['replace', 'present']))!;
        expect(spaceAfter([replaced], new Set(['c'])).free.ap1).to.equal(1000);
    });

    it('ignores the space of an AP that gets no font', () => {
        const item = alignItem(row('a', USED), plan('a', ['upload', 'present'], '', 700))!;
        item.aps[1].fsFree = 100;
        expect(spaceAfter([item], new Set(['a'])).tooLittle).to.deep.equal([]);
    });

    it('uploads with the tokens of the plans that were shown', async () => {
        const items = ['a', 'b'].map(name => alignItem(row(name), plan(name, ['upload', 'present']))!);
        const { request, calls } = adapter({
            a: [answer(['uploaded', 'present'])],
            b: [answer(['uploaded', 'present'])],
        });
        const seen: number[] = [];
        const results = await runAlignment(items, request, index => seen.push(index));
        expect(results.map(entry => entry.result)).to.deep.equal(['done', 'done']);
        expect(calls).to.deep.equal(['uploadFont a t-a', 'uploadFont b t-b']);
        expect(seen).to.deep.equal([0, 1]);
    });

    it('goes on after a refused font and stops after a failed transfer', async () => {
        const items = ['a', 'b', 'c'].map(name => alignItem(row(name), plan(name, ['upload', 'upload']))!);
        const { request, calls } = adapter({
            a: [answer(['conflict', 'skipped'])],
            b: [answer(['uploaded', 'error'])],
            c: [answer(['uploaded', 'uploaded'])],
        });
        const results = await runAlignment(items, request);
        expect(results.map(entry => entry.result)).to.deep.equal(['refused', 'failed', 'notTried']);
        expect(calls).to.have.length(2);
    });

    it('stops when the adapter does not answer', async () => {
        const items = ['a', 'b'].map(name => alignItem(row(name), plan(name, ['upload']))!);
        const { request } = adapter({ a: [{ ok: false, error: 'No answer from the adapter' }] });
        const results = await runAlignment(items, request);
        expect(results.map(entry => entry.result)).to.deep.equal(['failed', 'notTried']);
        expect(results[0].error).to.equal('No answer from the adapter');
    });

    it('plans an expired font again and uploads only what was shown', async () => {
        const expired = { ok: false, code: 'confirm' };
        const items = ['a', 'b'].map(name => alignItem(row(name), plan(name, ['upload', 'upload']))!);
        const { request, calls } = adapter(
            { a: [expired, answer(['uploaded', 'uploaded'])], b: [expired] },
            { a: plan('a', ['upload', 'upload'], 'new'), b: plan('b', ['present', 'upload'], 'new') },
        );
        const results = await runAlignment(items, request);
        expect(results.map(entry => entry.result)).to.deep.equal(['done', 'changed']);
        expect(calls).to.deep.equal([
            'uploadFont a t-a',
            'planFontUpload a',
            'uploadFont a new',
            'uploadFont b t-b',
            'planFontUpload b',
        ]);
    });

    it('sorts fonts that differ to the top, then by origin', () => {
        const rows = [
            row('z', { kind: 'foreign', differs: true }),
            row('b', { differs: false }),
            row('c', { kind: 'generated' }),
            row('a', { kind: 'foreign', differs: false }),
        ];
        expect(sortedRows(rows).map(entry => entry.name)).to.deep.equal(['c', 'z', 'b', 'a']);
    });
});

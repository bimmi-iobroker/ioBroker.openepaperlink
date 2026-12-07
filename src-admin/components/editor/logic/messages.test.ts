import { expect } from 'chai';
import { CENTER_CROSS_KEY, hiddenNotesKey, readPref, writePref, type PrefStorage } from './device-prefs';
import { DEFAULT_LIMITS, type CompileResult } from '../../../../packages/render/src/index';
import {
    importNoteText,
    importResultText,
    jpegText,
    MESSAGE_KEYS,
    pathText,
    reasonText,
    visibleNotes,
} from './messages';

const t = (key: string, ...args: (string | number)[]): string => {
    let index = 0;
    return `[${key.replace(/%s/g, () => String(args[index++]))}]`;
};

describe('editor messages', () => {
    it('translates renderer reasons, also with the id of a group member', () => {
        expect(reasonText(t, 'layout size 296x128 differs from tag 384x168')).to.equal(
            '[Layout size 296x128 differs from the tag 384x168]',
        );
        expect(reasonText(t, 'title: text shortened to fit')).to.equal('title: [Text shortened to fit]');
        expect(reasonText(t, 'symbol font missing: a.ttf is not on all APs and sun has no shape replacement')).to.equal(
            '[Symbol font a.ttf is not on all APs and sun has no shape replacement]',
        );
        expect(reasonText(t, 'VLW font calibrib16 has no glyph for µ ✓, the AP draws a box')).to.equal(
            '[VLW font calibrib16 has no glyph for µ ✓, the AP draws a box]',
        );
        expect(reasonText(t, 'firmware of AP ap1 unknown, text set as from firmware 2.95')).to.equal(
            '[Firmware of AP ap1 unknown, text set as from firmware 2.95]',
        );
        expect(reasonText(t, 'the APs of the tag set text differently (firmware), preview as AP ap2')).to.equal(
            '[The APs of the tag set text differently (firmware), preview as AP ap2]',
        );
        expect(reasonText(t, 'pixel font: JSON way (BarlowPx1-SB-16.vlw.gz)')).to.equal(
            '[Pixel font: sent as JSON (BarlowPx1-SB-16.vlw.gz)]',
        );
        expect(reasonText(t, 'pixel font: drawn as image, BarlowPx1-R-24.vlw.gz missing on AP ap2')).to.equal(
            '[Pixel font: drawn as image, BarlowPx1-R-24.vlw.gz is missing on AP ap2]',
        );
        expect(reasonText(t, 'pixel font: drawn as image, firmware of AP ap1 unknown or below 3.01')).to.equal(
            '[Pixel font: drawn as image, firmware of AP ap1 unknown or below 3.01]',
        );
        expect(reasonText(t, 'pixel font: drawn as image, AP ap2 not connected')).to.equal(
            '[Pixel font: drawn as image (AP ap2 not connected)]',
        );
        expect(reasonText(t, 'pixel font: drawn as image')).to.equal('[Pixel font: drawn as image]');
        expect(reasonText(t, 'something new')).to.equal('something new');
    });

    it('translates import notes and keeps the widget label', () => {
        expect(importNoteText(t, 'w00046 (tplHtml): outside the view, not imported')).to.equal(
            'w00046 (tplHtml): [Outside the view, not imported]',
        );
        expect(importNoteText(t, 'view without size, size of the tag used')).to.equal(
            '[View without size, size of the tag used]',
        );
        expect(importNoteText(t, 'Barlow is not on all APs, Signika-SB.ttf used')).to.equal(
            '[Barlow is not on all APs, Signika-SB.ttf used]',
        );
        expect(importNoteText(t, 'image vis.0/a/b.png not copied: no meta object')).to.equal(
            '[Image vis.0/a/b.png not copied: no meta object]',
        );
    });

    it('has one key per pattern without duplicates', () => {
        expect(new Set(MESSAGE_KEYS).size).to.equal(MESSAGE_KEYS.length);
    });

    it('hides the notes the user dismissed for a layout and keeps new ones', () => {
        expect(visibleNotes(['a', 'b', 'c'], ['b'])).to.deep.equal(['a', 'c']);
        expect(visibleNotes(undefined, ['b'])).to.deep.equal([]);
    });

    it('stores device settings as JSON and survives broken storage', () => {
        const data = new Map<string, string>();
        const store: PrefStorage = {
            getItem: key => data.get(key) ?? null,
            setItem: (key, value) => void data.set(key, value),
        };
        expect(readPref(CENTER_CROSS_KEY, true, store)).to.equal(true);
        writePref(CENTER_CROSS_KEY, false, store);
        expect(readPref(CENTER_CROSS_KEY, true, store)).to.equal(false);
        writePref(hiddenNotesKey('openepaperlink.0', 'demo'), ['x'], store);
        expect(readPref<string[]>(hiddenNotesKey('openepaperlink.0', 'demo'), [], store)).to.deep.equal(['x']);
        data.set('openepaperlink.editor.broken', '{');
        expect(readPref('broken', 7, store)).to.equal(7);
        const failing: PrefStorage = {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('denied');
            },
        };
        expect(readPref('x', 1, failing)).to.equal(1);
        writePref('x', 2, failing);
    });
});

describe('way and JPEG of the size display', () => {
    const t = (key: string, ...args: (string | number)[]): string =>
        args.reduce<string>((text, arg) => text.replace('%s', String(arg)), `T:${key}`);
    const compile = (overrides: Partial<CompileResult>): CompileResult => ({
        ok: true,
        path: 'json',
        pathReason: 'json',
        json: '',
        elements: 1,
        bytes: 10,
        renderEstimate: 1,
        level: 'green',
        reports: [],
        reasons: [],
        draw: [],
        trendValues: {},
        ...overrides,
    });

    it('names the way', () => {
        expect(pathText(t, compile({}), DEFAULT_LIMITS, 'en')).to.equal('T:JSON');
        expect(pathText(t, compile({ pathReason: 'forced', path: 'image' }), DEFAULT_LIMITS, 'en')).to.equal(
            'T:Image: forced',
        );
    });

    it('names the red elements and that the layout goes as image (UA-16)', () => {
        const red = (id: string, type = 'value'): CompileResult['reports'][number] => ({
            id,
            type,
            level: 'red',
            reasons: [],
        });
        const image = { path: 'image' as const, pathReason: 'red' as const, level: 'red' as const };
        expect(pathText(t, compile({ ...image, reports: [red('value1')] }), DEFAULT_LIMITS, 'en')).to.equal(
            'T:Image transfer: "value1" cannot be drawn as JSON',
        );
        expect(
            pathText(
                t,
                compile({ ...image, reports: [red('value1'), red('', 'chart'), red('x3')] }),
                DEFAULT_LIMITS,
                'en',
            ),
        ).to.equal('T:Image transfer: "value1" and 2 more cannot be drawn as JSON');
        expect(pathText(t, compile({ ...image, reports: [red('', 'chart')] }), DEFAULT_LIMITS, 'en')).to.equal(
            'T:Image transfer: "chart" cannot be drawn as JSON',
        );
    });

    it('names the exceeded limit with value and limit (UA-16)', () => {
        const over = compile({ path: 'image', pathReason: 'limits', renderEstimate: 105.5 });
        expect(pathText(t, over, { ...DEFAULT_LIMITS, maxRenderSeconds: 4.8 }, 'en')).to.equal(
            'T:Image transfer: T:render time about 105.5 s above the AP limit (4.8 s)',
        );
    });

    it('gives the reason when the JPEG size cannot be calculated (UA-16)', () => {
        expect(jpegText(t, 'en', { loading: false, error: 'parameters not usable' })).to.equal(
            'T:cannot be calculated: parameters not usable',
        );
    });

    it('shows the JPEG size, a running calculation or a question mark', () => {
        expect(jpegText(t, 'en', { bytes: 2048, loading: false })).to.match(/^T:about /);
        expect(jpegText(t, 'en', { loading: true })).to.equal('...');
    });
});

describe('numbers in the UI language (UA-19)', () => {
    const tr = (key: string, ...args: (string | number)[]): string =>
        args.reduce<string>((text, arg) => text.replace('%s', String(arg)), key);

    it('writes decimal and thousands separators of the UI language', () => {
        expect(reasonText(tr, 'estimated render time 5.1 s, limit 4.8 s', 'de')).to.equal(
            'Estimated render time 5,1 s, limit 4,8 s',
        );
        expect(reasonText(tr, 'JSON has 3500 bytes, limit 4000', 'de')).to.equal('JSON has 3.500 bytes, limit 4.000');
        expect(reasonText(tr, 'estimated render time 5.1 s, limit 4.8 s', 'en')).to.equal(
            'Estimated render time 5.1 s, limit 4.8 s',
        );
    });

    it('leaves names with digits as they are', () => {
        expect(reasonText(tr, 'pixel font: JSON way (BarlowPx1-SB-16.vlw.gz)', 'de')).to.equal(
            'Pixel font: sent as JSON (BarlowPx1-SB-16.vlw.gz)',
        );
    });

    it('leaves a symbol code and names of APs as they are, also when they are only digits', () => {
        expect(reasonText(tr, 'symbol code 20000 is outside the basic plane (U+0000 to U+FFFF)', 'de')).to.equal(
            'Symbol code 20000 is outside the basic plane (U+0000 to U+FFFF)',
        );
        expect(reasonText(tr, 'firmware of AP 1234 unknown, text set as from firmware 2.95', 'de')).to.contain('1234');
    });
});

describe('message after a VIS import (UA-33)', () => {
    const tr = (key: string, ...args: (string | number)[]): string =>
        args.reduce<string>((text, arg) => text.replace('%s', String(arg)), key);

    it('says why no template came out although the switch was on', () => {
        expect(importResultText(tr, { views: 2, templates: 0, grouped: true })).to.equal(
            '2 views imported. No template: no two views have the same structure.',
        );
    });

    it('keeps the counts otherwise', () => {
        expect(importResultText(tr, { views: 3, templates: 1, grouped: true })).to.equal(
            '3 views imported, 1 templates',
        );
        expect(importResultText(tr, { views: 2, templates: 0, grouped: false })).to.equal(
            '2 views imported, 0 templates',
        );
    });
});

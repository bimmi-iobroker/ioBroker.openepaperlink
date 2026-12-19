import { expect } from 'chai';
import { parsePages } from '../../../src/lib/pages/pages-config';
import { addPage, formToPages, movePage, PAGES_MAX, pagesToForm, removePage } from './pages-form';

const STORED = JSON.stringify({
    pages: [
        { name: 'Solar', layout: 'solar', params: { a: 1 }, trigger: { mode: 'interval', intervalMin: 30 } },
        { layout: 'waste', trigger: { mode: 'change' }, when: { source: { state: 'x.0.y' }, op: '>', value: 0 } },
    ],
    startName: 'Weather',
    plan: {
        mode: 'times',
        times: [
            { page: 1, at: '05:00' },
            { page: 2, at: '11:00', days: [1, 2, 3, 4, 5] },
            { page: 3, at: '17:00' },
        ],
    },
    buttons: { 1: 'next', 2: 'prev' },
    homeAfterMin: 5,
});

describe('form of the pages (tag dialog)', () => {
    it('reads content.pages and gives the same value back, accepted by the adapter', () => {
        const form = pagesToForm(STORED);
        expect(form.pages.map(page => page.layout)).to.deep.equal(['solar', 'waste']);
        expect(form.times[0].days).to.deep.equal([1, 2, 3, 4, 5, 6, 7]);
        expect(form.buttons).to.deep.equal({ 1: 'next', 2: 'prev' });
        const result = formToPages(form);
        expect(result.ok).to.equal(true);
        const value = result.ok ? result.value : '';
        expect(value).to.deep.equal(JSON.parse(STORED));
        expect(parsePages(value).ok).to.equal(true);
    });

    it('gives an empty value without pages and an empty form for an unreadable value', () => {
        expect(formToPages(pagesToForm(''))).to.deep.equal({ ok: true, value: '' });
        expect(pagesToForm('{').pages).to.deep.equal([]);
        expect(pagesToForm(undefined).homeAfterMin).to.equal('10');
    });

    it('leaves out quiet time and daily limit of a page and the mode "commands only"', () => {
        const form = pagesToForm(STORED);
        form.pages[0].trigger = {
            ...form.pages[0].trigger,
            quiet: true,
            quietFrom: '22:00',
            quietTo: '05:00',
            maxPerDay: '5',
        };
        form.pages[1].trigger = { ...form.pages[1].trigger, mode: 'command' };
        const result = formToPages(form);
        const pages = result.ok && result.value ? (result.value.pages as Record<string, unknown>[]) : [];
        expect(pages[0].trigger).to.deep.equal({ mode: 'interval', intervalMin: 30 });
        expect(pages[1]).to.not.have.property('trigger');
        expect(parsePages(result.ok ? result.value : '').ok).to.equal(true);
    });

    it('names the first error of the form', () => {
        const form = pagesToForm(STORED);
        expect(formToPages({ ...form, pages: [{ ...form.pages[0], layout: '' }] })).to.deep.include({
            ok: false,
            page: 2,
        });
        expect(formToPages({ ...form, pages: [{ ...form.pages[0], params: '[1]' }] })).to.deep.include({
            ok: false,
            error: 'Parameters are not valid JSON',
        });
        expect(formToPages({ ...form, times: [{ page: 1, at: '5:00', days: [1] }] })).to.deep.include({
            error: 'Times as HH:MM',
        });
        expect(formToPages({ ...form, times: [{ page: 4, at: '05:00', days: [1] }] })).to.deep.include({
            error: 'The plan names a page that does not exist',
        });
        expect(formToPages({ ...form, times: [{ page: 1, at: '05:00', days: [] }] })).to.deep.include({
            error: 'Choose at least one weekday',
        });
        expect(formToPages({ ...form, plan: 'cycle', cycle: ['0', '0', '0'] })).to.deep.include({
            error: 'At least one page needs more than 0 minutes',
        });
        expect(formToPages({ ...form, homeAfterMin: '' })).to.deep.include({ error: 'Return after 0 to 1440 minutes' });
    });

    it('moves, removes and adds pages with their plan entries and minutes', () => {
        const form = { ...pagesToForm(STORED), cycle: ['10', '20', '30'] };
        const moved = movePage(form, 0, 1);
        expect(moved.pages.map(page => page.layout)).to.deep.equal(['waste', 'solar']);
        expect(moved.times.map(entry => entry.page)).to.deep.equal([1, 3, 2]);
        expect(moved.cycle).to.deep.equal(['10', '30', '20']);
        expect(movePage(form, 0, -1)).to.equal(form);
        const removed = removePage(form, 0);
        expect(removed.pages.map(page => page.layout)).to.deep.equal(['waste']);
        expect(removed.times.map(entry => [entry.page, entry.at])).to.deep.equal([
            [1, '05:00'],
            [2, '17:00'],
        ]);
        expect(removed.cycle).to.deep.equal(['10', '30']);
        let many = pagesToForm('');
        for (let i = 0; i < PAGES_MAX + 2; i++) {
            many = addPage(many, 'a');
        }
        expect(many.pages).to.have.length(PAGES_MAX - 1);
        expect(many.cycle).to.have.length(PAGES_MAX);
    });

    it('refuses an empty minute field and keeps fixed pages as button roles, also when pages move', () => {
        const form = pagesToForm(STORED);
        expect(formToPages({ ...addPage({ ...form, plan: 'cycle', cycle: ['10', '10', '10'] }, 'b') })).to.deep.include(
            {
                error: 'Minutes per page from 0 to 1440',
            },
        );
        const fixed = pagesToForm(JSON.stringify({ ...JSON.parse(STORED), buttons: { 1: 3, 2: 'next' } }));
        expect(fixed.buttons).to.deep.equal({ 1: 'page:3', 2: 'next' });
        const value = formToPages(fixed);
        expect(value.ok && value.value !== '' && value.value.buttons).to.deep.equal({ 1: 3, 2: 'next' });
        expect(movePage(fixed, 0, 1).buttons).to.deep.equal({ 1: 'page:2', 2: 'next' });
        expect(removePage(fixed, 1).buttons).to.deep.equal({ 1: 'actions', 2: 'next' });
        const parsed = parsePages(value.ok ? value.value : '');
        expect(parsed.ok, parsed.error).to.equal(true);
    });
});

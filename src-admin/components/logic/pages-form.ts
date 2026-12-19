import type { Condition } from '../../../packages/render/src/model';
import { formToTrigger, triggerToForm, type TriggerForm } from './trigger-form';

/** Most pages of a tag, page 1 included (as in the adapter). */
export const PAGES_MAX = 8;
/** Most entries of a plan with times. */
export const PLAN_TIMES_MAX = 48;
/** Weekdays from Monday (1) to Sunday (7) with the key of their short name. */
export const WEEKDAYS: { day: number; label: string }[] = [
    { day: 1, label: 'Mon' },
    { day: 2, label: 'Tue' },
    { day: 3, label: 'Wed' },
    { day: 4, label: 'Thu' },
    { day: 5, label: 'Fri' },
    { day: 6, label: 'Sat' },
    { day: 7, label: 'Sun' },
];

/** Messages of `formToPages`, translated in the dialog. */
export const PAGES_FORM_MESSAGES = [
    'Choose a layout for every page',
    'Parameters are not valid JSON',
    'Check the trigger of the page',
    'Add at least one time to the plan',
    'Times as HH:MM',
    'The plan names a page that does not exist',
    'Choose at least one weekday',
    'Minutes per page from 0 to 1440',
    'At least one page needs more than 0 minutes',
    'Return after 0 to 1440 minutes',
];

/** Role of a button in the dialog: its own actions, or turning the pages. */
export type ButtonRole = 'actions' | 'next' | 'prev' | 'home' | `page:${number}`;

function pageRole(role: ButtonRole): number | undefined {
    return role.startsWith('page:') ? Number(role.slice('page:'.length)) : undefined;
}

/** One page 2 to n in the dialog. */
export interface PageForm {
    name: string;
    layout: string;
    /** Parameters as JSON text, empty without any. */
    params: string;
    trigger: TriggerForm;
    when?: Condition;
}

/** One entry of a plan with times. */
export interface TimeForm {
    page: number;
    at: string;
    /** Weekdays 1 to 7, all seven = every day. */
    days: number[];
}

/** Section "Pages" of the tag dialog. */
export interface PagesForm {
    startName: string;
    pages: PageForm[];
    plan: 'none' | 'times' | 'cycle';
    times: TimeForm[];
    /** Minutes per page in the cycle, one text per page from page 1. */
    cycle: string[];
    buttons: Record<string, ButtonRole>;
    homeAfterMin: string;
}

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const DEFAULT_HOME_AFTER = '10';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Empty page for "Add page".
 *
 * @param layout layout to start with
 */
export function newPage(layout = ''): PageForm {
    return { name: '', layout, params: '', trigger: triggerToForm(undefined) };
}

/**
 * Reads `content.pages` (text) into the form; an unreadable value gives an empty form.
 *
 * @param stored text of `content.pages`
 */
export function pagesToForm(stored: string | undefined): PagesForm {
    let raw: unknown;
    try {
        raw = stored && stored.trim() ? JSON.parse(stored) : undefined;
    } catch {
        raw = undefined;
    }
    const input = isRecord(raw) ? raw : {};
    const pages: PageForm[] = (Array.isArray(input.pages) ? input.pages : []).filter(isRecord).map(page => ({
        name: typeof page.name === 'string' ? page.name : '',
        layout: typeof page.layout === 'string' ? page.layout : '',
        params: isRecord(page.params) && Object.keys(page.params).length > 0 ? JSON.stringify(page.params) : '',
        trigger: triggerToForm(page.trigger),
        ...(isRecord(page.when) ? { when: page.when as unknown as Condition } : {}),
    }));
    const plan = isRecord(input.plan) ? input.plan : {};
    const count = pages.length + 1;
    const times: TimeForm[] =
        plan.mode === 'times' && Array.isArray(plan.times)
            ? plan.times.filter(isRecord).map(entry => ({
                  page: typeof entry.page === 'number' ? entry.page : 1,
                  at: typeof entry.at === 'string' ? entry.at : '',
                  days: Array.isArray(entry.days)
                      ? entry.days.filter((day): day is number => typeof day === 'number')
                      : [...ALL_DAYS],
              }))
            : [];
    const minutes = plan.mode === 'cycle' && Array.isArray(plan.minutes) ? plan.minutes : [];
    const buttons: Record<string, ButtonRole> = {};
    for (const [button, role] of Object.entries(isRecord(input.buttons) ? input.buttons : {})) {
        if (role === 'next' || role === 'prev' || role === 'home') {
            buttons[button] = role;
        } else if (typeof role === 'number' && Number.isInteger(role) && role >= 1 && role <= count) {
            buttons[button] = `page:${role}`;
        }
    }
    return {
        startName: typeof input.startName === 'string' ? input.startName : '',
        pages,
        plan: plan.mode === 'times' ? 'times' : plan.mode === 'cycle' ? 'cycle' : 'none',
        times,
        cycle: Array.from({ length: count }, (_unused, index) =>
            typeof minutes[index] === 'number' ? String(minutes[index]) : '',
        ),
        buttons,
        homeAfterMin: typeof input.homeAfterMin === 'number' ? String(input.homeAfterMin) : DEFAULT_HOME_AFTER,
    };
}

/** Result of `formToPages`: the value for `setPages`, or the message key of the first error. */
export type PagesResult =
    { ok: true; value: Record<string, unknown> | '' } | { ok: false; error: string; page?: number };

/**
 * Builds the value for `setPages` from the form. The adapter checks it again; here only what the dialog can name.
 *
 * @param form dialog form
 */
export function formToPages(form: PagesForm): PagesResult {
    if (form.pages.length === 0) {
        return { ok: true, value: '' };
    }
    const pages: Record<string, unknown>[] = [];
    for (const [index, page] of form.pages.entries()) {
        const number = index + 2;
        if (!page.layout) {
            return { ok: false, error: 'Choose a layout for every page', page: number };
        }
        const entry: Record<string, unknown> = { layout: page.layout };
        if (page.name.trim()) {
            entry.name = page.name.trim();
        }
        if (page.params.trim()) {
            try {
                const params: unknown = JSON.parse(page.params);
                if (!isRecord(params)) {
                    throw new Error('no object');
                }
                if (Object.keys(params).length > 0) {
                    entry.params = params;
                }
            } catch {
                return { ok: false, error: 'Parameters are not valid JSON', page: number };
            }
        }
        const trigger = formToTrigger({ ...page.trigger, quiet: false, maxPerDay: '' });
        if (!trigger.ok) {
            return { ok: false, error: 'Check the trigger of the page', page: number };
        }
        if (trigger.trigger.mode !== 'command') {
            entry.trigger = trigger.trigger;
        }
        if (page.when) {
            entry.when = page.when;
        }
        pages.push(entry);
    }
    const value: Record<string, unknown> = { pages };
    if (form.startName.trim()) {
        value.startName = form.startName.trim();
    }
    const count = form.pages.length + 1;
    if (form.plan === 'times') {
        if (form.times.length === 0) {
            return { ok: false, error: 'Add at least one time to the plan' };
        }
        const times = [];
        for (const entry of form.times) {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(entry.at)) {
                return { ok: false, error: 'Times as HH:MM' };
            }
            if (entry.page < 1 || entry.page > count) {
                return { ok: false, error: 'The plan names a page that does not exist' };
            }
            if (entry.days.length === 0) {
                return { ok: false, error: 'Choose at least one weekday' };
            }
            const days = [...new Set(entry.days)].sort((a, b) => a - b);
            times.push(
                days.length === 7 ? { page: entry.page, at: entry.at } : { page: entry.page, at: entry.at, days },
            );
        }
        value.plan = { mode: 'times', times };
    } else if (form.plan === 'cycle') {
        const texts = Array.from({ length: count }, (_unused, index) => String(form.cycle[index] ?? '').trim());
        const minutes = texts.map(text => (text === '' ? Number.NaN : Number(text)));
        if (minutes.some(entry => !Number.isInteger(entry) || entry < 0 || entry > 1440)) {
            return { ok: false, error: 'Minutes per page from 0 to 1440' };
        }
        if (!minutes.some(entry => entry > 0)) {
            return { ok: false, error: 'At least one page needs more than 0 minutes' };
        }
        value.plan = { mode: 'cycle', minutes };
    }
    const buttons: Record<string, string | number> = {};
    for (const [button, role] of Object.entries(form.buttons)) {
        const page = pageRole(role);
        if (page !== undefined) {
            if (page > count) {
                return { ok: false, error: 'The plan names a page that does not exist' };
            }
            buttons[button] = page;
        } else if (role !== 'actions') {
            buttons[button] = role;
        }
    }
    if (Object.keys(buttons).length > 0) {
        value.buttons = buttons;
    }
    const home = Number(form.homeAfterMin);
    if (form.homeAfterMin.trim() === '' || !Number.isInteger(home) || home < 0 || home > 1440) {
        return { ok: false, error: 'Return after 0 to 1440 minutes' };
    }
    value.homeAfterMin = home;
    return { ok: true, value };
}

/**
 * Moves a page up or down and keeps plan entries and cycle minutes with their page.
 *
 * @param form dialog form
 * @param index index in `form.pages`
 * @param step -1 up, +1 down
 */
export function movePage(form: PagesForm, index: number, step: -1 | 1): PagesForm {
    const target = index + step;
    if (target < 0 || target >= form.pages.length) {
        return form;
    }
    const pages = [...form.pages];
    [pages[index], pages[target]] = [pages[target], pages[index]];
    const from = index + 2;
    const to = target + 2;
    const swap = (page: number): number => (page === from ? to : page === to ? from : page);
    const cycle = [...form.cycle];
    [cycle[from - 1], cycle[to - 1]] = [cycle[to - 1], cycle[from - 1]];
    return {
        ...form,
        pages,
        cycle,
        times: form.times.map(entry => ({ ...entry, page: swap(entry.page) })),
        buttons: mapPageRoles(form.buttons, page => swap(page)),
    };
}

/**
 * Removes a page; plan entries of it go, later pages move up.
 *
 * @param form dialog form
 * @param index index in `form.pages`
 */
export function removePage(form: PagesForm, index: number): PagesForm {
    const number = index + 2;
    const cycle = form.cycle.filter((_unused, position) => position !== number - 1);
    return {
        ...form,
        pages: form.pages.filter((_unused, position) => position !== index),
        cycle,
        times: form.times
            .filter(entry => entry.page !== number)
            .map(entry => ({ ...entry, page: entry.page > number ? entry.page - 1 : entry.page })),
        buttons: mapPageRoles(form.buttons, page => (page === number ? undefined : page > number ? page - 1 : page)),
    };
}

function mapPageRoles(
    buttons: Record<string, ButtonRole>,
    map: (page: number) => number | undefined,
): Record<string, ButtonRole> {
    const result: Record<string, ButtonRole> = {};
    for (const [button, role] of Object.entries(buttons)) {
        const page = pageRole(role);
        if (page === undefined) {
            result[button] = role;
            continue;
        }
        const moved = map(page);
        result[button] = moved === undefined ? 'actions' : `page:${moved}`;
    }
    return result;
}

/**
 * Adds a page at the end.
 *
 * @param form dialog form
 * @param layout layout to start with
 */
export function addPage(form: PagesForm, layout = ''): PagesForm {
    if (form.pages.length + 1 >= PAGES_MAX) {
        return form;
    }
    return { ...form, pages: [...form.pages, newPage(layout)], cycle: [...form.cycle, ''] };
}

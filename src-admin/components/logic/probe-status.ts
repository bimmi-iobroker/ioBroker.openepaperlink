import type { SendProbeAnswer } from '../../../src/lib/ui/ui-types';
import { layoutReadError, missingLayoutText, type LayoutRead } from './content-form';
import { formatAbsolute, formatBytes, formatRelative } from './format';

/** Translation function of the admin. */
export type Translate = (key: string, ...args: (string | number)[]) => string;

/** One line of the probe in the tag dialog. */
export interface ProbeLine {
    severity: 'success' | 'info' | 'warning' | 'error';
    text: string;
}

/**
 * Line shown after "Send probe" from the answer of `sendProbe`.
 *
 * @param t - translation function
 * @param answer - answer of `sendProbe`
 * @param now - current time in ms
 * @param lang - UI language
 * @returns the line
 */
export function probeSummary(t: Translate, answer: SendProbeAnswer, now: number, lang: string): ProbeLine {
    if (answer.code === 'blocked') {
        return { severity: 'warning', text: t('Writing blocked') };
    }
    if (!answer.ok) {
        return { severity: 'error', text: answer.error ?? t('Unknown error') };
    }
    if (answer.skipped === 'unchanged') {
        return {
            severity: 'warning',
            text: t('Not sent: the tag already shows this content. The data point cmd.send sends it again.'),
        };
    }
    if (answer.skipped) {
        return { severity: 'warning', text: t('Not sent: %s', answer.skipped) };
    }
    if (answer.queued) {
        return { severity: 'info', text: t('Queued, goes out after the running transfer') };
    }
    const seconds =
        answer.renderEstimate !== undefined
            ? new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
                  answer.renderEstimate,
              )
            : '?';
    if (answer.path === 'image') {
        return {
            severity: 'info',
            text: t('Sent as image (JPEG %s, about %s s at the AP)', formatBytes(answer.jpegBytes ?? 0, lang), seconds),
        };
    }
    return {
        severity: 'info',
        text: t('Sent as JSON (%s, about %s s at the AP)', formatBytes(answer.bytes ?? 0, lang), seconds),
    };
}

/** State of the tag as `getTag` gives it, read while the probe is followed. */
export interface ProbeTagState {
    contentState: string;
    lastShown: number | null;
    lastError: string;
    expectedAt: number | null;
}

/** Interval and longest time of following a probe in the dialog. */
export const PROBE_POLL_MS = 5_000;
export const PROBE_FOLLOW_MS = 10 * 60_000;

/**
 * Second line after "Send probe": waiting for the check-in, shown or error. "Shown" counts only with a `lastShown` of
 * the adapter after the one before the send.
 *
 * @param t - translation function
 * @param tag - content state of the tag
 * @param shownBefore - `lastShown` of the tag before the send
 * @param now - current time in ms
 * @param lang - UI language
 * @returns the line and whether following ends
 */
export function probeProgress(
    t: Translate,
    tag: ProbeTagState,
    shownBefore: number | null,
    now: number,
    lang: string,
): ProbeLine & { done: boolean } {
    if (tag.contentState === 'shown' && tag.lastShown !== null && tag.lastShown > (shownBefore ?? 0)) {
        return { severity: 'success', text: t('Shown at %s', formatAbsolute(tag.lastShown, lang)), done: true };
    }
    if (tag.contentState === 'error') {
        return { severity: 'error', text: t('Error: %s', tag.lastError || t('Unknown error')), done: true };
    }
    if (tag.expectedAt) {
        return {
            severity: 'info',
            text: t(
                'Waiting for the next check-in, expected %s (%s)',
                formatRelative(tag.expectedAt, now, lang),
                formatAbsolute(tag.expectedAt, lang),
            ),
            done: false,
        };
    }
    return { severity: 'info', text: t('Waiting for the next check-in'), done: false };
}

const LAYOUT_MISSING = 'layoutMissing: ';

/**
 * Translated lines of `content.warning` without the part `layoutMissing: <id>` (parts `missing: <ids>`,
 * `noValue: <ids>`); an unknown part stays as it is. Without the layout the states of the old layout are left out.
 *
 * @param t - translation function
 * @param warning - value of `content.warning`
 * @returns one line per part, none without warning
 */
export function contentWarningLines(t: Translate, warning: string): string[] {
    const parts = warning.split('; ').filter(part => part !== '');
    const layoutMissing = parts.some(part => part.startsWith(LAYOUT_MISSING));
    return parts
        .filter(part => !layoutMissing || !/^(layoutMissing|missing|noValue): /.test(part))
        .map(part => {
            const colon = part.indexOf(': ');
            const kind = colon > 0 ? part.slice(0, colon) : '';
            const ids = colon > 0 ? part.slice(colon + 2) : part;
            switch (kind) {
                case 'missing':
                    return t('States that do not exist: %s', ids);
                case 'noValue':
                    return t('States without a value yet: %s', ids);
                default:
                    return part;
            }
        });
}

/** Warnings of the tag dialog; `undefined` means no box, a list is never empty. */
export interface DialogWarnings {
    /** below the layout: the saved layout is missing, the chosen one cannot be read */
    layout?: string[];
    /** above the buttons: states and QR codes of the saved layout */
    content?: string[];
}

/**
 * Warnings of the tag dialog. The warning about a missing layout belongs to the saved layout: it stays while another
 * layout is chosen and ends with saving. An error of the chosen layout is added only when it is another one.
 *
 * @param t - translation function
 * @param state - what the dialog knows
 * @param state.warning - value of `content.warning`
 * @param state.saved - id of the saved layout
 * @param state.chosen - id of the chosen layout
 * @param state.gone - id of a layout the dialog has found missing (the adapter checks only the content source "layout")
 * @param state.answer - answer of `getLayout` for the chosen layout, `undefined` while loading
 * @returns the lines per box
 */
export function dialogWarnings(
    t: Translate,
    state: { warning: string; saved: string; chosen: string; gone?: string; answer?: LayoutRead['answer'] },
): DialogWarnings {
    const assigned = state.chosen === state.saved;
    const missing =
        state.warning.split('; ').includes(`${LAYOUT_MISSING}${state.saved}`) ||
        (!!state.saved && state.gone === state.saved);
    const layout: string[] = [];
    if (missing) {
        layout.push(missingLayoutText(t, state.saved));
    }
    if (state.answer && !(missing && assigned)) {
        const error = layoutReadError(t, { id: state.chosen, answer: state.answer, assigned });
        if (error) {
            layout.push(error);
        }
    }
    const content = contentWarningLines(t, state.warning);
    return { layout: layout.length ? layout : undefined, content: content.length ? content : undefined };
}

/** Whether "Send probe" is locked and why. */
export interface ProbeLock {
    locked: boolean;
    /** Translated reason, empty when there is none to show. */
    reason: string;
}

/**
 * Lock of "Send probe": the probe sends the saved assignment, so it waits for a running action, a saved layout and
 * saved changes.
 *
 * @param t - translation function
 * @param state - `busy` (an action runs), `dirty` (unsaved changes), `savedLayout` (id of the saved layout)
 * @param state.busy - an action runs
 * @param state.dirty - the assignment has unsaved changes
 * @param state.savedLayout - id of the saved layout, empty without one
 * @returns lock and reason
 */
export function probeLock(t: Translate, state: { busy: boolean; dirty: boolean; savedLayout: string }): ProbeLock {
    if (state.busy) {
        return { locked: true, reason: '' };
    }
    if (state.dirty) {
        return { locked: true, reason: t('Save the assignment first; the probe sends the saved assignment.') };
    }
    if (!state.savedLayout) {
        return { locked: true, reason: t('Assign and save a layout first.') };
    }
    return { locked: false, reason: '' };
}

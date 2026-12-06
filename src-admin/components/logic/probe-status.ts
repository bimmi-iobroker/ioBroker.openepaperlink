import type { SendProbeAnswer } from '../../../src/lib/ui/ui-types';
import { formatAbsolute, formatRelative } from './format';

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
    if (answer.skipped) {
        return { severity: 'warning', text: t('Not sent: %s', answer.skipped) };
    }
    if (answer.expectedAt) {
        return {
            severity: 'info',
            text: t(
                'Waiting for the next check-in, expected %s (%s)',
                formatRelative(answer.expectedAt, now, lang),
                formatAbsolute(answer.expectedAt, lang),
            ),
        };
    }
    return { severity: 'info', text: t('Waiting for the next check-in') };
}

import type { TagHealthView } from '../../../src/lib/ui/ui-types';
import { adviceText, monitorLanguage } from '../../../src/lib/monitor/monitor-texts';
import { formatVoltage } from './battery';

type Translate = (key: string, ...args: (string | number)[]) => string;

/**
 * Forecast as text in the UI language (same texts as the messages).
 *
 * @param health battery and radio fields of the tag
 * @param lang UI language
 * @param t translation
 * @returns the forecast or "not computed yet"
 */
export function forecastText(health: TagHealthView, lang: string, t: Translate): string {
    return health.advice ? adviceText(monitorLanguage(lang), health.advice) : t('Forecast not computed yet.');
}

/**
 * Short addition to the battery line of the tag card: "about 5 mo." or "replace".
 *
 * @param health battery and radio fields of the tag
 * @param t translation
 * @returns the addition, empty without one
 */
export function cardForecast(health: TagHealthView, t: Translate): string {
    const advice = health.advice;
    if (advice?.type === 'number') {
        return advice.months < 2
            ? t('about %s wk.', Math.max(1, Math.round(advice.months * 4.35)))
            : advice.months > 24
              ? t('over 2 yr.')
              : t('about %s mo.', Math.round(advice.months));
    }
    if (advice?.type === 'level' && ['weak', 'empty', 'low', 'border'].includes(advice.level)) {
        return t('replace');
    }
    return '';
}

/**
 * Voltage in the dialog; 2.6 V of a tag with voltage steps is the top step and means "at least".
 *
 * @param mv voltage in millivolt
 * @param health battery and radio fields of the tag
 * @param lang UI language
 * @param t translation
 * @returns the voltage text
 */
export function voltageText(mv: number | null, health: TagHealthView, lang: string, t: Translate): string {
    if (mv === null) {
        return t('unknown');
    }
    if (health.advice?.type === 'level' && health.advice.level === 'full') {
        return t('at least %s', formatVoltage(mv, lang));
    }
    return formatVoltage(mv, lang);
}

/**
 * Radio check as text.
 *
 * @param health battery and radio fields of the tag
 * @param t translation
 * @returns state and median
 */
export function signalText(health: TagHealthView, t: Translate): string {
    const state =
        health.signal === 'weak' ? t('poorly reachable') : health.signal === 'ok' ? t('good') : t('no statement');
    return health.rssiMedian === null ? state : `${state} (${t('median %s dBm over 7 days', health.rssiMedian)})`;
}

import type { TagView } from '../../../src/lib/ui/ui-types';

export type BatteryLevel = 'ok' | 'low' | 'unknown';

export interface BatteryInfo {
    text: string;
    level: BatteryLevel;
}

/**
 * Formats a battery voltage.
 *
 * @param mv voltage in millivolt
 * @param lang UI language
 * @returns voltage in volt with two decimals
 */
export function formatVoltage(mv: number, lang: string): string {
    const number = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${number.format(mv / 1000)} V`;
}

/**
 * Text and warning level of a tag battery.
 *
 * @param tag battery fields of the tag
 * @param lang UI language
 * @returns text like "85 % (2,95 V)" and the level
 */
export function batteryInfo(tag: Pick<TagView, 'batteryPercent' | 'batteryMv' | 'lowBat'>, lang: string): BatteryInfo {
    const percent = tag.batteryPercent === null ? '' : `${Math.round(tag.batteryPercent)} %`;
    const voltage = tag.batteryMv === null ? '' : formatVoltage(tag.batteryMv, lang);
    const text = percent && voltage ? `${percent} (${voltage})` : percent || voltage;
    if (tag.lowBat) {
        return { text, level: 'low' };
    }
    return { text, level: text ? 'ok' : 'unknown' };
}

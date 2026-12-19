import { batteryForecast, measureKind, type MeasureKind } from './battery-forecast';
import type { MonitorLanguage } from './monitor-text-table';
import { adviceText, type BatteryAdvice } from './monitor-texts';
import { signalCheck, type SignalState } from './signal-check';
import type { DayRecord } from './tag-log';

/** Battery forecast and radio check of a tag as written to its states. */
export interface TagHealth {
    kind: MeasureKind;
    advice: BatteryAdvice;
    /** States `status.*`; `null` means "no value". */
    states: Record<string, ioBroker.StateValue>;
    signal: SignalState;
}

/**
 * Forecast and radio check of a tag from its recording.
 *
 * @param input - recording, newest voltage, hardware type, previous radio state, language and today
 * @param input.days - days since the last battery change
 * @param input.allDays - all days (radio check)
 * @param input.latestMv - newest voltage (mV)
 * @param input.hwType - hardware type
 * @param input.seen - voltages seen in this run
 * @param input.previousSignal - radio state before
 * @param input.changedAt - time of the last battery change
 * @param input.today - local date
 * @param input.language - language of the text
 */
export function tagHealth(input: {
    days: DayRecord[];
    allDays: DayRecord[];
    latestMv: number | undefined;
    hwType: number | undefined;
    seen: number[];
    previousSignal: SignalState;
    changedAt: number | undefined;
    today: string;
    language: MonitorLanguage;
}): TagHealth {
    const observed = [...input.seen, ...input.days.flatMap(day => [day.mn, day.mx, day.mv])].filter(
        (mv): mv is number => mv !== undefined,
    );
    const kind = measureKind(input.hwType, observed);
    const advice = batteryForecast(
        kind,
        input.days.map(day => ({ day: day.d, mv: day.mv, tmin: day.tn })),
        input.today,
        input.latestMv,
    );
    const signal = signalCheck(
        input.allDays.map(day => ({ day: day.d, count: day.n, rssiMedian: day.rm })),
        input.today,
        input.previousSignal,
    );
    const round = (value: number): number => Math.round(Math.min(value, 999) * 10) / 10;
    return {
        kind,
        advice,
        signal: signal.state,
        states: {
            'status.batteryForecast': advice.type === 'number' ? round(advice.months) : null,
            'status.batteryForecastMin': advice.type === 'number' ? round(advice.minMonths) : null,
            'status.batteryForecastMax': advice.type === 'number' ? round(advice.maxMonths) : null,
            'status.batteryForecastText': adviceText(input.language, advice),
            'status.batteryChanged': input.changedAt ?? null,
            'status.signalCheck': signal.state,
            'status.weakSignal': signal.state === 'weak',
            'status.rssiMedian': signal.median !== undefined ? Math.round(signal.median) : null,
        },
    };
}

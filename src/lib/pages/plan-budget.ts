import { parseCron, type CronSpec } from '../trigger/cron';
import type { QuietTime, TriggerConfig } from '../trigger/trigger-config';
import { planPageAt } from './page-plan';
import { pageCount, triggerOfPage, type PagesConfig } from './pages-config';

const DAY_MIN = 1440;

/** Sends a plan needs a day, for the weekday with the most. */
export interface PlanBudget {
    /** changes plus scheduled sends */
    sends: number;
    /** changes of the page by the plan */
    changes: number;
    /** scheduled sends of the visible pages ("interval" by minutes or cron) */
    ticks: number;
    /** a visible page sends on changes of its states, which no plan can count */
    plusChanges: boolean;
    /** a page has a condition, which may change the page in between */
    plusConditions: boolean;
    /** weekday the numbers are for, 1 (Monday) to 7 */
    weekday: number;
    /** daily limit of the tag */
    limit: number;
    /** `warn` above the daily limit, `hint` above 80 % of it */
    level: 'ok' | 'hint' | 'warn';
}

function minuteOf(text: string): number {
    const [hours, minutes] = text.split(':').map(Number);
    return hours * 60 + minutes;
}

function quietAt(quiet: QuietTime | undefined, minute: number): boolean {
    if (!quiet) {
        return false;
    }
    const from = minuteOf(quiet.from);
    const to = minuteOf(quiet.to);
    if (from === to) {
        return false;
    }
    return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

function cronAt(spec: CronSpec, weekday: number, minute: number): boolean {
    const day = weekday % 7;
    return (
        spec.minute.includes(minute % 60) &&
        spec.hour.includes(Math.floor(minute / 60)) &&
        (!spec.weekdayRestricted || spec.weekday.includes(day) || (day === 0 && spec.weekday.includes(7)))
    );
}

interface PageTimer {
    trigger: TriggerConfig;
    cron?: CronSpec;
}

/**
 * Sends a plan of pages needs a day, counted minute by minute for every weekday on the wall clock: a change of the
 * plan page is one send (in the quiet time the change waits for its end, then once); "interval" pages count their
 * sends while they are visible, starting when they appear, except at the minute of a change. Changes of states,
 * conditions and button presses are not counted. Cron counts minute, hour and weekday.
 *
 * @param config - pages of the tag (undefined: page 1 only)
 * @param first - trigger of page 1 (its quiet time holds for every page)
 * @param limit - daily limit of the tag
 */
export function planBudget(config: PagesConfig | undefined, first: TriggerConfig, limit: number): PlanBudget {
    const count = pageCount(config);
    const timers: PageTimer[] = [];
    for (let page = 1; page <= count; page++) {
        const trigger = triggerOfPage(config, page, first);
        let cron: CronSpec | undefined;
        try {
            cron = trigger.cron ? parseCron(trigger.cron) : undefined;
        } catch {
            cron = undefined;
        }
        timers.push({ trigger, cron });
    }
    const quiet = first.quiet;
    let best: PlanBudget | undefined;
    for (let weekday = 1; weekday <= 7; weekday++) {
        const previous = weekday === 1 ? 7 : weekday - 1;
        let visible = planPageAt(config, { weekday: previous, minute: DAY_MIN - 1 });
        let appearedAt = -DAY_MIN;
        let missed = false;
        let changes = 0;
        let ticks = 0;
        let plusChanges = false;
        for (let day = 0; day < 2; day++) {
            const counting = day === 1;
            const today = day === 0 ? previous : weekday;
            for (let minute = 0; minute < DAY_MIN; minute++) {
                const absolute = day * DAY_MIN + minute;
                const timer = timers[visible - 1];
                const tick =
                    timer.trigger.mode === 'interval' &&
                    absolute > appearedAt &&
                    (timer.cron
                        ? cronAt(timer.cron, today, minute)
                        : (absolute - appearedAt) % Math.max(1, timer.trigger.intervalMin ?? DAY_MIN) === 0);
                if (quietAt(quiet, minute)) {
                    missed = missed || tick;
                    continue;
                }
                const plan = planPageAt(config, { weekday: today, minute });
                if (plan !== visible) {
                    visible = plan;
                    appearedAt = absolute;
                    missed = false;
                    if (counting) {
                        changes++;
                    }
                    continue;
                }
                if (counting && timer.trigger.mode === 'change') {
                    plusChanges = true;
                }
                if (tick || missed) {
                    missed = false;
                    if (counting) {
                        ticks++;
                    }
                }
            }
        }
        const sends = changes + ticks;
        if (!best || sends > best.sends) {
            best = {
                sends,
                changes,
                ticks,
                plusChanges,
                plusConditions: (config?.pages ?? []).some(page => page.when !== undefined),
                weekday,
                limit,
                level: sends > limit ? 'warn' : sends > 0.8 * limit ? 'hint' : 'ok',
            };
        } else if (plusChanges) {
            best.plusChanges = true;
        }
    }
    return best as PlanBudget;
}

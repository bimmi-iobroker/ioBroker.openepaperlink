import type { PagePlan, PagesConfig } from './pages-config';

const DAY_MIN = 1440;
const MIN_MS = 60_000;
/** A plan with times looks back this many days for the last entry. */
const LOOK_BACK_DAYS = 7;

/** Local wall time: weekday 1 (Monday) to 7 (Sunday) and minute of the day. */
export interface WallTime {
    weekday: number;
    minute: number;
}

/** True when the page can be shown now (condition holds, layout exists); page 1 is always reachable. */
export type Reachable = (page: number) => boolean;

/**
 * Local wall time of a moment. Plans follow the wall clock, so a day of 23 or 25 hours keeps the times of its entries.
 *
 * @param time - time in ms
 */
export function wallTimeOf(time: number): WallTime {
    const date = new Date(time);
    return { weekday: date.getDay() === 0 ? 7 : date.getDay(), minute: date.getHours() * 60 + date.getMinutes() };
}

function minuteOf(text: string): number {
    const [hours, minutes] = text.split(':').map(Number);
    return hours * 60 + minutes;
}

function weekdayBefore(weekday: number, days: number): number {
    return ((((weekday - 1 - days) % 7) + 7) % 7) + 1;
}

function reachableOrFirst(page: number, reachable: Reachable): boolean {
    return page === 1 || reachable(page);
}

/**
 * Page the plan wants at a wall time. Times: the latest entry at or before that time whose weekday matches and whose
 * page is reachable (up to 7 days back), else page 1. Cycle: the durations from midnight on, round and round; an
 * unreachable page gives its time to the next reachable one. Without a plan page 1.
 *
 * @param config - pages of the tag
 * @param wall - wall time
 * @param reachable - reachability of the pages
 */
export function planPageAt(config: PagesConfig | undefined, wall: WallTime, reachable: Reachable = () => true): number {
    const plan = config?.plan;
    if (!plan) {
        return 1;
    }
    return plan.mode === 'times' ? timesPage(plan, wall, reachable) : cyclePage(plan, wall, reachable);
}

function timesPage(plan: Extract<PagePlan, { mode: 'times' }>, wall: WallTime, reachable: Reachable): number {
    for (let back = 0; back <= LOOK_BACK_DAYS; back++) {
        const weekday = weekdayBefore(wall.weekday, back);
        const candidates = plan.times
            .map((entry, index) => ({ entry, index, minute: minuteOf(entry.at) }))
            .filter(
                ({ entry, minute }) =>
                    (!entry.days || entry.days.includes(weekday)) && (back > 0 || minute <= wall.minute),
            )
            .sort((a, b) => b.minute - a.minute || b.index - a.index);
        for (const { entry } of candidates) {
            if (reachableOrFirst(entry.page, reachable)) {
                return entry.page;
            }
        }
    }
    return 1;
}

function cycleSlot(minutes: number[], minute: number): { index: number; end: number } {
    const total = minutes.reduce((sum, value) => sum + value, 0);
    const position = minute % total;
    let start = minute - position;
    for (let index = 0; index < minutes.length; index++) {
        const end = start + minutes[index];
        if (minutes[index] > 0 && minute < end) {
            return { index, end };
        }
        start = end;
    }
    return { index: 0, end: minute + 1 };
}

function cyclePage(plan: Extract<PagePlan, { mode: 'cycle' }>, wall: WallTime, reachable: Reachable): number {
    const { index } = cycleSlot(plan.minutes, wall.minute);
    for (let step = 0; step < plan.minutes.length; step++) {
        const candidate = ((index + step) % plan.minutes.length) + 1;
        if (plan.minutes[candidate - 1] > 0 && reachableOrFirst(candidate, reachable)) {
            return candidate;
        }
    }
    return 1;
}

/**
 * Minutes from a wall time to the next moment the plan page may change (next entry, end of a duration, midnight for
 * a cycle), at least 1; undefined without a plan.
 *
 * @param config - pages of the tag
 * @param wall - wall time
 */
export function minutesToNextPlanChange(config: PagesConfig | undefined, wall: WallTime): number | undefined {
    const plan = config?.plan;
    if (!plan) {
        return undefined;
    }
    if (plan.mode === 'cycle') {
        const { end } = cycleSlot(plan.minutes, wall.minute);
        return Math.max(1, Math.min(end, DAY_MIN) - wall.minute);
    }
    let best: number | undefined;
    for (let ahead = 0; ahead <= LOOK_BACK_DAYS; ahead++) {
        const weekday = weekdayBefore(wall.weekday, -ahead);
        for (const entry of plan.times) {
            if (entry.days && !entry.days.includes(weekday)) {
                continue;
            }
            const delta = ahead * DAY_MIN + minuteOf(entry.at) - wall.minute;
            if (delta > 0 && (best === undefined || delta < best)) {
                best = delta;
            }
        }
        if (best !== undefined) {
            return best;
        }
    }
    return undefined;
}

/**
 * Time of the next possible change of the plan page after `now`, on the wall clock; undefined without a plan.
 *
 * @param config - pages of the tag
 * @param now - time in ms
 */
export function nextPlanChange(config: PagesConfig | undefined, now: number): number | undefined {
    const wall = wallTimeOf(now);
    const minutes = minutesToNextPlanChange(config, wall);
    if (minutes === undefined) {
        return undefined;
    }
    const date = new Date(now);
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, wall.minute + minutes).getTime();
    return target > now ? target : now + MIN_MS;
}

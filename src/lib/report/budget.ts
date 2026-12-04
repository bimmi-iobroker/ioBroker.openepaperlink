import { createHash } from 'node:crypto';

/** Limits of the error reports of one instance. */
export const REPORT_LIMITS = {
    /** the same error at most once in this time */
    sameErrorMs: 24 * 60 * 60 * 1000,
    /** events per hour */
    perHour: 3,
    /** events per 24 hours */
    perDay: 10,
} as const;

/** File name of the budget in the data directory of the instance. */
export const BUDGET_FILE = 'report-budget.json';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const FUTURE_TOLERANCE_MS = HOUR_MS;

/** Storage of the budget, synchronous so that it also works while the process ends. */
export interface BudgetStore {
    /** stored text, `undefined` if there is none */
    load(): string | undefined;
    /** stores the text */
    save(text: string): void;
}

/** Result of {@link ReportBudget.take}. */
export type BudgetDecision = 'ok' | 'same-error' | 'hour-limit' | 'day-limit';

interface BudgetState {
    sent: number[];
    keys: Record<string, number>;
}

/**
 * Hash of an error key, so that the budget file holds no error text.
 *
 * @param key - error key (area, type, scrubbed message, first own frame)
 */
export function budgetKey(key: string): string {
    return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** Counts the error reports of one instance across restarts. */
export class ReportBudget {
    private state: BudgetState | undefined;

    /**
     * @param store - storage of the budget
     * @param now - clock
     */
    public constructor(
        private readonly store: BudgetStore,
        private readonly now: () => number = () => Date.now(),
    ) {}

    /**
     * Whether an event with this key may be sent now; an allowed event is counted at once.
     *
     * @param key - error key, see {@link budgetKey}
     */
    public take(key: string): BudgetDecision {
        const now = this.now();
        const state = this.current(now);
        const hashed = budgetKey(key);
        const last = state.keys[hashed];
        let decision: BudgetDecision = 'ok';
        if (last !== undefined && now - last < REPORT_LIMITS.sameErrorMs) {
            decision = 'same-error';
        } else if (state.sent.filter(at => now - at < HOUR_MS).length >= REPORT_LIMITS.perHour) {
            decision = 'hour-limit';
        } else if (state.sent.length >= REPORT_LIMITS.perDay) {
            decision = 'day-limit';
        }
        if (decision === 'ok') {
            state.sent.push(now);
            state.keys[hashed] = now;
            try {
                this.store.save(JSON.stringify(state));
            } catch {
                return decision;
            }
        }
        return decision;
    }

    private current(now: number): BudgetState {
        if (!this.state) {
            this.state = this.read();
        }
        const valid = (at: number): boolean => now - at < DAY_MS && at <= now + FUTURE_TOLERANCE_MS;
        this.state.sent = this.state.sent.filter(valid);
        for (const [key, at] of Object.entries(this.state.keys)) {
            if (!valid(at)) {
                delete this.state.keys[key];
            }
        }
        return this.state;
    }

    private read(): BudgetState {
        try {
            const text = this.store.load();
            const parsed = text ? (JSON.parse(text) as Partial<BudgetState>) : {};
            const sent = Array.isArray(parsed.sent) ? parsed.sent.filter(at => typeof at === 'number') : [];
            const keys: Record<string, number> = {};
            if (parsed.keys && typeof parsed.keys === 'object' && !Array.isArray(parsed.keys)) {
                for (const [key, at] of Object.entries(parsed.keys)) {
                    if (typeof at === 'number') {
                        keys[key] = at;
                    }
                }
            }
            return { sent, keys };
        } catch {
            return { sent: [], keys: {} };
        }
    }
}

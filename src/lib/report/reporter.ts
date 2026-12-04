import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { dirname, join } from 'node:path';
import type { ReportBudget } from './budget';
import { errorKey, hasOwnRawFrame, passesPluginFrameCheck, rebuildEvent, type SentryEvent } from './event';
import { isDroppedByPlugin, isExpectedError, isProgrammingError } from './expected';
import type { KnownValues } from './scrub';

/** Area of the code an error report comes from, sent as tag `area`. */
export type ReportArea = 'handler' | 'command' | 'render' | 'send' | 'trigger' | 'decode' | 'package' | 'dev';

/** `bugs`: only programming errors are reported; `all`: every error that is not expected. */
export type ReportMode = 'bugs' | 'all';

/** Hint that Sentry passes to an event processor. */
export interface EventHint {
    originalException?: unknown;
}

/** Event processor in the form of Sentry 7 and 10. */
export type EventProcessor = (event: SentryEvent, hint: EventHint) => SentryEvent | null;

/** The parts of the Sentry module (7 or 10) that the adapter uses. */
export interface SentryLike {
    captureException(error: unknown): unknown;
    withScope(callback: (scope: { setTag(key: string, value: string): unknown }) => unknown): unknown;
    flush?(timeout?: number): PromiseLike<boolean>;
    getGlobalScope?(): { addEventProcessor(processor: EventProcessor): unknown };
    addGlobalEventProcessor?(processor: EventProcessor): unknown;
}

/** Entry of the local record of reporter decisions (development only). */
export interface ReportRecord {
    /** ISO time */
    at: string;
    /** what happened */
    decision: string;
    /** area of a targeted report */
    area?: ReportArea;
    /** event as sent */
    event?: SentryEvent;
}

/** Settings of {@link ErrorReporter}. */
export interface ReporterOptions {
    /** Sentry module of the plugin, `undefined` while the plugin is not running */
    sentry: () => SentryLike | undefined;
    /** whether the Sentry plugin of this instance is active */
    active: () => boolean;
    /** whether the adapter runs in a shared (compact) process */
    compact: boolean;
    /** `production` or `development` */
    environment: string;
    /** values of the running instance */
    known: () => KnownValues;
    /** budget of the instance */
    budget: ReportBudget;
    /** gives the adapter folder that contains a path, if any */
    adapterRootOf: (path: string) => string | undefined;
    /** local record of decisions (development only) */
    record?: (entry: ReportRecord) => void;
}

const installedOn = new WeakSet<object>();
let current: ErrorReporter | undefined;

/** Sends unexpected errors to the developers through the Sentry plugin of ioBroker, scrubbed and limited. */
export class ErrorReporter {
    /**
     * @param options - see {@link ReporterOptions}
     */
    public constructor(private readonly options: ReporterOptions) {}

    /**
     * Adds the event processor to the global scope of Sentry once per Sentry module, so that it also survives a new
     * Sentry client. Gives `false` while there is no Sentry module.
     */
    public install(): boolean {
        const sentry = this.options.sentry();
        if (!sentry) {
            return false;
        }
        if (installedOn.has(sentry)) {
            return true;
        }
        const processor: EventProcessor = (event, hint) => (current ?? this).process(event, hint);
        try {
            if (sentry.addGlobalEventProcessor) {
                sentry.addGlobalEventProcessor(processor);
            } else {
                const globalScope = sentry.getGlobalScope?.();
                if (!globalScope) {
                    return false;
                }
                globalScope.addEventProcessor(processor);
            }
        } catch {
            return false;
        }
        installedOn.add(sentry);
        return true;
    }

    /**
     * Reports a caught error, unless it is expected or (mode `bugs`) not a programming error. Nothing happens in a
     * compact process or while the plugin is not active.
     *
     * @param area - area of the code
     * @param error - caught value
     * @param mode - see {@link ReportMode}
     */
    public report(area: ReportArea, error: unknown, mode: ReportMode = 'bugs'): void {
        if (this.options.compact) {
            return;
        }
        const expected = isExpectedError(error);
        if (expected || (mode === 'bugs' && !isProgrammingError(error))) {
            this.record({ decision: expected ? 'expected' : 'not-a-bug', area });
            return;
        }
        const sentry = this.options.sentry();
        if (!sentry || !this.options.active()) {
            this.record({ decision: 'plugin-inactive', area });
            return;
        }
        this.install();
        try {
            sentry.withScope(scope => {
                scope.setTag('area', area);
                sentry.captureException(error);
            });
        } catch {
            this.record({ decision: 'capture-failed', area });
        }
    }

    /**
     * Waits for pending events, at most `timeoutMs`.
     *
     * @param timeoutMs - longest wait
     */
    public async flush(timeoutMs: number): Promise<boolean> {
        try {
            const sentry = this.options.sentry();
            if (!sentry?.flush) {
                return true;
            }
            return await Promise.race([
                Promise.resolve(sentry.flush(timeoutMs)).catch(() => false),
                sleep(timeoutMs + 50, false, { ref: false }),
            ]);
        } catch {
            return false;
        }
    }

    /**
     * Event processor: rebuilds the event from the allow list and applies the budget. Gives `null` for events that
     * must not be sent, and also when it fails itself.
     *
     * @param event - event as prepared by Sentry
     * @param hint - hint with the original exception
     */
    public process(event: SentryEvent, hint: EventHint | undefined): SentryEvent | null {
        if (this.options.compact) {
            try {
                if (!hasOwnRawFrame(event, this.options.adapterRootOf)) {
                    return event;
                }
            } catch {
                return event;
            }
        }
        try {
            const rebuilt = rebuildEvent(event, {
                environment: this.options.environment,
                known: this.options.known(),
                adapterRootOf: this.options.adapterRootOf,
                original: hint?.originalException,
            });
            if (!rebuilt) {
                return null;
            }
            if (isExpectedError(hint?.originalException)) {
                this.record({ decision: 'expected', event: rebuilt });
                return null;
            }
            if (
                !this.options.active() ||
                isDroppedByPlugin(hint?.originalException) ||
                !passesPluginFrameCheck(rebuilt)
            ) {
                this.record({ decision: 'dropped-by-plugin', event: rebuilt });
                return null;
            }
            const decision = this.options.budget.take(errorKey(rebuilt));
            if (decision !== 'ok') {
                this.record({ decision: `budget:${decision}`, event: rebuilt });
                return null;
            }
            this.record({ decision: 'sent', event: rebuilt });
            return rebuilt;
        } catch {
            return null;
        }
    }

    private record(entry: Omit<ReportRecord, 'at'>): void {
        try {
            this.options.record?.({ at: new Date().toISOString(), ...entry });
        } catch {
            return;
        }
    }
}

/** Entry point for the libraries: reports through the reporter of the running instance, if there is one. */
export const errors = {
    /**
     * Sets the reporter of the running instance.
     *
     * @param reporter - reporter, `undefined` to stop reporting
     */
    use(reporter: ErrorReporter | undefined): void {
        current = reporter;
    },
    /**
     * Reports a caught error, see {@link ErrorReporter.report}.
     *
     * @param area - area of the code
     * @param error - caught value
     * @param mode - see {@link ReportMode}
     */
    report(area: ReportArea, error: unknown, mode: ReportMode = 'bugs'): void {
        try {
            current?.report(area, error, mode);
        } catch {
            return;
        }
    },
};

/**
 * Finds the adapter folder that contains a path by looking for an `io-package.json` of this adapter in the folders
 * above it; results are cached per folder.
 *
 * @param isAdapterRoot - check of one folder, by default reads its `io-package.json`
 */
export function adapterRootFinder(
    isAdapterRoot: (folder: string) => boolean = folder => {
        try {
            const io = JSON.parse(readFileSync(join(folder, 'io-package.json'), 'utf8')) as {
                common?: { name?: unknown };
            };
            return io.common?.name === 'openepaperlink';
        } catch {
            return false;
        }
    },
): (path: string) => string | undefined {
    const cache = new Map<string, string | null>();
    return path => {
        const visited: string[] = [];
        let folder = dirname(path);
        let found: string | null = null;
        for (let depth = 0; depth < 16; depth++) {
            const cached = cache.get(folder);
            if (cached !== undefined) {
                found = cached;
                break;
            }
            visited.push(folder);
            if (isAdapterRoot(folder)) {
                found = folder;
                break;
            }
            const parent = dirname(folder);
            if (parent === folder) {
                break;
            }
            folder = parent;
        }
        for (const seen of visited) {
            cache.set(seen, found);
        }
        return found ?? undefined;
    };
}

import type { DevSettings } from '../ap/dev-settings';
import type { ReportArea, ReportMode } from './reporter';

/** Kinds of the development test of the error reports (`OEPL_DEV_SENTRY_TEST`, comma separated). */
export type DevSentryTest = 'report' | 'crash' | 'expected' | 'flood';

const KINDS: readonly DevSentryTest[] = ['report', 'crash', 'expected', 'flood'];

/** Delay after the start, so that APs and tags are known. */
export const DEV_TEST_DELAY_MS = 20_000;

const FLOOD_PERIOD_MS = 2_000;
const FLOOD_DURATION_MS = 10 * 60 * 1000;
const DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Real values of the running instance that a test error carries, to check the scrubbing. */
export interface DevTestValues {
    /** AP host */
    apHost: string;
    /** tag MAC */
    mac: string;
    /** tag name */
    name: string;
    /** state ID of the tag */
    stateId: string;
    /** host name of the machine */
    hostname: string;
}

/** What the development test needs from the adapter. */
export interface DevTestHost {
    /** reports like the libraries do */
    report(area: ReportArea, error: unknown, mode: ReportMode): void;
    /** warning in the log */
    warn(message: string): void;
    /** runs a callback once after `ms` (adapter timer), gives a function that cancels it */
    later(callback: () => void, ms: number): () => void;
}

/**
 * Kinds of the development test from the development settings; empty outside of a development start.
 *
 * @param settings - development settings of the instance
 */
export function devSentryTests(settings: DevSettings): DevSentryTest[] {
    if (!settings.OEPL_DEV_MODE) {
        return [];
    }
    return (settings.OEPL_DEV_SENTRY_TEST ?? '')
        .split(',')
        .map(kind => kind.trim())
        .filter((kind): kind is DevSentryTest => (KINDS as readonly string[]).includes(kind));
}

/**
 * Text of a test error with real values of the instance.
 *
 * @param values - values of the instance
 * @param probe - word that makes the error distinct for the budget
 */
export function devTestMessage(values: DevTestValues, probe: string): string {
    return [
        `Cannot read properties of undefined (reading 'width') for tag ${values.mac} "${values.name}"`,
        `(${values.mac.toLowerCase().replace(/(..)(?!$)/g, '$1:')}) via http://${values.apHost}/imgupload`,
        `on ${values.hostname}, state ${values.stateId}, ap ${values.apHost}:80, ${DATA_URL},`,
        `mail dev@example.org, file /home/dev/oepl/notes.txt, probe ${probe}`,
    ].join(' ');
}

/**
 * Runs the development test of the error reports: `report` sends one programming error, `crash` throws an uncaught
 * error, `expected` reports a refused connection (never sent), `flood` reports five different errors and then the
 * same error every 2 s for 10 min.
 *
 * @param kinds - kinds of the test
 * @param host - adapter
 * @param values - real values of the instance
 * @param probe - word that makes the errors distinct for the budget
 * @returns function that stops a running flood
 */
export function runDevSentryTests(
    kinds: readonly DevSentryTest[],
    host: DevTestHost,
    values: DevTestValues,
    probe: string,
): () => void {
    const cancels: Array<() => void> = [];
    const message = devTestMessage(values, probe);
    for (const kind of kinds) {
        host.warn(`Development: Sentry test "${kind}" (probe ${probe})`);
        if (kind === 'report') {
            host.report('dev', new TypeError(message), 'bugs');
        } else if (kind === 'expected') {
            const cause = Object.assign(new Error(`connect ECONNREFUSED ${values.apHost}:80`), {
                code: 'ECONNREFUSED',
            });
            host.report('send', new TypeError('fetch failed', { cause }), 'bugs');
        } else if (kind === 'flood') {
            for (const letter of ['a', 'b', 'c', 'd', 'e']) {
                host.report('dev', new TypeError(`${message} flood ${letter}`), 'bugs');
            }
            const started = Date.now();
            const repeat = (): void => {
                if (Date.now() - started > FLOOD_DURATION_MS) {
                    return;
                }
                host.report('dev', new TypeError(`${message} flood repeated`), 'bugs');
                cancels.push(host.later(repeat, FLOOD_PERIOD_MS));
            };
            cancels.push(host.later(repeat, FLOOD_PERIOD_MS));
        } else {
            cancels.push(
                host.later(() => {
                    throw new TypeError(`${message} crash`);
                }, 3_000),
            );
        }
    }
    return () => {
        for (const cancel of cancels) {
            cancel();
        }
    };
}

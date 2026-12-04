import { expect } from 'chai';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ReportBudget } from './budget';
import { devSentryTests, devTestMessage, runDevSentryTests } from './dev-test';
import type { SentryEvent } from './event';
import {
    ErrorReporter,
    adapterRootFinder,
    errors,
    type EventProcessor,
    type ReportRecord,
    type ReporterOptions,
    type SentryLike,
} from './reporter';
import { NO_KNOWN_VALUES } from './scrub';

interface FakeSentry extends SentryLike {
    processors: EventProcessor[];
    captured: Array<{ error: unknown; tags: Record<string, string> }>;
}

function fakeSentry(kind: 'v10' | 'v7' | 'none' = 'v10', flushMs = 0): FakeSentry {
    const fake: FakeSentry = {
        processors: [],
        captured: [],
        captureException: () => undefined,
        withScope: callback => {
            const tags: Record<string, string> = {};
            fake.captureException = (error: unknown) => fake.captured.push({ error, tags });
            callback({ setTag: (key: string, value: string) => (tags[key] = value) });
        },
        flush: () => new Promise(resolve => setTimeout(() => resolve(true), flushMs)),
    };
    if (kind === 'v10') {
        fake.getGlobalScope = () => ({ addEventProcessor: processor => fake.processors.push(processor) });
    } else if (kind === 'v7') {
        fake.addGlobalEventProcessor = processor => fake.processors.push(processor);
    }
    return fake;
}

function ownEvent(value = 'boom'): SentryEvent {
    return {
        exception: {
            values: [
                {
                    type: 'TypeError',
                    value,
                    stacktrace: {
                        frames: [{ filename: '/opt/iobroker/node_modules/iobroker.openepaperlink/build/main.js' }],
                    },
                },
            ],
        },
        server_name: 'office-pc',
    };
}

function foreignEvent(): SentryEvent {
    return {
        exception: {
            values: [
                {
                    type: 'Error',
                    value: 'x',
                    stacktrace: { frames: [{ filename: '/opt/iobroker/node_modules/iobroker.other/main.js' }] },
                },
            ],
        },
        server_name: 'office-pc',
    };
}

function reporterWith(
    sentry: SentryLike | undefined,
    overrides: Partial<ReporterOptions> = {},
): {
    reporter: ErrorReporter;
    records: ReportRecord[];
} {
    const records: ReportRecord[] = [];
    const stored: { text?: string } = {};
    const reporter = new ErrorReporter({
        sentry: () => sentry,
        active: () => true,
        compact: false,
        environment: 'production',
        known: () => NO_KNOWN_VALUES,
        budget: new ReportBudget({ load: () => stored.text, save: text => (stored.text = text) }),
        adapterRootOf: () => undefined,
        record: entry => records.push(entry),
        ...overrides,
    });
    return { reporter, records };
}

describe('ErrorReporter', () => {
    it('adds its processor once to the global scope of Sentry 10, or globally in Sentry 7', () => {
        const v10 = fakeSentry('v10');
        const { reporter } = reporterWith(v10);
        expect(reporter.install()).to.equal(true);
        expect(reporter.install()).to.equal(true);
        expect(v10.processors).to.have.length(1);
        const v7 = fakeSentry('v7');
        expect(reporterWith(v7).reporter.install()).to.equal(true);
        expect(v7.processors).to.have.length(1);
        expect(reporterWith(fakeSentry('none')).reporter.install()).to.equal(false);
        expect(reporterWith(undefined).reporter.install()).to.equal(false);
    });

    it('reports programming errors with the area tag and skips other errors in mode bugs', () => {
        const sentry = fakeSentry();
        const { reporter, records } = reporterWith(sentry);
        reporter.report('render', new TypeError('x'));
        reporter.report('render', new Error('not a bug'));
        reporter.report('send', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
        reporter.report('decode', new Error('bad data'), 'all');
        reporter.report('decode', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }), 'all');
        expect(sentry.captured.map(entry => entry.tags.area)).to.deep.equal(['render', 'decode']);
        expect(records.map(record => record.decision)).to.deep.equal(['not-a-bug', 'expected', 'expected']);
    });

    it('reports nothing while the plugin is inactive or missing, and nothing in a compact process', () => {
        const sentry = fakeSentry();
        reporterWith(sentry, { active: () => false }).reporter.report('render', new TypeError('x'));
        reporterWith(undefined).reporter.report('render', new TypeError('x'));
        reporterWith(sentry, { compact: true }).reporter.report('render', new TypeError('x'));
        expect(sentry.captured).to.have.length(0);
    });

    it('rebuilds own events, counts them and drops what the plugin would drop without counting', () => {
        const { reporter, records } = reporterWith(fakeSentry());
        const sent = reporter.process(ownEvent(), { originalException: new TypeError('boom') });
        expect(sent).to.not.equal(null);
        expect(sent).to.not.have.property('server_name');
        expect(reporter.process(ownEvent(), { originalException: new TypeError('boom') })).to.equal(null);
        expect(reporter.process(foreignEvent(), {})).to.equal(null);
        expect(
            reporter.process(ownEvent('disk'), {
                originalException: Object.assign(new Error('d'), { code: 'ENOSPC' }),
            }),
        ).to.equal(null);
        expect(reporter.process(ownEvent('other'), {})).to.not.equal(null);
        expect(records.map(record => record.decision)).to.deep.equal([
            'sent',
            'budget:same-error',
            'dropped-by-plugin',
            'dropped-by-plugin',
            'sent',
        ]);
    });

    it('drops everything while the plugin is inactive', () => {
        const { reporter } = reporterWith(fakeSentry(), { active: () => false });
        expect(reporter.process(ownEvent(), {})).to.equal(null);
    });

    it('leaves foreign events unchanged in a compact process and scrubs own ones', () => {
        const { reporter } = reporterWith(fakeSentry(), { compact: true });
        const foreign = foreignEvent();
        expect(reporter.process(foreign, {})).to.equal(foreign);
        const transaction = { type: 'transaction' };
        expect(reporter.process(transaction, {})).to.equal(transaction);
        expect(reporter.process(ownEvent(), {})).to.not.have.property('server_name');
    });

    it('drops expected errors also when they reach Sentry without report', () => {
        const { reporter, records } = reporterWith(fakeSentry());
        const cause = Object.assign(new Error('connect'), { code: 'ECONNREFUSED' });
        expect(reporter.process(ownEvent(), { originalException: new TypeError('fetch failed', { cause }) })).to.equal(
            null,
        );
        expect(records.map(record => record.decision)).to.deep.equal(['expected']);
    });

    it('passes foreign events in a compact process even when its own values fail', () => {
        const { reporter } = reporterWith(fakeSentry(), {
            compact: true,
            known: () => {
                throw new Error('broken');
            },
        });
        const foreign = foreignEvent();
        expect(reporter.process(foreign, {})).to.equal(foreign);
        expect(reporter.process(ownEvent(), {})).to.equal(null);
    });

    it('drops the event when it fails itself', () => {
        const { reporter } = reporterWith(fakeSentry(), {
            known: () => {
                throw new Error('broken');
            },
        });
        expect(reporter.process(ownEvent(), {})).to.equal(null);
    });

    it('waits for flush at most the given time', async () => {
        const started = Date.now();
        expect(await reporterWith(fakeSentry('v10', 5000)).reporter.flush(100)).to.equal(false);
        expect(Date.now() - started).to.be.lessThan(1000);
        expect(await reporterWith(fakeSentry('v10', 0)).reporter.flush(100)).to.equal(true);
        expect(await reporterWith(undefined).reporter.flush(100)).to.equal(true);
    });

    it('lets the libraries report through the running instance only', () => {
        const sentry = fakeSentry();
        errors.report('render', new TypeError('before'));
        errors.use(reporterWith(sentry).reporter);
        errors.report('render', new TypeError('during'));
        errors.use(undefined);
        errors.report('render', new TypeError('after'));
        expect(sentry.captured.map(entry => (entry.error as Error).message)).to.deep.equal(['during']);
    });
});

describe('adapterRootFinder', () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oepl-root-'));
        fs.mkdirSync(path.join(dir, 'adapter', 'src', 'lib'), { recursive: true });
        fs.writeFileSync(
            path.join(dir, 'adapter', 'io-package.json'),
            JSON.stringify({ common: { name: 'openepaperlink' } }),
        );
        fs.mkdirSync(path.join(dir, 'other'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'other', 'io-package.json'), JSON.stringify({ common: { name: 'other' } }));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('finds the folder with the io-package.json of this adapter', () => {
        const rootOf = adapterRootFinder();
        expect(rootOf(path.join(dir, 'adapter', 'src', 'lib', 'x.ts'))).to.equal(path.join(dir, 'adapter'));
        expect(rootOf(path.join(dir, 'adapter', 'src', 'y.ts'))).to.equal(path.join(dir, 'adapter'));
        expect(rootOf(path.join(dir, 'other', 'x.ts'))).to.equal(undefined);
    });
});

describe('development test of the error reports', () => {
    it('runs only with development settings', () => {
        expect(devSentryTests({ OEPL_DEV_SENTRY_TEST: 'report' })).to.deep.equal([]);
        expect(devSentryTests({ OEPL_DEV_MODE: 'mock', OEPL_DEV_SENTRY_TEST: 'report, flood,unknown' })).to.deep.equal([
            'report',
            'flood',
        ]);
    });

    it('carries the real values in the test message', () => {
        const text = devTestMessage(
            { apHost: '10.1.2.3', mac: '0000021C8E7A3B10', name: 'Test', stateId: 'x.0.y', hostname: 'pc' },
            'probe',
        );
        for (const value of [
            '10.1.2.3',
            '0000021C8E7A3B10',
            '00:00:02:1c:8e:7a:3b:10',
            'Test',
            'x.0.y',
            'pc',
            'data:image',
        ]) {
            expect(text).to.include(value);
        }
    });

    it('reports a programming error and an expected error', () => {
        const reports: Array<{ area: string; error: unknown }> = [];
        const stop = runDevSentryTests(
            ['report', 'expected'],
            {
                report: (area, error) => reports.push({ area, error }),
                warn: () => undefined,
                later: () => () => undefined,
            },
            { apHost: '10.1.2.3', mac: '0000021C8E7A3B10', name: 'Test', stateId: 'x.0.y', hostname: 'pc' },
            'probe',
        );
        stop();
        expect(reports.map(entry => entry.area)).to.deep.equal(['dev', 'send']);
        expect(reports[0].error).to.be.instanceOf(TypeError);
    });
});

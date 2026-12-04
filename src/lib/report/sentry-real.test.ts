import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { hostname } from 'node:os';
import { join } from 'node:path';

interface ScenarioItem {
    type: string;
    payload: Record<string, unknown>;
}

interface ScenarioRecord {
    decision: string;
    area?: string;
}

interface ScenarioResult {
    steps: string[];
    items: ScenarioItem[];
    records: ScenarioRecord[];
}

const ROOT = join(__dirname, '..', '..', '..');
const SECRETS = [
    '127.0.0.1',
    '0000021C8E7A3B10',
    'Kühlschrank',
    '0_userdata',
    'dev@example',
    '/home',
    ROOT,
    hostname(),
];

function runScenario(args: string[]): Promise<ScenarioResult> {
    return new Promise(resolve => {
        execFile(
            process.execPath,
            ['-r', 'ts-node/register', join(ROOT, 'test', 'sentry-scenario.ts'), ...args],
            { cwd: ROOT, env: { ...process.env, TS_NODE_TRANSPILE_ONLY: 'true' }, timeout: 60_000 },
            (_error, stdout) => {
                const result: ScenarioResult = { steps: [], items: [], records: [] };
                for (const line of stdout.split('\n')) {
                    const match = /^SCENARIO-(ITEM|RECORD|STEP) (.*)$/.exec(line);
                    if (match) {
                        const value = JSON.parse(match[2]) as never;
                        (match[1] === 'ITEM'
                            ? result.items
                            : match[1] === 'RECORD'
                              ? result.records
                              : result.steps
                        ).push(value);
                    }
                }
                resolve(result);
            },
        );
    });
}

function events(result: ScenarioResult): Array<Record<string, any>> {
    return result.items.filter(item => item.type === 'event').map(item => item.payload as Record<string, any>);
}

function checkEvents(list: Array<Record<string, any>>): void {
    for (const event of list) {
        const text = JSON.stringify(event);
        for (const secret of SECRETS) {
            expect(text, secret).to.not.include(secret);
        }
        for (const key of ['server_name', 'breadcrumbs', 'modules', 'extra', 'request']) {
            expect(event, key).to.not.have.property(key);
        }
        expect(Object.keys(event.contexts ?? {})).to.not.include.members(['device', 'culture', 'node_system_error']);
        expect(event.environment).to.equal('development');
        expect(event.release).to.match(/^iobroker\.openepaperlink@\d+\.\d+\.\d+/);
        const frames = event.exception.values.at(-1).stacktrace.frames as Array<Record<string, unknown>>;
        const own = frames.filter(frame => frame.in_app === true);
        expect(own.length).to.be.greaterThan(0);
        for (const frame of own) {
            expect(frame.filename).to.match(/^iobroker\.openepaperlink\/test\/sentry-scenario\.ts$/);
            expect(frame).to.not.have.property('abs_path');
            expect(frame).to.not.have.property('context_line');
        }
    }
}

for (const variant of ['v10', 'v7']) {
    describe(`error reports with the real Sentry plugin (${variant === 'v7' ? 'Sentry 7' : 'Sentry 10'})`, function () {
        this.timeout(90_000);
        let result: ScenarioResult;

        before(async () => {
            result = await runScenario([variant]);
        });

        it('runs every step up to the crash', () => {
            expect(result.steps).to.include.members(['report', 'reinit', 'same-error', 'crash', 'crash-handled']);
        });

        it('sends the report, the captured system error, the report after a new init and the crash', () => {
            const list = events(result);
            expect(list).to.have.length(4);
            expect(list.map(event => event.tags.area ?? '')).to.deep.equal(['render', '', 'command', '']);
            expect(list[3].level).to.equal('fatal');
            expect(list[3].exception.values.at(-1).mechanism.handled).to.equal(false);
        });

        it('sends no personal value and nothing outside the allow list', () => {
            checkEvents(events(result));
            const all = JSON.stringify(result.items);
            for (const secret of SECRETS) {
                expect(all, secret).to.not.include(secret);
            }
        });

        it('keeps the installation ID and only the kind of installation', () => {
            for (const event of events(result)) {
                expect(event.user).to.deep.equal({ id: '7f3c2a10-0000-4000-8000-000000000001', geo: {} });
                expect(event.sdk.settings).to.deep.equal({ infer_ip: 'never' });
                expect(event.tags.installedFrom).to.equal('file');
            }
        });

        it('sends nothing for an expected error, an inactive plugin and the same error again', () => {
            expect(result.records.map(record => record.decision)).to.include.members([
                'expected',
                'plugin-inactive',
                'budget:same-error',
            ]);
        });
    });
}

describe('error reports with the real Sentry plugin in a compact process', function () {
    this.timeout(90_000);
    let result: ScenarioResult;

    before(async () => {
        result = await runScenario(['v10', 'compact']);
    });

    it('sends no targeted report but scrubs events with frames of the adapter', () => {
        const list = events(result);
        expect(list).to.have.length(2);
        expect(list[1].level).to.equal('fatal');
        checkEvents(list);
        expect(result.records.map(record => record.decision)).to.deep.equal(['sent', 'expected', 'sent']);
    });
});

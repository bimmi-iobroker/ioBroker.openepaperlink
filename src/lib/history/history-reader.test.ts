import { expect } from 'chai';
import type { HistoryRequest } from '../../../packages/render/src/chart';
import { HistoryReader, type HistoryHost } from './history-reader';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

interface Call {
    instance: string;
    command: string;
    message: { id: string; options: Record<string, unknown> };
    timeout: number;
}

class FakeHost implements HistoryHost {
    public calls: Call[] = [];
    public defaultHistory: string | undefined = 'history.0';
    public alive: Record<string, unknown> = {};
    public aliveReads: string[] = [];
    public answer: (call: Call) => unknown = () => ({ result: [] });

    public sendToAsync(
        instance: string,
        command: string,
        message: unknown,
        options: { timeout: number },
    ): Promise<unknown> {
        const call = { instance, command, message: message as Call['message'], timeout: options.timeout };
        this.calls.push(call);
        try {
            return Promise.resolve(this.answer(call));
        } catch (error) {
            return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
    }

    public getForeignStateAsync(id: string): Promise<{ val: unknown } | null> {
        this.aliveReads.push(id);
        const instance = id.replace(/^system\.adapter\./, '').replace(/\.alive$/, '');
        const val = Object.prototype.hasOwnProperty.call(this.alive, instance) ? this.alive[instance] : true;
        return Promise.resolve(val === undefined ? null : { val });
    }

    public getForeignObjectAsync(id: string): Promise<{ common?: Record<string, unknown> } | null> {
        if (id !== 'system.config') {
            return Promise.resolve(null);
        }
        return Promise.resolve({ common: { defaultHistory: this.defaultHistory } });
    }
}

function chartRequest(extra: Partial<HistoryRequest> = {}): HistoryRequest {
    return { id: 'c', kind: 'chart', stateIds: ['s.a'], hours: 4, aggregate: 'average', width: 4, ...extra };
}

describe('HistoryReader', () => {
    let host: FakeHost;
    let reader: HistoryReader;
    let clock: number;

    beforeEach(() => {
        host = new FakeHost();
        clock = NOW;
        reader = new HistoryReader(host, { now: () => clock });
    });

    it('asks the default history for average with one point per pixel (history format)', async () => {
        host.answer = () => ({
            result: [
                { ts: NOW - 3.5 * HOUR, val: 1.5 },
                { ts: NOW - 2.5 * HOUR, val: null },
                { ts: NOW - 0.5 * HOUR, val: 3 },
                { ts: NOW - 5 * HOUR, val: 9 },
            ],
            step: HOUR,
            error: null,
            sessionId: undefined,
        });
        const result = await reader.readChart(chartRequest(), NOW);
        expect(host.calls).to.have.length(1);
        const call = host.calls[0];
        expect(call.instance).to.equal('history.0');
        expect(call.command).to.equal('getHistory');
        expect(call.timeout).to.equal(20_000);
        expect(call.message.id).to.equal('s.a');
        expect(call.message.options).to.deep.include({
            start: NOW - 4 * HOUR,
            end: NOW,
            aggregate: 'average',
            count: 4,
        });
        expect(result).to.deep.equal([
            [
                { ts: NOW - 3.5 * HOUR, val: 1.5 },
                { ts: NOW - 2.5 * HOUR, val: null },
                { ts: NOW - 0.5 * HOUR, val: 3 },
            ],
        ]);
    });

    it('reads every series, uses the instance of the element and min/max (influxdb format)', async () => {
        host.answer = call => ({
            result: [
                { ts: NOW - HOUR, val: call.message.id === 's.a' ? 1 : 2 },
                { ts: new Date(NOW - HOUR + 1000).toISOString(), val: '4.5' },
            ],
            step: 0,
            error: undefined,
        });
        const result = await reader.readChart(
            chartRequest({ stateIds: ['s.a', 's.b'], aggregate: 'minmax', instance: 'influxdb.0' }),
            NOW,
        );
        expect(host.calls.map(call => [call.instance, call.message.id, call.message.options.aggregate])).to.deep.equal([
            ['influxdb.0', 's.a', 'minmax'],
            ['influxdb.0', 's.b', 'minmax'],
        ]);
        expect(result).to.deep.equal([
            [
                { ts: NOW - HOUR, val: 1 },
                { ts: NOW - HOUR + 1000, val: 4.5 },
            ],
            [
                { ts: NOW - HOUR, val: 2 },
                { ts: NOW - HOUR + 1000, val: 4.5 },
            ],
        ]);
    });

    it('pages through raw values for "last" and keeps the last value per bucket (sql format)', async () => {
        const raw: { ts: number; val: number | null }[] = [];
        for (let minute = 10; minute < 240; minute += 20) {
            raw.push({ ts: NOW - 4 * HOUR + minute * 60_000, val: minute });
        }
        raw.push({ ts: NOW - 4 * HOUR + 125 * 60_000, val: null });
        raw.sort((a, b) => a.ts - b.ts);
        reader = new HistoryReader(host, { pageSize: 5, now: () => clock });
        host.answer = call => {
            const options = call.message.options as { start: number; end: number; count: number };
            const page = raw
                .filter(entry => entry.ts >= options.start && entry.ts <= options.end)
                .slice(0, options.count);
            return { result: page, step: null, error: null };
        };
        const [points] = await reader.readChart(chartRequest({ aggregate: 'last', hours: 4, width: 4 }), NOW);
        expect(host.calls.length).to.equal(3);
        for (const call of host.calls) {
            expect(call.message.options).to.deep.include({ aggregate: 'none', count: 5, limit: 5, end: NOW });
        }
        expect(host.calls[1].message.options.start).to.equal(raw[4].ts + 1);
        expect(points).to.deep.equal([
            { ts: NOW - 3.5 * HOUR, val: 50 },
            { ts: NOW - 2.5 * HOUR, val: 110 },
            { ts: NOW - 1.5 * HOUR, val: 170 },
            { ts: NOW - 0.5 * HOUR, val: 230 },
        ]);
    });

    it('carries the last value into empty buckets and keeps gaps of "last"', async () => {
        host.answer = () => ({
            result: [
                { ts: NOW - 3.9 * HOUR, val: 5 },
                { ts: NOW - 1.2 * HOUR, val: null },
            ],
        });
        const [points] = await reader.readChart(chartRequest({ aggregate: 'last' }), NOW);
        expect(points).to.deep.equal([
            { ts: NOW - 3.5 * HOUR, val: 5 },
            { ts: NOW - 2.5 * HOUR, val: 5 },
            { ts: NOW - 1.5 * HOUR, val: null },
            { ts: NOW - 0.5 * HOUR, val: null },
        ]);
    });

    it('caches a chart for one bucket', async () => {
        host.answer = () => ({ result: [{ ts: NOW - HOUR, val: 1 }] });
        await reader.readChart(chartRequest(), NOW);
        await reader.readChart(chartRequest(), NOW + HOUR - 1);
        expect(host.calls).to.have.length(1);
        await reader.readChart(chartRequest({ aggregate: 'minmax' }), NOW + 1);
        expect(host.calls).to.have.length(2);
        await reader.readChart(chartRequest({ instance: 'sql.0' }), NOW + 1);
        expect(host.calls).to.have.length(3);
        await reader.readChart(chartRequest(), NOW + HOUR);
        expect(host.calls).to.have.length(4);
    });

    it('reads the last value before the window for a trend', async () => {
        host.answer = () => ({ result: [{ ts: NOW - 2 * HOUR, val: 3.9 }], step: null, error: null });
        expect(await reader.readValueBefore('s.t', NOW - HOUR)).to.equal(3.9);
        expect(host.calls[0].instance).to.equal('history.0');
        expect(host.calls[0].message).to.deep.equal({
            id: 's.t',
            options: {
                start: NOW - HOUR - 30 * 24 * HOUR,
                end: NOW - HOUR,
                aggregate: 'none',
                count: 1,
                returnNewestEntries: true,
            },
        });
        host.answer = () => ({
            result: [
                { ts: NOW - 3 * HOUR, val: 1 },
                { ts: NOW - 2 * HOUR, val: 2 },
            ],
        });
        expect(await reader.readValueBefore('s.t', NOW - HOUR, 'influxdb.0')).to.equal(2);
        expect(host.calls[1].instance).to.equal('influxdb.0');
        host.answer = () => ({ result: [] });
        expect(await reader.readValueBefore('s.t', NOW)).to.equal(null);
        host.answer = () => ({ result: [{ ts: NOW - HOUR, val: 'off' }] });
        expect(await reader.readValueBefore('s.t', NOW)).to.equal(null);
    });

    it('throws clear errors: no instance, error answer, bad answer, timeout', async () => {
        host.defaultHistory = undefined;
        await expectError(reader.readChart(chartRequest(), NOW), /no history instance/);
        host.defaultHistory = '';
        await expectError(reader.readValueBefore('s.t', NOW), /no history instance/);
        host.defaultHistory = 'history.0';
        host.answer = () => ({ result: [], error: 'Adapter is stopping' });
        await expectError(reader.readChart(chartRequest(), NOW), /history\.0.*Adapter is stopping/);
        host.answer = () => 'stopped';
        await expectError(
            reader.readChart(chartRequest({ stateIds: ['s.b'] }), NOW + 2 * HOUR),
            /history\.0.*no valid answer/,
        );
        host.answer = () => {
            throw new Error('Timeout exceeded');
        };
        await expectError(reader.readValueBefore('s.c', NOW), /history\.0.*Timeout exceeded/);
    });

    it('gives up after its own timeout when the instance does not answer', async () => {
        reader = new HistoryReader(host, { timeoutMs: 20, now: () => clock });
        host.answer = () => new Promise(() => undefined);
        await expectError(reader.readValueBefore('s.t', NOW), /history\.0 did not answer within 0\.02 s/);
    });

    it('does not keep a failed read in the cache of results', async () => {
        host.answer = () => ({ error: 'boom' });
        await expectError(reader.readChart(chartRequest(), NOW), /boom/);
        host.answer = () => ({ result: [{ ts: NOW + HOUR, val: 1 }] });
        clock = NOW + HOUR;
        expect(await reader.readChart(chartRequest(), NOW + HOUR)).to.deep.equal([[{ ts: NOW + HOUR, val: 1 }]]);
    });

    it('remembers a failure per instance and state for one bucket, at least 60 s', async () => {
        host.answer = () => ({ error: 'boom' });
        await expectError(reader.readValueBefore('s.t', NOW), /boom/);
        await expectError(reader.readChart(chartRequest({ stateIds: ['s.t'], hours: 1, width: 600 }), NOW), /boom/);
        expect(host.calls).to.have.length(1);
        host.answer = () => ({ result: [{ ts: NOW - HOUR, val: 1 }] });
        expect(await reader.readValueBefore('s.t', NOW, 'influxdb.0')).to.equal(1);
        expect(await reader.readValueBefore('s.u', NOW)).to.equal(1);
        clock = NOW + 59_000;
        await expectError(reader.readValueBefore('s.t', NOW), /boom/);
        expect(host.calls).to.have.length(3);
        clock = NOW + 60_000;
        expect(await reader.readValueBefore('s.t', NOW)).to.equal(1);
        host.answer = () => ({ error: 'boom' });
        await expectError(reader.readChart(chartRequest({ stateIds: ['s.v'] }), NOW), /boom/);
        clock = NOW + 30 * 60_000;
        await expectError(reader.readChart(chartRequest({ stateIds: ['s.v'] }), clock), /boom/);
        expect(host.calls).to.have.length(5);
        clock = NOW + 60_000 + HOUR - 1;
        await expectError(reader.readChart(chartRequest({ stateIds: ['s.v'] }), clock), /boom/);
        expect(host.calls).to.have.length(5);
        clock = NOW + 60_000 + HOUR;
        host.answer = () => ({ result: [] });
        expect(await reader.readChart(chartRequest({ stateIds: ['s.v'] }), clock)).to.deep.equal([[]]);
    });

    it('fails at once without a request when the history instance is not alive', async () => {
        host.alive = { 'history.0': false, 'sql.0': undefined };
        await expectError(reader.readChart(chartRequest(), NOW), /history instance history\.0 is not running/);
        await expectError(reader.readValueBefore('s.t', NOW, 'sql.0'), /sql\.0 is not running/);
        expect(host.calls).to.have.length(0);
        expect(host.aliveReads).to.include('system.adapter.history.0.alive');
    });

    it('gives up paging "last" after its overall deadline', async () => {
        reader = new HistoryReader(host, { pageSize: 2, now: () => clock, pagingDeadlineMs: 30_000 });
        let ts = NOW - 4 * HOUR;
        host.answer = () => {
            clock += 10_000;
            ts += 60_000;
            return {
                result: [
                    { ts, val: 1 },
                    { ts: ts + 1, val: 2 },
                ],
            };
        };
        await expectError(reader.readChart(chartRequest({ aggregate: 'last' }), NOW), /30 s/);
        expect(host.calls.length).to.be.at.most(4);
    });

    it('reports a warning when paging "last" stops at the page limit', async () => {
        reader = new HistoryReader(host, { pageSize: 2, maxPages: 3, now: () => clock });
        let ts = NOW - 4 * HOUR;
        host.answer = () => {
            ts += 60_000;
            return {
                result: [
                    { ts, val: 1 },
                    { ts: ts + 1, val: 2 },
                ],
            };
        };
        const warnings: string[] = [];
        const [points] = await reader.readChart(chartRequest({ aggregate: 'last' }), NOW, text => warnings.push(text));
        expect(host.calls).to.have.length(3);
        expect(points.length).to.be.greaterThan(0);
        expect(warnings).to.have.length(1);
        expect(warnings[0]).to.match(/3 pages/);
    });

    it('reads only from history, influxdb and sql instances', async () => {
        await expectError(reader.readValueBefore('s.t', NOW, 'admin.0'), /admin\.0" is no history instance/);
        await expectError(reader.readChart(chartRequest({ instance: 'javascript.0' }), NOW), /no history instance/);
        host.defaultHistory = 'system.adapter.web.0';
        await expectError(reader.readValueBefore('s.t', NOW), /web\.0" is no history instance/);
        host.defaultHistory = 'system.adapter.sql.2';
        await reader.readValueBefore('s.t', NOW);
        expect(host.calls.map(call => call.instance)).to.deep.equal(['sql.2']);
    });

    it('rejects a request that is not a chart', async () => {
        await expectError(reader.readChart({ id: 't', kind: 'trend', stateIds: ['s.t'], windowMin: 5 }, NOW), /chart/);
    });
});

async function expectError(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
    try {
        await promise;
    } catch (error) {
        expect((error as Error).message).to.match(pattern);
        return;
    }
    expect.fail(`expected an error matching ${String(pattern)}`);
}

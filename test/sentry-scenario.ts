import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { get, createServer, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ReportBudget } from '../src/lib/report/budget';
import { ErrorReporter, adapterRootFinder, type ReportRecord, type SentryLike } from '../src/lib/report/reporter';

interface PluginLike {
    isActive: boolean;
    parentIoPackage: unknown;
    _registerSentry(config: { dsn: string }, uuid: string): Promise<void>;
    getSentryObject(): unknown;
}

interface EnvelopeItem {
    type: string;
    payload: unknown;
}

const variant = process.argv[2] === 'v7' ? 'v7' : 'v10';
const compact = process.argv[3] === 'compact';
const HOUR_MS = 60 * 60 * 1000;
const loadModule = createRequire(join(__dirname, 'sentry-real', 'package.json'));
const silent = (): void => undefined;
const log = { silly: silent, debug: silent, info: silent, warn: silent, error: silent, level: 'info' };
const version = (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string })
    .version;

/** Secret values of the scenario: none of them may reach an event. */
export const SECRETS = {
    apHost: '127.0.0.1',
    mac: '0000021C8E7A3B10',
    name: 'Kühlschrank links',
    stateId: '0_userdata.0.Haus.Küche.Temperatur',
    email: 'dev@example.org',
};

const message = [
    `Cannot read properties of undefined (reading 'width') for tag ${SECRETS.mac} "${SECRETS.name}"`,
    `via http://${SECRETS.apHost}/imgupload, state ${SECRETS.stateId}, mail ${SECRETS.email},`,
    `file /home/dev/notes.txt, ${'QUJD'.repeat(12)}`,
].join(' ');

function readBody(request: IncomingMessage): Promise<Buffer> {
    return new Promise(resolve => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => resolve(Buffer.concat(chunks)));
    });
}

function parseEnvelope(text: string): EnvelopeItem[] {
    const lines = text.split('\n').filter(line => line.length > 0);
    const items: EnvelopeItem[] = [];
    for (let i = 1; i + 1 < lines.length; i += 2) {
        const header = JSON.parse(lines[i]) as { type: string };
        let payload: unknown = lines[i + 1];
        try {
            payload = JSON.parse(lines[i + 1]);
        } catch {
            payload = lines[i + 1];
        }
        items.push({ type: header.type, payload });
    }
    return items;
}

function thrownHere(text: string): TypeError {
    return new TypeError(text);
}

function emit(kind: 'ITEM' | 'RECORD' | 'STEP', value: unknown): void {
    process.stdout.write(`\nSCENARIO-${kind} ${JSON.stringify(value)}\n`);
}

async function main(): Promise<void> {
    const items = { push: (...list: EnvelopeItem[]): void => list.forEach(item => emit('ITEM', item)) };
    const records = { push: (entry: ReportRecord): void => emit('RECORD', entry) };
    const steps = { push: (step: string): void => emit('STEP', step) };
    const server = createServer((request, response) => {
        void readBody(request).then(body => {
            if (request.url?.includes('/envelope/')) {
                const raw = request.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body;
                items.push(...parseEnvelope(raw.toString('utf8')));
            }
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end('{}');
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const dsn = `http://0123456789abcdef0123456789abcdef@127.0.0.1:${port}/1`;
    type PluginClass = new (settings: unknown) => PluginLike;
    type Loaded = PluginClass | { default: PluginClass | { default: PluginClass } };
    const loaded = loadModule(variant === 'v7' ? 'plugin-sentry-v2' : '@iobroker/plugin-sentry') as Loaded;
    const unwrap = (value: Loaded): PluginClass => ('default' in value ? unwrap(value.default) : value);
    const SentryPlugin = unwrap(loaded);
    const plugin = new SentryPlugin({
        pluginScope: 'adapter',
        parentNamespace: 'system.adapter.openepaperlink.0',
        pluginNamespace: 'system.adapter.openepaperlink.0.plugins.sentry',
        pluginLogNamespace: 'openepaperlink.0 Plugin sentry',
        log,
        iobrokerConfig: { objects: { type: 'jsonl' }, states: { type: 'jsonl' } },
        parentPackage: { name: 'iobroker.openepaperlink', version },
        controllerVersion: '7.2.5',
    });
    plugin.parentIoPackage = { common: { version, installedFrom: '/home/dev/iobroker.openepaperlink-0.1.9.tgz' } };
    let now = Date.now();
    const stored: { text?: string } = {};
    const reporter = new ErrorReporter({
        sentry: () => plugin.getSentryObject() as SentryLike | undefined,
        active: () => plugin.isActive,
        compact,
        environment: 'development',
        known: () => ({ aps: [SECRETS.apHost], macs: [SECRETS.mac], names: [SECRETS.name], ids: [SECRETS.stateId] }),
        budget: new ReportBudget(
            {
                load: () => stored.text,
                save: text => {
                    stored.text = text;
                },
            },
            () => now,
        ),
        adapterRootOf: adapterRootFinder(),
        record: entry => records.push(entry),
    });
    const finish = async (): Promise<void> => {
        await reporter.flush(3000);
        await new Promise(resolve => setTimeout(resolve, 300));
        steps.push('done');
        server.close();
        process.exit(0);
    };
    process.on('uncaughtException', () => {
        steps.push('crash-handled');
        void finish();
    });
    await plugin._registerSentry({ dsn }, '7f3c2a10-0000-4000-8000-000000000001');
    plugin.isActive = true;
    reporter.install();
    const sentry = plugin.getSentryObject() as SentryLike & { captureException(error: unknown): string };
    await new Promise<void>(resolve => get(`http://${SECRETS.apHost}:${port}/imgupload`, () => resolve()));

    steps.push('report');
    reporter.report('render', thrownHere(message));
    await reporter.flush(2000);

    now += HOUR_MS;
    steps.push('system-error');
    sentry.captureException(
        Object.assign(thrownHere(`connect EACCES ${SECRETS.apHost}:1 ${SECRETS.mac}`), {
            errno: -13,
            code: 'EACCES',
            syscall: 'connect',
            address: SECRETS.apHost,
            port: 1,
        }),
    );
    await reporter.flush(2000);

    steps.push('expected-direct');
    sentry.captureException(
        new TypeError('fetch failed', {
            cause: Object.assign(new Error(`connect ECONNREFUSED ${SECRETS.apHost}:80`), { code: 'ECONNREFUSED' }),
        }),
    );
    await reporter.flush(2000);

    steps.push('expected');
    const cause = Object.assign(new Error(`connect ECONNREFUSED ${SECRETS.apHost}:80`), { code: 'ECONNREFUSED' });
    reporter.report('send', new TypeError('fetch failed', { cause }));

    steps.push('inactive');
    plugin.isActive = false;
    reporter.report('render', thrownHere('inactive probe'));
    plugin.isActive = true;

    now += HOUR_MS;
    steps.push('reinit');
    await plugin._registerSentry({ dsn }, '7f3c2a10-0000-4000-8000-000000000001');
    plugin.isActive = true;
    reporter.report('command', thrownHere(`${message} after reinit`));
    await reporter.flush(2000);

    steps.push('same-error');
    reporter.report('render', thrownHere(message));
    await reporter.flush(2000);

    now += HOUR_MS;
    steps.push('crash');
    setTimeout(() => {
        throw thrownHere(`${message} crash`);
    }, 10);
}

void main();

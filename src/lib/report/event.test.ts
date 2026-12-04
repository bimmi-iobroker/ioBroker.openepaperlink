import { expect } from 'chai';
import {
    errorKey,
    hasAdapterFrame,
    installedFromKind,
    passesPluginFrameCheck,
    rebuildEvent,
    type RebuildOptions,
    type SentryEvent,
} from './event';
import { NO_KNOWN_VALUES } from './scrub';

const options: RebuildOptions = {
    environment: 'production',
    known: { ...NO_KNOWN_VALUES, aps: ['10.9.8.7'] },
    adapterRootOf: path => (path.startsWith('/srv/oepl/') ? '/srv/oepl' : undefined),
};

function sentry10Event(): SentryEvent {
    return {
        event_id: 'abc',
        timestamp: 1,
        platform: 'node',
        level: 'error',
        release: 'iobroker.openepaperlink@0.1.9',
        environment: 'production',
        server_name: 'office-pc',
        breadcrumbs: [{ category: 'http', data: { url: 'http://10.9.8.7/imgupload' } }],
        modules: { 'jpeg-js': '0.4.4' },
        extra: { arguments: ['secret'] },
        request: { url: 'http://10.9.8.7/' },
        exception: {
            values: [
                {
                    type: 'Error',
                    value: 'connect ECONNREFUSED 10.9.8.7:80',
                    mechanism: {
                        type: 'chained',
                        handled: true,
                        source: 'cause',
                        exception_id: 1,
                        parent_id: 0,
                        data: { x: 1 },
                    },
                    stacktrace: { frames: [{ filename: 'node:net', function: 'afterConnect', lineno: 1 }] },
                },
                {
                    type: 'TypeError',
                    value: "Cannot read properties of undefined (reading 'width') at 10.9.8.7",
                    mechanism: { type: 'generic', handled: true, exception_id: 0 },
                    stacktrace: {
                        frames: [
                            {
                                filename: '/opt/iobroker/node_modules/iobroker.js-controller/lib/x.js',
                                abs_path: '/opt/iobroker/node_modules/iobroker.js-controller/lib/x.js',
                                function: 'run',
                                lineno: 1,
                                colno: 2,
                                in_app: false,
                            },
                            {
                                filename: '/srv/oepl/src/lib/content/content-service.ts',
                                abs_path: '/srv/oepl/src/lib/content/content-service.ts',
                                module: 'content-service',
                                function: 'ContentService.render',
                                lineno: 818,
                                colno: 13,
                                in_app: false,
                                pre_context: ['secret'],
                                context_line: 'const value = 1;',
                                post_context: [],
                                vars: { mac: '0000021C8E7A3B10' },
                            },
                        ],
                    },
                },
            ],
        },
        tags: {
            version: '0.1.9',
            installedFrom: '/home/user/iobroker.openepaperlink-0.1.9.tgz',
            jsControllerVersion: '7.2.5',
            osPlatform: 'linux',
            nodejsVersion: 'v22.11.0',
            'plugin-sentry': '3.1.4',
            objectDBType: 'jsonl',
            statesDBType: 'jsonl',
            area: 'render',
            hostname: 'office-pc',
        },
        contexts: {
            os: { name: 'Debian', version: '13', kernel_version: 'Linux office-pc 6.8' },
            runtime: { name: 'node', version: 'v22.11.0' },
            trace: { trace_id: 't', span_id: 's', data: { url: 'x' } },
            device: { boot_time: 'x', cpu_description: 'x' },
            culture: { timezone: 'Europe/Berlin' },
            app: { app_memory: 1 },
            node_system_error: { address: '10.9.8.7', port: 80 },
        },
        user: { id: 'uuid-1', ip_address: '10.9.8.7', username: 'someone' },
        sdk: { name: 'sentry.javascript.node', version: '10.78.0', integrations: ['Http'] },
    };
}

describe('rebuildEvent', () => {
    it('keeps only the allow list', () => {
        const event = rebuildEvent(sentry10Event(), options)!;
        expect(Object.keys(event).sort()).to.deep.equal(
            [
                'contexts',
                'environment',
                'event_id',
                'exception',
                'level',
                'platform',
                'release',
                'sdk',
                'tags',
                'timestamp',
                'user',
            ].sort(),
        );
        expect(event.contexts).to.deep.equal({
            os: { name: 'Debian', version: '13' },
            runtime: { name: 'node', version: 'v22.11.0' },
            trace: { trace_id: 't', span_id: 's' },
        });
        expect(event.user).to.deep.equal({ id: 'uuid-1', geo: {} });
        expect(event.sdk).to.deep.equal({
            name: 'sentry.javascript.node',
            version: '10.78.0',
            settings: { infer_ip: 'never' },
        });
        expect(event.tags).to.deep.equal({
            version: '0.1.9',
            installedFrom: 'file',
            jsControllerVersion: '7.2.5',
            osPlatform: 'linux',
            nodejsVersion: 'v22.11.0',
            'plugin-sentry': '3.1.4',
            objectDBType: 'jsonl',
            statesDBType: 'jsonl',
            area: 'render',
        });
        expect(JSON.stringify(event)).to.not.match(/10\.9\.8\.7|office-pc|\/home|\/srv|\/opt|0000021C8E7A3B10|secret/);
    });

    it('rebuilds exceptions and frames, also of the cause chain', () => {
        const event = rebuildEvent(sentry10Event(), options)!;
        const [cause, main] = event.exception!.values!;
        expect(cause.value).to.equal('connect ECONNREFUSED <ap>:80');
        expect(cause.mechanism).to.deep.equal({
            type: 'chained',
            handled: true,
            source: 'cause',
            exception_id: 1,
            parent_id: 0,
        });
        expect(main.value).to.equal("Cannot read properties of undefined (reading 'width') at <ap>");
        expect(main.stacktrace!.frames).to.deep.equal([
            { filename: 'iobroker.js-controller/lib/x.js', in_app: false, function: 'run', lineno: 1, colno: 2 },
            {
                filename: 'iobroker.openepaperlink/src/lib/content/content-service.ts',
                in_app: true,
                function: 'ContentService.render',
                lineno: 818,
                colno: 13,
            },
        ]);
    });

    it('takes the full message from the original exception', () => {
        const original = new TypeError(`${'word '.repeat(80)}at 10.9.8.7`);
        const base = sentry10Event();
        base.exception!.values![1].value = `${'word '.repeat(50)}...`;
        const event = rebuildEvent(base, { ...options, original })!;
        expect(event.exception!.values![1].value).to.equal(`${'word '.repeat(80)}at <ap>`);
    });

    it('sets the environment and drops events that are not errors', () => {
        expect(rebuildEvent(sentry10Event(), { ...options, environment: 'development' })!.environment).to.equal(
            'development',
        );
        expect(rebuildEvent({ ...sentry10Event(), type: 'transaction' }, options)).to.equal(null);
    });

    it('scrubs messages and log entries', () => {
        const event = rebuildEvent(
            { message: 'tag 0000021C8E7A3B10 at 10.9.8.7', logentry: { message: 'x 10.1.1.1', params: ['secret'] } },
            options,
        )!;
        expect(event.message).to.equal('tag <hex> at <ap>');
        expect(event.logentry).to.deep.equal({ message: 'x <ip>' });
    });
});

describe('frames from message lines', () => {
    it('does not keep file or function names that come from lines of the message', () => {
        const event = rebuildEvent(
            {
                exception: {
                    values: [
                        {
                            type: 'TypeError',
                            value: 'render failed',
                            stacktrace: {
                                frames: [
                                    { filename: 'Wohnzimmer' },
                                    { filename: '10.20.30.40', function: 'Kueche Fenster' },
                                    { filename: 'Fenster', function: 'Kueche' },
                                    { filename: '/srv/oepl/build/main.js', function: 'Foo.bar [as baz]', lineno: 3 },
                                    { filename: 'node:internal/timers', function: 'listOnTimeout' },
                                ],
                            },
                        },
                    ],
                },
            },
            options,
        )!;
        expect(event.exception!.values![0].stacktrace!.frames).to.deep.equal([
            { filename: '<path>', in_app: false },
            { filename: '<path>', in_app: false },
            { filename: '<path>', in_app: false },
            {
                filename: 'iobroker.openepaperlink/build/main.js',
                in_app: true,
                function: 'Foo.bar [as baz]',
                lineno: 3,
            },
            { filename: 'node:internal/timers', in_app: false, function: 'listOnTimeout' },
        ]);
    });

    it('drops the cut last word of a value that Sentry 7 shortened', () => {
        const base = sentry10Event();
        base.exception!.values![1].value = 'error while sending to 10.20.30...';
        const event = rebuildEvent(base, options)!;
        expect(event.exception!.values![1].value).to.equal('error while sending to …');
    });
});

describe('installedFromKind', () => {
    it('gives only the kind of installation', () => {
        expect(installedFromKind('0.1.9')).to.equal('npm');
        expect(installedFromKind('iobroker.openepaperlink@0.1.9')).to.equal('npm');
        expect(installedFromKind('https://example.org/x.tgz')).to.equal('url');
        expect(installedFromKind('https://github.com/x/ioBroker.openepaperlink/tarball/main')).to.equal('github');
        expect(installedFromKind('./iobroker.openepaperlink-0.1.9.tgz')).to.equal('file');
        expect(installedFromKind(undefined)).to.equal('unknown');
    });
});

describe('frame checks', () => {
    it('finds frames of the adapter and builds a key without digits', () => {
        const event = rebuildEvent(sentry10Event(), options)!;
        expect(hasAdapterFrame(event)).to.equal(true);
        expect(errorKey(event)).to.equal(
            "render|TypeError|Cannot read properties of undefined (reading 'width') at <ap>|iobroker.openepaperlink/src/lib/content/content-service.ts:ContentService.render",
        );
    });

    it('follows the frame check of the Sentry plugin', () => {
        const event = rebuildEvent(sentry10Event(), options)!;
        expect(passesPluginFrameCheck(event)).to.equal(false);
        const own: SentryEvent = {
            exception: {
                values: [
                    {
                        type: 'TypeError',
                        stacktrace: { frames: [{ filename: 'iobroker.openepaperlink/build/main.js' }] },
                    },
                ],
            },
        };
        expect(passesPluginFrameCheck(own)).to.equal(true);
        expect(passesPluginFrameCheck({ exception: { values: [{ type: 'SyntaxError' }] } })).to.equal(false);
        expect(passesPluginFrameCheck({ exception: { values: [{ type: 'Error' }] } })).to.equal(true);
        expect(
            passesPluginFrameCheck({
                exception: {
                    values: [
                        {
                            type: 'Error',
                            stacktrace: {
                                frames: [
                                    { filename: 'iobroker.openepaperlink/build/main.js' },
                                    { filename: 'internal/x' },
                                ],
                            },
                        },
                    ],
                },
            }),
        ).to.equal(false);
        expect(passesPluginFrameCheck({ message: 'text only' })).to.equal(true);
    });
});

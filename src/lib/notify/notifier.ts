import { NOTIFY_FORMATS } from './formats';

/** Longest wait for the answer of a messaging adapter. */
export const NOTIFY_TIMEOUT_MS = 10_000;

/** Longest message text. */
export const NOTIFY_MAX_TEXT = 1000;

/** Message to an instance of a messaging adapter. */
export interface NotifyRequest {
    /** Instance, e.g. `telegram.0`. */
    instance: string;
    text: string;
    title?: string;
    recipient?: string;
}

/** Result of a message. */
export interface NotifyResult {
    ok: boolean;
    /** The messaging adapter answered; without an answer the message counts as handed over. */
    confirmed: boolean;
    error?: string;
}

/** Instance of a supported messaging adapter on this system. */
export interface NotifyInstance {
    id: string;
    adapter: string;
    alive: boolean;
}

/** What the notifier needs from the adapter. */
export interface NotifyHost {
    log: Pick<ioBroker.Logger, 'info'>;
    /** `sendTo` with the answer of the instance. */
    sendTo(instance: string, command: string, message: Record<string, unknown>): Promise<unknown>;
    /** Value of a foreign state. */
    getForeignState(id: string): Promise<ioBroker.StateValue | undefined>;
    /** Ids of all adapter instances of the system (`system.adapter.<name>.<n>`). */
    instanceIds(): Promise<string[]>;
    setTimeout: (callback: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
}

const INSTANCE = /^([a-z0-9_-]+)\.(\d+)$/;

/**
 * Adapter name of an instance when this messaging adapter is supported.
 *
 * @param instance - instance, e.g. `telegram.0`
 */
export function notifyAdapter(instance: string): string | undefined {
    const adapter = INSTANCE.exec(instance)?.[1];
    return adapter !== undefined && Object.hasOwn(NOTIFY_FORMATS, adapter) ? adapter : undefined;
}

/** Sends messages through the messaging adapters of the system and reads their different answers. */
export class Notifier {
    /**
     * @param host - adapter
     */
    public constructor(private readonly host: NotifyHost) {}

    /**
     * Sends a message. Never throws; without an answer within 10 s the message counts as handed over but not confirmed.
     *
     * @param request - instance, text, title and receiver
     */
    public async send(request: NotifyRequest): Promise<NotifyResult> {
        const refused = (error: string): NotifyResult => ({ ok: false, confirmed: false, error });
        const adapter = notifyAdapter(request.instance);
        if (!adapter) {
            return refused(`${request.instance} is no instance of a supported messaging adapter`);
        }
        const text = request.text.trim();
        if (text === '') {
            return refused('the message is empty');
        }
        if (text.length > NOTIFY_MAX_TEXT) {
            return refused(`the message is longer than ${NOTIFY_MAX_TEXT} characters`);
        }
        try {
            if ((await this.host.getForeignState(`system.adapter.${request.instance}.alive`)) !== true) {
                return refused(`${request.instance} is not running`);
            }
            const format = NOTIFY_FORMATS[adapter];
            const answer = await this.answered(
                this.host.sendTo(
                    request.instance,
                    'send',
                    format.message({
                        text,
                        title: request.title?.trim(),
                        recipient: request.recipient?.trim(),
                    }),
                ),
            );
            if (answer === undefined) {
                this.host.log.info(`${request.instance} did not confirm the message`);
                return { ok: true, confirmed: false };
            }
            const error = format.failure(answer.value);
            return error === undefined ? { ok: true, confirmed: true } : { ok: false, confirmed: true, error };
        } catch (error) {
            return refused((error as Error).message);
        }
    }

    /** Instances of the supported messaging adapters, sorted by name. */
    public async instances(): Promise<NotifyInstance[]> {
        const found: NotifyInstance[] = [];
        for (const full of await this.host.instanceIds()) {
            const id = full.replace(/^system\.adapter\./, '');
            const adapter = notifyAdapter(id);
            if (adapter) {
                const alive = (await this.host.getForeignState(`system.adapter.${id}.alive`)) === true;
                found.push({ id, adapter, alive });
            }
        }
        return found.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    }

    private answered(sent: Promise<unknown>): Promise<{ value: unknown } | undefined> {
        return new Promise((resolve, reject) => {
            const timer = this.host.setTimeout(() => resolve(undefined), NOTIFY_TIMEOUT_MS);
            sent.then(
                value => {
                    this.host.clearTimeout(timer);
                    resolve({ value });
                },
                (error: unknown) => {
                    this.host.clearTimeout(timer);
                    reject(error instanceof Error ? error : new Error(String(error)));
                },
            );
        });
    }
}

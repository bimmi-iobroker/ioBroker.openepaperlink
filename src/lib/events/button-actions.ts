import { applyStates, textStateIds } from '../../../packages/render/src/format';
import type { StateSnapshot } from '../../../packages/render/src/model';
import { NOTIFY_MAX_TEXT, type NotifyRequest, type NotifyResult } from '../notify/notifier';
import {
    valueToWrite,
    type ButtonAction,
    type ButtonMessage,
    type ButtonsConfig,
    type ButtonSet,
} from './button-config';
import type { TagPress } from './button-events';

/** What the actions need from the adapter. */
export interface ActionHost {
    log: Pick<ioBroker.Logger, 'info' | 'warn' | 'debug'>;
    /** Writes an own state with `ack`. */
    setState(id: string, value: ioBroker.StateValue): Promise<void>;
    getForeignObject(id: string): Promise<ioBroker.Object | null | undefined>;
    getForeignState(id: string): Promise<ioBroker.State | null | undefined>;
    /** Writes a foreign state as a command (`ack: false`). */
    setForeignState(id: string, value: string | number | boolean): Promise<void>;
    send(request: NotifyRequest): Promise<NotifyResult>;
    tagName(mac: string): string;
    /** Actions may run for this tag (send guard, development mode). */
    allowed(mac: string): boolean;
}

/** Runs what the user set for a button: acknowledge, write a state, send a message. */
export class ButtonActions {
    private readonly configs = new Map<string, ButtonsConfig>();
    private readonly pageButtons = new Map<string, Set<number>>();

    /**
     * @param host - adapter
     */
    public constructor(private readonly host: ActionHost) {}

    /**
     * Takes over the configuration of a tag.
     *
     * @param mac - tag MAC
     * @param config - parsed `settings.buttons`, `undefined` removes it
     */
    public configure(mac: string, config: ButtonsConfig | undefined): void {
        if (config) {
            this.configs.set(mac, config);
        } else {
            this.configs.delete(mac);
        }
    }

    /**
     * Buttons that turn the pages of a tag: their actions do not run (the LED rules stay).
     *
     * @param mac - tag MAC
     * @param buttons - button numbers with a page role
     */
    public setPageButtons(mac: string, buttons: number[]): void {
        if (buttons.length > 0) {
            this.pageButtons.set(mac, new Set(buttons));
        } else {
            this.pageButtons.delete(mac);
        }
    }

    /**
     * Configuration of a tag.
     *
     * @param mac - tag MAC
     */
    public configOf(mac: string): ButtonsConfig | undefined {
        return this.configs.get(mac);
    }

    /**
     * Runs the actions of a press: acknowledge, write the state, then start the message, which nothing waits for.
     * Each action catches its own error. Presses found too late only acknowledge.
     *
     * @param press - press
     */
    public async run(press: TagPress): Promise<void> {
        const action = press.button === undefined ? undefined : this.configs.get(press.mac)?.actions[press.button];
        if (!action) {
            return;
        }
        if (press.button !== undefined && this.pageButtons.get(press.mac)?.has(press.button)) {
            this.host.log.debug(`Tag ${press.mac}: button ${press.button} turns the page, its actions do not run`);
            return;
        }
        if (!this.host.allowed(press.mac)) {
            this.host.log.debug(`Tag ${press.mac}: actions of button ${press.button} not allowed here`);
            return;
        }
        const errors: string[] = [];
        if (action.acknowledge) {
            await this.host.setState(`tags.${press.mac}.events.acknowledged`, press.at);
        }
        if (press.late) {
            if (action.set || action.message) {
                this.host.log.warn(
                    `Tag ${press.mac}: button ${press.button} was pressed more than 5 min ago, state and message left out`,
                );
            }
        } else {
            await this.runNow(press, action, errors);
        }
        if (errors.length === 0) {
            await this.writeError(press.mac, '');
        }
    }

    /**
     * Why a `set` action cannot be stored, `undefined` when it fits the state.
     *
     * @param set - action
     */
    public async checkSet(set: ButtonSet): Promise<string | undefined> {
        const object = await this.host.getForeignObject(set.id);
        const result = valueToWrite(set, object, 0);
        return 'error' in result ? result.error : undefined;
    }

    /**
     * Sends the message of a button with its placeholders filled in.
     *
     * @param mac - tag MAC
     * @param message - message
     * @param button - button number
     * @param at - time of the press
     */
    public async sendMessage(mac: string, message: ButtonMessage, button: number, at: number): Promise<NotifyResult> {
        const title = this.host.tagName(mac);
        const text = (await this.fill(message.text, title, button, at)).slice(0, NOTIFY_MAX_TEXT);
        return this.host.send({ instance: message.instance, text, title, recipient: message.recipient });
    }

    private async runNow(press: TagPress, action: ButtonAction, errors: string[]): Promise<void> {
        const failed = async (text: string): Promise<void> => {
            errors.push(text);
            this.host.log.warn(`Tag ${press.mac}: button ${press.button}: ${text}`);
            await this.writeError(press.mac, errors.join('; '));
        };
        if (action.set) {
            try {
                await this.write(action.set);
            } catch (error) {
                await failed((error as Error).message);
            }
        }
        if (action.message) {
            void this.sendMessage(press.mac, action.message, press.button ?? 0, press.at)
                .then(result => (result.ok ? undefined : failed(`message not sent: ${result.error}`)))
                .catch((error: Error) => failed(`message not sent: ${error.message}`))
                .catch(() => undefined);
        }
    }

    private async write(set: ButtonSet): Promise<void> {
        const object = await this.host.getForeignObject(set.id);
        const current = set.mode === 'toggle' ? (await this.host.getForeignState(set.id))?.val : undefined;
        const result = valueToWrite(set, object, current);
        if ('error' in result) {
            throw new Error(result.error);
        }
        await this.host.setForeignState(set.id, result.value);
    }

    private writeError(mac: string, text: string): Promise<void> {
        return this.host.setState(`tags.${mac}.events.lastError`, text);
    }

    private async fill(text: string, name: string, button: number, at: number): Promise<string> {
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of textStateIds(text)) {
            const state = await this.host.getForeignState(id);
            states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
        }
        const time = new Date(at);
        const two = (value: number): string => String(value).padStart(2, '0');
        const values: Record<string, string> = {
            tag: name,
            button: String(button),
            time: `${two(time.getHours())}:${two(time.getMinutes())}`,
            date: `${two(time.getDate())}.${two(time.getMonth() + 1)}.${time.getFullYear()}`,
        };
        const own = text.replace(/\{\{\s*(tag|button|time|date)\s*\}\}/g, (_match, key: string) => values[key]);
        return applyStates(own, states);
    }
}

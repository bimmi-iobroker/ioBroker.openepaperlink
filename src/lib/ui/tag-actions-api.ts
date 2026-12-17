import type { ButtonMessage, ButtonsConfig } from '../events/button-config';
import { buttonsJson, parseButtons } from '../events/button-config';
import { playsOn, M3_LASTING_VERSION } from '../led/led-rule';
import type { LedRuleConfig } from '../led/led-rule-config';
import { ledRuleJson, parseLedRule } from '../led/led-rule-config';
import type { NotifyInstance, NotifyResult } from '../notify/notifier';
import { MAX_BUTTONS } from '../objects/object-defs';
import type { TagActionsView, TagButtonView, TagLedRule, UiAnswer } from './ui-types';

/** Adapter functions behind the sections "Buttons" and "LED" of the tag dialog. */
export interface TagActionsHost {
    readonly namespace: string;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    /** Checks and stores `settings.buttons`. */
    setButtons(mac: string, value: unknown): Promise<{ ok: boolean; error?: string }>;
    /** Checks and stores `settings.led`. */
    setLedRule(mac: string, value: unknown): Promise<{ ok: boolean; error?: string }>;
    buttonsOf(mac: string): ButtonsConfig | undefined;
    ledRuleOf(mac: string): LedRuleConfig | undefined;
    /** Instances of the supported messaging adapters. */
    notifyInstances(): Promise<NotifyInstance[]>;
    /** Sends the message of a button now. */
    sendButtonMessage(mac: string, message: ButtonMessage, button: number): Promise<NotifyResult>;
}

type Answer = UiAnswer & Record<string, unknown>;

/** Buttons shown before any was pressed: no tag reports how many it has. */
const SHOWN_BUTTONS = 2;

/**
 * What the dialog shows about buttons and LED of a tag.
 *
 * @param host - adapter
 * @param mac - tag MAC
 * @param tag - abilities and firmware of the tag
 * @param tag.hasLed - the tag has an LED
 * @param tag.hwType - hardware type
 * @param tag.version - firmware version of the tag
 */
export async function tagActionsView(
    host: TagActionsHost,
    mac: string,
    tag: { hasLed: boolean; hwType: number; version: number | undefined },
): Promise<TagActionsView> {
    const read = async (id: string): Promise<ioBroker.StateValue | undefined> =>
        (await host.getStateAsync(`tags.${mac}.${id}`))?.val;
    const time = async (id: string): Promise<number | null> => {
        const value = await read(id);
        return typeof value === 'number' && value > 0 ? value : null;
    };
    const view: TagActionsView = { buttons: null, led: null };
    if ((await read('info.hasButton')) === true) {
        const config = host.buttonsOf(mac) ?? { actions: {} };
        const list: TagButtonView[] = [];
        for (let button = 1; button <= MAX_BUTTONS; button++) {
            const at = await time(`events.button${button}`);
            if (button <= SHOWN_BUTTONS || at !== null || config.actions[button]) {
                list.push({ button, lastPress: at, action: config.actions[button] ?? {} });
            }
        }
        view.buttons = {
            stored: buttonsJson(config),
            list,
            maxPressSendsPerDay: config.maxPressSendsPerDay ?? null,
            acknowledged: await time('events.acknowledged'),
            lastError: String((await read('events.lastError')) ?? ''),
        };
    }
    if (tag.hasLed) {
        const minutes = await read('status.ledMinutesToday');
        view.led = {
            stored: ledRuleJson(host.ledRuleOf(mac)),
            rule: JSON.parse(ledRuleJson(host.ledRuleOf(mac))) as TagLedRule,
            active: (await read('status.ledActive')) === true,
            minutesToday: typeof minutes === 'number' ? minutes : 0,
            playsOn: playsOn(tag.hwType, tag.version),
            needsVersion:
                !playsOn(tag.hwType, tag.version) && playsOn(tag.hwType, M3_LASTING_VERSION)
                    ? M3_LASTING_VERSION
                    : null,
        };
    }
    return view;
}

/**
 * Stores the actions of the buttons and the LED rule. Both are checked before either is stored. With `buttonsBefore` or
 * `ledBefore` nothing is stored when the settings are no longer the given ones (code `conflict`).
 *
 * @param host - adapter
 * @param mac - tag MAC
 * @param message - `buttons` and `led`, each optional, and `buttonsBefore` and `ledBefore`
 */
export async function setTagActions(
    host: TagActionsHost,
    mac: string,
    message: Record<string, unknown>,
): Promise<Answer> {
    const { buttons, led } = message;
    if (buttons === undefined && led === undefined) {
        return { ok: false, code: 'invalid', error: 'buttons or led is missing' };
    }
    const checkedButtons = buttons === undefined ? undefined : parseButtons(buttons);
    if (checkedButtons && !checkedButtons.ok) {
        return { ok: false, code: 'invalid', error: checkedButtons.error };
    }
    const checkedLed = led === undefined ? undefined : parseLedRule(led);
    if (checkedLed && !checkedLed.ok) {
        return { ok: false, code: 'invalid', error: checkedLed.error };
    }
    const { buttonsBefore, ledBefore } = message;
    if (
        (buttonsBefore !== undefined && buttonsBefore !== buttonsJson(host.buttonsOf(mac) ?? { actions: {} })) ||
        (ledBefore !== undefined && ledBefore !== ledRuleJson(host.ledRuleOf(mac)))
    ) {
        return { ok: false, code: 'conflict', error: 'the settings were changed in the meantime' };
    }
    for (const store of [
        ...(buttons === undefined ? [] : [() => host.setButtons(mac, buttons)]),
        ...(led === undefined ? [] : [() => host.setLedRule(mac, led)]),
    ]) {
        const result = await store();
        if (!result.ok) {
            return { ok: false, code: 'invalid', error: result.error };
        }
    }
    return { ok: true };
}

/**
 * Sends the message of a button as a test, with its placeholders filled in.
 *
 * @param host - adapter
 * @param mac - tag MAC
 * @param message - `button` and `message` (instance, text, recipient)
 */
export async function sendTestMessage(
    host: TagActionsHost,
    mac: string,
    message: Record<string, unknown>,
): Promise<Answer> {
    const button = Number(message.button ?? 1);
    const parsed = parseButtons({ [button]: { message: message.message } });
    if (!parsed.ok) {
        return { ok: false, code: 'invalid', error: parsed.error };
    }
    const own = parsed.config.actions[button]?.message;
    if (!own) {
        return { ok: false, code: 'invalid', error: 'message is missing' };
    }
    const result = await host.sendButtonMessage(mac, own, button);
    return { ...result, code: result.ok ? undefined : 'failed' };
}

import type { Condition } from '../../../packages/render/src/model';
import type { ButtonAction } from '../../../src/lib/events/button-config';
import type { TagActionsView, TagLedRule } from '../../../src/lib/ui/ui-types';

/** Fields of one button as typed. */
export interface ButtonForm {
    button: number;
    acknowledge: boolean;
    setOn: boolean;
    setId: string;
    setMode: 'toggle' | 'value';
    setValue: string;
    messageOn: boolean;
    instance: string;
    recipient: string;
    text: string;
}

/** Messages of the section "Buttons" (keys of the translations). */
export const TAG_ACTION_MESSAGES = {
    state: 'Choose a data point',
    value: 'Enter a value',
    instance: 'Choose a messaging instance',
    text: 'Enter a text',
    condition: 'Choose a data point for every condition',
    minutes: 'Enter 10 to 1440 minutes',
    limit: 'Enter a whole number from 0 to 500',
} as const;

/** Colours offered for the LED with their labels (keys of the translations). */
export const LED_COLORS: readonly { value: string; label: string }[] = [
    { value: '#ff0000', label: 'Red' },
    { value: '#00ff00', label: 'Green' },
    { value: '#0000ff', label: 'Blue' },
    { value: '#ffff00', label: 'Yellow' },
    { value: '#00ffff', label: 'Cyan' },
    { value: '#ff00ff', label: 'Magenta' },
    { value: '#ffffff', label: 'White' },
];

/** Speeds offered for the LED: time between two flashes in ms with the label. */
export const LED_SPEEDS: readonly { value: number; label: string }[] = [
    { value: 150, label: 'Fast' },
    { value: 300, label: 'Normal' },
    { value: 800, label: 'Slow' },
];

/** Highest number of flashes. */
export const LED_MAX_COUNT = 15;

const DEFAULT_WHEN: Condition = { source: { state: '' }, op: '==', value: true };

/** Fields of the section "LED" as typed. */
export interface LedForm {
    /** One colour, or several joined with a comma. */
    color: string;
    count: number;
    speed: number;
    pause: number;
    ruleOn: boolean;
    when: Condition;
    maxMinutes: string;
    quiet: boolean;
}

/**
 * Form fields of a stored button.
 *
 * @param button - button number
 * @param action - stored actions
 * @returns the fields
 */
export function buttonToForm(button: number, action: ButtonAction): ButtonForm {
    const { set, message } = action;
    return {
        button,
        acknowledge: action.acknowledge === true,
        setOn: set !== undefined,
        setId: set?.id ?? '',
        setMode: set?.mode ?? 'toggle',
        setValue: set?.value === undefined ? '' : String(set.value),
        messageOn: message !== undefined,
        instance: message?.instance ?? '',
        recipient: message?.recipient ?? '',
        text: message?.text ?? '',
    };
}

/**
 * Message of a button as stored.
 *
 * @param form - fields
 * @returns instance, text and the receiver when given
 */
export function messageOf(form: ButtonForm): NonNullable<ButtonAction['message']> {
    const recipient = form.recipient.trim();
    return { instance: form.instance, text: form.text.trim(), ...(recipient ? { recipient } : {}) };
}

/**
 * What is missing in the fields of a button.
 *
 * @param form - fields
 * @returns message keys by field
 */
export function buttonErrors(form: ButtonForm): Partial<Record<'setId' | 'setValue' | 'instance' | 'text', string>> {
    const errors: Partial<Record<'setId' | 'setValue' | 'instance' | 'text', string>> = {};
    if (form.setOn) {
        if (form.setId.trim() === '') {
            errors.setId = TAG_ACTION_MESSAGES.state;
        }
        if (form.setMode === 'value' && form.setValue.trim() === '') {
            errors.setValue = TAG_ACTION_MESSAGES.value;
        }
    }
    if (form.messageOn) {
        if (form.instance === '') {
            errors.instance = TAG_ACTION_MESSAGES.instance;
        }
        if (form.text.trim() === '') {
            errors.text = TAG_ACTION_MESSAGES.text;
        }
    }
    return errors;
}

/**
 * Checks the own limit of images after a press.
 *
 * @param text - typed limit, empty = instance value
 * @returns message key, empty without an error
 */
export function pressLimitError(text: string): string {
    const value = text.trim();
    return value === '' || (/^\d+$/.test(value) && Number(value) <= 500) ? '' : TAG_ACTION_MESSAGES.limit;
}

/**
 * Object for `settings.buttons`.
 *
 * @param forms - fields of all shown buttons
 * @param limit - typed own limit of images after a press, empty = instance value
 * @returns actions by button number, buttons without an action left out
 */
export function formsToButtons(forms: readonly ButtonForm[], limit: string): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const form of forms) {
        const action: ButtonAction = {};
        if (form.acknowledge) {
            action.acknowledge = true;
        }
        if (form.setOn) {
            const id = form.setId.trim();
            action.set =
                form.setMode === 'toggle' ? { id, mode: 'toggle' } : { id, mode: 'value', value: form.setValue.trim() };
        }
        if (form.messageOn) {
            action.message = messageOf(form);
        }
        if (Object.keys(action).length > 0) {
            result[form.button] = action;
        }
    }
    if (limit.trim() !== '') {
        result.maxPressSendsPerDay = Number(limit);
    }
    return result;
}

/**
 * Form fields of the stored LED rule.
 *
 * @param rule - stored rule, `{}` without one
 * @returns the fields
 */
export function ledToForm(rule: TagLedRule): LedForm {
    const color = rule.color ?? LED_COLORS[0].value;
    return {
        color: (Array.isArray(color) ? color.join(',') : color).toLowerCase(),
        count: rule.count ?? 2,
        speed: rule.speed ?? 300,
        pause: rule.pause ?? 3000,
        ruleOn: rule.when !== undefined,
        when: rule.when ?? DEFAULT_WHEN,
        maxMinutes: String(rule.maxMinutesPerDay ?? 240),
        quiet: rule.quiet !== false,
    };
}

/**
 * Pattern fields of the LED, for "Flash now" and the rule.
 *
 * @param form - fields
 * @returns colour, count, speed and pause
 */
export function ledPattern(form: LedForm): {
    color: string | string[];
    count: number;
    speed: number;
    pause: number;
} {
    const colors = form.color.split(',');
    return {
        color: colors.length === 1 ? colors[0] : colors,
        count: form.count,
        speed: form.speed,
        pause: form.pause,
    };
}

/**
 * True when every comparison of a condition has a data point.
 *
 * @param condition - condition
 * @returns whether it can be evaluated
 */
export function conditionComplete(condition: Condition): boolean {
    if ('all' in condition || 'any' in condition) {
        const parts = 'all' in condition ? condition.all : condition.any;
        return parts.length > 0 && parts.every(conditionComplete);
    }
    return 'state' in condition.source && condition.source.state.trim() !== '';
}

/**
 * What is missing in the fields of the LED rule.
 *
 * @param form - fields
 * @returns message keys by field
 */
export function ledErrors(form: LedForm): { when?: string; maxMinutes?: string } {
    if (!form.ruleOn) {
        return {};
    }
    const minutes = form.maxMinutes.trim();
    return {
        ...(conditionComplete(form.when) ? {} : { when: TAG_ACTION_MESSAGES.condition }),
        ...(/^\d+$/.test(minutes) && Number(minutes) >= 10 && Number(minutes) <= 1440
            ? {}
            : { maxMinutes: TAG_ACTION_MESSAGES.minutes }),
    };
}

/**
 * Object for `settings.led`.
 *
 * @param form - fields
 * @returns the rule, `{}` when it is off
 */
export function formToLed(form: LedForm): TagLedRule {
    return form.ruleOn
        ? { when: form.when, ...ledPattern(form), maxMinutesPerDay: Number(form.maxMinutes), quiet: form.quiet }
        : {};
}

/**
 * State the dialog offers for a layout parameter of type `state` (`ParamDef.suggest`), when the tag has it.
 *
 * @param suggest - id below the tag
 * @param base - id of the tag, e.g. `openepaperlink.0.tags.<MAC>`
 * @param actions - abilities of the tag
 * @returns the full id, or empty
 */
export function suggestedState(suggest: string | undefined, base: string, actions: TagActionsView): string {
    return suggest?.startsWith('events.') && actions.buttons ? `${base}.${suggest}` : '';
}

/**
 * Whether the dialog should offer to acknowledge with button 1: the layout shows the time of the acknowledgement, but no
 * button sets it.
 *
 * @param suggests - `suggest` of the parameters of the chosen layout
 * @param actions - abilities and actions of the tag
 * @returns true when no button acknowledges
 */
export function needsAcknowledge(suggests: readonly (string | undefined)[], actions: TagActionsView): boolean {
    return (
        suggests.includes('events.acknowledged') &&
        actions.buttons !== null &&
        !actions.buttons.list.some(entry => entry.action.acknowledge)
    );
}

/**
 * Text for a failed save of the buttons or the LED rule.
 *
 * @param answer - answer of the adapter
 * @param answer.code - error code
 * @param answer.error - reason
 * @param t - translation
 */
export function saveErrorText(answer: { code?: string; error?: string }, t: (text: string) => string): string {
    return answer.code === 'conflict'
        ? t(
              'The settings were changed elsewhere in the meantime. Nothing was saved: close the dialog and open it again.',
          )
        : (answer.error ?? t('Unknown error'));
}

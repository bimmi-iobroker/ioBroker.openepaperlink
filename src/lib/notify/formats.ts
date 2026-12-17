/** Message as the rest of the adapter hands it over. */
export interface NotifyText {
    text: string;
    title?: string;
    /** Receiver in the notation of the messaging adapter, empty for its default. */
    recipient?: string;
}

/** How one messaging adapter takes a message (`sendTo` command `send`) and reports the result. */
export interface NotifyFormat {
    /** Field of the message that names the receiver, `undefined` when the adapter has none. */
    recipientField?: string;
    message(input: NotifyText): Record<string, unknown>;
    /** Reason of a failure, `undefined` when the answer means success. */
    failure(answer: unknown): string | undefined;
}

const NO_REASON = 'the messaging adapter reported a failure without a reason';

function field(answer: unknown, name: string): unknown {
    return answer !== null && typeof answer === 'object' ? (answer as Record<string, unknown>)[name] : undefined;
}

function reasonText(value: unknown): string {
    if (typeof value === 'string') {
        return value;
    }
    const text = value instanceof Error ? value.message : JSON.stringify(value);
    return text && text !== '{}' && text !== 'true' ? text : NO_REASON;
}

function errorField(answer: unknown): string | undefined {
    const error = field(answer, 'error');
    return error === undefined || error === null || error === '' || error === false ? undefined : reasonText(error);
}

function withRecipient(
    message: Record<string, unknown>,
    name: string,
    recipient: string | undefined,
): Record<string, unknown> {
    return recipient ? { ...message, [name]: recipient } : message;
}

function titled(message: Record<string, unknown>, name: string, title: string | undefined): Record<string, unknown> {
    return title ? { ...message, [name]: title } : message;
}

/** Formats of the supported messaging adapters, keyed by the adapter name. */
export const NOTIFY_FORMATS: Readonly<Record<string, NotifyFormat>> = {
    telegram: {
        recipientField: 'user',
        message: input => withRecipient({ text: input.text }, 'user', input.recipient),
        failure: answer =>
            typeof answer === 'number' && answer === 0 ? 'no receiver got the message' : errorField(answer),
    },
    pushover: {
        recipientField: 'device',
        message: input =>
            withRecipient(titled({ message: input.text }, 'title', input.title), 'device', input.recipient),
        failure: errorField,
    },
    'signal-cmb': {
        recipientField: 'phone',
        message: input => withRecipient({ text: input.text }, 'phone', input.recipient),
        failure: errorField,
    },
    'whatsapp-cmb': {
        recipientField: 'phone',
        message: input => withRecipient({ text: input.text }, 'phone', input.recipient),
        failure: answer =>
            errorField(answer) ?? (field(answer, 'sent') === 0 ? 'no receiver got the message' : undefined),
    },
    email: {
        recipientField: 'to',
        message: input => withRecipient(titled({ text: input.text }, 'subject', input.title), 'to', input.recipient),
        failure: errorField,
    },
    pushsafer: {
        recipientField: 'device',
        message: input =>
            withRecipient(titled({ message: input.text }, 'title', input.title), 'device', input.recipient),
        failure: errorField,
    },
    gotify: {
        message: input => ({ ...titled({ message: input.text }, 'title', input.title), priority: 5 }),
        failure: answer => errorField(answer) ?? (field(answer, 'sent') === true ? undefined : NO_REASON),
    },
};

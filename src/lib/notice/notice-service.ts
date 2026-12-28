import type { Layout } from '../../../packages/render/src/model';
import type { RenderAnswer } from '../content/content-service';
import type { TagPress } from '../events/button-events';
import { encodeLedPattern, parseLedPattern } from '../led/led-pattern';
import type { LedAnswer } from '../led/led-queue';
import { MAX_TIMER_MS, type Clock } from '../trigger/clock';
import { buildNoticeCard, defaultNoticeTitle, NOTICE_MAX_TEXT, NOTICE_MAX_TITLE } from './notice-card';

/** A notice not shown within this time after the send has expired: the tag returns. */
export const NOTICE_EXPIRE_MS = 10 * 60_000;
/** A failed return is tried again after this time. */
export const NOTICE_RETRY_MS = 5 * 60_000;
/** Wait after the start before a due return is sent, so that the APs have reported their tags. */
export const NOTICE_START_DELAY_MS = 60_000;
/** Longest display of a notice (also for `seconds: 0`). */
export const NOTICE_MAX_MS = 24 * 60 * 60_000;
/** A notice ends this long before the sleep time of the AP starts. */
export const NOTICE_SLEEP_MARGIN_MS = 60_000;
/** Notices per tag and day when the instance setting has no value. */
export const DEFAULT_NOTICES_PER_DAY = 10;
/** Display time of a notice without `seconds`. */
export const DEFAULT_NOTICE_SECONDS = 120;

const LED_COLORS: Record<'red' | 'yellow' | 'black', string> = {
    red: '#ff0000',
    yellow: '#ffff00',
    black: '#00ff00',
};

/** What a notice shows and how long. */
export interface NoticeRequest {
    title: string;
    text?: string;
    icon?: string;
    color: 'accent' | 'black';
    layout?: unknown;
    params?: Record<string, unknown>;
    seconds: number;
    led?: Record<string, unknown> | true;
    ignoreQuiet: boolean;
}

/** Where a notice of a tag would go now, or why it may not. */
export type NoticeTarget =
    | { ok: true; width: number; height: number; accent: 'red' | 'yellow' | 'black'; sleepsAt?: number }
    | { ok: false; error: string };

/** State of the notice of a tag, kept in the instance data folder (`tags/<MAC>.notice`). */
export interface NoticeMemory {
    id: number;
    state: 'sending' | 'showing' | 'returning' | 'returnPending';
    request: NoticeRequest;
    since: number;
    /** Size and mounting the card was built for. */
    size?: { w: number; h: number };
    shownAt?: number;
    until?: number;
    ledHex?: string;
    returnError?: string;
}

/** What the notices need from the adapter (own state ids are relative to the namespace). */
export interface NoticeHost {
    log: Pick<ioBroker.Logger, 'info' | 'warn' | 'debug'>;
    getState(id: string): Promise<ioBroker.State | null | undefined>;
    /** Writes an own state with `ack`. */
    setState(id: string, value: ioBroker.StateValue): Promise<void>;
    readMemory(mac: string): Promise<string | undefined>;
    writeMemory(mac: string, text: string): Promise<void>;
    deleteMemory(mac: string): Promise<void>;
    /** MACs with a remembered notice. */
    tagsWithNotice(): Promise<string[]>;
    /** MACs of all known tags (day change of `content.noticesToday`). */
    tagMacs(): string[];
    /** Instance setting `maxNoticesPerDay` (may be missing). */
    maxPerDay(): unknown;
    /** System language. */
    language(): string;
    /** AP, size and accent colour of the tag, or why a notice may not go there now. */
    target(mac: string): Promise<NoticeTarget>;
    /** End of the quiet time of the tag, `undefined` outside of it. */
    quietUntil(mac: string): Promise<number | undefined>;
    /** `ContentService.render` with the notice of the content. */
    render(mac: string, message: Record<string, unknown>, inner: { notice: number }): Promise<RenderAnswer>;
    /** Sends the page the tag returns to (pages: `afterNotice`, else the assignment). */
    returnTo(mac: string): Promise<RenderAnswer>;
    /** The content on the AP for the tag is a notice and no other result waits. */
    noticeOnAp(mac: string): boolean;
    flash(mac: string, hex: string): Promise<LedAnswer>;
    /** Drops a pattern that still waits for the tag, when it is this one. */
    dropLed(mac: string, hex: string): void;
}

/** Answer of `notice`. */
export type NoticeAnswer = RenderAnswer & {
    notice?: boolean;
    seconds?: number;
    replaced?: boolean;
    truncated?: boolean;
    ledError?: string;
};

function clock(time: number): string {
    const date = new Date(time);
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function dayKey(time: number): string {
    const date = new Date(time);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * Reads a notice from a message of `sendTo('notice')` or `cmd.notice`.
 *
 * @param message - message fields
 * @param language - system language for the default title
 */
export function parseNotice(
    message: Record<string, unknown>,
    language: string,
): { ok: true; request: NoticeRequest } | { ok: false; error: string } {
    const text = typeof message.text === 'string' ? message.text.trim() : undefined;
    const hasLayout = message.layout !== undefined && message.layout !== null && message.layout !== '';
    if (message.text !== undefined && typeof message.text !== 'string') {
        return { ok: false, error: 'text must be a string' };
    }
    if (hasLayout && text) {
        return { ok: false, error: 'text and layout exclude each other' };
    }
    if (!hasLayout && !text) {
        return { ok: false, error: 'text or layout needed' };
    }
    if (text && text.length > NOTICE_MAX_TEXT) {
        return { ok: false, error: `text longer than ${NOTICE_MAX_TEXT} characters` };
    }
    if (message.title !== undefined && typeof message.title !== 'string') {
        return { ok: false, error: 'title must be a string' };
    }
    const title = typeof message.title === 'string' && message.title.trim() ? message.title.trim() : undefined;
    if (title && title.length > NOTICE_MAX_TITLE) {
        return { ok: false, error: `title longer than ${NOTICE_MAX_TITLE} characters` };
    }
    if (message.icon !== undefined && (typeof message.icon !== 'string' || !/^[a-z0-9-]+$/.test(message.icon))) {
        return { ok: false, error: 'icon must be the name of an MDI symbol' };
    }
    const color = message.color ?? 'accent';
    if (color !== 'accent' && color !== 'black') {
        return { ok: false, error: 'color must be "accent" or "black"' };
    }
    const missing = message.seconds === undefined || message.seconds === null || message.seconds === '';
    const seconds = missing ? DEFAULT_NOTICE_SECONDS : Number(message.seconds);
    if (
        typeof message.seconds === 'boolean' ||
        !Number.isInteger(seconds) ||
        (seconds !== 0 && (seconds < 10 || seconds > NOTICE_MAX_MS / 1000))
    ) {
        return { ok: false, error: `seconds must be 0 or a whole number from 10 to ${NOTICE_MAX_MS / 1000}` };
    }
    if (message.params !== undefined && (typeof message.params !== 'object' || message.params === null)) {
        return { ok: false, error: 'params must be an object' };
    }
    let led: NoticeRequest['led'];
    if (message.led === true) {
        led = true;
    } else if (message.led !== undefined && message.led !== false && message.led !== null) {
        const parsed = parseLedPattern(message.led);
        if (!parsed.ok) {
            return { ok: false, error: `led: ${parsed.error}` };
        }
        led =
            typeof message.led === 'string'
                ? (JSON.parse(message.led) as Record<string, unknown>)
                : (message.led as Record<string, unknown>);
    }
    return {
        ok: true,
        request: {
            title: title ?? defaultNoticeTitle(language),
            ...(text ? { text } : {}),
            ...(typeof message.icon === 'string' ? { icon: message.icon } : {}),
            color,
            ...(hasLayout ? { layout: message.layout, params: (message.params ?? {}) as Record<string, unknown> } : {}),
            seconds,
            ...(led ? { led } : {}),
            ignoreQuiet: message.ignoreQuiet === true,
        },
    };
}

interface Running {
    memory: NoticeMemory;
    timer?: unknown;
    warned?: boolean;
    /** Another content went to the AP after the press that acknowledged the notice. */
    otherSent?: boolean;
}

/**
 * Notice of a tag (spec `oepl-blockly-schriften` 3): shown for a while on an event, then the tag returns to the page it
 * would show without the notice. While a notice is sent or shown, triggers, plan changes and returns home wait; a
 * button press acknowledges it, a command that sends ends it.
 */
export class NoticeService {
    private readonly running = new Map<string, Running>();
    private readonly counts = new Map<string, { day: string; count: number }>();
    private sequence = 0;
    private dayTimer?: unknown;
    private stopped = false;

    /**
     * @param host - adapter
     * @param clock - time source and timers
     */
    public constructor(
        private readonly host: NoticeHost,
        private readonly clock: Clock,
    ) {}

    /** Loads the notices of the last run (before the pages start). */
    public async start(): Promise<void> {
        for (const mac of await this.host.tagsWithNotice()) {
            const text = await this.host.readMemory(mac);
            let memory: NoticeMemory | undefined;
            try {
                memory = text ? (JSON.parse(text) as NoticeMemory) : undefined;
            } catch {
                memory = undefined;
            }
            if (!memory?.request || typeof memory.since !== 'number') {
                await this.host.deleteMemory(mac);
                continue;
            }
            if (memory.state === 'returning') {
                memory.state = 'returnPending';
            }
            this.sequence = Math.max(this.sequence, Number(memory.id) || 0);
            const entry: Running = { memory };
            if (this.running.has(mac)) {
                continue;
            }
            this.running.set(mac, entry);
            const now = this.clock.now();
            const due =
                memory.state === 'showing'
                    ? (memory.until ?? now)
                    : memory.state === 'sending'
                      ? memory.since + NOTICE_EXPIRE_MS
                      : now;
            this.plan(mac, entry, Math.max(due, now + NOTICE_START_DELAY_MS));
        }
        this.planDayChange();
    }

    /** Stops every timer. */
    public stop(): void {
        this.stopped = true;
        for (const entry of this.running.values()) {
            this.clock.clearTimeout(entry.timer);
        }
        this.clock.clearTimeout(this.dayTimer);
    }

    /**
     * Forgets a removed tag and its remembered notice.
     *
     * @param mac - tag MAC
     */
    public async forget(mac: string): Promise<void> {
        const entry = this.running.get(mac);
        if (entry) {
            this.clock.clearTimeout(entry.timer);
            this.running.delete(mac);
        }
        this.counts.delete(mac);
        await this.host.deleteMemory(mac);
    }

    /**
     * A notice is sent or shown: other contents wait.
     *
     * @param mac - tag MAC
     */
    public held(mac: string): boolean {
        const state = this.running.get(mac.toUpperCase())?.memory.state;
        return state === 'sending' || state === 'showing';
    }

    /**
     * State of the notice of a tag, for tests and the answer of `help`.
     *
     * @param mac - tag MAC
     */
    public memoryOf(mac: string): NoticeMemory | undefined {
        return this.running.get(mac.toUpperCase())?.memory;
    }

    /**
     * Shows a notice.
     *
     * @param macInput - tag MAC
     * @param message - fields of the notice
     */
    public async show(macInput: string, message: Record<string, unknown>): Promise<NoticeAnswer> {
        const mac = macInput.toUpperCase();
        const parsed = parseNotice(message, this.host.language());
        if (!parsed.ok) {
            return { ok: false, error: parsed.error };
        }
        const request = parsed.request;
        const limit = this.limit();
        if (limit === 0) {
            return { ok: false, error: 'notices are switched off (maxNoticesPerDay 0)' };
        }
        await this.countOf(mac);
        const reserved = this.reserve(mac, limit);
        if (!reserved) {
            return { ok: false, error: `notice limit of ${limit} reached today` };
        }
        const answer = await this.prepareAndSend(mac, request);
        if (!answer.ok) {
            reserved.count = Math.max(0, reserved.count - 1);
            return answer;
        }
        await this.host.setState(`tags.${mac}.content.noticesToday`, reserved.count);
        return answer;
    }

    private async prepareAndSend(mac: string, request: NoticeRequest): Promise<NoticeAnswer> {
        if (!request.ignoreQuiet) {
            const quiet = await this.host.quietUntil(mac);
            if (quiet !== undefined) {
                return { ok: false, error: `quiet time until ${clock(quiet)}` };
            }
        }
        const target = await this.host.target(mac);
        if (!target.ok) {
            return { ok: false, error: target.error };
        }
        if ((await this.host.getState(`tags.${mac}.status.available`))?.val === false) {
            return { ok: false, error: 'tag not reachable' };
        }
        const turned = (await this.host.getState(`tags.${mac}.content.turned`))?.val === true;
        const size = turned ? { w: target.height, h: target.width } : { w: target.width, h: target.height };
        const built = this.build(request, size);
        if (!built.ok) {
            return { ok: false, error: built.error };
        }
        const ledHex = request.led ? this.ledHex(request.led, target.accent) : undefined;
        if (ledHex && !ledHex.ok) {
            return { ok: false, error: `led: ${ledHex.error}` };
        }
        const previous = this.running.get(mac);
        if (previous) {
            this.clock.clearTimeout(previous.timer);
            if (previous.memory.ledHex) {
                this.host.dropLed(mac, previous.memory.ledHex);
            }
        }
        const memory: NoticeMemory = {
            id: ++this.sequence,
            state: 'sending',
            request,
            since: this.clock.now(),
            size,
        };
        const entry: Running = { memory };
        this.running.set(mac, entry);
        const answer = await this.host.render(mac, built.message, { notice: memory.id });
        if (!answer.ok) {
            if (this.running.get(mac) === entry) {
                if (previous) {
                    this.running.set(mac, previous);
                    this.plan(mac, previous, this.dueOf(previous.memory));
                } else {
                    this.running.delete(mac);
                }
            }
            return answer;
        }
        const result: NoticeAnswer = {
            ...answer,
            notice: true,
            seconds: request.seconds,
            replaced:
                previous !== undefined && (previous.memory.state === 'sending' || previous.memory.state === 'showing'),
            ...(built.truncated ? { truncated: true } : {}),
        };
        if (this.running.get(mac) !== entry || entry.memory.state !== 'sending') {
            this.host.log.info(`Tag ${mac}: notice "${request.title}" sent and already ended`);
            return result;
        }
        if (ledHex?.ok) {
            const led = await this.host.flash(mac, ledHex.hex);
            if (led.ok) {
                memory.ledHex = ledHex.hex;
            } else {
                result.ledError = led.error;
            }
        }
        if (this.running.get(mac) !== entry || entry.memory.state !== 'sending') {
            if (memory.ledHex) {
                this.host.dropLed(mac, memory.ledHex);
            }
            return result;
        }
        this.plan(mac, entry, memory.since + NOTICE_EXPIRE_MS);
        await this.save(mac, entry);
        this.host.log.info(`Tag ${mac}: notice "${request.title}" sent for ${request.seconds} s`);
        return result;
    }

    /**
     * Ends the notice of a tag and sends the page it returns to.
     *
     * @param macInput - tag MAC
     * @param why - reason for the log
     */
    public async end(macInput: string, why = 'ended'): Promise<RenderAnswer & { ended: boolean }> {
        const mac = macInput.toUpperCase();
        const entry = this.running.get(mac);
        if (!entry) {
            return { ok: true, ended: false };
        }
        if (entry.memory.state === 'returning') {
            return { ok: true, ended: true };
        }
        this.clock.clearTimeout(entry.timer);
        entry.timer = undefined;
        if (entry.memory.ledHex) {
            this.host.dropLed(mac, entry.memory.ledHex);
        }
        entry.memory.state = 'returning';
        this.host.log.debug(`Tag ${mac}: notice ${why}, returning`);
        return { ...(await this.sendReturn(mac, entry)), ended: true };
    }

    /**
     * A command sends another content: the notice ends without a return of its own.
     *
     * @param macInput - tag MAC
     */
    public async interrupted(macInput: string): Promise<void> {
        const mac = macInput.toUpperCase();
        const entry = this.running.get(mac);
        if (!entry) {
            return;
        }
        this.host.log.debug(`Tag ${mac}: notice ended by a command`);
        await this.finish(mac, entry);
    }

    /**
     * A content went to the AP (`sent`) or the tag fetched it (`shown`).
     *
     * @param macInput - tag MAC
     * @param event - what happened
     * @param noticeId - notice of the content, `undefined` for other contents
     */
    public async contentEvent(macInput: string, event: 'sent' | 'shown', noticeId: number | undefined): Promise<void> {
        const mac = macInput.toUpperCase();
        const entry = this.running.get(mac);
        if (!entry) {
            return;
        }
        const memory = entry.memory;
        if (noticeId === undefined) {
            if (event === 'sent' && memory.state === 'returning') {
                entry.otherSent = true;
            }
            if (memory.state === 'returnPending') {
                await this.finish(mac, entry);
            }
            return;
        }
        if (event !== 'shown' || noticeId !== memory.id || memory.state !== 'sending') {
            return;
        }
        const now = this.clock.now();
        let until = now + (memory.request.seconds === 0 ? NOTICE_MAX_MS : memory.request.seconds * 1000);
        const target = await this.host.target(mac);
        if (this.running.get(mac) !== entry || memory.state !== 'sending') {
            return;
        }
        if (target.ok && target.sleepsAt !== undefined && until > target.sleepsAt - NOTICE_SLEEP_MARGIN_MS) {
            until = Math.max(now, target.sleepsAt - NOTICE_SLEEP_MARGIN_MS);
        }
        memory.state = 'showing';
        memory.shownAt = now;
        memory.until = until;
        this.plan(mac, entry, until);
        await this.save(mac, entry);
    }

    /**
     * Content of the notice once more, after the tag lost its image or the rotation changed.
     *
     * @param macInput - tag MAC
     */
    public async resend(macInput: string): Promise<RenderAnswer> {
        const mac = macInput.toUpperCase();
        const entry = this.running.get(mac);
        if (!entry || !this.held(mac)) {
            return { ok: true, skipped: 'notice' };
        }
        const size = entry.memory.size;
        const built = size ? this.build(entry.memory.request, size) : { ok: false as const, error: 'size unknown' };
        if (!built.ok) {
            return { ok: false, error: built.error };
        }
        return this.host.render(mac, { ...built.message, resend: true }, { notice: entry.memory.id });
    }

    /**
     * A press before the pages and the image after the press: a button press acknowledges the notice, the image after
     * the press is then the return.
     *
     * @param press - press
     */
    public onPressBefore(press: TagPress): void {
        const entry = this.running.get(press.mac);
        if (press.kind !== 'button' || press.late || !entry || !this.held(press.mac) || press.at < entry.memory.since) {
            return;
        }
        this.clock.clearTimeout(entry.timer);
        entry.otherSent = false;
        entry.timer = undefined;
        if (entry.memory.ledHex) {
            this.host.dropLed(press.mac, entry.memory.ledHex);
        }
        entry.memory.state = 'returning';
        this.host.log.debug(`Tag ${press.mac}: notice acknowledged by a button`);
    }

    /**
     * After the image of the press: when no other content went out, the notice service sends the return itself.
     *
     * @param press - press
     */
    public async onPressAfter(press: TagPress): Promise<void> {
        const entry = this.running.get(press.mac);
        if (press.kind !== 'button' || press.late || entry?.memory.state !== 'returning' || entry.timer !== undefined) {
            return;
        }
        if (!entry.otherSent && this.host.noticeOnAp(press.mac)) {
            await this.sendReturn(press.mac, entry);
        } else {
            await this.finish(press.mac, entry);
        }
    }

    /**
     * An AP came online or ended its sleep time: failed returns are tried again.
     */
    public async retryPending(): Promise<void> {
        for (const [mac, entry] of [...this.running]) {
            if (entry.memory.state === 'returnPending') {
                await this.sendReturn(mac, entry);
            }
        }
    }

    private build(
        request: NoticeRequest,
        size: { w: number; h: number },
    ): { ok: true; message: Record<string, unknown>; truncated?: boolean } | { ok: false; error: string } {
        if (request.layout !== undefined) {
            return {
                ok: true,
                message: { layout: request.layout, params: request.params ?? {}, force: true, forceImage: true },
            };
        }
        let card: ReturnType<typeof buildNoticeCard>;
        try {
            card = buildNoticeCard({
                size,
                title: request.title,
                text: request.text ?? '',
                icon: request.icon,
                color: request.color,
            });
        } catch {
            return { ok: false, error: `unknown symbol ${request.icon}` };
        }
        if (!card) {
            return { ok: false, error: `tag of ${size.w}x${size.h} too small for a notice` };
        }
        const layout: Layout = card.layout;
        return { ok: true, message: { layout, params: {}, force: true, forceImage: true }, truncated: card.truncated };
    }

    private ledHex(
        led: NonNullable<NoticeRequest['led']>,
        accent: 'red' | 'yellow' | 'black',
    ): { ok: true; hex: string } | { ok: false; error: string } {
        const value = led === true ? { color: LED_COLORS[accent], count: 3, speed: 300, pause: 1000, repeats: 3 } : led;
        const parsed = parseLedPattern(value);
        return parsed.ok ? { ok: true, hex: encodeLedPattern(parsed.pattern) } : parsed;
    }

    private async sendReturn(mac: string, entry: Running): Promise<RenderAnswer> {
        entry.memory.state = 'returning';
        let answer: RenderAnswer;
        try {
            answer = await this.host.returnTo(mac);
        } catch (error) {
            answer = { ok: false, error: (error as Error).message };
        }
        if (this.running.get(mac) !== entry || entry.memory.state !== 'returning') {
            return answer;
        }
        if (answer.ok && (!answer.skipped || answer.queued || answer.skipped === 'unchanged')) {
            await this.finish(mac, entry);
            return answer;
        }
        const error = answer.error ?? answer.skipped ?? 'not sent';
        if (!entry.warned) {
            entry.warned = true;
            this.host.log.warn(`Tag ${mac}: return after the notice not sent (${error}), trying again`);
        }
        entry.memory.state = 'returnPending';
        entry.memory.returnError = error;
        const now = this.clock.now();
        const retry = answer.until !== undefined && answer.until > now ? answer.until : now + NOTICE_RETRY_MS;
        this.plan(mac, entry, retry);
        await this.save(mac, entry);
        return answer;
    }

    private async finish(mac: string, entry: Running): Promise<void> {
        this.clock.clearTimeout(entry.timer);
        if (entry.memory.ledHex && entry.memory.state !== 'returning') {
            this.host.dropLed(mac, entry.memory.ledHex);
        }
        if (this.running.get(mac) === entry) {
            this.running.delete(mac);
        }
        await this.host.deleteMemory(mac);
        await this.host.setState(`tags.${mac}.content.notice`, '');
    }

    private dueOf(memory: NoticeMemory): number {
        if (memory.state === 'showing') {
            return memory.until ?? this.clock.now();
        }
        if (memory.state === 'sending') {
            return memory.since + NOTICE_EXPIRE_MS;
        }
        return this.clock.now() + NOTICE_RETRY_MS;
    }

    private plan(mac: string, entry: Running, at: number): void {
        this.clock.clearTimeout(entry.timer);
        if (this.stopped) {
            return;
        }
        entry.timer = this.clock.setTimeout(
            () => {
                entry.timer = undefined;
                void this.due(mac, entry);
            },
            Math.min(Math.max(0, at - this.clock.now()), MAX_TIMER_MS),
        );
    }

    private async due(mac: string, entry: Running): Promise<void> {
        if (this.stopped || this.running.get(mac) !== entry) {
            return;
        }
        if (entry.memory.state === 'returnPending') {
            await this.sendReturn(mac, entry);
            return;
        }
        if (entry.memory.state === 'returning') {
            return;
        }
        await this.end(mac, entry.memory.state === 'sending' ? 'expired (not fetched in time)' : 'over');
    }

    private async save(mac: string, entry: Running): Promise<void> {
        const memory = entry.memory;
        await this.host.writeMemory(mac, JSON.stringify(memory));
        const shown = {
            state: memory.state,
            since: memory.since,
            ...(memory.until !== undefined ? { until: memory.until } : {}),
            title: memory.request.title,
            ...(memory.request.text !== undefined ? { text: memory.request.text } : {}),
            ...(memory.request.layout !== undefined
                ? { layout: typeof memory.request.layout === 'string' ? memory.request.layout : 'object' }
                : {}),
            ...(memory.returnError !== undefined ? { returnError: memory.returnError } : {}),
        };
        await this.host.setState(`tags.${mac}.content.notice`, JSON.stringify(shown));
    }

    private limit(): number {
        const value = this.host.maxPerDay();
        const number = value === undefined || value === null || value === '' ? NaN : Number(value);
        return Number.isFinite(number) && number >= 0 ? Math.min(100, Math.floor(number)) : DEFAULT_NOTICES_PER_DAY;
    }

    private async countOf(mac: string): Promise<number> {
        const today = dayKey(this.clock.now());
        let entry = this.counts.get(mac);
        if (!entry) {
            const state = await this.host.getState(`tags.${mac}.content.noticesToday`);
            const value = Number(state?.val);
            const loaded = this.counts.get(mac);
            if (loaded) {
                return this.countOf(mac);
            }
            entry = {
                day: state && typeof state.ts === 'number' ? dayKey(state.ts) : today,
                count: Number.isFinite(value) && value > 0 ? value : 0,
            };
            this.counts.set(mac, entry);
        }
        if (entry.day !== today) {
            entry.day = today;
            entry.count = 0;
        }
        return entry.count;
    }

    private reserve(mac: string, limit: number): { day: string; count: number } | undefined {
        const today = dayKey(this.clock.now());
        const entry = this.counts.get(mac) ?? { day: today, count: 0 };
        if (entry.day !== today) {
            entry.day = today;
            entry.count = 0;
        }
        if (entry.count >= limit) {
            return undefined;
        }
        entry.count++;
        this.counts.set(mac, entry);
        return entry;
    }

    private planDayChange(): void {
        if (this.stopped) {
            return;
        }
        const now = new Date(this.clock.now());
        const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5).getTime();
        this.dayTimer = this.clock.setTimeout(
            () => {
                void this.dayChange();
            },
            Math.min(midnight - this.clock.now(), MAX_TIMER_MS),
        );
    }

    private async dayChange(): Promise<void> {
        const today = dayKey(this.clock.now());
        for (const mac of new Set([...this.counts.keys(), ...this.host.tagMacs()])) {
            const entry = this.counts.get(mac);
            if (entry && entry.day === today) {
                continue;
            }
            if (entry) {
                entry.day = today;
                entry.count = 0;
            }
            const state = await this.host.getState(`tags.${mac}.content.noticesToday`);
            if (Number(state?.val) > 0) {
                await this.host.setState(`tags.${mac}.content.noticesToday`, 0);
            }
        }
        this.planDayChange();
    }
}

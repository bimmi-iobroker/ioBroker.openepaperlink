import type { ApClient } from '../ap/ap-client';
import type { RequestAttempt } from '../ap/http-queue';
import { CONTENT_MODE_EXTERNAL_IMAGE, CONTENT_MODE_JSON_TEMPLATE, type TagRecord, type TagType } from '../ap/types';
import type { Rgb } from '../layout/colors';
import { collectStateIds, compileLayout, type CompileResult } from '../layout/compiler';
import type { Layout, StateSnapshot } from '../layout/model';
import { readFontMetrics, type FontMetrics } from '../layout/ttf';
import type { MergedTag, TagRegistry } from '../tags/tag-registry';

export interface ContentHost {
    namespace: string;
    log: ioBroker.Logger;
    config: ioBroker.AdapterConfig;
    clients: Map<string, ApClient>;
    registry: TagRegistry;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    getForeignStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    tagType(hwType: number, preferredAp?: string): Promise<TagType | undefined>;
    writeTarget(merged: MergedTag): string | undefined;
}

interface TagContent {
    lastJson?: string;
    lastTarget?: string;
    state?: 'waiting' | 'sent' | 'shown' | 'error';
    expectedAt?: number;
    queued?: { json: string; result: CompileResult; since: number };
    counterLoaded?: boolean;
    completedWhileSending?: boolean;
    sendsToday: number;
    day: string;
}

export interface RenderAnswer {
    ok: boolean;
    error?: string;
    skipped?: string;
    queued?: boolean;
    ap?: string;
    bytes?: number;
    elements?: number;
    renderEstimate?: number;
    level?: string;
    reasons?: string[];
    reports?: CompileResult['reports'];
    contentMode?: number;
    expectedAt?: number;
}

const SHOWN_GRACE_MS = 2 * 60_000;
const QUEUED_TIMEOUT_MS = 30 * 60_000;

/**
 * Renders layouts to firmware JSON and sends them to the drawing AP, with result comparison, send lock while
 * a transfer is pending, daily limit and state tracking up to "xfer complete".
 */
export class ContentService {
    private readonly tags = new Map<string, TagContent>();
    private readonly sending = new Set<string>();
    private readonly fonts = new Map<string, Promise<FontMetrics | undefined>>();
    private uploadMac: string | undefined;

    /**
     * @param host - adapter
     */
    public constructor(private readonly host: ContentHost) {}

    /** Nothing to load yet; kept for symmetry with stop(). */
    public async init(): Promise<void> {
        await Promise.resolve();
    }

    /** Clears memory. */
    public stop(): void {
        this.tags.clear();
    }

    /**
     * Logs every upload attempt, failed ones included (each one counts as a send).
     *
     * @param apKey - AP
     * @param attempt - attempt of the HTTP queue
     */
    public onAttempt(apKey: string, attempt: RequestAttempt): void {
        if (attempt.upload) {
            this.host.log.info(
                `Upload attempt ${attempt.attempt} ${attempt.path} to AP ${apKey} for ${this.uploadMac ?? '?'}: ${attempt.outcome}${attempt.detail ? ` (${attempt.detail})` : ''}`,
            );
        }
    }

    /**
     * True while the adapter itself uploads to the tag (the conflict rule waits).
     *
     * @param mac - tag MAC
     */
    public isSending(mac: string): boolean {
        return this.sending.has(mac);
    }

    /**
     * Hook for tag updates (automatic triggers follow in stage 5).
     *
     * @param merged - merged tag
     * @param _apKey - AP that reported
     * @param _record - record
     */
    public onTagUpdate(merged: MergedTag, _apKey: string, _record: TagRecord): Promise<void> {
        void merged;
        return Promise.resolve();
    }

    /**
     * Marks the content as shown and sends a queued newer result.
     *
     * @param mac - tag MAC
     * @param _apKey - AP that reported the transfer
     */
    public async onTransferComplete(mac: string, _apKey: string): Promise<void> {
        const content = this.content(mac);
        if (this.sending.has(mac)) {
            content.completedWhileSending = true;
            return;
        }
        if (content.state === 'sent' || content.state === 'waiting') {
            content.state = 'shown';
            await this.host.setState(`tags.${mac}.content.state`, 'shown', true);
            await this.host.setState(`tags.${mac}.content.lastShown`, Date.now(), true);
        }
        const queued = content.queued;
        if (queued) {
            content.queued = undefined;
            if (queued.json !== content.lastJson) {
                const merged = this.host.registry.get(mac);
                if (merged) {
                    await this.send(merged, queued.result, true);
                }
            }
        }
    }

    /**
     * Marks a failed transfer.
     *
     * @param mac - tag MAC
     */
    public async onTransferTimeout(mac: string): Promise<void> {
        const content = this.content(mac);
        if (content.state === 'sent') {
            content.state = 'error';
            await this.host.setState(`tags.${mac}.content.state`, 'error', true);
            await this.host.setState(`tags.${mac}.content.lastError`, 'transfer timeout reported by the AP', true);
        }
    }

    /** Called every minute: overdue transfers become errors, daily counters reset. */
    public async tick(): Promise<void> {
        const now = Date.now();
        const today = dayKey(new Date(now));
        for (const [mac, content] of this.tags) {
            if (content.day !== today) {
                content.day = today;
                content.sendsToday = 0;
                await this.host.setState(`tags.${mac}.content.sendsToday`, 0, true);
            }
            if (content.queued) {
                const merged = this.host.registry.get(mac);
                const pending = merged ? Math.max(...[...merged.entries.values()].map(r => r.pending ?? 0)) : 0;
                if (merged && pending === 0) {
                    const queued = content.queued;
                    content.queued = undefined;
                    if (queued.json !== content.lastJson) {
                        await this.send(merged, queued.result, true);
                    }
                } else if (now - content.queued.since > QUEUED_TIMEOUT_MS) {
                    content.queued = undefined;
                    content.state = 'error';
                    await this.host.setState(`tags.${mac}.content.state`, 'error', true);
                    await this.host.setState(
                        `tags.${mac}.content.lastError`,
                        'a transfer stayed pending too long, the newer result was dropped',
                        true,
                    );
                }
            }
            if (content.state === 'sent' && content.expectedAt && now > content.expectedAt + SHOWN_GRACE_MS) {
                content.state = 'error';
                await this.host.setState(`tags.${mac}.content.state`, 'error', true);
                await this.host.setState(
                    `tags.${mac}.content.lastError`,
                    'not shown in time (tag offline or transfer failed)',
                    true,
                );
            }
        }
    }

    /**
     * Last JSON sent to the tag (for moving it to another AP).
     *
     * @param mac - tag MAC
     */
    public lastSentJson(mac: string): Promise<string | undefined> {
        return Promise.resolve(this.tags.get(mac)?.lastJson);
    }

    /**
     * Uploads JSON to a given AP (used when the drawing AP is changed).
     *
     * @param mac - tag MAC
     * @param apKey - AP key
     * @param json - firmware JSON
     */
    public async uploadTo(mac: string, apKey: string, json: string): Promise<void> {
        const client = this.host.clients.get(apKey);
        if (!client) {
            throw new Error(`unknown AP ${apKey}`);
        }
        const content = await this.loadedContent(mac);
        this.sending.add(mac);
        this.uploadMac = mac;
        try {
            content.sendsToday++;
            await client.jsonUpload(mac, json);
            content.lastJson = json;
            content.lastTarget = apKey;
        } finally {
            this.uploadMac = undefined;
            this.sending.delete(mac);
            await this.host.setState(`tags.${mac}.content.sendsToday`, content.sendsToday, true);
        }
    }

    /**
     * Renders and sends the layout assigned in `content.layout` / `content.params`.
     *
     * @param mac - tag MAC
     */
    public async sendAssigned(mac: string): Promise<{ ok: boolean; error?: string }> {
        const layoutState = await this.host.getStateAsync(`tags.${mac}.content.layout`);
        const paramsState = await this.host.getStateAsync(`tags.${mac}.content.params`);
        if (!layoutState?.val) {
            return { ok: false, error: 'no layout assigned (content.layout)' };
        }
        let params: Record<string, unknown> = {};
        if (typeof paramsState?.val === 'string' && paramsState.val.trim()) {
            try {
                params = JSON.parse(paramsState.val) as Record<string, unknown>;
            } catch {
                return { ok: false, error: 'content.params is not valid JSON' };
            }
        }
        return this.render(mac, { layout: layoutState.val, params });
    }

    /**
     * `sendTo('render')`: compiles the layout and sends it to the drawing AP.
     *
     * @param macInput - tag MAC
     * @param message - `{layout, params?, force?}`; layout is a layout object, JSON text or the id of a layout file
     */
    public async render(macInput: string, message: Record<string, unknown>): Promise<RenderAnswer> {
        const mac = macInput.toUpperCase();
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, error: `unknown tag ${mac}` };
        }
        let layout: Layout;
        try {
            layout = await this.loadLayout(message.layout);
        } catch (error) {
            return this.fail(mac, `layout not usable: ${(error as Error).message}`);
        }
        const result = await this.compile(merged, layout, (message.params ?? {}) as Record<string, unknown>);
        if (!result.ok) {
            await this.writeResultStates(mac, result);
            const red = result.reports.filter(r => r.level === 'red').flatMap(r => r.reasons);
            const failed = await this.fail(
                mac,
                `layout needs the image way (from stage 3): ${result.reasons.concat(red).join('; ')}`,
            );
            return { ...failed, level: result.level, reasons: result.reasons, reports: result.reports };
        }
        const content = await this.loadedContent(mac);
        if (!message.force && content.lastJson === result.json) {
            return { ok: true, skipped: 'unchanged', bytes: result.bytes, elements: result.elements };
        }
        const pending = Math.max(...[...merged.entries.values()].map(r => r.pending ?? 0));
        if (pending > 0) {
            content.queued = { json: result.json, result, since: Date.now() };
            await this.host.setState(`tags.${mac}.content.state`, 'waiting', true);
            this.host.log.info(`Tag ${mac}: transfer pending, newest result is kept and sent after "xfer complete"`);
            return { ok: true, queued: true, bytes: result.bytes, elements: result.elements };
        }
        return this.send(merged, result, true);
    }

    private async send(merged: MergedTag, result: CompileResult, byCommand: boolean): Promise<RenderAnswer> {
        const mac = merged.mac;
        const target = this.host.writeTarget(merged);
        const client = target ? this.host.clients.get(target) : undefined;
        if (!target || !client) {
            return this.fail(mac, 'no AP available for this tag');
        }
        const blocked = this.sleepTimeBlock(client);
        if (blocked) {
            return this.fail(mac, blocked);
        }
        const content = this.content(mac);
        const limit = Math.max(1, Number(this.host.config.maxSendsPerDay) || 48);
        if (content.sendsToday >= limit) {
            if (!byCommand) {
                return this.fail(mac, `daily limit of ${limit} sends reached`);
            }
            this.host.log.warn(`Tag ${mac}: daily limit of ${limit} sends reached, sending anyway (command)`);
        }
        this.sending.add(mac);
        this.uploadMac = mac;
        content.completedWhileSending = false;
        let record: TagRecord | undefined;
        try {
            await client.jsonUpload(mac, result.json);
            record = await client.getTag(mac).catch(() => undefined);
        } catch (error) {
            content.sendsToday++;
            await this.host.setState(`tags.${mac}.content.sendsToday`, content.sendsToday, true);
            return this.fail(mac, `upload to AP ${target} failed: ${(error as Error).message}`);
        } finally {
            this.uploadMac = undefined;
            this.sending.delete(mac);
        }
        if (record) {
            this.host.registry.update(target, record);
        }
        content.sendsToday++;
        content.lastJson = record ? result.json : undefined;
        content.lastTarget = target;
        const shown = this.takeCompleted(content);
        content.state = shown ? 'shown' : 'sent';
        content.expectedAt =
            record && record.nextcheckin > 0 && record.nextcheckin < 3216153600 ? record.nextcheckin * 1000 : undefined;
        const drawingMode = this.host.registry.get(mac)?.settings.contentMode;
        const changedMeanwhile =
            drawingMode !== undefined &&
            drawingMode !== CONTENT_MODE_JSON_TEMPLATE &&
            drawingMode !== CONTENT_MODE_EXTERNAL_IMAGE;
        await this.writeResultStates(mac, result);
        await this.host.setState(`tags.${mac}.content.source`, changedMeanwhile ? 'ap' : 'layout', true);
        if (changedMeanwhile) {
            this.host.log.warn(
                `Tag ${mac}: content mode changed to ${drawingMode} on the AP during the upload, switching content source to "ap"`,
            );
        }
        await this.host.setState(`tags.${mac}.content.state`, content.state, true);
        await this.host.setState(`tags.${mac}.content.lastSent`, Date.now(), true);
        if (shown) {
            await this.host.setState(`tags.${mac}.content.lastShown`, Date.now(), true);
        }
        await this.host.setState(`tags.${mac}.content.sendsToday`, content.sendsToday, true);
        await this.host.setState(`tags.${mac}.content.expectedAt`, content.expectedAt ?? null, true);
        await this.host.setState(
            `tags.${mac}.content.lastError`,
            record ? '' : `sent, but AP ${target} could not be read back`,
            true,
        );
        if (record && record.contentMode !== CONTENT_MODE_JSON_TEMPLATE) {
            this.host.log.warn(`Tag ${mac}: AP ${target} reports content mode ${record.contentMode} after the upload`);
        }
        this.host.log.info(
            `Tag ${mac}: layout sent to AP ${target} (${result.bytes} bytes, ${result.elements} elements, content mode ${record?.contentMode ?? '?'})`,
        );
        return {
            ok: true,
            ap: target,
            bytes: result.bytes,
            elements: result.elements,
            renderEstimate: result.renderEstimate,
            level: result.level,
            reports: result.reports,
            contentMode: record?.contentMode,
            expectedAt: content.expectedAt,
        };
    }

    private takeCompleted(content: TagContent): boolean {
        const completed = content.completedWhileSending === true;
        content.completedWhileSending = false;
        return completed;
    }

    private sleepTimeBlock(client: ApClient): string | undefined {
        const config = client.lastApConfig;
        const from = Number(config?.sleeptime1 ?? 0);
        const to = Number(config?.sleeptime2 ?? 0);
        if (from === to) {
            return undefined;
        }
        const hour = new Date().getHours();
        const inside = from < to ? hour >= from && hour < to : hour >= from || hour < to;
        return inside ? `AP ${client.key} does not render between ${from}:00 and ${to}:00 (sleeptime)` : undefined;
    }

    private async compile(merged: MergedTag, layout: Layout, params: Record<string, unknown>): Promise<CompileResult> {
        const target = this.host.writeTarget(merged);
        const type = await this.host.tagType(merged.measurement.hwType, target);
        const width = type?.width ?? 0;
        const height = type?.height ?? 0;
        const palette = (type?.colortable ?? { white: [255, 255, 255], black: [0, 0, 0] }) as Record<string, Rgb>;
        const fonts: Record<string, FontMetrics | 'vlw'> = {};
        const names = new Set(
            layout.elements.filter(e => e.type === 'text' || e.type === 'value').map(e => (e as { font: string }).font),
        );
        for (const name of names) {
            const available = await this.fontOnAllAps(merged, name);
            if (!available) {
                continue;
            }
            if (name.toLowerCase().endsWith('.ttf')) {
                const metrics = target ? await this.fontMetrics(target, name) : undefined;
                if (metrics) {
                    fonts[name] = metrics;
                }
            } else {
                fonts[name] = 'vlw';
            }
        }
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of collectStateIds(layout)) {
            const state = await this.host.getForeignStateAsync(id);
            states[id] = state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined;
        }
        const limits = {
            maxBytes: 16 * 1024,
            maxElements: 600,
            maxRenderSeconds: 15,
        };
        return compileLayout(layout, { width, height, palette, fonts, params, states, limits });
    }

    private async fontOnAllAps(merged: MergedTag, name: string): Promise<boolean> {
        const file = name.includes('.') ? name : `${name}.vlw`;
        for (const apKey of merged.entries.keys()) {
            const state = await this.host.getStateAsync(`aps.${apKey}.info.fonts`);
            if (typeof state?.val !== 'string') {
                return false;
            }
            const list = JSON.parse(state.val) as { name: string }[];
            if (!list.some(entry => entry.name === file)) {
                return false;
            }
        }
        return true;
    }

    private fontMetrics(apKey: string, name: string): Promise<FontMetrics | undefined> {
        const key = `${apKey}|${name}`;
        let cached = this.fonts.get(key);
        if (!cached) {
            const client = this.host.clients.get(apKey);
            cached = (async () => {
                if (!client) {
                    return undefined;
                }
                try {
                    return readFontMetrics(await client.getFile(`/fonts/${name}`));
                } catch (error) {
                    this.host.log.warn(`Font ${name} from AP ${apKey} not readable: ${(error as Error).message}`);
                    this.fonts.delete(key);
                    return undefined;
                }
            })();
            this.fonts.set(key, cached);
        }
        return cached;
    }

    private async loadLayout(input: unknown): Promise<Layout> {
        let layout: unknown = input;
        if (typeof input === 'string') {
            const text = input.trim();
            if (text.startsWith('{')) {
                layout = JSON.parse(text);
            } else {
                const file = await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${text}.json`);
                layout = JSON.parse(file.file.toString());
            }
        }
        if (!layout || typeof layout !== 'object' || !Array.isArray((layout as Layout).elements)) {
            throw new Error('layout must be an object with "elements"');
        }
        return layout as Layout;
    }

    private async writeResultStates(mac: string, result: CompileResult): Promise<void> {
        await this.host.setState(`tags.${mac}.content.path`, result.path, true);
        await this.host.setState(`tags.${mac}.content.bytes`, result.bytes, true);
        await this.host.setState(`tags.${mac}.content.elements`, result.elements, true);
        await this.host.setState(`tags.${mac}.content.renderEstimate`, result.renderEstimate, true);
    }

    private async fail(mac: string, error: string): Promise<RenderAnswer> {
        const content = this.content(mac);
        content.state = 'error';
        await this.host.setState(`tags.${mac}.content.state`, 'error', true);
        await this.host.setState(`tags.${mac}.content.lastError`, error, true);
        this.host.log.warn(`Tag ${mac}: ${error}`);
        return { ok: false, error };
    }

    private async loadedContent(mac: string): Promise<TagContent> {
        const content = this.content(mac);
        if (!content.counterLoaded) {
            content.counterLoaded = true;
            const state = await this.host.getStateAsync(`tags.${mac}.content.sendsToday`);
            if (state && typeof state.val === 'number' && dayKey(new Date(state.ts)) === content.day) {
                content.sendsToday = Math.max(content.sendsToday, state.val);
            }
        }
        return content;
    }

    private content(mac: string): TagContent {
        let content = this.tags.get(mac);
        if (!content) {
            content = { sendsToday: 0, day: dayKey(new Date()) };
            this.tags.set(mac, content);
        }
        return content;
    }
}

function dayKey(date: Date): string {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

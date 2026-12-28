import { WriteBlockedError, type ApClient, type UiTagCommandName } from '../ap/ap-client';
import { encodeLedPattern, LED_STOP, UI_LED_PATTERNS } from '../led/led-pattern';
import type { LedAnswer } from '../led/led-queue';
import type { ApConfig, TagRecord, TagType } from '../ap/types';
import type { TagRegistry, MergedTag } from '../tags/tag-registry';
import { planApWrite, schemaFor } from './ap-fields';
import type { Layout } from '../../../packages/render/src/model';
import { ParamError } from '../../../packages/render/src/params';
import { isTurnedLayout } from '../../../packages/render/src/setup';
import type { HistoryData, QrCheck } from '../content/content-service';
import { BARLOW_JSON_APPROVED } from './font-policy';
import { checkLayout, isLayoutId } from './layout-api';
import { findGhosts } from './ghosts';
import { planTagRemoval } from './custom-guard';
import { sendTestMessage, setTagActions, tagActionsView, type TagActionsHost } from './tag-actions-api';
import { handleLibraryMessage, LIBRARY_COMMANDS } from './library-api';
import type { LibraryLanguage } from '../library/texts';
import { filterContentCards, rotationsFor, tagCommandsFor } from './tag-helpers';
import { dailyLimitOf, parseTrigger } from '../trigger/trigger-config';
import { cardContent } from './card-view';
import type {
    ApView,
    ContentCardView,
    ContentStateName,
    GhostObject,
    LayoutFile,
    TagActionsView,
    TagHealthView,
    TagSettings,
    TagView,
    UiAnswer,
    UiTagCommand,
} from './ui-types';
import type { BatteryAdvice } from '../monitor/monitor-texts';

const BUILD_KEYS = ['C6', 'H2', 'TLSR', 'savespace', 'hasFlasher', 'hasBLE', 'hasSubGhz', 'apstate'];
const CARD_CACHE_MS = 10 * 60_000;
const GUARD_TEXT = /blocked by OEPL_/;

function isGuardBlock(error: unknown): boolean {
    return error instanceof WriteBlockedError && GUARD_TEXT.test(error.message);
}

type Answer = UiAnswer & Record<string, unknown>;

/** Adapter functions the UI commands use. */
export interface UiHost extends TagActionsHost {
    readonly namespace: string;
    readonly config: ioBroker.AdapterConfig;
    readonly clients: Map<string, ApClient>;
    readonly registry: TagRegistry;
    readonly log: ioBroker.Logger;
    readonly content: {
        sendAssigned(mac: string, extra?: Record<string, unknown>): Promise<{ ok: boolean; error?: string }>;
        chartData(input: { layout: unknown; params?: Record<string, unknown> }): Promise<HistoryData>;
        checkCodes(input: { layout: unknown; params?: Record<string, unknown>; mac?: string }): Promise<QrCheck[]>;
    };
    /** Font files present on every AP (as `getFonts` answers them in `onAllAps`). */
    fontsOnAllAps(): Promise<string[]>;
    writeFileAsync(adapter: string, path: string, data: Buffer | string): Promise<void>;
    getStatesAsync(pattern: string): Promise<Record<string, ioBroker.State>>;
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    setState(id: string, value: ioBroker.StateValue, ack: boolean): unknown;
    getForeignObjectsAsync(pattern: string, type?: ioBroker.ObjectType): Promise<Record<string, ioBroker.Object>>;
    getDevicesAsync(): Promise<ioBroker.DeviceObject[]>;
    delObjectAsync(id: string, options: { recursive: boolean }): Promise<void>;
    readDirAsync(adapter: string, path: string): Promise<{ file: string; isDir: boolean; stats?: { size?: number } }[]>;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    tagType(hwType: number, preferredAp?: string): Promise<TagType | undefined>;
    writeTarget(merged: MergedTag): string | undefined;
    setWantedDrawingAp(mac: string, value: string): Promise<{ ok: boolean; error?: string }>;
    setTagConfigMessage(mac: string, message: Record<string, unknown>): Promise<Record<string, unknown>>;
    onFullSync(apKey: string, tags: TagRecord[]): Promise<void>;
    forgetTag(mac: string): void;
    /** Gives an LED pattern (hex text) to the tag, after an open transfer. */
    flashLed(mac: string, hex: string): Promise<LedAnswer>;
    contentModeNames(): Record<string, string>;
    /** Minimum interval of the tag without its own value (instance value or sleep time of the AP), in minutes. */
    baseMinIntervalMin?(mac: string): number | undefined;
    /** Language of the texts of the library templates (default English). */
    libraryLanguage?(): Promise<LibraryLanguage>;
    /** Battery forecast and possible battery change of a tag from the monitoring. */
    tagHealthOf?(mac: string): { advice?: BatteryAdvice; possibleChange?: number };
}

function num(state: ioBroker.State | undefined): number | null {
    return typeof state?.val === 'number' ? state.val : null;
}

function valueOfToday(state: ioBroker.State | undefined): number | null {
    const value = num(state);
    if (value === null || !state?.ts) {
        return value;
    }
    return new Date(state.ts).toDateString() === new Date().toDateString() ? value : null;
}

function text(state: ioBroker.State | undefined): string {
    return state?.val === null || state?.val === undefined ? '' : String(state.val);
}

function settingsOf(record: TagRecord): TagSettings {
    let modeConfig: Record<string, unknown> = {};
    try {
        const parsed: unknown = record.modecfgjson ? JSON.parse(record.modecfgjson) : {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            modeConfig = parsed as Record<string, unknown>;
        }
    } catch {
        modeConfig = {};
    }
    return {
        alias: record.alias ?? '',
        contentMode: record.contentMode,
        modeConfig,
        rotate: record.rotate ?? 0,
        lut: record.lut ?? 0,
        invert: record.invert ?? 0,
    };
}

/**
 * `sendTo` commands of the admin components (tab and instance settings). Data only goes through these commands
 * and the states (3.7); every write follows the rules of 3.2.
 */
export class UiApi {
    private readonly cards = new Map<
        string,
        { at: number; cards: (ContentCardView & { capabilities?: unknown; properties?: unknown })[] }
    >();

    /**
     * @param host - the adapter
     */
    public constructor(private readonly host: UiHost) {}

    /**
     * Answers a UI command, or returns undefined when the command is not a UI command.
     *
     * @param command - command name
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        const mac = typeof message.mac === 'string' ? message.mac.toUpperCase() : '';
        const ap = typeof message.ap === 'string' ? message.ap : '';
        switch (command) {
            case 'getTags':
                return this.getTags();
            case 'getTag':
                return this.getTag(mac);
            case 'getContentCards':
                return this.getContentCards(mac);
            case 'getApConfig':
                return this.getApConfig(ap, message.live === true);
            case 'setApConfig':
                return this.setApConfig(ap, message);
            case 'rebootAp':
                return this.rebootAp(ap, message.confirm === true);
            case 'setTagConfig':
                return this.setTagConfig(mac, message);
            case 'tagCommand':
                return this.tagCommand(
                    mac,
                    typeof message.cmd === 'string' ? message.cmd : '',
                    message.confirm === true,
                    message.deleteCustom === true,
                );
            case 'sendProbe':
                return this.sendProbe(mac, message.forceImage === true);
            case 'setAssignment':
                return this.setAssignment(mac, message);
            case 'setTagActions':
                return this.known(mac, () => this.setTagActions(mac, message));
            case 'getNotifyInstances':
                return { ok: true, instances: await this.host.notifyInstances() };
            case 'sendTestMessage':
                return this.known(mac, () => sendTestMessage(this.host, mac, message));
            case 'setLayout':
                return this.setLayout(mac, message);
            case 'getLayouts':
            case 'listLayouts':
                return this.getLayouts();
            case 'getGhosts':
                return this.getGhosts();
            case 'removeGhosts':
                return this.removeGhosts(message);
            case 'getChartData':
                return this.getChartData(message);
            case 'checkQr':
                return this.known(mac, () => this.checkQr(mac, message));
            case 'copyFromLibrary':
                return this.library(command, {
                    ...message,
                    fontsOnAllAps: await this.host.fontsOnAllAps(),
                    barlowApproved: BARLOW_JSON_APPROVED,
                });
            default:
                return LIBRARY_COMMANDS.has(command) ? this.library(command, message) : undefined;
        }
    }

    private actionsOf(merged: MergedTag, hasLed: boolean): Promise<TagActionsView> {
        const { hwType, ver } = merged.measurement;
        return tagActionsView(this.host, merged.mac, { hasLed, hwType, version: ver });
    }

    private async setTagActions(mac: string, message: Record<string, unknown>): Promise<Answer> {
        const answer = await setTagActions(this.host, mac, message);
        const merged = this.host.registry.get(mac);
        if (!answer.ok || !merged) {
            return answer;
        }
        const hasLed = (await this.host.getStateAsync(`tags.${mac}.info.hasLed`))?.val === true;
        return { ...answer, actions: await this.actionsOf(merged, hasLed) };
    }

    private known(mac: string, run: () => Promise<Answer>): Promise<Answer> {
        const merged = this.host.registry.get(mac);
        return merged && !merged.isApDisplay
            ? run()
            : Promise.resolve({ ok: false, code: 'unknown', error: `unknown tag ${mac}` });
    }

    private async library(command: string, message: Record<string, unknown>): Promise<Answer> {
        const answer = await handleLibraryMessage(command, message, this.host);
        return (answer ?? { ok: false, error: 'not a library command' }) as Answer;
    }

    private getChartData(message: Record<string, unknown>): Promise<Answer> {
        return this.withLayout(message, async (layout, params) => {
            const data = await this.host.content.chartData({ layout, params });
            return {
                ok: true,
                now: data.now,
                series: data.series,
                historyValues: data.historyValues,
                errors: data.errors,
            };
        });
    }

    private checkQr(mac: string, message: Record<string, unknown>): Promise<Answer> {
        return this.withLayout(message, async (layout, params) => {
            const codes = await this.host.content.checkCodes({ mac, layout, params });
            return { ok: true, codes };
        });
    }

    private async withLayout(
        message: Record<string, unknown>,
        run: (layout: unknown, params: Record<string, unknown> | undefined) => Promise<Answer>,
    ): Promise<Answer> {
        const layout = message.layout;
        const isObject = (value: unknown): boolean =>
            typeof value === 'object' && value !== null && !Array.isArray(value);
        if (!(typeof layout === 'string' && layout.trim() !== '') && !isObject(layout)) {
            return { ok: false, code: 'invalid', error: 'layout (object or layout id) is missing' };
        }
        if (typeof layout === 'string' && !layout.trim().startsWith('{') && !isLayoutId(layout.trim())) {
            return { ok: false, code: 'invalid', error: 'invalid layout id' };
        }
        if (message.params !== undefined && !isObject(message.params)) {
            return { ok: false, code: 'invalid', error: 'params must be an object' };
        }
        try {
            return await run(layout, message.params as Record<string, unknown> | undefined);
        } catch (error) {
            if (error instanceof ParamError) {
                return {
                    ok: false,
                    code: 'params',
                    error: `parameters not usable: ${error.message}`,
                    problems: error.problems,
                } as unknown as Answer;
            }
            return { ok: false, error: (error as Error).message };
        }
    }

    private apViews(states: Record<string, ioBroker.State>): ApView[] {
        const ns = this.host.namespace;
        return [...this.host.clients.values()].map(client => {
            const base = `${ns}.aps.${client.key}.info`;
            const health = `${ns}.aps.${client.key}.health`;
            const update = `${ns}.aps.${client.key}.update`;
            let fonts: ApView['fonts'] = [];
            try {
                fonts = JSON.parse(text(states[`${base}.fonts`]) || '[]') as ApView['fonts'];
            } catch {
                fonts = [];
            }
            const config = client.lastApConfig;
            return {
                key: client.key,
                alias: text(states[`${base}.alias`]) || String(config?.alias ?? client.key),
                host: client.address,
                online: client.isOnline,
                firmware: text(states[`${base}.firmware`]),
                channel: config?.channel !== undefined ? Number(config.channel) : null,
                tagCount: num(states[`${base}.tagCount`]) ?? 0,
                sleepWarning: states[`${base}.sleepWarning`]?.val === true,
                fsFree: num(states[`${base}.fsFree`]),
                fonts,
                noCheckin: states[`${health}.noCheckin`]?.val === true,
                lastCheckin: num(states[`${health}.lastCheckin`]),
                watchedTags: num(states[`${health}.watchedTags`]) ?? 0,
                crashed: states[`${health}.crashed`]?.val === true,
                lastCrash: num(states[`${health}.lastCrash`]),
                lastCrashText: text(states[`${health}.lastCrashText`]),
                radioDown: states[`${health}.radioDown`]?.val === true,
                firmwareUpdate:
                    states[`${update}.firmwareAvailable`]?.val === true ? text(states[`${update}.firmware`]) : '',
            };
        });
    }

    private async rooms(): Promise<{ id: string; name: ioBroker.StringOrTranslated; members: string[] }[]> {
        const enums = await this.host.getForeignObjectsAsync('enum.rooms.*', 'enum');
        return Object.values(enums).map(room => ({
            id: room._id,
            name: room.common.name,
            members: ((room.common as ioBroker.EnumCommon).members ?? []).map(String),
        }));
    }

    private async tagViews(): Promise<TagView[]> {
        const ns = this.host.namespace;
        const states = await this.host.getStatesAsync('tags.*');
        const devices = (await this.host.getDevicesAsync()).filter(d => d._id.startsWith(`${ns}.tags.`));
        const rooms = await this.rooms();
        const names = this.host.contentModeNames();
        const macs = new Set<string>([
            ...this.host.registry.tags().map(t => t.mac),
            ...devices.map(d => d._id.split('.')[3]),
        ]);
        const layoutIds = await this.layoutIds();
        const ghostLimit = Date.now() - Math.max(1, Number(this.host.config.ghostDays) || 30) * 86_400_000;
        const views: TagView[] = [];
        for (const mac of macs) {
            const merged = this.host.registry.get(mac);
            if (merged?.isApDisplay) {
                continue;
            }
            const s = (id: string): ioBroker.State | undefined => states[`${ns}.tags.${mac}.${id}`];
            const deviceId = `${ns}.tags.${mac}`;
            const room = rooms.find(r => r.members.some(m => m === deviceId || m.startsWith(`${deviceId}.`)));
            const lastSeen = num(s('status.lastSeen'));
            const contentMode = merged ? merged.settings.contentMode : (num(s('settings.contentMode')) ?? 0);
            const source = text(s('content.source'));
            const contentState = text(s('content.state'));
            const assigned = text(s('content.layout'));
            const layoutMissing =
                source === 'layout' && isLayoutId(assigned) && !layoutIds.has(assigned) ? assigned : null;
            const card = cardContent({
                source,
                layout: assigned,
                layoutMissing: layoutMissing !== null,
                contentMode,
                contentState: (['waiting', 'sent', 'shown', 'error'].includes(contentState)
                    ? contentState
                    : '') as ContentStateName,
                apUrl: text(s('preview.apUrl')),
                ownUrl: text(s('preview.url')),
                apTs: s('preview.apUrl')?.ts,
                ownTs: s('preview.url')?.ts,
            });
            const parsedTrigger = parseTrigger(s('content.trigger')?.val);
            const trigger = parsedTrigger.ok ? parsedTrigger.trigger : undefined;
            views.push({
                mac,
                alias: merged?.alias ?? text(s('settings.alias')),
                room: room ? { id: room.id, name: room.name } : null,
                batteryPercent: num(s('status.battery')),
                batteryMv:
                    num(s('status.batteryVoltage')) !== null
                        ? Math.round(num(s('status.batteryVoltage'))! * 1000)
                        : null,
                lowBat: s('status.lowBat')?.val === true,
                lastSeen,
                available: s('status.available')?.val !== false && !!merged,
                linkAp: merged?.linkAp ?? null,
                drawingAp: merged?.drawingAp ?? null,
                knownAt: merged ? [...merged.entries.keys()] : [],
                contentMode,
                contentModeName: names[String(contentMode)] ?? String(contentMode),
                source: source === 'layout' || source === 'ap' ? source : '',
                contentState: card.contentState,
                adapterContent: card.adapterContent,
                sendsToday: valueOfToday(s('content.sendsToday')) ?? 0,
                sendsTodayAuto:
                    valueOfToday(s('content.sendsToday')) === null ? 0 : valueOfToday(s('content.sendsTodayAuto')),
                sendsTodayPress: valueOfToday(s('content.sendsTodayPress')) ?? 0,
                baseMinIntervalMin: this.host.baseMinIntervalMin?.(mac) ?? null,
                dailyLimit: dailyLimitOf(this.host.config.maxSendsPerDay, trigger).limit,
                triggerMode: trigger?.mode ?? 'command',
                lastSent: num(s('content.lastSent')),
                lastShown: num(s('content.lastShown')),
                expectedAt: num(s('content.expectedAt')),
                lastError: text(s('content.lastError')),
                layoutMissing,
                contentWarning: text(s('content.warning')),
                pending: num(s('status.pending')) ?? 0,
                previewUrl: card.previewUrl,
                previewKind: card.previewKind,
                turned: s('content.turned')?.val === true,
                previewError: text(s('preview.apError')),
                health: healthView(s, this.host.tagHealthOf?.(mac)),
                hwType: merged?.measurement.hwType ?? num(s('info.hwType')) ?? 0,
                model: text(s('info.model')),
                width: num(s('info.width')) ?? 0,
                height: num(s('info.height')) ?? 0,
                ghost: !merged && (lastSeen === null || lastSeen < ghostLimit),
            });
        }
        return views.sort((a, b) => a.alias.localeCompare(b.alias) || a.mac.localeCompare(b.mac));
    }

    private async getTags(): Promise<Answer> {
        const apStates = await this.host.getStatesAsync('aps.*');
        const tags = await this.tagViews();
        return {
            ok: true,
            tags: tags.map(tag => ({
                ...tag,
                lastseen: tag.lastSeen !== null ? Math.floor(tag.lastSeen / 1000) : null,
            })),
            aps: this.apViews(apStates),
            maxSendsPerDay: Number(this.host.config.maxSendsPerDay) || 0,
        };
    }

    private async getTag(mac: string): Promise<Answer> {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, code: 'unknown', error: `unknown tag ${mac}` };
        }
        const view = (await this.tagViews()).find(t => t.mac === mac)!;
        const type = await this.host.tagType(merged.measurement.hwType, merged.linkAp ?? merged.drawingAp);
        const hasLed = (type?.options ?? []).includes('led');
        const { commands, confirm } = tagCommandsFor({ linked: !!merged.linkAp, hasLed });
        const perAp: Record<string, TagSettings> = {};
        for (const [key, record] of merged.entries) {
            perAp[key] = settingsOf(record);
        }
        const layout = await this.host.getStateAsync(`tags.${mac}.content.layout`);
        const params = await this.host.getStateAsync(`tags.${mac}.content.params`);
        const width = type?.width ?? view.width;
        const height = type?.height ?? view.height;
        return {
            ok: true,
            tag: view,
            settings: settingsOf(merged.settings),
            writeAp: this.host.writeTarget(merged) ?? null,
            perAp,
            commands,
            confirmCommands: confirm,
            contentIds: type?.contentids ?? [],
            rotations: rotationsFor(width, height),
            turned: view.source === 'layout' && (await this.isTurned(text(layout ?? undefined), width, height)),
            hasLed,
            actions: await this.actionsOf(merged, hasLed),
            assignment: { layout: text(layout ?? undefined), params: text(params ?? undefined) },
            pages: text((await this.host.getStateAsync(`tags.${mac}.content.pages`)) ?? undefined),
            page: Number((await this.host.getStateAsync(`tags.${mac}.content.page`))?.val) || 1,
            drawingApWanted: text((await this.host.getStateAsync(`tags.${mac}.settings.drawingApWanted`)) ?? undefined),
            customStates: await this.customStatesOf(mac),
        };
    }

    private async isTurned(assigned: string, width: number, height: number): Promise<boolean> {
        try {
            const json = isLayoutId(assigned)
                ? (await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${assigned}.json`)).file.toString()
                : assigned;
            return isTurnedLayout(JSON.parse(json) as Layout, width, height);
        } catch {
            return false;
        }
    }

    private async getContentCards(mac: string): Promise<Answer> {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, code: 'unknown', error: `unknown tag ${mac}` };
        }
        const apKey = merged.drawingAp ?? merged.linkAp ?? [...merged.entries.keys()][0];
        const client = this.host.clients.get(apKey);
        if (!client) {
            return { ok: false, code: 'failed', error: 'no AP available' };
        }
        let cached = this.cards.get(apKey);
        if (!cached || Date.now() - cached.at > CARD_CACHE_MS) {
            try {
                const cards = (await client.getContentCards()).map(card => ({
                    id: Number(card.id),
                    name: String(card.name ?? ''),
                    desc: typeof card.desc === 'string' ? card.desc : undefined,
                    param: (card.param ?? []).map(p => ({
                        key: String(p.key),
                        name: String(p.name ?? p.key),
                        desc: typeof p.desc === 'string' ? p.desc : undefined,
                        type: String(p.type ?? 'text'),
                        options:
                            p.options && typeof p.options === 'object'
                                ? Object.fromEntries(
                                      Object.entries(p.options as Record<string, unknown>).map(([k, v]) => [
                                          k,
                                          String(v),
                                      ]),
                                  )
                                : undefined,
                    })),
                    capabilities: card.capabilities,
                    properties: card.properties,
                }));
                cached = { at: Date.now(), cards };
                this.cards.set(apKey, cached);
            } catch (error) {
                return { ok: false, code: 'failed', error: `content cards not readable: ${(error as Error).message}` };
            }
        }
        const type = await this.host.tagType(merged.measurement.hwType, apKey);
        const savespace = Number(client.lastApConfig?.savespace ?? 0) === 1;
        const cards = filterContentCards(
            cached.cards,
            type?.contentids,
            merged.measurement.capabilities ?? 0,
            savespace,
        ).map(({ id, name, desc, param }) => ({ id, name, desc, param }));
        return { ok: true, cards };
    }

    private configAnswer(client: ApClient, states: Record<string, ioBroker.State>): Answer {
        const config: ApConfig = client.lastApConfig ?? {};
        const build = Object.fromEntries(BUILD_KEYS.filter(k => config[k] !== undefined).map(k => [k, config[k]]));
        const schema = schemaFor(build);
        const values = Object.fromEntries(
            schema.filter(f => config[f.key] !== undefined).map(f => [f.key, config[f.key]]),
        );
        return {
            ok: true,
            ap: this.apViews(states).find(a => a.key === client.key),
            values,
            schema,
            build,
            readAt: client.lastApConfigAt ?? null,
            writable: client.isOnline,
        };
    }

    private async getApConfig(apKey: string, live: boolean): Promise<Answer> {
        const client = this.host.clients.get(apKey);
        if (!client) {
            return { ok: false, code: 'unknown', error: `unknown AP ${apKey}` };
        }
        if (live || !client.lastApConfig) {
            try {
                await client.getApConfig();
            } catch (error) {
                return { ok: false, code: 'failed', error: `AP settings not readable: ${(error as Error).message}` };
            }
        }
        return this.configAnswer(client, await this.host.getStatesAsync(`aps.${apKey}.*`));
    }

    private async setApConfig(apKey: string, message: Record<string, unknown>): Promise<Answer> {
        const client = this.host.clients.get(apKey);
        if (!client) {
            return { ok: false, code: 'unknown', error: `unknown AP ${apKey}` };
        }
        if (!client.lastApConfig) {
            return { ok: false, code: 'failed', error: 'AP settings not read yet' };
        }
        const values =
            message.values && typeof message.values === 'object' ? (message.values as Record<string, unknown>) : {};
        const confirmed = Array.isArray(message.confirm) ? message.confirm.map(String) : [];
        const build = Object.fromEntries(BUILD_KEYS.map(k => [k, client.lastApConfig?.[k]]));
        const plan = planApWrite(values, client.lastApConfig, schemaFor(build), confirmed);
        if (Object.keys(plan.invalid).length > 0) {
            return { ok: false, code: 'invalid', error: 'invalid values', invalid: plan.invalid };
        }
        if (plan.needConfirm.length > 0) {
            return { ok: false, code: 'confirm', error: 'confirmation needed', needConfirm: plan.needConfirm };
        }
        const keys = Object.keys(plan.send);
        if (keys.length === 0) {
            return { ok: true, sent: [], mismatch: [] };
        }
        try {
            this.host.log.info(`AP ${apKey}: writing settings from the admin dialog ${JSON.stringify(plan.send)}`);
            await client.saveApCfgUi(plan.send);
        } catch (error) {
            const blocked = isGuardBlock(error);
            this.host.log.warn(
                `AP ${apKey}: writing settings from the admin dialog failed: ${(error as Error).message}`,
            );
            return { ok: false, code: blocked ? 'blocked' : 'failed', error: (error as Error).message };
        }
        let after: ApConfig;
        try {
            after = await client.getApConfig();
        } catch (error) {
            return { ok: false, code: 'failed', sent: keys, error: `read back failed: ${(error as Error).message}` };
        }
        const mismatch = keys.filter(key => String(after[key]) !== String(plan.send[key]));
        return {
            ok: mismatch.length === 0,
            sent: keys,
            mismatch,
            values: Object.fromEntries(
                schemaFor(build)
                    .filter(f => after[f.key] !== undefined)
                    .map(f => [f.key, after[f.key]]),
            ),
            error: mismatch.length > 0 ? `AP reports different values for ${mismatch.join(', ')}` : undefined,
        };
    }

    private async rebootAp(apKey: string, confirm: boolean): Promise<Answer> {
        const client = this.host.clients.get(apKey);
        if (!client) {
            return { ok: false, code: 'unknown', error: `unknown AP ${apKey}` };
        }
        if (!confirm) {
            return { ok: false, code: 'confirm', error: 'confirmation needed' };
        }
        try {
            await client.rebootAp();
            this.host.log.info(`AP ${apKey}: reboot requested from the admin dialog`);
            return { ok: true };
        } catch (error) {
            return {
                ok: false,
                code: isGuardBlock(error) ? 'blocked' : 'failed',
                error: (error as Error).message,
            };
        }
    }

    private async setTagConfig(mac: string, message: Record<string, unknown>): Promise<Answer> {
        const answer = await this.host.setTagConfigMessage(mac, message);
        const merged = this.host.registry.get(mac);
        const perAp: Record<string, TagSettings> = {};
        if (merged) {
            for (const [key, client] of this.host.clients) {
                if (!merged.entries.has(key)) {
                    continue;
                }
                const record = await client.getTag(mac).catch(() => undefined);
                if (record) {
                    this.host.registry.update(key, record);
                    perAp[key] = settingsOf(record);
                }
            }
        }
        const error = typeof answer.error === 'string' ? answer.error : undefined;
        return {
            ...answer,
            ok: answer.ok === true,
            code: error && GUARD_TEXT.test(error) ? 'blocked' : answer.ok === true ? undefined : 'failed',
            perAp,
        };
    }

    private async tagCommand(mac: string, cmd: string, confirm: boolean, deleteCustom: boolean): Promise<Answer> {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, code: 'unknown', error: `unknown tag ${mac}` };
        }
        const type = await this.host.tagType(merged.measurement.hwType, merged.linkAp ?? merged.drawingAp);
        const { commands, confirm: needConfirm } = tagCommandsFor({
            linked: !!merged.linkAp,
            hasLed: (type?.options ?? []).includes('led'),
        });
        if (!commands.includes(cmd as UiTagCommand)) {
            return { ok: false, code: 'invalid', error: `command ${cmd} not available` };
        }
        if (needConfirm.includes(cmd as UiTagCommand) && !confirm) {
            return { ok: false, code: 'confirm', error: 'confirmation needed' };
        }
        const target =
            cmd === 'refresh' ? this.host.writeTarget(merged) : (merged.linkAp ?? this.host.writeTarget(merged));
        const client = target ? this.host.clients.get(target) : undefined;
        if (!target || !client) {
            return { ok: false, code: 'failed', error: 'no AP available' };
        }
        if ((cmd === 'reboot' || cmd === 'scan') && !merged.linkAp) {
            return { ok: false, code: 'invalid', error: `${cmd} needs a locally connected tag` };
        }
        if (cmd === 'ledflash_stop' || UI_LED_PATTERNS[cmd]) {
            const answer = await this.host.flashLed(
                mac,
                cmd === 'ledflash_stop' ? LED_STOP : encodeLedPattern(UI_LED_PATTERNS[cmd]),
            );
            return {
                ...answer,
                code: answer.ok ? undefined : GUARD_TEXT.test(answer.error ?? '') ? 'blocked' : 'failed',
            };
        }
        try {
            if (cmd === 'del') {
                await client.deleteTag(mac, { confirmed: true });
                this.host.log.info(`Tag ${mac}: deleted at AP ${target} from the admin dialog`);
                await this.resync();
                const keptStates = this.host.registry.get(mac) ? [] : await this.removeTagObjects(mac, deleteCustom);
                return { ok: true, ap: target, keptStates };
            }
            await client.tagCmdUi(mac, cmd as UiTagCommandName, { confirmed: confirm });
            return { ok: true, ap: target };
        } catch (error) {
            return {
                ok: false,
                ap: target,
                code: isGuardBlock(error) ? 'blocked' : 'failed',
                error: (error as Error).message,
            };
        }
    }

    private async sendProbe(mac: string, forceImage: boolean): Promise<Answer> {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, code: 'unknown', error: `unknown tag ${mac}` };
        }
        const answer = await this.host.content.sendAssigned(mac, forceImage ? { forceImage: true } : {});
        const error = typeof answer.error === 'string' ? answer.error : undefined;
        return {
            ...answer,
            ok: answer.ok,
            code: answer.ok ? undefined : error && GUARD_TEXT.test(error) ? 'blocked' : 'failed',
        };
    }

    private async setAssignment(mac: string, message: Record<string, unknown>): Promise<Answer> {
        const merged = this.host.registry.get(mac);
        if (!merged || merged.isApDisplay) {
            return { ok: false, code: 'unknown', error: `unknown tag ${mac}` };
        }
        if (message.source !== undefined && message.source !== 'ap' && message.source !== 'layout') {
            return { ok: false, code: 'invalid', error: 'source must be "ap" or "layout"' };
        }
        let params: string | undefined;
        if (message.params !== undefined) {
            const raw = typeof message.params === 'string' ? message.params : JSON.stringify(message.params);
            try {
                const parsed: unknown = raw.trim() === '' ? {} : JSON.parse(raw);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('not an object');
                }
            } catch {
                return { ok: false, code: 'invalid', error: 'parameters must be a JSON object' };
            }
            params = raw;
        }
        if (message.layout !== undefined && typeof message.layout !== 'string') {
            return { ok: false, code: 'invalid', error: 'layout must be the id of a layout file' };
        }
        if (message.drawingApWanted !== undefined && typeof message.drawingApWanted !== 'string') {
            return { ok: false, code: 'invalid', error: 'drawingApWanted must be an AP key or empty' };
        }
        let trigger: string | undefined;
        if (message.trigger !== undefined) {
            const parsed = parseTrigger(message.trigger);
            if (!parsed.ok) {
                return { ok: false, code: 'invalid', error: `trigger: ${parsed.error}` };
            }
            trigger = JSON.stringify(parsed.trigger);
        }
        if (typeof message.layout === 'string') {
            await this.host.setState(`tags.${mac}.content.layout`, message.layout, true);
        }
        if (params !== undefined) {
            await this.host.setState(`tags.${mac}.content.params`, params, true);
        }
        if (trigger !== undefined) {
            await this.host.setState(`tags.${mac}.content.trigger`, trigger, true);
        }
        if (message.source !== undefined) {
            await this.host.setState(`tags.${mac}.content.source`, message.source, true);
        }
        if (typeof message.drawingApWanted === 'string') {
            const wanted = await this.host.setWantedDrawingAp(mac, message.drawingApWanted);
            if (!wanted.ok) {
                return { ok: false, code: 'invalid', error: wanted.error };
            }
        }
        return { ok: true };
    }

    private setLayout(mac: string, message: Record<string, unknown>): Promise<Answer> {
        const layout = message.layout;
        if (layout !== undefined && typeof layout !== 'string') {
            if (!layout || typeof layout !== 'object' || !Array.isArray((layout as { elements?: unknown }).elements)) {
                return Promise.resolve({
                    ok: false,
                    code: 'invalid',
                    error: 'layout must be a layout file id or a layout object with "elements"',
                });
            }
            const candidate = layout as { id?: unknown };
            const problems = checkLayout(candidate.id === undefined ? { ...candidate, id: 'inline' } : candidate);
            if (problems.length > 0) {
                return Promise.resolve({ ok: false, code: 'invalid', error: problems.join('; '), problems });
            }
            return this.setAssignment(mac, { ...message, layout: JSON.stringify(layout) });
        }
        return this.setAssignment(mac, message);
    }

    private async layoutIds(): Promise<Set<string>> {
        try {
            const entries = await this.host.readDirAsync(`${this.host.namespace}.layouts`, '');
            return new Set(
                entries.filter(e => !e.isDir && e.file.endsWith('.json')).map(e => e.file.replace(/\.json$/, '')),
            );
        } catch {
            return new Set();
        }
    }

    private async getLayouts(): Promise<Answer> {
        const dir = `${this.host.namespace}.layouts`;
        let entries: { file: string; isDir: boolean; stats?: { size?: number } }[] = [];
        try {
            entries = await this.host.readDirAsync(dir, '');
        } catch {
            entries = [];
        }
        const layouts: LayoutFile[] = [];
        for (const entry of entries.filter(e => !e.isDir && e.file.endsWith('.json'))) {
            const id = entry.file.replace(/\.json$/, '');
            const item: LayoutFile = { id, name: id, size: entry.stats?.size ?? 0, width: null, height: null };
            try {
                const file = await this.host.readFileAsync(dir, entry.file);
                const parsed = JSON.parse(file.file.toString()) as { name?: unknown; size?: unknown };
                if (typeof parsed.name === 'string' && parsed.name) {
                    item.name = parsed.name;
                }
                if (parsed.size && typeof parsed.size === 'object') {
                    const size = parsed.size as { w?: unknown; h?: unknown };
                    item.width = typeof size.w === 'number' ? size.w : null;
                    item.height = typeof size.h === 'number' ? size.h : null;
                }
            } catch {
                item.name = `${id} (invalid)`;
            }
            layouts.push(item);
        }
        return { ok: true, layouts: layouts.sort((a, b) => a.name.localeCompare(b.name)) };
    }

    private async ghostLists(): Promise<{
        ghostDays: number;
        objects: GhostObject[];
        apEntries: ReturnType<typeof findGhosts>['apEntries'];
    }> {
        const ns = this.host.namespace;
        const ghostDays = Math.max(1, Number(this.host.config.ghostDays) || 30);
        const states = await this.host.getStatesAsync('tags.*');
        const devices = (await this.host.getDevicesAsync()).filter(d => d._id.startsWith(`${ns}.tags.`));
        const objects: GhostObject[] = devices.map(device => {
            const mac = device._id.split('.')[3];
            const name = device.common.name;
            return {
                mac,
                alias: typeof name === 'string' && name !== mac ? name : '',
                lastSeen: num(states[`${device._id}.status.lastSeen`]),
            };
        });
        const tags = [...this.host.registry.tags(), ...this.host.registry.displays()];
        const entries = tags.flatMap(tag =>
            [...tag.entries].map(([ap, record]) => ({
                mac: tag.mac,
                ap,
                alias: record.alias ?? '',
                lastseen: record.lastseen,
                hwType: record.hwType,
            })),
        );
        const found = findGhosts({
            nowMs: Date.now(),
            ghostDays,
            knownMacs: new Set(tags.map(tag => tag.mac)),
            objects,
            entries,
        });
        for (const object of found.objects) {
            object.customStates = await this.customStatesOf(object.mac);
        }
        return { ghostDays, ...found };
    }

    private async getGhosts(): Promise<Answer> {
        return { ok: true, ...(await this.ghostLists()) };
    }

    private async removeGhosts(message: Record<string, unknown>): Promise<Answer> {
        if (message.confirm !== true) {
            return {
                ok: false,
                code: 'confirm',
                error: 'confirmation needed',
                removedObjects: [],
                removedEntries: [],
                failed: [],
            };
        }
        const wantedObjects = Array.isArray(message.objects) ? message.objects.map(m => String(m).toUpperCase()) : [];
        const wantedEntries = Array.isArray(message.apEntries)
            ? (message.apEntries as { mac?: unknown; ap?: unknown }[]).map(e => ({
                  mac: typeof e.mac === 'string' ? e.mac.toUpperCase() : '',
                  ap: typeof e.ap === 'string' ? e.ap : '',
              }))
            : [];
        const deleteCustom = message.deleteCustom === true;
        const lists = await this.ghostLists();
        const removedEntries: { mac: string; ap: string }[] = [];
        const failed: { mac: string; ap?: string; error: string }[] = [];
        const deletedMacs = new Set<string>();
        for (const entry of wantedEntries) {
            if (deletedMacs.has(entry.mac)) {
                removedEntries.push(entry);
                continue;
            }
            if (!lists.apEntries.some(g => g.mac === entry.mac && g.ap === entry.ap)) {
                failed.push({ ...entry, error: 'not a ghost entry' });
                continue;
            }
            const client = this.host.clients.get(entry.ap);
            if (!client) {
                failed.push({ ...entry, error: 'unknown AP' });
                continue;
            }
            try {
                await client.deleteTag(entry.mac, { confirmed: true });
                this.host.log.info(`Ghost entry ${entry.mac} deleted at AP ${entry.ap}`);
                removedEntries.push(entry);
                deletedMacs.add(entry.mac);
            } catch (error) {
                failed.push({ ...entry, error: (error as Error).message });
            }
        }
        if (removedEntries.length > 0) {
            await this.resync();
        }
        const afterLists = wantedObjects.length > 0 ? await this.ghostLists() : lists;
        const removedObjects: string[] = [];
        const keptStates: string[] = [];
        for (const mac of wantedObjects) {
            if (!afterLists.objects.some(g => g.mac === mac)) {
                failed.push({ mac, error: 'not a ghost object' });
                continue;
            }
            try {
                const kept = await this.removeTagObjects(mac, deleteCustom);
                if (kept.length > 0) {
                    keptStates.push(...kept);
                } else {
                    removedObjects.push(mac);
                }
            } catch (error) {
                failed.push({ mac, error: (error as Error).message });
            }
        }
        return {
            ok: failed.length === 0,
            removedObjects,
            removedEntries,
            keptStates,
            failed,
            error: failed.length > 0 ? 'some entries were not removed' : undefined,
        };
    }

    private async resync(): Promise<void> {
        for (const [key, client] of this.host.clients) {
            try {
                await this.host.onFullSync(key, await client.getDbAll());
            } catch (error) {
                this.host.log.warn(`AP ${key}: resync failed: ${(error as Error).message}`);
            }
        }
    }

    private async tagObjects(mac: string): Promise<Record<string, ioBroker.Object>> {
        const pattern = `${this.host.namespace}.tags.${mac}*`;
        const objects: Record<string, ioBroker.Object> = {};
        for (const type of ['device', 'channel', 'state'] as const) {
            Object.assign(objects, (await this.host.getForeignObjectsAsync(pattern, type)) ?? {});
        }
        return objects;
    }

    private async customStatesOf(mac: string): Promise<string[]> {
        return planTagRemoval(this.host.namespace, mac, await this.tagObjects(mac), false).kept;
    }

    /**
     * Removes the objects of a tag. Objects with settings of other adapters (`common.custom`) stay with their
     * parents unless `deleteCustom` is set.
     *
     * @param mac - tag MAC
     * @param deleteCustom - delete objects with own settings as well
     * @returns ids of the objects that stayed
     */
    private async removeTagObjects(mac: string, deleteCustom: boolean): Promise<string[]> {
        const plan = planTagRemoval(this.host.namespace, mac, await this.tagObjects(mac), deleteCustom);
        if (plan.kept.length === 0) {
            await this.host.delObjectAsync(`tags.${mac}`, { recursive: true });
        } else {
            for (const id of plan.remove) {
                await this.host.delObjectAsync(id, { recursive: false });
            }
        }
        this.host.forgetTag(mac);
        if (plan.kept.length > 0) {
            this.host.log.warn(
                `Tag ${mac}: objects removed from the admin dialog, kept because of settings of other adapters: ${plan.kept.join(', ')}`,
            );
        } else {
            this.host.log.info(`Tag ${mac}: objects removed from the admin dialog`);
        }
        return plan.kept;
    }
}

function healthView(
    s: (id: string) => ioBroker.State | null | undefined,
    monitor: { advice?: BatteryAdvice; possibleChange?: number } | undefined,
): TagHealthView {
    const signal = s('status.signalCheck')?.val;
    const changed = s('status.batteryChanged')?.val;
    const median = s('status.rssiMedian')?.val;
    return {
        advice: monitor?.advice ?? null,
        batteryChanged: typeof changed === 'number' ? changed : null,
        possibleChange: monitor?.possibleChange ?? null,
        signal: signal === 'ok' || signal === 'weak' ? signal : 'unknown',
        rssiMedian: typeof median === 'number' ? median : null,
    };
}

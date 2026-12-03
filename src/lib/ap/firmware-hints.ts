/** Repository of the AP firmware when the AP settings name none. */
export const DEFAULT_REPO = 'OpenEPaperLink/OpenEPaperLink';
/** Time between two checks (ms). */
export const CHECK_INTERVAL_MS = 24 * 3600 * 1000;

/** A release as listed by the GitHub API (only the fields used). */
export interface GithubRelease {
    tag_name?: string;
    html_url?: string;
    draft?: boolean;
    prerelease?: boolean;
    assets?: { name?: string }[];
}

/** Release chosen for an AP. */
export interface ChosenRelease {
    tag: string;
    url: string;
}

/**
 * Major and minor number of a version or release tag (`3.01`, `v3.1`, `2.100-beta`), compared as integers.
 *
 * @param text - version text
 * @returns `[major, minor]`, `undefined` when unreadable
 */
export function versionNumbers(text: string | undefined): [number, number] | undefined {
    const match = /^v?(\d+)\.(\d+)/i.exec(String(text ?? '').trim());
    return match ? [Number(match[1]), Number(match[2])] : undefined;
}

/**
 * True when `offered` is newer than `installed`; unreadable versions are never newer.
 *
 * @param offered - version of the release
 * @param installed - version of the AP
 */
export function isNewerVersion(offered: string | undefined, installed: string | undefined): boolean {
    const a = versionNumbers(offered);
    const b = versionNumbers(installed);
    if (!a || !b) {
        return false;
    }
    return a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1];
}

/**
 * Newest release that an AP can install: no draft, no pre-release, with `binaries.json`, `filesystem.json` and
 * `<env>.bin`, with a readable tag. The list comes newest first, as the GitHub API returns it.
 *
 * @param releases - releases, newest first
 * @param env - build environment of the AP (`env`)
 */
export function chooseRelease(releases: GithubRelease[], env: string): ChosenRelease | undefined {
    for (const release of releases) {
        if (release.draft || release.prerelease || !versionNumbers(release.tag_name)) {
            continue;
        }
        const names = new Set((release.assets ?? []).map(asset => asset.name));
        if (names.has('binaries.json') && names.has('filesystem.json') && names.has(`${env}.bin`)) {
            return { tag: String(release.tag_name), url: String(release.html_url ?? '') };
        }
    }
    return undefined;
}

/**
 * Folder and file of the radio firmware list as the AP interface chooses them: H2 before C6, none otherwise.
 *
 * @param apConfig - AP settings (`get_ap_config`)
 */
export function radioJsonPath(apConfig: Record<string, unknown> | undefined): string | undefined {
    if (Number(apConfig?.H2) === 1) {
        return 'binaries/ESP32-H2/firmware_H2.json';
    }
    if (Number(apConfig?.C6) === 1) {
        return 'binaries/ESP32-C6/firmware_C6.json';
    }
    return undefined;
}

/**
 * Version of the radio firmware from its list (third entry, hex).
 *
 * @param list - parsed `firmware_C6.json` or `firmware_H2.json`
 */
export function radioVersionOf(list: unknown): number | undefined {
    const entry = Array.isArray(list) ? (list[2] as { version?: unknown } | undefined) : undefined;
    const value = typeof entry?.version === 'string' ? parseInt(entry.version, 16) : NaN;
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Tag type as used in the version list: two hex digits, four above 0xFF.
 *
 * @param hwType - hardware type of the tag
 */
export function hwTypeHex(hwType: number): string {
    return hwType
        .toString(16)
        .toUpperCase()
        .padStart(hwType > 0xff ? 4 : 2, '0');
}

/**
 * Offered tag firmware for a tag from `tagotaversions.json` (array, types in the first entry), with the variant of
 * `chroma` types taken from the MAC like the AP interface does.
 *
 * @param list - parsed `tagotaversions.json`
 * @param hwType - hardware type of the tag
 * @param mac - tag MAC (16 hex digits)
 * @returns the version as number, `undefined` when the type is not listed
 */
export function tagFirmwareOf(list: unknown, hwType: number, mac: string): number | undefined {
    const types = Array.isArray(list) ? (list[0] as Record<string, Record<string, unknown>> | undefined) : undefined;
    const entry = types?.[hwTypeHex(hwType)];
    if (!entry || typeof entry.type !== 'string') {
        return undefined;
    }
    let version = entry.version;
    if (entry.type.startsWith('chroma')) {
        const variation = parseInt(mac.substring(4, 6), 16) >> 5;
        if (variation !== 0) {
            version = entry[`version_${variation}`];
        }
    }
    const value = typeof version === 'string' ? parseInt(version, 16) : NaN;
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** What one AP needs for a check. */
export interface ApFirmwareQuery {
    apKey: string;
    repo: string;
    env: string;
    radioJson?: string;
}

/** Result of a check for one AP. */
export interface ApFirmwareOffer {
    apKey: string;
    release?: ChosenRelease;
    radioVersion?: number;
}

/** Result of a check. */
export interface FirmwareCheckResult {
    aps: ApFirmwareOffer[];
    /** Parsed `tagotaversions.json` per repository. */
    tagLists: Map<string, unknown>;
    /** Errors per request, short (e.g. `HTTP 403`); a failed request leaves the old values. */
    errors: string[];
}

/** Options of `checkFirmware`. */
export interface FirmwareCheckOptions {
    /** Reads a URL as JSON; throws on an HTTP error. */
    getJson: (url: string) => Promise<unknown>;
    apiBase?: string;
    rawBase?: string;
}

/**
 * Asks GitHub for the newest firmware: per repository one release list and one tag version list, per repository and
 * release one radio firmware list. Read only; nothing is downloaded or installed.
 *
 * @param queries - APs with repository, environment and radio list
 * @param options - reader and base URLs
 */
export async function checkFirmware(
    queries: ApFirmwareQuery[],
    options: FirmwareCheckOptions,
): Promise<FirmwareCheckResult> {
    const apiBase = options.apiBase ?? 'https://api.github.com';
    const rawBase = options.rawBase ?? 'https://raw.githubusercontent.com';
    const errors: string[] = [];
    const cache = new Map<string, Promise<unknown>>();
    const get = (url: string): Promise<unknown> => {
        let pending = cache.get(url);
        if (!pending) {
            pending = options.getJson(url).catch((error: unknown) => {
                errors.push(
                    `${url.replace(/^https?:\/\/[^/]+/, '')}: ${error instanceof Error ? error.message : String(error)}`,
                );
                return undefined;
            });
            cache.set(url, pending);
        }
        return pending;
    };
    const aps: ApFirmwareOffer[] = [];
    const tagLists = new Map<string, unknown>();
    for (const query of queries) {
        const releases = await get(`${apiBase}/repos/${query.repo}/releases?per_page=10`);
        const release = Array.isArray(releases) ? chooseRelease(releases as GithubRelease[], query.env) : undefined;
        const offer: ApFirmwareOffer = { apKey: query.apKey, release };
        if (release && query.radioJson) {
            offer.radioVersion = radioVersionOf(
                await get(`${rawBase}/${query.repo}/${release.tag}/${query.radioJson}`),
            );
        }
        aps.push(offer);
        if (!tagLists.has(query.repo)) {
            const list = await get(`${rawBase}/${query.repo}/master/binaries/Tag/tagotaversions.json`);
            if (list !== undefined) {
                tagLists.set(query.repo, list);
            }
        }
    }
    return { aps, tagLists, errors };
}

/**
 * First check 2 to 10 min after the start, later 24 h after the last one.
 *
 * @param lastCheckMs - time of the last check, `undefined` without one
 * @param nowMs - current time
 * @param random - random number from 0 to 1
 * @returns delay in ms
 */
export function nextCheckDelay(lastCheckMs: number | undefined, nowMs: number, random: number): number {
    const startDelay = 120_000 + Math.floor(random * 480_000);
    if (lastCheckMs === undefined || !Number.isFinite(lastCheckMs)) {
        return startDelay;
    }
    return Math.max(startDelay, lastCheckMs + CHECK_INTERVAL_MS - nowMs);
}

/** An AP as the hint service sees it. */
export interface HintAp extends ApFirmwareQuery {
    /** Installed `buildversion`. */
    version?: string;
    /** Installed radio version. */
    radioVersion?: number;
}

/** A tag as the hint service sees it. */
export interface HintTag {
    mac: string;
    hwType: number;
    ver?: number;
    /** Repository of the AP the tag is connected to. */
    repo: string;
}

/** What the hint service needs from the adapter. */
export interface HintHost {
    log: { info: (text: string) => void; debug: (text: string) => void };
    getState: (id: string) => Promise<ioBroker.StateValue | undefined>;
    setState: (id: string, value: ioBroker.StateValue) => Promise<void>;
    aps: () => HintAp[];
    tags: () => HintTag[];
    /** MACs of tags with a stored hint (`info.firmwareLatest` set), also before the tags are known in this run. */
    hintedTags: () => Promise<string[]>;
    getJson: (url: string) => Promise<unknown>;
    setTimeout: (callback: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
    now: () => number;
    random?: () => number;
}

/**
 * Hint on new firmware (switch `firmwareCheck`): once a day the newest release per AP and the tag firmware per tag type
 * from GitHub, compared with what the APs and tags report. Never downloads or installs firmware.
 */
export class FirmwareHints {
    private timer: unknown;
    private stopped = false;
    private offers = new Map<string, ApFirmwareOffer>();
    private tagLists = new Map<string, unknown>();
    private applying: Promise<void> = Promise.resolve();

    public constructor(
        private readonly host: HintHost,
        private readonly bases: { apiBase?: string; rawBase?: string } = {},
    ) {}

    /**
     * Starts the daily check, or clears all hints when the switch is off.
     *
     * @param enabled - instance setting `firmwareCheck`
     * @param firstDelayMs - delay of the first check instead of 2 to 10 min (development against a local double)
     */
    public async start(enabled: boolean, firstDelayMs?: number): Promise<void> {
        this.stopped = false;
        if (!enabled) {
            await this.clear();
            return;
        }
        let last: number | undefined;
        for (const ap of this.host.aps()) {
            const checked = await this.host.getState(`aps.${ap.apKey}.update.checked`);
            if (typeof checked === 'number' && (last === undefined || checked > last)) {
                last = checked;
            }
        }
        const delay =
            firstDelayMs !== undefined && last === undefined
                ? firstDelayMs
                : nextCheckDelay(last, this.host.now(), (this.host.random ?? Math.random)());
        this.host.log.debug(`Firmware check in ${Math.round(delay / 60_000)} min`);
        this.schedule(delay);
    }

    /** Stops the timer. */
    public stop(): void {
        this.stopped = true;
        this.cancel();
    }

    private cancel(): void {
        if (this.timer !== undefined) {
            this.host.clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    /** Runs one check now and plans the next in 24 h. */
    public async run(): Promise<void> {
        this.timer = undefined;
        try {
            const aps = this.host.aps();
            const result = await checkFirmware(aps, { getJson: this.host.getJson, ...this.bases });
            if (result.errors.length > 0) {
                this.host.log.info(`Firmware check incomplete, old values kept: ${result.errors.join('; ')}`);
            }
            for (const offer of result.aps) {
                if (offer.release) {
                    this.offers.set(offer.apKey, offer);
                }
                await this.host.setState(`aps.${offer.apKey}.update.checked`, this.host.now());
            }
            for (const [repo, list] of result.tagLists) {
                this.tagLists.set(repo, list);
            }
            await this.apply();
        } finally {
            this.schedule(CHECK_INTERVAL_MS);
        }
    }

    /**
     * Compares the known offers with the installed versions again (after a firmware read or tag update). Calls run one
     * after the other, each with the versions known when it starts, so the last call always writes last.
     */
    public apply(): Promise<void> {
        const next = this.applying.then(
            () => this.compare(),
            () => this.compare(),
        );
        this.applying = next;
        return next;
    }

    private async compare(): Promise<void> {
        for (const ap of this.host.aps()) {
            const offer = this.offers.get(ap.apKey);
            if (!offer?.release) {
                continue;
            }
            const base = `aps.${ap.apKey}.update`;
            const available = isNewerVersion(offer.release.tag, ap.version);
            const before = await this.host.getState(`${base}.firmware`);
            await this.host.setState(`${base}.firmware`, offer.release.tag);
            await this.host.setState(`${base}.firmwareAvailable`, available);
            await this.host.setState(`${base}.url`, offer.release.url);
            await this.host.setState(`${base}.radioVersion`, offer.radioVersion ?? null);
            await this.host.setState(
                `${base}.radioAvailable`,
                offer.radioVersion !== undefined &&
                    ap.radioVersion !== undefined &&
                    offer.radioVersion > ap.radioVersion,
            );
            if (available && before !== offer.release.tag) {
                this.host.log.info(
                    `AP ${ap.apKey}: firmware ${offer.release.tag} available (installed ${ap.version ?? '?'}); the adapter never installs firmware`,
                );
            }
        }
        let updates = 0;
        for (const tag of this.host.tags()) {
            const list = this.tagLists.get(tag.repo);
            if (list === undefined) {
                continue;
            }
            const latest = tagFirmwareOf(list, tag.hwType, tag.mac);
            const update = latest !== undefined && tag.ver !== undefined && latest > tag.ver;
            const before = await this.host.getState(`tags.${tag.mac}.info.firmwareUpdate`);
            await this.host.setState(`tags.${tag.mac}.info.firmwareLatest`, latest ?? null);
            await this.host.setState(`tags.${tag.mac}.info.firmwareUpdate`, update);
            if (update && before !== true) {
                updates++;
            }
        }
        if (updates > 0) {
            this.host.log.info(`${updates} tag(s) can get newer tag firmware (see info.firmwareUpdate)`);
        }
    }

    /** Clears all hints (switch off). */
    public async clear(): Promise<void> {
        this.cancel();
        this.offers.clear();
        this.tagLists.clear();
        for (const ap of this.host.aps()) {
            const base = `aps.${ap.apKey}.update`;
            await this.host.setState(`${base}.firmware`, '');
            await this.host.setState(`${base}.firmwareAvailable`, false);
            await this.host.setState(`${base}.radioVersion`, null);
            await this.host.setState(`${base}.radioAvailable`, false);
            await this.host.setState(`${base}.url`, '');
            await this.host.setState(`${base}.checked`, null);
        }
        const macs = new Set([...this.host.tags().map(tag => tag.mac), ...(await this.host.hintedTags())]);
        for (const mac of macs) {
            await this.host.setState(`tags.${mac}.info.firmwareLatest`, null);
            await this.host.setState(`tags.${mac}.info.firmwareUpdate`, false);
        }
    }

    private schedule(ms: number): void {
        this.cancel();
        if (this.stopped) {
            return;
        }
        this.timer = this.host.setTimeout(() => {
            this.run().catch((error: unknown) =>
                this.host.log.info(`Firmware check failed: ${error instanceof Error ? error.message : String(error)}`),
            );
        }, ms);
    }
}

/**
 * Reads a URL as JSON with the global `fetch`: GET only, no credentials, own user agent, 20 s timeout.
 *
 * @param userAgent - user agent, e.g. `ioBroker.openepaperlink/0.1.6`
 */
export function githubReader(userAgent: string): (url: string) => Promise<unknown> {
    return async url => {
        const response = await fetch(url, {
            method: 'GET',
            headers: { 'User-Agent': userAgent, Accept: 'application/json' },
            signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
    };
}

/**
 * Local GitHub double for development and tests (`OEPL_GITHUB_API`, `OEPL_GITHUB_RAW` in `dev-settings.json`); only
 * loopback addresses count, so the setting can never send the requests elsewhere.
 *
 * @param settings - development settings
 */
export function githubTestBases(
    settings: Readonly<Record<string, string | undefined>>,
): { apiBase: string; rawBase: string } | undefined {
    const loopback = (value: string | undefined): string | undefined =>
        value && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(value) ? value : undefined;
    const apiBase = loopback(settings.OEPL_GITHUB_API);
    const rawBase = loopback(settings.OEPL_GITHUB_RAW);
    return apiBase && rawBase ? { apiBase, rawBase } : undefined;
}

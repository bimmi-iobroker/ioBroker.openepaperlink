import * as fs from 'node:fs';
import type { DevSettings } from './dev-settings';

export interface WriteGuard {
    allowTag(mac: string): boolean;
    allowApConfig(keys: string[]): boolean;
    allowFile(apKey: string, path: string): boolean;
    readonly active: boolean;
}

/**
 * Optional development guard against writes to devices that are not meant for testing.
 * OEPL_WRITE_ALLOWLIST lists tag MACs (comma separated), OEPL_APCFG_ALLOW lists AP setting keys, OEPL_FILE_ALLOW
 * lists file uploads as `apKey:/path` (comma separated), OEPL_FILE_ALLOW_FILE names a text file with one `apKey:/path`
 * per line that is read again on every check (missing or empty file: no upload allowed).
 * Any of these variables activates the guard; without them nothing is restricted.
 *
 * @param env - development settings (`dev-settings.json` of the instance)
 */
export function createWriteGuard(env: DevSettings = {}): WriteGuard {
    const tagList = parseList(env.OEPL_WRITE_ALLOWLIST)?.map(mac => mac.toUpperCase());
    const apKeys = parseList(env.OEPL_APCFG_ALLOW);
    const fileList = parseList(env.OEPL_FILE_ALLOW);
    const fileListPath = env.OEPL_FILE_ALLOW_FILE;
    const active =
        tagList !== undefined || apKeys !== undefined || fileList !== undefined || fileListPath !== undefined;
    return {
        active,
        allowTag: mac => !active || (tagList ?? []).includes(mac.toUpperCase()),
        allowApConfig: keys => !active || keys.every(key => (apKeys ?? []).includes(key)),
        allowFile: (apKey, path) => {
            if (!active) {
                return true;
            }
            const wanted = `${apKey}:${path}`;
            return (fileList ?? []).includes(wanted) || readAllowFile(fileListPath).includes(wanted);
        },
    };
}

function readAllowFile(file: string | undefined): string[] {
    if (!file) {
        return [];
    }
    try {
        return fs
            .readFileSync(file, 'utf8')
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(line => line.length > 0);
    } catch {
        return [];
    }
}

function parseList(value: string | undefined): string[] | undefined {
    if (value === undefined) {
        return undefined;
    }
    return value
        .split(',')
        .map(item => item.trim())
        .filter(item => item.length > 0);
}

/** Sources of the send guard of an instance: switch `sendGuard` and the state `settings.sendAllowlist`. */
export interface SendGuardSource {
    enabled(): boolean;
    allowlist(): string[] | undefined;
}

const MAC_PATTERN = /^[0-9A-F]{16}$/;

/**
 * Send guard of the instance (also in operation): while switched on only listed tags may be written; AP settings,
 * AP restarts and file uploads are blocked completely. An empty, missing or invalid list blocks every tag.
 *
 * @param source - switch and allowlist, read on every check
 */
export function createSendGuard(source: SendGuardSource): WriteGuard {
    return {
        get active() {
            return source.enabled();
        },
        allowTag: mac =>
            !source.enabled() || (source.allowlist() ?? []).some(item => item.toUpperCase() === mac.toUpperCase()),
        allowApConfig: () => !source.enabled(),
        allowFile: () => !source.enabled(),
    };
}

/**
 * Parses the state `settings.sendAllowlist`: a JSON list of tag MACs. Anything else gives `undefined`.
 *
 * @param value - state value
 */
export function parseSendAllowlist(value: unknown): string[] | undefined {
    if (typeof value !== 'string' || value.trim() === '') {
        return undefined;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return undefined;
    }
    if (!Array.isArray(parsed)) {
        return undefined;
    }
    const macs: string[] = [];
    for (const item of parsed) {
        const mac = typeof item === 'string' ? item.trim().toUpperCase() : '';
        if (!MAC_PATTERN.test(mac)) {
            return undefined;
        }
        macs.push(mac);
    }
    return macs;
}

/**
 * Combines guards: a write is allowed only when every guard allows it.
 *
 * @param guards - guards to combine
 */
export function combineGuards(...guards: WriteGuard[]): WriteGuard {
    return {
        get active() {
            return guards.some(guard => guard.active);
        },
        allowTag: mac => guards.every(guard => guard.allowTag(mac)),
        allowApConfig: keys => guards.every(guard => guard.allowApConfig(keys)),
        allowFile: (apKey, path) => guards.every(guard => guard.allowFile(apKey, path)),
    };
}

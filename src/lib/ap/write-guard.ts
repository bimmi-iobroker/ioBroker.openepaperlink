import * as fs from 'node:fs';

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
 * @param env - environment variables
 */
export function createWriteGuard(env: NodeJS.ProcessEnv = process.env): WriteGuard {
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

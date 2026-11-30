export interface WriteGuard {
    allowTag(mac: string): boolean;
    allowApConfig(keys: string[]): boolean;
    readonly active: boolean;
}

/**
 * Optional development guard against writes to devices that are not meant for testing.
 * OEPL_WRITE_ALLOWLIST lists tag MACs (comma separated), OEPL_APCFG_ALLOW lists AP setting keys.
 * Without these variables nothing is restricted.
 *
 * @param env - environment variables
 */
export function createWriteGuard(env: NodeJS.ProcessEnv = process.env): WriteGuard {
    const tagList = parseList(env.OEPL_WRITE_ALLOWLIST)?.map(mac => mac.toUpperCase());
    const apKeys = parseList(env.OEPL_APCFG_ALLOW);
    const active = tagList !== undefined || apKeys !== undefined;
    return {
        active,
        allowTag: mac => !active || (tagList ?? []).includes(mac.toUpperCase()),
        allowApConfig: keys => !active || keys.every(key => (apKeys ?? []).includes(key)),
    };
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

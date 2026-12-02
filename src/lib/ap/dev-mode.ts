import type { DevSettings } from './dev-settings';

export interface DevMode {
    mode: 'off' | 'mock' | 'echt';
    error?: string;
    noLayoutLimits?: boolean;
}

/**
 * Checks the development start mode (`OEPL_DEV_MODE`). `mock` is only allowed when every configured AP is on
 * 127.0.0.1 (mock access points); `echt` only with an active write guard that allows tag MACs from
 * `OEPL_WRITE_ALLOWLIST` and blocks every AP setting (`OEPL_APCFG_ALLOW` set and empty).
 *
 * @param env - development settings (`dev-settings.json` of the instance)
 * @param hosts - configured AP hosts ("host" or "host:port")
 */
export function checkDevMode(env: DevSettings, hosts: string[]): DevMode {
    const result = checkMode(env, hosts);
    if (env.OEPL_DEV_NO_LAYOUT_LIMITS === undefined || env.OEPL_DEV_NO_LAYOUT_LIMITS === '') {
        return result;
    }
    if (result.error) {
        return result;
    }
    if (result.mode !== 'echt') {
        return { mode: result.mode, error: 'OEPL_DEV_NO_LAYOUT_LIMITS is only allowed in real mode (echt)' };
    }
    return { ...result, noLayoutLimits: env.OEPL_DEV_NO_LAYOUT_LIMITS === '1' };
}

function checkMode(env: DevSettings, hosts: string[]): DevMode {
    const mode = env.OEPL_DEV_MODE;
    if (mode === undefined || mode === '') {
        return { mode: 'off' };
    }
    if (mode === 'mock') {
        const foreign = hosts.filter(host => host.split(':')[0] !== '127.0.0.1');
        if (hosts.length === 0) {
            return { mode, error: 'mock mode needs at least one AP on 127.0.0.1' };
        }
        return foreign.length > 0
            ? { mode, error: `mock mode refused, AP not on 127.0.0.1: ${foreign.join(', ')}` }
            : { mode };
    }
    if (mode === 'echt') {
        const tags = (env.OEPL_WRITE_ALLOWLIST ?? '').trim();
        if (tags === '') {
            return { mode, error: 'real mode needs OEPL_WRITE_ALLOWLIST with the test tag' };
        }
        if (env.OEPL_APCFG_ALLOW === undefined || env.OEPL_APCFG_ALLOW.trim() !== '') {
            return { mode, error: 'real mode needs OEPL_APCFG_ALLOW set and empty' };
        }
        return { mode };
    }
    return { mode: 'off', error: `unknown OEPL_DEV_MODE ${mode}` };
}

/**
 * True when the triggers "change" and "interval" and the chart rhythm may run: always, except in the development mode
 * `echt`, where they run only with `OEPL_DEV_TRIGGERS=1` (no unplanned sends to the access points of the house).
 *
 * @param mode - result of `checkDevMode`
 * @param env - development settings (`dev-settings.json` of the instance)
 */
export function devTriggersEnabled(mode: DevMode, env: DevSettings): boolean {
    return mode.mode !== 'echt' || env.OEPL_DEV_TRIGGERS === '1';
}

import * as fs from 'node:fs';
import * as path from 'node:path';

/** Development settings (`OEPL_DEV_MODE`, `OEPL_WRITE_ALLOWLIST`, ...) as text values. */
export type DevSettings = Readonly<Record<string, string | undefined>>;

/** File name of the development settings in the data directory of the instance. */
export const DEV_SETTINGS_FILE = 'dev-settings.json';

/** Settings used when the file cannot be read: unknown start mode and a write guard that blocks every write. */
export const BROKEN_DEV_SETTINGS: DevSettings = {
    OEPL_DEV_MODE: 'unreadable dev-settings.json',
    OEPL_WRITE_ALLOWLIST: '',
    OEPL_APCFG_ALLOW: '',
};

/**
 * Reads the development settings of the instance from `dev-settings.json` in its data directory. Only the development
 * start script writes this file; without it the adapter runs normally. A file that is not a JSON object with text
 * values gives {@link BROKEN_DEV_SETTINGS}.
 *
 * @param dataDir - data directory of the instance
 */
export function readDevSettings(dataDir: string): DevSettings {
    let text: string;
    try {
        text = fs.readFileSync(path.join(dataDir, DEV_SETTINGS_FILE), 'utf8');
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : BROKEN_DEV_SETTINGS;
    }
    try {
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return BROKEN_DEV_SETTINGS;
        }
        const entries = Object.entries(parsed as Record<string, unknown>);
        if (entries.some(([, value]) => typeof value !== 'string')) {
            return BROKEN_DEV_SETTINGS;
        }
        return Object.fromEntries(entries) as DevSettings;
    } catch {
        return BROKEN_DEV_SETTINGS;
    }
}

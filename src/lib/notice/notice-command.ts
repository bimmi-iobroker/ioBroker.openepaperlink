import { parseJsonQuiet } from '../storage/quiet-json';
import { isLayoutId } from '../ui/layout-api';

/**
 * Value with which `cmd.notice` is confirmed: the command as it came, but without the parameters and a complete layout
 * when they may hold the password of a Wi-Fi code, because the value stays readable in the state. JSON that cannot be read
 * is confirmed as empty.
 *
 * @param value - value written to `cmd.notice`
 * @param hasSecrets - whether a layout has secret parameters; also true when it cannot be read
 */
export async function acknowledgedNotice(
    value: ioBroker.StateValue,
    hasSecrets: (layout: unknown) => Promise<boolean>,
): Promise<ioBroker.StateValue> {
    if (typeof value !== 'string' || !value.trim().startsWith('{')) {
        return value ?? '';
    }
    let command: Record<string, unknown>;
    try {
        command = parseJsonQuiet(value) as Record<string, unknown>;
    } catch {
        return '';
    }
    const { layout, params, ...rest } = command;
    const byId = typeof layout === 'string' && isLayoutId(layout.trim());
    if ((params === undefined && (layout === undefined || byId)) || !(await hasSecrets(layout))) {
        return value;
    }
    return JSON.stringify({ ...rest, ...(byId ? { layout } : {}) });
}

import { parseJsonQuiet } from '../storage/quiet-json';

/**
 * Value with which `cmd.notice` is confirmed: the command as it came, but without the parameters when they may hold the
 * password of a Wi-Fi code, because the value stays readable in the state.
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
        return value.includes('"params"') ? '' : value;
    }
    if (command.params === undefined || !(await hasSecrets(command.layout))) {
        return value;
    }
    return JSON.stringify({ ...command, params: undefined });
}

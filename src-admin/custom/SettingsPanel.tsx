import type React from 'react';
import { Box } from '@mui/material';
import { I18n } from '@iobroker/gui-components';
import { ConfigGeneric, type ConfigGenericProps, type ConfigGenericState } from '@iobroker/json-config';
import type { UiContext } from '../components';

function limitsOf(data: unknown): UiContext['limits'] {
    const native = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    const number = (value: unknown): number | undefined =>
        typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    return { minIntervalMin: number(native.minInterval), maxSendsPerDay: number(native.maxSendsPerDay) };
}

/**
 * Builds a jsonConfig `custom` element that shows one component of `src-admin/components` in the instance settings.
 * The element never calls `onChange`, so the instance configuration is not marked as changed.
 *
 * @param View component that gets the UI context
 * @returns class for the jsonConfig `custom` element
 */
export function settingsPanel(
    View: (props: { ctx: UiContext }) => React.JSX.Element,
): new (props: ConfigGenericProps) => ConfigGeneric<ConfigGenericProps, ConfigGenericState> {
    return class SettingsPanel extends ConfigGeneric<ConfigGenericProps, ConfigGenericState> {
        renderItem(): React.JSX.Element {
            const ctx: UiContext = {
                socket: this.props.oContext.socket,
                instance: this.props.oContext.instance,
                themeType: this.props.oContext.themeType === 'dark' ? 'dark' : 'light',
                lang: I18n.getLanguage(),
                t: (key, ...args) => I18n.t(key, ...args),
                limits: limitsOf(this.props.data),
            };
            return (
                <Box sx={{ width: '100%' }}>
                    <View ctx={ctx} />
                </Box>
            );
        }
    };
}

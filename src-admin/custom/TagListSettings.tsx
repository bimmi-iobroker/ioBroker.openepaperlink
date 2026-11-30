import type React from 'react';
import { Box } from '@mui/material';
import { I18n } from '@iobroker/gui-components';
import { ConfigGeneric, type ConfigGenericProps, type ConfigGenericState } from '@iobroker/json-config';
import { TagList, type UiContext } from '../components';

/** Tag list inside the instance settings (jsonConfig `custom`). */
export default class TagListSettings extends ConfigGeneric<ConfigGenericProps, ConfigGenericState> {
    renderItem(): React.JSX.Element {
        const ctx: UiContext = {
            socket: this.props.oContext.socket,
            instance: this.props.oContext.instance,
            themeType: this.props.oContext.themeType === 'dark' ? 'dark' : 'light',
            lang: I18n.getLanguage(),
            t: (key, ...args) => I18n.t(key, ...args),
        };
        return (
            <Box sx={{ width: '100%' }}>
                <TagList ctx={ctx} />
            </Box>
        );
    }
}

import type React from 'react';
import { ThemeProvider, StyledEngineProvider } from '@mui/material/styles';
import { Box, CssBaseline, Paper, Tab, Tabs } from '@mui/material';
import {
    AdminConnection,
    GenericApp,
    I18n,
    Loader,
    type GenericAppProps,
    type GenericAppState,
} from '@iobroker/gui-components';
import { ApList, GhostPanel, TagList, type UiContext } from '../components';
import enLang from '../components/i18n/en.json';
import deLang from '../components/i18n/de.json';

type View = 'tags' | 'aps' | 'ghosts';

interface AppState extends GenericAppState {
    view: View;
}

export default class App extends GenericApp<GenericAppProps, AppState> {
    constructor(props: GenericAppProps) {
        const extendedProps: GenericAppProps = { ...props };
        extendedProps.bottomButtons = false;
        extendedProps.Connection = AdminConnection as unknown as GenericAppProps['Connection'];
        extendedProps.adapterName = 'openepaperlink';
        extendedProps.translations = { en: enLang, de: deLang };
        super(props, extendedProps);
        const theme = this.createTheme();
        this.state = {
            ...this.state,
            theme,
            themeName: this.getThemeName(theme),
            themeType: this.getThemeType(theme),
            view: 'tags',
        };
    }

    private uiContext(): UiContext {
        return {
            socket: this.socket,
            instance: this.instance,
            themeType: this.state.themeType === 'dark' ? 'dark' : 'light',
            lang: I18n.getLanguage(),
            t: (key, ...args) => I18n.t(key, ...args),
        };
    }

    render(): React.JSX.Element {
        if (!this.state.loaded) {
            return (
                <StyledEngineProvider injectFirst>
                    <ThemeProvider theme={this.state.theme}>
                        <CssBaseline />
                        <Loader themeType={this.state.themeType} />
                    </ThemeProvider>
                </StyledEngineProvider>
            );
        }
        const ctx = this.uiContext();
        return (
            <StyledEngineProvider injectFirst>
                <ThemeProvider theme={this.state.theme}>
                    <CssBaseline />
                    <Paper
                        square
                        elevation={0}
                        sx={{ height: '100%', overflow: 'auto' }}
                    >
                        <Tabs
                            value={this.state.view}
                            onChange={(_e, view: View) => this.setState({ view })}
                            variant="scrollable"
                            allowScrollButtonsMobile
                        >
                            <Tab
                                value="tags"
                                label={ctx.t('Tags')}
                                sx={{ minHeight: 48 }}
                            />
                            <Tab
                                value="aps"
                                label={ctx.t('Access points')}
                                sx={{ minHeight: 48 }}
                            />
                            <Tab
                                value="ghosts"
                                label={ctx.t('Ghosts')}
                                sx={{ minHeight: 48 }}
                            />
                        </Tabs>
                        <Box sx={{ p: { xs: 1, sm: 2 } }}>
                            {this.state.view === 'tags' ? <TagList ctx={ctx} /> : null}
                            {this.state.view === 'aps' ? <ApList ctx={ctx} /> : null}
                            {this.state.view === 'ghosts' ? <GhostPanel ctx={ctx} /> : null}
                        </Box>
                    </Paper>
                    {this.renderError()}
                </ThemeProvider>
            </StyledEngineProvider>
        );
    }
}

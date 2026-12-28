import type React from 'react';
import { Box, Typography } from '@mui/material';
import type { ioBrokerLikeValue } from '../../../packages/render/src/model';
import type { UiContext } from '../types';
import { parseValue, testValueKeys, valueText } from './editor-helpers';
import type { EditorAction, EditorState } from './logic/editor-state';
import { testValueHelp } from './logic/params';
import { openParams } from './logic/qr';
import type { PreviewValue } from './preview';
import { ValueTextField } from './PropertyFields';

/** Properties of the test value table. */
export interface TestValuesPanelProps {
    ctx: UiContext;
    state: EditorState;
    dispatch: (action: EditorAction) => void;
    stateIds: readonly string[];
    liveValues: Record<string, PreviewValue | undefined>;
}

/**
 * Test values per state id and `param.<key>` (stored in the layout as `testValues`); in live mode the state values
 * are shown read-only.
 *
 * @param props state, dispatch, state ids and live values
 * @returns the table
 */
export default function TestValuesPanel(props: TestValuesPanelProps): React.JSX.Element {
    const { ctx, state, dispatch } = props;
    const keys = testValueKeys(props.stateIds, openParams(state.layout));
    const testValues = state.layout.testValues ?? {};
    const live = state.valueMode === 'live';
    return (
        <Box data-testid="editor-test-values">
            <Typography variant="subtitle2">{live ? ctx.t('Live values') : ctx.t('Test values')}</Typography>
            {keys.length === 0 ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t('The layout uses no states or parameters.')}
                </Typography>
            ) : null}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 0.5 }}>
                {keys.map(key => {
                    const isParam = key.startsWith('param.');
                    if (live && !isParam) {
                        const value = props.liveValues[key];
                        return (
                            <Box
                                key={key}
                                sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}
                            >
                                <Typography
                                    variant="body2"
                                    noWrap
                                    title={key}
                                    sx={{ minWidth: 0 }}
                                >
                                    {key}
                                </Typography>
                                <Typography
                                    variant="body2"
                                    sx={{ fontFamily: 'monospace', flexShrink: 0 }}
                                >
                                    {value ? valueText(value.val) : ctx.t('no value')}
                                </Typography>
                            </Box>
                        );
                    }
                    const help = testValueHelp(key, state.layout.params);
                    return (
                        <ValueTextField<ioBrokerLikeValue | undefined>
                            key={key}
                            label={key}
                            helperText={help ? ctx.t(help) : undefined}
                            value={testValues[key]}
                            toText={valueText}
                            parse={parseValue}
                            testId={`editor-test-value-${key}`}
                            onChange={value => dispatch({ type: 'setTestValue', key, value })}
                        />
                    );
                })}
            </Box>
        </Box>
    );
}

import type React from 'react';
import { Alert, Box, Checkbox, FormControlLabel, Typography } from '@mui/material';
import type { UiContext } from './types';

interface Props {
    ctx: UiContext;
    /** ids relative to the namespace, e.g. `tags.<mac>.status.battery` */
    states: string[];
    deleteCustom: boolean;
    onDeleteCustomChange: (deleteCustom: boolean) => void;
}

/**
 * Names the data points with settings of other adapters (`common.custom`) before objects are removed and offers to
 * delete them as well.
 *
 * @param props notice properties
 * @returns the notice, or null without such data points
 */
export default function CustomStatesNotice(props: Props): React.JSX.Element | null {
    const { ctx, states } = props;
    if (states.length === 0) {
        return null;
    }
    return (
        <Alert
            severity="warning"
            sx={{ mt: 2 }}
        >
            <Typography variant="body2">
                {ctx.t('These data points have settings of other adapters (e.g. recording) and stay:')}
            </Typography>
            <Box
                component="ul"
                sx={{ my: 1, pl: 2 }}
            >
                {states.map(id => (
                    <li key={id}>
                        <Typography
                            variant="body2"
                            sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
                        >
                            {id}
                        </Typography>
                    </li>
                ))}
            </Box>
            <FormControlLabel
                control={
                    <Checkbox
                        checked={props.deleteCustom}
                        onChange={event => props.onDeleteCustomChange(event.target.checked)}
                    />
                }
                label={ctx.t('Delete them as well; their settings are lost')}
            />
        </Alert>
    );
}

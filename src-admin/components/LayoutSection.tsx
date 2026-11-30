import type React from 'react';
import { useState } from 'react';
import { Alert, Box, Button, Grid, MenuItem, TextField } from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import SaveIcon from '@mui/icons-material/Save';
import type { LayoutFile, SendProbeAnswer, SetAssignmentAnswer } from '../../src/lib/ui/ui-types';
import { request } from './api';
import type { FeedbackMessage } from './Feedback';
import { parseLayoutParams } from './logic/content-form';
import { formatAbsolute, formatRelative } from './logic/format';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

/**
 * Content type "Layout from ioBroker": layout, parameters, probe.
 *
 * @param props tag, layouts and the stored assignment
 * @param props.ctx UI context
 * @param props.mac tag MAC
 * @param props.layouts layouts from `listLayouts`
 * @param props.assignment stored assignment of the tag
 * @param props.assignment.layout layout id
 * @param props.assignment.params parameters as JSON text
 * @param props.onMessage shows a message
 * @param props.onSaved called after the assignment was saved
 * @returns the section
 */
export default function LayoutSection(props: {
    ctx: UiContext;
    mac: string;
    layouts: LayoutFile[];
    assignment: { layout: string; params: string };
    onMessage: (message: FeedbackMessage) => void;
    onSaved: () => void;
}): React.JSX.Element {
    const { ctx } = props;
    const [layout, setLayout] = useState(props.assignment.layout);
    const [paramsText, setParamsText] = useState(props.assignment.params);
    const [saved, setSaved] = useState(props.assignment);
    const [busy, setBusy] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const [probe, setProbe] = useState<FeedbackMessage | null>(null);

    const parsed = parseLayoutParams(paramsText);
    const dirty = layout !== saved.layout || paramsText !== saved.params;

    const save = async (): Promise<void> => {
        if (!parsed.ok) {
            return;
        }
        const params = Object.keys(parsed.value).length ? JSON.stringify(parsed.value) : '';
        setBusy(true);
        const answer = await request<SetAssignmentAnswer>(ctx, 'setAssignment', {
            mac: props.mac,
            source: 'layout',
            layout,
            params,
        });
        setBusy(false);
        if (answer.code === 'blocked') {
            setBlocked(true);
            return;
        }
        setBlocked(false);
        if (!answer.ok) {
            props.onMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            return;
        }
        setSaved({ layout, params: paramsText });
        props.onMessage({ severity: 'success', text: ctx.t('Assignment saved') });
        props.onSaved();
    };

    const sendProbe = async (): Promise<void> => {
        setBusy(true);
        setProbe({ severity: 'info', text: ctx.t('Sending probe...') });
        const answer = await request<SendProbeAnswer>(ctx, 'sendProbe', { mac: props.mac });
        setBusy(false);
        if (answer.code === 'blocked') {
            setProbe({ severity: 'warning', text: ctx.t('Writing blocked') });
        } else if (!answer.ok) {
            setProbe({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
        } else if (answer.skipped) {
            setProbe({ severity: 'warning', text: ctx.t('Not sent: %s', answer.skipped) });
        } else if (answer.expectedAt) {
            setProbe({
                severity: 'info',
                text: ctx.t(
                    'Waiting for the next check-in, expected %s (%s)',
                    formatRelative(answer.expectedAt, Date.now(), ctx.lang),
                    formatAbsolute(answer.expectedAt, ctx.lang),
                ),
            });
        } else {
            setProbe({ severity: 'info', text: ctx.t('Waiting for the next check-in') });
        }
    };

    const known = props.layouts.some(l => l.id === layout);
    return (
        <Box>
            <Grid
                container
                spacing={2}
            >
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        select
                        fullWidth
                        sx={FIELD_SX}
                        label={ctx.t('Layout')}
                        value={known ? layout : ''}
                        helperText={props.layouts.length ? '' : ctx.t('No layouts saved yet')}
                        onChange={e => setLayout(e.target.value)}
                    >
                        {props.layouts.map(file => (
                            <MenuItem
                                key={file.id}
                                value={file.id}
                            >
                                {file.width && file.height
                                    ? `${file.name} (${file.width} x ${file.height})`
                                    : file.name}
                            </MenuItem>
                        ))}
                    </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        fullWidth
                        disabled
                        sx={FIELD_SX}
                        label={ctx.t('Trigger')}
                        value={ctx.t('Only by command')}
                        helperText={ctx.t('Configurable from stage 5')}
                    />
                </Grid>
                <Grid size={12}>
                    <TextField
                        fullWidth
                        multiline
                        minRows={3}
                        label={ctx.t('Parameters (JSON)')}
                        value={paramsText}
                        error={!parsed.ok}
                        helperText={parsed.ok ? ctx.t('JSON object with the layout parameters') : ctx.t(parsed.error)}
                        onChange={e => setParamsText(e.target.value)}
                        slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: 'monospace' } } }}
                    />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        fullWidth
                        disabled
                        sx={FIELD_SX}
                        label={ctx.t('Pages')}
                        value={ctx.t('Follows in a later version')}
                    />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        fullWidth
                        disabled
                        sx={FIELD_SX}
                        label={ctx.t('Quiet time')}
                        value={ctx.t('Follows in a later version')}
                    />
                </Grid>
            </Grid>
            {blocked ? (
                <Alert
                    severity="warning"
                    sx={{ mt: 2 }}
                >
                    {ctx.t('Writing blocked. The assignment is not saved.')}
                </Alert>
            ) : null}
            {probe ? (
                <Alert
                    severity={probe.severity}
                    sx={{ mt: 2 }}
                >
                    {probe.text}
                </Alert>
            ) : null}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                <Button
                    variant="contained"
                    startIcon={<SaveIcon />}
                    disabled={busy || !parsed.ok || !layout}
                    onClick={() => void save()}
                    sx={{ minHeight: 44 }}
                >
                    {dirty ? ctx.t('Save assignment *') : ctx.t('Save assignment')}
                </Button>
                <Button
                    variant="outlined"
                    startIcon={<SendIcon />}
                    disabled={busy || dirty || !saved.layout}
                    onClick={() => void sendProbe()}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Send probe')}
                </Button>
            </Box>
        </Box>
    );
}

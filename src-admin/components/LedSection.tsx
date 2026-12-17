import type React from 'react';
import { useState } from 'react';
import { Alert, Box, Button, FormControlLabel, Grid, MenuItem, Switch, TextField, Typography } from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import type { SetTagActionsAnswer, TagActionsView } from '../../src/lib/ui/ui-types';
import { request } from './api';
import { ConditionEditor } from './editor/ConditionEditor';
import type { FeedbackMessage } from './Feedback';
import {
    formToLed,
    LED_COLORS,
    LED_MAX_COUNT,
    LED_SPEEDS,
    ledErrors,
    ledPattern,
    ledToForm,
    saveErrorText,
    type LedForm,
} from './logic/tag-actions';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

/** Properties of the section "LED". */
export interface LedSectionProps {
    ctx: UiContext;
    mac: string;
    led: NonNullable<TagActionsView['led']>;
    onMessage: (message: FeedbackMessage) => void;
    onSaved: (actions: TagActionsView | undefined) => void;
}

/**
 * LED of a tag: flash now, stop, and the rule "flash while a condition holds".
 *
 * @param props tag, stored rule and handlers
 * @returns the section
 */
export default function LedSection(props: LedSectionProps): React.JSX.Element {
    const { ctx, led } = props;
    const [form, setForm] = useState(() => ledToForm(led.rule));
    const [saved, setSaved] = useState(() => JSON.stringify(formToLed(form)));
    const [busy, setBusy] = useState(false);
    const errors = ledErrors(form);
    const rule = formToLed(form);
    const dirty = JSON.stringify(rule) !== saved;
    const update = (patch: Partial<LedForm>): void => setForm(prev => ({ ...prev, ...patch }));

    const run = async (command: string, message: object, done: string): Promise<SetTagActionsAnswer> => {
        setBusy(true);
        const answer = await request<SetTagActionsAnswer>(ctx, command, { mac: props.mac, ...message });
        setBusy(false);
        props.onMessage(
            answer.ok ? { severity: 'success', text: done } : { severity: 'error', text: saveErrorText(answer, ctx.t) },
        );
        return answer;
    };

    const save = async (): Promise<void> => {
        const answer = await run('setTagActions', { led: rule, ledBefore: led.stored }, ctx.t('LED rule saved'));
        if (answer.ok) {
            setSaved(JSON.stringify(rule));
            props.onSaved(answer.actions);
        }
    };

    return (
        <Box data-testid="tag-led">
            <Typography variant="subtitle2">{ctx.t('LED')}</Typography>
            <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mb: 2 }}
            >
                {ctx.t('The tag gets LED commands with its next check-in, one after the other with the images.')}
            </Typography>
            <Grid
                container
                spacing={2}
            >
                <Grid size={{ xs: 12, sm: 4 }}>
                    <TextField
                        select
                        fullWidth
                        sx={FIELD_SX}
                        label={ctx.t('Colour')}
                        value={form.color}
                        onChange={event => update({ color: event.target.value })}
                    >
                        {LED_COLORS.map(color => (
                            <MenuItem
                                key={color.value}
                                value={color.value}
                            >
                                {ctx.t(color.label)}
                            </MenuItem>
                        ))}
                        {LED_COLORS.some(color => color.value === form.color) ? null : (
                            <MenuItem value={form.color}>{form.color}</MenuItem>
                        )}
                    </TextField>
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                    <TextField
                        select
                        fullWidth
                        sx={FIELD_SX}
                        label={ctx.t('Flashes')}
                        value={form.count}
                        onChange={event => update({ count: Number(event.target.value) })}
                    >
                        {Array.from({ length: LED_MAX_COUNT }, (_unused, index) => (
                            <MenuItem
                                key={index + 1}
                                value={index + 1}
                            >
                                {index + 1}
                            </MenuItem>
                        ))}
                    </TextField>
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                    <TextField
                        select
                        fullWidth
                        sx={FIELD_SX}
                        label={ctx.t('Speed')}
                        value={form.speed}
                        onChange={event => update({ speed: Number(event.target.value) })}
                    >
                        {LED_SPEEDS.map(speed => (
                            <MenuItem
                                key={speed.value}
                                value={speed.value}
                            >
                                {ctx.t(speed.label)}
                            </MenuItem>
                        ))}
                        {LED_SPEEDS.some(speed => speed.value === form.speed) ? null : (
                            <MenuItem value={form.speed}>{`${form.speed} ms`}</MenuItem>
                        )}
                    </TextField>
                </Grid>
            </Grid>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                <Button
                    variant="outlined"
                    disabled={busy}
                    data-testid="tag-led-flash"
                    onClick={() => void run('led', ledPattern(form), ctx.t('Command sent: %s', ctx.t('Flash now')))}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Flash now')}
                </Button>
                <Button
                    variant="outlined"
                    disabled={busy}
                    data-testid="tag-led-stop"
                    onClick={() => void run('ledStop', {}, ctx.t('Command sent: %s', ctx.t('Stop flashing')))}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Stop flashing')}
                </Button>
            </Box>
            <FormControlLabel
                sx={{ minHeight: 44, mt: 1 }}
                control={
                    <Switch
                        checked={form.ruleOn}
                        data-testid="tag-led-rule"
                        onChange={event => update({ ruleOn: event.target.checked })}
                    />
                }
                label={ctx.t('Flash while a condition holds')}
            />
            {form.ruleOn ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                    >
                        {ctx.t(
                            'A press of a button means seen: the LED stays off until the condition was false once. The flashing uses the battery.',
                        )}
                    </Typography>
                    {led.needsVersion !== null ? (
                        <Alert severity="info">
                            {ctx.t(
                                'With this tag firmware a pattern plays only until the next check-in. From version %s on it plays to its end and stops by itself after a press.',
                                led.needsVersion,
                            )}
                        </Alert>
                    ) : led.playsOn ? null : (
                        <Alert severity="info">
                            {ctx.t(
                                'This tag plays short patterns of about two minutes with gaps between them and may not stop before their end.',
                            )}
                        </Alert>
                    )}
                    <ConditionEditor
                        ctx={ctx}
                        value={form.when}
                        params={undefined}
                        statesOnly
                        onChange={when => update({ when })}
                    />
                    {errors.when ? (
                        <Typography
                            variant="caption"
                            color="error"
                        >
                            {ctx.t(errors.when)}
                        </Typography>
                    ) : null}
                    <TextField
                        fullWidth
                        sx={FIELD_SX}
                        label={ctx.t('At most per day (min)')}
                        value={form.maxMinutes}
                        error={!!errors.maxMinutes}
                        helperText={
                            errors.maxMinutes
                                ? ctx.t(errors.maxMinutes)
                                : ctx.t('Flashed today: %s min', led.minutesToday)
                        }
                        onChange={event => update({ maxMinutes: event.target.value })}
                    />
                    <FormControlLabel
                        sx={{ minHeight: 44 }}
                        control={
                            <Switch
                                checked={form.quiet}
                                onChange={event => update({ quiet: event.target.checked })}
                            />
                        }
                        label={ctx.t('No flashing in the quiet time of the tag')}
                    />
                </Box>
            ) : null}
            <Box>
                <Button
                    variant="contained"
                    startIcon={<SaveIcon />}
                    disabled={busy || !dirty || Object.keys(errors).length > 0}
                    data-testid="tag-led-save"
                    onClick={() => void save()}
                    sx={{ minHeight: 44, mt: 1 }}
                >
                    {ctx.t('Save LED rule')}
                </Button>
            </Box>
        </Box>
    );
}

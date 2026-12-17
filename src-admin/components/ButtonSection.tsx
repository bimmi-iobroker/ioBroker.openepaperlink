import type React from 'react';
import { useEffect, useState } from 'react';
import {
    Accordion,
    AccordionDetails,
    AccordionSummary,
    Alert,
    Box,
    Button,
    FormControlLabel,
    Grid,
    MenuItem,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SaveIcon from '@mui/icons-material/Save';
import type {
    GetNotifyInstancesAnswer,
    SendTestMessageAnswer,
    TagActionsView,
    SetTagActionsAnswer,
} from '../../src/lib/ui/ui-types';
import { request } from './api';
import { StateField } from './editor/PropertyFields';
import type { FeedbackMessage } from './Feedback';
import { useLatest } from './hooks';
import {
    buttonErrors,
    buttonToForm,
    formsToButtons,
    messageOf,
    pressLimitError,
    saveErrorText,
    type ButtonForm,
} from './logic/tag-actions';
import TimeText from './TimeText';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

type Buttons = NonNullable<TagActionsView['buttons']>;

/** Properties of the section "Buttons". */
export interface ButtonSectionProps {
    ctx: UiContext;
    mac: string;
    buttons: Buttons;
    sendsTodayPress: number;
    onMessage: (message: FeedbackMessage) => void;
    onSaved: (actions: TagActionsView | undefined) => void;
}

/**
 * What the buttons of a tag do: acknowledge, write a data point, send a message.
 *
 * @param props tag, stored actions and handlers
 * @returns the section
 */
export default function ButtonSection(props: ButtonSectionProps): React.JSX.Element {
    const { ctx, buttons } = props;
    const ctxRef = useLatest(ctx);
    const [forms, setForms] = useState(() => buttons.list.map(entry => buttonToForm(entry.button, entry.action)));
    const [limit, setLimit] = useState(buttons.maxPressSendsPerDay === null ? '' : String(buttons.maxPressSendsPerDay));
    const [saved, setSaved] = useState(() => JSON.stringify(formsToButtons(forms, limit)));
    const [instances, setInstances] = useState<GetNotifyInstancesAnswer['instances']>([]);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void request<GetNotifyInstancesAnswer>(ctxRef.current, 'getNotifyInstances').then(answer => {
            if (!cancelled && answer.ok) {
                setInstances(answer.instances);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [ctxRef]);

    const current = formsToButtons(forms, limit);
    const dirty = JSON.stringify(current) !== saved;
    const valid = forms.every(form => Object.keys(buttonErrors(form)).length === 0) && pressLimitError(limit) === '';
    const now = Date.now();

    const update = (button: number, patch: Partial<ButtonForm>): void =>
        setForms(prev => prev.map(form => (form.button === button ? { ...form, ...patch } : form)));

    const save = async (): Promise<void> => {
        setBusy(true);
        const answer = await request<SetTagActionsAnswer>(ctx, 'setTagActions', {
            mac: props.mac,
            buttons: current,
            buttonsBefore: buttons.stored,
        });
        setBusy(false);
        if (!answer.ok) {
            props.onMessage({ severity: 'error', text: saveErrorText(answer, ctx.t) });
            return;
        }
        setSaved(JSON.stringify(current));
        props.onMessage({ severity: 'success', text: ctx.t('Buttons saved') });
        props.onSaved(answer.actions);
    };

    const test = async (form: ButtonForm): Promise<void> => {
        setBusy(true);
        const answer = await request<SendTestMessageAnswer>(ctx, 'sendTestMessage', {
            mac: props.mac,
            button: form.button,
            message: messageOf(form),
        });
        setBusy(false);
        props.onMessage(
            !answer.ok
                ? { severity: 'error', text: answer.error ?? ctx.t('Unknown error') }
                : answer.confirmed
                  ? { severity: 'success', text: ctx.t('Test message sent') }
                  : { severity: 'info', text: ctx.t('Test message handed over, %s did not confirm it', form.instance) },
        );
    };

    return (
        <Box data-testid="tag-buttons">
            <Typography variant="subtitle2">{ctx.t('Buttons')}</Typography>
            <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mb: 1 }}
            >
                {ctx.t(
                    'A press also draws the assigned layout again. The tag does not report how many buttons it has; further buttons appear here after their first press.',
                )}
            </Typography>
            {buttons.lastError ? (
                <Alert
                    severity="warning"
                    sx={{ mb: 1 }}
                >
                    {ctx.t('Last error: %s', buttons.lastError)}
                </Alert>
            ) : null}
            {forms.map(form => {
                const errors = buttonErrors(form);
                const lastPress = buttons.list.find(entry => entry.button === form.button)?.lastPress ?? null;
                return (
                    <Accordion
                        key={form.button}
                        variant="outlined"
                        disableGutters
                        defaultExpanded={form.acknowledge || form.setOn || form.messageOn}
                        data-testid={`tag-button-${form.button}`}
                    >
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                            <Box>
                                <Typography>{ctx.t('Button %s', form.button)}</Typography>
                                <Typography
                                    variant="caption"
                                    color="text.secondary"
                                >
                                    {ctx.t('Last press:')}{' '}
                                    <TimeText
                                        ctx={ctx}
                                        ts={lastPress}
                                        now={now}
                                        past
                                    />
                                </Typography>
                            </Box>
                        </AccordionSummary>
                        <AccordionDetails sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                            <FormControlLabel
                                sx={{ minHeight: 44 }}
                                control={
                                    <Switch
                                        checked={form.acknowledge}
                                        data-testid={`tag-button-${form.button}-acknowledge`}
                                        onChange={event => update(form.button, { acknowledge: event.target.checked })}
                                    />
                                }
                                label={ctx.t('Acknowledge (stores the time of the press)')}
                            />
                            <FormControlLabel
                                sx={{ minHeight: 44 }}
                                control={
                                    <Switch
                                        checked={form.setOn}
                                        data-testid={`tag-button-${form.button}-set`}
                                        onChange={event => update(form.button, { setOn: event.target.checked })}
                                    />
                                }
                                label={ctx.t('Set a data point')}
                            />
                            {form.setOn ? (
                                <Grid
                                    container
                                    spacing={2}
                                >
                                    <Grid size={12}>
                                        <StateField
                                            ctx={ctx}
                                            value={form.setId}
                                            onChange={setId => update(form.button, { setId })}
                                        />
                                    </Grid>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField
                                            select
                                            fullWidth
                                            sx={FIELD_SX}
                                            label={ctx.t('Action')}
                                            value={form.setMode}
                                            onChange={event =>
                                                update(form.button, {
                                                    setMode: event.target.value as ButtonForm['setMode'],
                                                })
                                            }
                                        >
                                            <MenuItem value="toggle">{ctx.t('Toggle')}</MenuItem>
                                            <MenuItem value="value">{ctx.t('Write a value')}</MenuItem>
                                        </TextField>
                                    </Grid>
                                    {form.setMode === 'value' ? (
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <TextField
                                                fullWidth
                                                sx={FIELD_SX}
                                                label={ctx.t('Value')}
                                                value={form.setValue}
                                                error={!!errors.setValue}
                                                helperText={errors.setValue ? ctx.t(errors.setValue) : ''}
                                                onChange={event =>
                                                    update(form.button, { setValue: event.target.value })
                                                }
                                            />
                                        </Grid>
                                    ) : null}
                                </Grid>
                            ) : null}
                            <FormControlLabel
                                sx={{ minHeight: 44 }}
                                control={
                                    <Switch
                                        checked={form.messageOn}
                                        data-testid={`tag-button-${form.button}-message`}
                                        onChange={event => update(form.button, { messageOn: event.target.checked })}
                                    />
                                }
                                label={ctx.t('Send a message')}
                            />
                            {form.messageOn ? (
                                <Grid
                                    container
                                    spacing={2}
                                >
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField
                                            select
                                            fullWidth
                                            sx={FIELD_SX}
                                            label={ctx.t('Messaging instance')}
                                            value={form.instance}
                                            error={!!errors.instance}
                                            helperText={
                                                instances.length === 0
                                                    ? ctx.t('No supported messaging adapter installed')
                                                    : errors.instance
                                                      ? ctx.t(errors.instance)
                                                      : ''
                                            }
                                            onChange={event => update(form.button, { instance: event.target.value })}
                                        >
                                            {(form.instance && !instances.some(entry => entry.id === form.instance)
                                                ? [{ id: form.instance, alive: false }, ...instances]
                                                : instances
                                            ).map(entry => (
                                                <MenuItem
                                                    key={entry.id}
                                                    value={entry.id}
                                                >
                                                    {entry.alive ? entry.id : ctx.t('%s (not running)', entry.id)}
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                    </Grid>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField
                                            fullWidth
                                            sx={FIELD_SX}
                                            label={ctx.t('Recipient')}
                                            value={form.recipient}
                                            helperText={ctx.t('Empty = default of the messaging adapter')}
                                            onChange={event => update(form.button, { recipient: event.target.value })}
                                        />
                                    </Grid>
                                    <Grid size={12}>
                                        <TextField
                                            fullWidth
                                            multiline
                                            label={ctx.t('Text')}
                                            value={form.text}
                                            error={!!errors.text}
                                            helperText={
                                                errors.text
                                                    ? ctx.t(errors.text)
                                                    : ctx.t(
                                                          'Placeholders: {{tag}}, {{button}}, {{time}}, {{date}}, {{state:id}}',
                                                      )
                                            }
                                            onChange={event => update(form.button, { text: event.target.value })}
                                        />
                                    </Grid>
                                    <Grid size={12}>
                                        <Button
                                            variant="outlined"
                                            disabled={busy || !!errors.instance || !!errors.text}
                                            data-testid={`tag-button-${form.button}-test`}
                                            onClick={() => void test(form)}
                                            sx={{ minHeight: 44 }}
                                        >
                                            {ctx.t('Send test message')}
                                        </Button>
                                    </Grid>
                                </Grid>
                            ) : null}
                        </AccordionDetails>
                    </Accordion>
                );
            })}
            <TextField
                fullWidth
                sx={{ ...FIELD_SX, mt: 2 }}
                label={ctx.t('Images after a press above the daily limit')}
                value={limit}
                error={pressLimitError(limit) !== ''}
                helperText={
                    pressLimitError(limit)
                        ? ctx.t(pressLimitError(limit))
                        : ctx.t(
                              'Per day, empty = instance value. Used today: %s. Beyond it the image comes on the next day; actions and messages always run.',
                              props.sendsTodayPress,
                          )
                }
                onChange={event => setLimit(event.target.value)}
            />
            <Button
                variant="contained"
                startIcon={<SaveIcon />}
                disabled={busy || !valid || !dirty}
                data-testid="tag-buttons-save"
                onClick={() => void save()}
                sx={{ minHeight: 44, mt: 2 }}
            >
                {ctx.t('Save buttons')}
            </Button>
        </Box>
    );
}

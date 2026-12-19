import type React from 'react';
import { useState } from 'react';
import {
    Alert,
    Box,
    Checkbox,
    FormControlLabel,
    Grid,
    IconButton,
    MenuItem,
    TextField,
    Tooltip,
    useTheme,
} from '@mui/material';
import ListIcon from '@mui/icons-material/List';
import { DialogSelectID, type Connection, type IobTheme } from '@iobroker/gui-components';
import {
    AP_MAXSLEEP_MIN,
    DEFAULT_DEBOUNCE_SEC,
    DEFAULT_MAX_SENDS_PER_DAY,
    dailyLimitOfTrigger,
    estimateSendsPerDay,
    exceedsDailyLimit,
    formToTrigger,
    splitSendsToday,
    triggerRate,
    type TriggerError,
    type TriggerField,
    type TriggerForm,
    type TriggerLimits,
} from './logic/trigger-form';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

function errorText(ctx: UiContext, error: TriggerError | undefined): string | undefined {
    if (!error) {
        return undefined;
    }
    const args = (error.args ?? []).map(arg => (typeof arg === 'string' ? ctx.t(arg) : arg));
    return ctx.t(error.key, ...args);
}

function WatchSelect(props: { ctx: UiContext; onPick: (id: string) => void }): React.JSX.Element {
    const { ctx } = props;
    const theme = useTheme();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Tooltip title={ctx.t('Add data point')}>
                <IconButton
                    data-testid="tag-trigger-watch-select"
                    aria-label={ctx.t('Add data point')}
                    onClick={() => setOpen(true)}
                    sx={{ width: 44, height: 44, flexShrink: 0 }}
                >
                    <ListIcon />
                </IconButton>
            </Tooltip>
            {open ? (
                <DialogSelectID
                    dialogName="openepaperlink.watch"
                    imagePrefix="../.."
                    socket={ctx.socket as unknown as Connection}
                    theme={theme as unknown as IobTheme}
                    themeType={ctx.themeType}
                    lang={ctx.lang}
                    selected=""
                    onClose={() => setOpen(false)}
                    onOk={selected => {
                        const id = Array.isArray(selected) ? selected[0] : selected;
                        if (id) {
                            props.onPick(id);
                        }
                        setOpen(false);
                    }}
                />
            ) : null}
        </>
    );
}

/**
 * Trigger section of the tag dialog (3.9): mode, debounce, minimum interval (empty = instance value), interval or
 * cron, quiet time and "time alone triggers"; the daily limit of the instance as hint.
 *
 * @param props context, form, limits and handler
 * @param props.ctx UI context
 * @param props.form form fields
 * @param props.limits instance limits
 * @param props.sendsToday sends of the tag today (`content.sendsToday`), shown next to the daily limit
 * @param props.sendsTodayAuto automatic sends of the tag today (`content.sendsTodayAuto`), part of `sendsToday`
 * @param props.chartBucketMs shortest bucket of the charts of the layout in ms, 0 without a chart
 * @param props.page trigger of a page 2 to n: without quiet time and daily limit, which come from page 1
 * @param props.onChange called with the changed form
 * @returns the fields
 */
export default function TriggerFields(props: {
    ctx: UiContext;
    form: TriggerForm;
    limits: TriggerLimits;
    sendsToday?: number;
    sendsTodayAuto?: number | null;
    chartBucketMs?: number;
    page?: boolean;
    onChange: (form: TriggerForm) => void;
}): React.JSX.Element {
    const { ctx, form, limits } = props;
    const result = formToTrigger(form, limits);
    const errors: Partial<Record<TriggerField, TriggerError>> = result.ok ? {} : result.errors;
    const set = (patch: Partial<TriggerForm>): void => props.onChange({ ...form, ...patch });
    const instanceMin = limits.minIntervalMin ?? 0;
    const maxPerDay = limits.maxSendsPerDay ?? DEFAULT_MAX_SENDS_PER_DAY;
    const automatic = form.mode !== 'command';
    const sends = splitSendsToday(props.sendsToday, props.sendsTodayAuto);
    const rate = result.ok ? triggerRate(result.trigger, limits, props.chartBucketMs ?? 0) : [];
    const text = (
        field: TriggerField,
        label: string,
        hint: string,
        extra: { type?: string; placeholder?: string } = {},
    ): React.JSX.Element => (
        <TextField
            fullWidth
            sx={FIELD_SX}
            label={label}
            value={form[field]}
            type={extra.type ?? 'number'}
            placeholder={extra.placeholder}
            error={!!errors[field]}
            helperText={errorText(ctx, errors[field]) ?? hint}
            slotProps={{ htmlInput: { 'data-testid': `tag-trigger-${field}`, spellCheck: false } }}
            onChange={event => set({ [field]: event.target.value })}
        />
    );
    return (
        <Grid
            container
            spacing={2}
            data-testid="tag-trigger"
        >
            <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                    select
                    fullWidth
                    sx={FIELD_SX}
                    label={ctx.t('Trigger')}
                    value={form.mode}
                    slotProps={{ htmlInput: { 'data-testid': 'tag-trigger-mode' } }}
                    onChange={event => set({ mode: event.target.value as TriggerForm['mode'] })}
                >
                    <MenuItem value="change">{ctx.t('On change')}</MenuItem>
                    <MenuItem value="interval">{ctx.t('In an interval')}</MenuItem>
                    <MenuItem value="command">{ctx.t('Only by command')}</MenuItem>
                </TextField>
            </Grid>
            {form.mode === 'change' ? (
                <>
                    <Grid size={{ xs: 12, sm: 6 }}>
                        {text(
                            'debounceSec',
                            ctx.t('Collection pause (s)'),
                            ctx.t('Empty = %s s; waits for further changes before rendering', DEFAULT_DEBOUNCE_SEC),
                        )}
                    </Grid>
                    <Grid size={12}>
                        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
                            <TextField
                                fullWidth
                                multiline
                                minRows={1}
                                sx={FIELD_SX}
                                label={ctx.t('Triggering states')}
                                value={form.watch}
                                error={!!errors.watch}
                                helperText={
                                    errorText(ctx, errors.watch) ??
                                    ctx.t('One state id per line; empty = every state of the layout triggers')
                                }
                                slotProps={{ htmlInput: { 'data-testid': 'tag-trigger-watch', spellCheck: false } }}
                                onChange={event => set({ watch: event.target.value })}
                            />
                            <WatchSelect
                                ctx={ctx}
                                onPick={id => {
                                    const current = form.watch.trim();
                                    const ids = current.split(/[\n,]/).map(entry => entry.trim());
                                    if (!ids.includes(id)) {
                                        set({ watch: current ? `${current}\n${id}` : id });
                                    }
                                }}
                            />
                        </Box>
                    </Grid>
                </>
            ) : null}
            {form.mode === 'interval' ? (
                <>
                    <Grid size={{ xs: 12, sm: 6 }}>
                        <TextField
                            select
                            fullWidth
                            sx={FIELD_SX}
                            label={ctx.t('Schedule')}
                            value={form.schedule}
                            slotProps={{ htmlInput: { 'data-testid': 'tag-trigger-schedule' } }}
                            onChange={event => set({ schedule: event.target.value as TriggerForm['schedule'] })}
                        >
                            <MenuItem value="minutes">{ctx.t('Every n minutes')}</MenuItem>
                            <MenuItem value="cron">{ctx.t('Cron expression')}</MenuItem>
                        </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                        {form.schedule === 'minutes'
                            ? text('intervalMin', ctx.t('Interval (min)'), ctx.t('Sent only when the result changed'))
                            : text(
                                  'cron',
                                  ctx.t('Cron'),
                                  ctx.t('minute hour day month weekday, e.g. */15 6-22 * * *'),
                                  {
                                      type: 'text',
                                      placeholder: '*/15 * * * *',
                                  },
                              )}
                    </Grid>
                </>
            ) : null}
            {automatic ? (
                <>
                    <Grid size={{ xs: 12, sm: 6 }}>
                        {text(
                            'minIntervalMin',
                            ctx.t('Minimum interval (min)'),
                            instanceMin > 0
                                ? ctx.t('Empty = instance value (%s min); only longer values take effect', instanceMin)
                                : ctx.t(
                                      'Empty = the longest sleep time set at the AP (usually %s min)',
                                      AP_MAXSLEEP_MIN,
                                  ),
                        )}
                    </Grid>
                    {props.page ? null : (
                        <Grid size={{ xs: 12, sm: 6 }}>
                            {text(
                                'maxPerDay',
                                ctx.t('At most per day'),
                                sends.counted
                                    ? ctx.t(
                                          'Empty = instance value (%s). Sent today: %s automatically, %s by hand (probe, editor, command). Both count; at the limit the automatic sends stop until midnight.',
                                          maxPerDay,
                                          sends.auto,
                                          sends.byHand,
                                      )
                                    : ctx.t(
                                          'Empty = instance value (%s). Sent today: %s; automatic sends today not counted yet. Every send counts; at the limit the automatic sends stop until midnight.',
                                          maxPerDay,
                                          sends.total,
                                      ),
                            )}
                        </Grid>
                    )}
                    {props.page ? null : (
                        <Grid size={12}>
                            <FormControlLabel
                                control={
                                    <Checkbox
                                        checked={form.quiet}
                                        slotProps={{ input: { 'aria-label': ctx.t('Quiet time') } }}
                                        data-testid="tag-trigger-quiet"
                                        onChange={event => set({ quiet: event.target.checked })}
                                    />
                                }
                                label={ctx.t('Quiet time (no automatic sends, caught up afterwards)')}
                                sx={{ minHeight: 44 }}
                            />
                        </Grid>
                    )}
                    {form.quiet && !props.page ? (
                        <>
                            <Grid size={{ xs: 6, sm: 3 }}>
                                {text('quietFrom', ctx.t('From'), 'HH:MM', { type: 'time' })}
                            </Grid>
                            <Grid size={{ xs: 6, sm: 3 }}>
                                {text('quietTo', ctx.t('To'), 'HH:MM', { type: 'time' })}
                            </Grid>
                        </>
                    ) : null}
                    <Grid size={12}>
                        <FormControlLabel
                            control={
                                <Checkbox
                                    checked={form.timeOnly}
                                    data-testid="tag-trigger-time-only"
                                    onChange={event => set({ timeOnly: event.target.checked })}
                                />
                            }
                            label={ctx.t('Time alone triggers (a send also when only a time in the layout changed)')}
                            sx={{ minHeight: 44 }}
                        />
                    </Grid>
                </>
            ) : null}
            {rate.length > 0 ? (
                <Grid size={12}>
                    <Alert
                        severity="info"
                        data-testid="tag-trigger-rate"
                    >
                        {rate.map(line => errorText(ctx, line)).join(' ')}
                    </Alert>
                </Grid>
            ) : null}
            <Grid size={12}>
                {props.page ? (
                    <Alert
                        severity="info"
                        data-testid="tag-page-trigger-limit"
                    >
                        {ctx.t('Quiet time and daily limit of page 1 apply to every page.')}
                    </Alert>
                ) : result.ok && exceedsDailyLimit(result.trigger, limits) ? (
                    <Alert
                        severity="warning"
                        data-testid="tag-trigger-limit"
                    >
                        {ctx.t(
                            'Up to about %s sends per day, more than the daily limit of %s: later changes of the day are only sent by command.',
                            estimateSendsPerDay(result.trigger, limits) ?? 0,
                            dailyLimitOfTrigger(result.trigger, limits),
                        )}
                    </Alert>
                ) : (
                    <Alert
                        severity="info"
                        data-testid="tag-trigger-limit"
                    >
                        {result.ok && result.trigger.maxPerDay !== undefined
                            ? ctx.t(
                                  'Daily limit of this tag: at most %s sends a day. Every send counts, also probe, editor and command; at the limit the automatic sends stop until midnight, and cmd.send without new content.',
                                  result.trigger.maxPerDay,
                              )
                            : ctx.t(
                                  'Daily limit: at most %s sends per tag and day (instance setting). Every send counts, also probe, editor and command; at the limit the automatic sends stop, and cmd.send without new content.',
                                  maxPerDay,
                              )}
                    </Alert>
                )}
            </Grid>
        </Grid>
    );
}

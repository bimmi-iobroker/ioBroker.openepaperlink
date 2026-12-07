import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Alert,
    Autocomplete,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    Grid,
    LinearProgress,
    MenuItem,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import type {
    ApFieldSchema,
    ApView,
    GetApConfigAnswer,
    GetFontsAnswer,
    RebootApAnswer,
    SetApConfigAnswer,
} from '../../src/lib/ui/ui-types';
import { request } from './api';
import ConfirmDialog from './ConfirmDialog';
import { useFontUpload } from './FontUpload';
import Feedback, { type FeedbackMessage } from './Feedback';
import { useIsPhone, useLatest, useNow } from './hooks';
import { changedApKeys, validateApValues, type ApValues } from './logic/ap-form';
import {
    TIMEZONES,
    apFieldLabel,
    apOptions,
    hourLabel,
    isTranslatableLabel,
    quietHoursOff,
    subGhzRegion,
    timezoneLabel,
} from './logic/ap-labels';
import { formatBytes } from './logic/format';
import TimeText from './TimeText';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };
const HOURS = Array.from({ length: 24 }, (_v, hour) => hour);

/**
 * Settings of one access point like in its configuration tab.
 *
 * @param props AP key and close handler
 * @param props.ctx UI context
 * @param props.apKey AP key
 * @param props.onClose called with true if something was written
 * @returns the dialog
 */
export default function ApSettingsDialog(props: {
    ctx: UiContext;
    apKey: string;
    onClose: (changed: boolean) => void;
}): React.JSX.Element {
    const { ctx, apKey } = props;
    const ctxRef = useLatest(ctx);
    const phone = useIsPhone();
    const now = useNow();
    const [config, setConfig] = useState<GetApConfigAnswer | null>(null);
    const [base, setBase] = useState<ApValues>({});
    const [values, setValues] = useState<ApValues>({});
    const [busy, setBusy] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [result, setResult] = useState<FeedbackMessage | null>(null);
    const resultRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (result) {
            resultRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
    }, [result]);
    const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
    const [needConfirm, setNeedConfirm] = useState<string[] | null>(null);
    const [askReboot, setAskReboot] = useState(false);
    const [message, setMessage] = useState<FeedbackMessage | null>(null);
    const [changed, setChanged] = useState(false);

    const label = (text: string): string => (isTranslatableLabel(text) ? ctx.t(text) : text);
    const fieldLabel = (key: string): string => ctx.t(apFieldLabel(key));

    const load = useCallback(
        async (live: boolean): Promise<void> => {
            setBusy(true);
            const message: Record<string, unknown> = { ap: apKey };
            if (live) {
                message.live = true;
            }
            const answer = await request<GetApConfigAnswer>(ctxRef.current, 'getApConfig', message);
            setBusy(false);
            if (!answer.ok) {
                if (live) {
                    setMessage({ severity: 'error', text: answer.error ?? ctxRef.current.t('Unknown error') });
                } else {
                    setLoadError(answer.error ?? ctxRef.current.t('Unknown error'));
                }
                return;
            }
            setLoadError('');
            setConfig(answer);
            setBase(answer.values);
            setValues(answer.values);
            setServerErrors({});
        },
        [apKey, ctxRef],
    );

    useEffect(() => {
        void load(false);
    }, [load]);

    const schema: ApFieldSchema[] = config?.schema ?? [];
    const localErrors = validateApValues(schema, values);
    const errors = { ...serverErrors, ...localErrors };
    const dirtyKeys = changedApKeys(schema, base, values);
    const writable = config?.writable !== false;

    const setValue = (key: string, value: string | number): void => {
        setValues(prev => ({ ...prev, [key]: value }));
        setServerErrors(prev => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
    };

    const save = async (confirm?: string[]): Promise<void> => {
        if (Object.keys(localErrors).length) {
            setResult({ severity: 'error', text: ctx.t('Please correct the marked fields') });
            return;
        }
        setBusy(true);
        const keys = new Set(dirtyKeys);
        if (keys.has('sleeptime1') || keys.has('sleeptime2')) {
            keys.add('sleeptime1');
            keys.add('sleeptime2');
        }
        const changedValues = Object.fromEntries([...keys].filter(key => key in values).map(key => [key, values[key]]));
        const message: Record<string, unknown> = { ap: apKey, values: changedValues };
        if (confirm) {
            message.confirm = confirm;
        }
        const answer = await request<SetApConfigAnswer>(ctx, 'setApConfig', message);
        setBusy(false);
        if (answer.code === 'confirm' && answer.needConfirm?.length) {
            setNeedConfirm(answer.needConfirm);
            return;
        }
        if (answer.code === 'blocked') {
            setResult({ severity: 'warning', text: ctx.t('Writing blocked (development lock)') });
            return;
        }
        if (answer.code === 'invalid' || answer.invalid) {
            setServerErrors(answer.invalid ?? {});
        }
        if (!answer.ok && !answer.mismatch?.length) {
            setResult({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            return;
        }
        const saved = answer.values ?? values;
        setBase(saved);
        setValues(saved);
        setChanged(true);
        const sent = (answer.sent ?? []).map(fieldLabel);
        if (answer.mismatch?.length) {
            setResult({
                severity: 'warning',
                text: ctx.t(
                    'Sent: %s. The AP reports different values for: %s',
                    sent.join(', '),
                    answer.mismatch.map(fieldLabel).join(', '),
                ),
            });
        } else if (sent.length) {
            setResult({ severity: 'success', text: ctx.t('Sent: %s', sent.join(', ')) });
        } else {
            setResult({ severity: 'info', text: ctx.t('No changes') });
        }
    };

    const reboot = async (): Promise<void> => {
        setAskReboot(false);
        setBusy(true);
        const answer = await request<RebootApAnswer>(ctx, 'rebootAp', { ap: apKey, confirm: true });
        setBusy(false);
        if (answer.code === 'blocked') {
            setMessage({ severity: 'warning', text: ctx.t('Writing blocked (development lock)') });
        } else if (!answer.ok) {
            setMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
        } else {
            setMessage({ severity: 'success', text: ctx.t('Reboot sent') });
        }
    };

    const fieldHint = (key: string): string | undefined => {
        if (key === 'sleeptime2' && quietHoursOff(values.sleeptime1, values.sleeptime2)) {
            return ctx.t('Same hour = off');
        }
        if (key === 'subghzchannel' && subGhzRegion(values.subghzchannel) === 'us') {
            return ctx.t('US band, not allowed in Europe');
        }
        return undefined;
    };

    const renderField = (field: ApFieldSchema): React.JSX.Element => {
        const value = values[field.key];
        const error = errors[field.key];
        const helperText = error ? ctx.t(error) : fieldHint(field.key);
        const common = {
            fullWidth: true,
            sx: FIELD_SX,
            label: fieldLabel(field.key),
            error: !!error,
            disabled: !writable,
        };
        switch (field.kind) {
            case 'select': {
                const options = apOptions(field.key, field.options ?? []);
                const current = Number(value);
                if (value !== undefined && !options.some(o => o.value === current)) {
                    options.unshift({ value: current, label: String(value) });
                }
                return (
                    <TextField
                        {...common}
                        select
                        value={value === undefined ? '' : current}
                        helperText={helperText}
                        onChange={e => setValue(field.key, Number(e.target.value))}
                    >
                        {options.map(option => (
                            <MenuItem
                                key={option.value}
                                value={option.value}
                            >
                                {label(option.label)}
                            </MenuItem>
                        ))}
                    </TextField>
                );
            }
            case 'hour':
                return (
                    <TextField
                        {...common}
                        select
                        value={value === undefined ? '' : Number(value)}
                        helperText={helperText}
                        onChange={e => setValue(field.key, Number(e.target.value))}
                    >
                        {HOURS.map(hour => (
                            <MenuItem
                                key={hour}
                                value={hour}
                            >
                                {hourLabel(hour)}
                            </MenuItem>
                        ))}
                    </TextField>
                );
            case 'timezone': {
                const text = value === undefined ? '' : String(value);
                const known = timezoneLabel(text);
                return (
                    <Autocomplete
                        freeSolo
                        disabled={!writable}
                        options={TIMEZONES.map(zone => zone.value)}
                        inputValue={text}
                        onInputChange={(_e, next) => setValue(field.key, next)}
                        renderOption={(optionProps, option) => {
                            const { key, ...rest } = optionProps;
                            return (
                                <li
                                    key={key}
                                    {...rest}
                                >
                                    <Box>
                                        <Typography variant="body2">{ctx.t(timezoneLabel(option))}</Typography>
                                        <Typography
                                            variant="caption"
                                            color="text.secondary"
                                        >
                                            {option}
                                        </Typography>
                                    </Box>
                                </li>
                            );
                        }}
                        renderInput={params => (
                            <TextField
                                {...params}
                                sx={FIELD_SX}
                                label={fieldLabel(field.key)}
                                error={!!error}
                                helperText={helperText ?? (known ? ctx.t(known) : ctx.t('POSIX time zone'))}
                            />
                        )}
                    />
                );
            }
            default:
                return (
                    <TextField
                        {...common}
                        value={value === undefined ? '' : String(value)}
                        helperText={
                            helperText ??
                            (field.maxLength ? `${String(value ?? '').length} / ${field.maxLength}` : undefined)
                        }
                        onChange={e => setValue(field.key, e.target.value)}
                    />
                );
        }
    };

    const ap = config?.ap;
    return (
        <Dialog
            open
            onClose={() => props.onClose(changed)}
            fullScreen={phone}
            maxWidth="md"
            fullWidth
        >
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Box
                    component="span"
                    sx={{ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                >
                    {ap ? ap.alias || ap.key : apKey}
                </Box>
                {dirtyKeys.length ? (
                    <Chip
                        size="small"
                        color="warning"
                        label={ctx.t('Unsaved changes')}
                    />
                ) : null}
            </DialogTitle>
            <Box sx={{ height: 4 }}>{busy ? <LinearProgress /> : null}</Box>
            <DialogContent dividers>
                {loadError ? <Alert severity="error">{loadError}</Alert> : null}
                {config && ap ? (
                    <Box>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 2 }}>
                            <Typography
                                variant="body2"
                                color="text.secondary"
                                sx={{ flexGrow: 1 }}
                            >
                                {ctx.t('Read')}:{' '}
                                <TimeText
                                    ctx={ctx}
                                    ts={config.readAt}
                                    now={now}
                                />
                                {' | '}
                                {ctx.t('Firmware')}: {ap.firmware || '?'}
                            </Typography>
                            <Button
                                variant="outlined"
                                disabled={busy}
                                onClick={() => void load(true)}
                                sx={{ minHeight: 44 }}
                            >
                                {ctx.t('Read again')}
                            </Button>
                        </Box>
                        <Alert
                            severity="info"
                            sx={{ mb: 2 }}
                        >
                            {ctx.t('Reading the settings also makes the AP look for other APs in the network.')}
                        </Alert>
                        {!writable ? (
                            <Alert
                                severity="warning"
                                sx={{ mb: 2 }}
                            >
                                {ctx.t('Writing is disabled for this access point.')}
                            </Alert>
                        ) : null}
                        <Grid
                            container
                            spacing={2}
                        >
                            {schema.map(field => (
                                <Grid
                                    key={field.key}
                                    size={{ xs: 12, sm: 6 }}
                                >
                                    {renderField(field)}
                                    {field.radio ? (
                                        <Tooltip
                                            title={ctx.t('Changes the radio; the tags reconnect. Saving asks first.')}
                                        >
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                color="warning"
                                                label={ctx.t('Radio')}
                                                sx={{ mt: 0.5 }}
                                            />
                                        </Tooltip>
                                    ) : null}
                                </Grid>
                            ))}
                        </Grid>
                        {result ? (
                            <Alert
                                ref={resultRef}
                                severity={result.severity}
                                sx={{ mt: 2 }}
                            >
                                {result.text}
                            </Alert>
                        ) : null}
                        <Divider sx={{ my: 2 }} />
                        <ApFontsSection
                            ctx={ctx}
                            ap={ap}
                        />
                    </Box>
                ) : null}
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
                <Button
                    color="error"
                    disabled={busy || !config}
                    onClick={() => setAskReboot(true)}
                    sx={{ minHeight: 44, mr: 'auto' }}
                >
                    {ctx.t('Reboot')}
                </Button>
                <Button
                    onClick={() => props.onClose(changed)}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Close dialog')}
                </Button>
                <Button
                    variant="contained"
                    disabled={busy || !config || !writable || !dirtyKeys.length}
                    onClick={() => void save()}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Save')}
                </Button>
            </DialogActions>
            <ConfirmDialog
                ctx={ctx}
                open={needConfirm !== null}
                danger
                title={ctx.t('Change radio settings?')}
                onCancel={() => setNeedConfirm(null)}
                onConfirm={() => {
                    const keys = needConfirm ?? [];
                    setNeedConfirm(null);
                    void save(keys);
                }}
            >
                <Typography gutterBottom>{ctx.t('These radio settings change:')}</Typography>
                <Box
                    component="ul"
                    sx={{ mt: 0 }}
                >
                    {(needConfirm ?? []).map(key => (
                        <li key={key}>{fieldLabel(key)}</li>
                    ))}
                </Box>
                <Alert severity="warning">
                    {ctx.t('A channel change makes all tags search for the AP again. Channel "auto" starts a search.')}
                </Alert>
            </ConfirmDialog>
            <ConfirmDialog
                ctx={ctx}
                open={askReboot}
                danger
                title={ctx.t('Reboot access point?')}
                confirmLabel={ctx.t('Reboot')}
                onCancel={() => setAskReboot(false)}
                onConfirm={() => void reboot()}
            >
                <Typography>
                    {ctx.t('The access point is unavailable for a moment. Tags keep their content.')}
                </Typography>
            </ConfirmDialog>
            <Feedback
                message={message}
                onClose={() => setMessage(null)}
            />
        </Dialog>
    );
}

function ApFontsSection(props: { ctx: UiContext; ap: ApView }): React.JSX.Element {
    const { ctx, ap } = props;
    const ctxRef = useLatest(ctx);
    const [fonts, setFonts] = useState<GetFontsAnswer | null>(null);
    const [error, setError] = useState('');
    const load = useCallback(async (): Promise<void> => {
        const answer = await request<GetFontsAnswer>(ctxRef.current, 'getFonts');
        if (answer.ok) {
            setFonts(answer);
            setError('');
        } else {
            setError(answer.error ?? ctxRef.current.t('Unknown error'));
        }
    }, [ctxRef]);

    useEffect(() => {
        void load();
    }, [load]);

    const upload = useFontUpload(ctx, () => load());
    const own = fonts?.aps.find(entry => entry.apKey === ap.key);
    const list = own ? own.fonts : ap.fonts.map(font => ({ name: font.name, size: font.size ?? null }));
    const fsFree = own ? own.fsFree : ap.fsFree;
    const missing = (fonts?.bundled ?? []).filter(font => font.missingOn.includes(ap.key));
    const different = (fonts?.bundled ?? []).filter(font => font.differentOn.includes(ap.key));
    const pixelFiles = (fonts?.pixelFiles ?? []).filter(
        file =>
            (file.neededBy.length > 0 && file.missingOn.includes(ap.key)) ||
            (file.outdated && file.presentOn.includes(ap.key)),
    );
    const busy = upload.busy;
    const shownError = error || upload.error;

    return (
        <Box data-testid="ap-fonts">
            <Typography
                variant="subtitle2"
                gutterBottom
            >
                {ctx.t('Fonts and space')}
            </Typography>
            <Typography
                variant="body2"
                color="text.secondary"
            >
                {ctx.t('Free space')}: {formatBytes(fsFree, ctx.lang) || '?'}
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, my: 1 }}>
                {list.length
                    ? list.map(font => (
                          <Chip
                              key={font.name}
                              size="small"
                              label={
                                  font.size === null ? font.name : `${font.name} (${formatBytes(font.size, ctx.lang)})`
                              }
                          />
                      ))
                    : ctx.t('No fonts found')}
            </Box>
            {busy ? <LinearProgress sx={{ my: 1 }} /> : null}
            {shownError ? (
                <Alert
                    severity="error"
                    sx={{ my: 1 }}
                >
                    {shownError}
                </Alert>
            ) : null}
            {fonts ? (
                <>
                    <Typography
                        variant="body2"
                        sx={{ mt: 1 }}
                    >
                        {missing.length
                            ? ctx.t('Shipped fonts missing on this AP:')
                            : ctx.t('All shipped fonts are on this AP.')}
                    </Typography>
                    {missing.map(font => (
                        <Box
                            key={font.name}
                            sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', my: 0.5 }}
                        >
                            <Typography
                                variant="body2"
                                sx={{ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                            >
                                {font.name} ({formatBytes(font.bytes, ctx.lang)})
                            </Typography>
                            <Button
                                size="small"
                                variant="outlined"
                                disabled={busy}
                                data-testid={`ap-font-upload-${font.name}`}
                                onClick={() => void upload.start(font.name)}
                                sx={{ minHeight: 44 }}
                            >
                                {ctx.t('Upload')}
                            </Button>
                        </Box>
                    ))}
                    {different.length ? (
                        <Alert
                            severity="warning"
                            sx={{ my: 1 }}
                        >
                            {ctx.t(
                                'A different file with the same name as a shipped font is on this AP: %s',
                                different.map(font => font.name).join(', '),
                            )}
                        </Alert>
                    ) : null}
                    {different.map(font => (
                        <Box
                            key={font.name}
                            sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5 }}
                        >
                            <Typography
                                variant="body2"
                                sx={{ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                            >
                                {font.name} ({formatBytes(font.bytes, ctx.lang)})
                            </Typography>
                            <Button
                                size="small"
                                variant="outlined"
                                disabled={busy}
                                data-testid={`ap-font-upload-${font.name}`}
                                onClick={() => void upload.start(font.name)}
                                sx={{ minHeight: 44 }}
                            >
                                {ctx.t('Check and replace')}
                            </Button>
                        </Box>
                    ))}
                </>
            ) : null}
            {pixelFiles.length ? (
                <Box data-testid="ap-pixel-files">
                    <Typography
                        variant="body2"
                        sx={{ mt: 1 }}
                    >
                        {ctx.t('Pixel font files for sending as JSON:')}
                    </Typography>
                    {pixelFiles.map(file => (
                        <Box
                            key={file.name}
                            sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', my: 0.5 }}
                        >
                            <Typography
                                variant="body2"
                                sx={{ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                            >
                                {file.name}
                                {file.bytes !== null ? ` (${formatBytes(file.bytes, ctx.lang)})` : ''}:{' '}
                                {file.outdated
                                    ? ctx.t('outdated version, no longer used')
                                    : ctx.t('missing, needed by %s', file.neededBy.join(', '))}
                            </Typography>
                            {file.outdated ? null : (
                                <Button
                                    size="small"
                                    variant="outlined"
                                    disabled={busy}
                                    data-testid={`ap-pixel-upload-${file.name}`}
                                    onClick={() => void upload.start(file.name)}
                                    sx={{ minHeight: 44 }}
                                >
                                    {ctx.t('Upload')}
                                </Button>
                            )}
                        </Box>
                    ))}
                </Box>
            ) : null}
            {upload.resultView}
            {upload.dialog}
        </Box>
    );
}

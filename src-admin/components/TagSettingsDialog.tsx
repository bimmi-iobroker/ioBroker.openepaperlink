import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    FormControlLabel,
    Grid,
    LinearProgress,
    ListSubheader,
    MenuItem,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import type {
    ApView,
    ContentCardView,
    GetContentCardsAnswer,
    GetTagAnswer,
    LayoutFile,
    ListLayoutsAnswer,
    SetAssignmentAnswer,
    SetTagConfigAnswer,
    TagActionsView,
    TagCommandAnswer,
    TagSettings,
    UiTagCommand,
} from '../../src/lib/ui/ui-types';
import { request } from './api';
import BatteryRadioSection from './BatteryRadioSection';
import ButtonSection from './ButtonSection';
import CardParamsForm from './CardParamsForm';
import ConfirmDialog from './ConfirmDialog';
import CustomStatesNotice from './CustomStatesNotice';
import Feedback, { type FeedbackMessage } from './Feedback';
import { useIsPhone } from './hooks';
import LayoutSection from './LayoutSection';
import LedSection from './LedSection';
import PagesSection from './PagesSection';
import {
    LAYOUT_CHOICE,
    LUT_OPTIONS,
    TAG_COMMAND_LABELS,
    buildModeConfig,
    changedTagFields,
    contentChoices,
    initialValues,
    normalizeCard,
    rotationOptions,
    validateValues,
    type FormCard,
} from './logic/content-form';
import PerApTable from './PerApTable';
import { apName } from './TagCard';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };
const ALIAS_MAX = 64;

interface FormState {
    alias: string;
    choice: string;
    values: Record<string, string>;
    rotate: number;
    lut: number;
    invert: number;
    drawingAp: string;
}

interface Loaded {
    tag: GetTagAnswer;
    cards: FormCard[];
    layouts: LayoutFile[];
}

function cardFor(cards: FormCard[], id: number, fallbackName: string): FormCard {
    return cards.find(card => card.id === id) ?? { id, name: fallbackName || `#${id}`, desc: '', params: [] };
}

function formFrom(answer: GetTagAnswer, cards: FormCard[]): FormState {
    const settings = answer.settings;
    const card = cardFor(cards, settings.contentMode, answer.tag.contentModeName);
    return {
        alias: settings.alias,
        choice: answer.tag.source === 'layout' ? LAYOUT_CHOICE : String(settings.contentMode),
        values: initialValues(card.params, settings.modeConfig),
        rotate: settings.rotate,
        lut: settings.lut,
        invert: settings.invert,
        drawingAp: answer.tag.drawingAp ?? '',
    };
}

/**
 * Settings of one tag like in the AP, plus "Layout from ioBroker".
 *
 * @param props tag MAC and close handler
 * @param props.ctx UI context
 * @param props.mac tag MAC
 * @param props.aps access points for names
 * @param props.onClose called with true if something was written
 * @returns the dialog
 */
export default function TagSettingsDialog(props: {
    ctx: UiContext;
    mac: string;
    aps: ApView[];
    onClose: (changed: boolean) => void;
}): React.JSX.Element {
    const { ctx, mac } = props;
    const phone = useIsPhone();
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [loadError, setLoadError] = useState('');
    const [busy, setBusy] = useState(true);
    const [base, setBase] = useState<TagSettings | null>(null);
    const [baseDrawingAp, setBaseDrawingAp] = useState('');
    const [baseSource, setBaseSource] = useState<string>('');
    const [form, setForm] = useState<FormState | null>(null);
    const [perAp, setPerAp] = useState<Record<string, TagSettings>>({});
    const [mismatch, setMismatch] = useState<string[]>([]);
    const [result, setResult] = useState<FeedbackMessage | null>(null);
    const [message, setMessage] = useState<FeedbackMessage | null>(null);
    const [pendingAp, setPendingAp] = useState<string | null>(null);
    const [pendingCommand, setPendingCommand] = useState<UiTagCommand | null>(null);
    const [deleteCustom, setDeleteCustom] = useState(false);
    const [changed, setChanged] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const [tag, cards, layouts] = await Promise.all([
                request<GetTagAnswer>(ctx, 'getTag', { mac }),
                request<GetContentCardsAnswer>(ctx, 'getContentCards', { mac }),
                request<ListLayoutsAnswer>(ctx, 'listLayouts'),
            ]);
            if (cancelled) {
                return;
            }
            setBusy(false);
            if (!tag.ok) {
                setLoadError(tag.error ?? ctx.t('Unknown error'));
                return;
            }
            if (!cards.ok) {
                setMessage({ severity: 'error', text: cards.error ?? ctx.t('Unknown error') });
            }
            const normalized = (cards.ok ? cards.cards : ([] as ContentCardView[])).map(normalizeCard);
            setLoaded({ tag, cards: normalized, layouts: layouts.ok ? layouts.layouts : [] });
            setBase(tag.settings);
            setBaseDrawingAp(tag.tag.drawingAp ?? '');
            setBaseSource(tag.tag.source);
            setPerAp(tag.perAp ?? {});
            setForm(formFrom(tag, normalized));
        })();
        return () => {
            cancelled = true;
        };
    }, [mac]);

    const currentCard = useMemo((): FormCard | null => {
        if (!loaded || !form || form.choice === LAYOUT_CHOICE) {
            return null;
        }
        return cardFor(loaded.cards, Number(form.choice), loaded.tag.tag.contentModeName);
    }, [loaded, form?.choice]);

    const errors = useMemo(
        () => (currentCard && form ? validateValues(currentCard.params, form.values) : {}),
        [currentCard, form?.values],
    );

    const edited = useMemo((): TagSettings | null => {
        if (!form || !base) {
            return null;
        }
        let contentMode = base.contentMode;
        let modeConfig = base.modeConfig;
        if (currentCard) {
            contentMode = currentCard.id;
            const known = loaded?.cards.some(card => card.id === currentCard.id);
            if (known) {
                modeConfig = buildModeConfig(currentCard.params, form.values);
            } else if (contentMode !== base.contentMode) {
                modeConfig = {};
            }
        }
        return { alias: form.alias, contentMode, modeConfig, rotate: form.rotate, lut: form.lut, invert: form.invert };
    }, [form, base, currentCard, loaded]);

    const diff = edited && base ? changedTagFields(base, edited) : {};
    const drawingChanged = !!form && !!form.drawingAp && form.drawingAp !== baseDrawingAp;
    const switchToAp = !!form && form.choice !== LAYOUT_CHOICE && baseSource === 'layout';
    const dirty = Object.keys(diff).length > 0 || drawingChanged || switchToAp;

    const update = (patch: Partial<FormState>): void => setForm(prev => (prev ? { ...prev, ...patch } : prev));

    const chooseContent = (choice: string): void => {
        if (!loaded || !base || !form) {
            return;
        }
        if (choice === LAYOUT_CHOICE) {
            update({ choice });
            return;
        }
        const id = Number(choice);
        const card = cardFor(loaded.cards, id, '');
        update({ choice, values: initialValues(card.params, id === base.contentMode ? base.modeConfig : null) });
    };

    const save = async (): Promise<void> => {
        if (!edited || !form || !base) {
            return;
        }
        if (Object.keys(errors).length) {
            setResult({ severity: 'error', text: ctx.t('Please correct the marked fields') });
            return;
        }
        if (!dirty) {
            setResult({ severity: 'info', text: ctx.t('No changes') });
            return;
        }
        setBusy(true);
        setMismatch([]);
        const writeConfig = Object.keys(diff).length > 0 || drawingChanged;
        if (writeConfig) {
            const message: Record<string, unknown> = { mac, ...diff };
            if (drawingChanged) {
                message.drawingAp = form.drawingAp;
            }
            const answer = await request<SetTagConfigAnswer>(ctx, 'setTagConfig', message);
            if (answer.perAp) {
                setPerAp(answer.perAp);
            }
            if (answer.code === 'blocked') {
                setBusy(false);
                setResult({ severity: 'warning', text: ctx.t('Writing blocked. The changes are not saved.') });
                return;
            }
            if (!answer.ok && !answer.mismatch?.length) {
                setBusy(false);
                setMismatch(answer.mismatch ?? []);
                setResult({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
                return;
            }
            setChanged(true);
            setBase((answer.ap ? answer.perAp?.[answer.ap] : undefined) ?? edited);
            setBaseDrawingAp(form.drawingAp);
            setMismatch(answer.mismatch ?? []);
            if (answer.mismatch?.length) {
                setResult({
                    severity: 'warning',
                    text: ctx.t('Saved, but the AP reports different values: %s', answer.mismatch.join(', ')),
                });
            } else {
                setResult({
                    severity: 'success',
                    text: ctx.t('Saved at %s', apName(props.aps, answer.ap ?? null) || '?'),
                });
            }
        }
        if (switchToAp) {
            const answer = await request<SetAssignmentAnswer>(ctx, 'setAssignment', { mac, source: 'ap' });
            if (answer.code === 'blocked') {
                setResult({ severity: 'warning', text: ctx.t('Writing blocked. The changes are not saved.') });
            } else if (!answer.ok) {
                setResult({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            } else {
                setChanged(true);
                setBaseSource('ap');
                if (!writeConfig) {
                    setResult({ severity: 'success', text: ctx.t('Assignment saved') });
                }
            }
        }
        setBusy(false);
    };

    const runCommand = async (cmd: UiTagCommand, confirmed: boolean, deleteCustom = false): Promise<void> => {
        setBusy(true);
        const message: Record<string, unknown> = { mac, cmd };
        if (confirmed) {
            message.confirm = true;
        }
        if (cmd === 'del' && deleteCustom) {
            message.deleteCustom = true;
        }
        const answer = await request<TagCommandAnswer>(ctx, 'tagCommand', message);
        setBusy(false);
        const label = ctx.t(TAG_COMMAND_LABELS[cmd]);
        if (answer.code === 'blocked') {
            setMessage({ severity: 'warning', text: ctx.t('Writing blocked') });
        } else if (!answer.ok) {
            setMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
        } else if (cmd === 'del') {
            props.onClose(true);
        } else {
            setChanged(true);
            setMessage({ severity: 'success', text: ctx.t('Command sent: %s', label) });
        }
    };

    const onCommand = (cmd: UiTagCommand): void => {
        if (loaded?.tag.confirmCommands.includes(cmd)) {
            setDeleteCustom(false);
            setPendingCommand(cmd);
        } else {
            void runCommand(cmd, false);
        }
    };

    const actionsSaved = (actions: TagActionsView | undefined): void => {
        setChanged(true);
        if (actions) {
            setLoaded(prev => prev && { ...prev, tag: { ...prev.tag, actions } });
        }
    };
    const tag = loaded?.tag.tag;
    const title = tag ? tag.alias || tag.mac : mac;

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
                    {title}
                </Box>
                {dirty ? (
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
                {loaded && form && tag ? (
                    <Box>
                        <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ mb: 2 }}
                        >
                            {tag.mac} | {tag.model || `${ctx.t('Type')} ${tag.hwType}`} | {tag.width} x {tag.height}
                        </Typography>
                        <Grid
                            container
                            spacing={2}
                        >
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <TextField
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={ctx.t('Alias')}
                                    value={form.alias}
                                    onChange={e => update({ alias: e.target.value.slice(0, ALIAS_MAX) })}
                                    helperText={`${form.alias.length} / ${ALIAS_MAX}`}
                                    slotProps={{ htmlInput: { maxLength: ALIAS_MAX } }}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <TextField
                                    select
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={ctx.t('Drawing AP')}
                                    value={form.drawingAp}
                                    disabled={tag.knownAt.length < 2}
                                    helperText={ctx.t('Changing it needs a confirmation')}
                                    onChange={e => {
                                        if (e.target.value !== form.drawingAp) {
                                            setPendingAp(e.target.value);
                                        }
                                    }}
                                >
                                    {(tag.knownAt.includes(form.drawingAp) || !form.drawingAp
                                        ? tag.knownAt
                                        : [form.drawingAp, ...tag.knownAt]
                                    ).map(key => (
                                        <MenuItem
                                            key={key}
                                            value={key}
                                        >
                                            {apName(props.aps, key)}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            </Grid>
                            <Grid size={12}>
                                <TextField
                                    select
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={ctx.t('Content type')}
                                    value={form.choice}
                                    helperText={currentCard?.desc ?? ''}
                                    onChange={e => chooseContent(e.target.value)}
                                >
                                    {contentChoices(loaded.cards, base?.contentMode, tag.contentModeName).map(choice =>
                                        choice.kind === 'layout' ? (
                                            <MenuItem
                                                key={LAYOUT_CHOICE}
                                                value={LAYOUT_CHOICE}
                                            >
                                                {ctx.t('Layout from ioBroker')}
                                            </MenuItem>
                                        ) : choice.kind === 'header' ? (
                                            <ListSubheader key="ap-content">{ctx.t('Content of the AP')}</ListSubheader>
                                        ) : (
                                            <MenuItem
                                                key={choice.value}
                                                value={choice.value}
                                            >
                                                {choice.name}
                                            </MenuItem>
                                        ),
                                    )}
                                </TextField>
                            </Grid>
                        </Grid>
                        <Box sx={{ mt: 2 }}>
                            {currentCard ? (
                                <CardParamsForm
                                    ctx={ctx}
                                    params={currentCard.params}
                                    values={form.values}
                                    errors={errors}
                                    onChange={(key, value) => update({ values: { ...form.values, [key]: value } })}
                                />
                            ) : (
                                <LayoutSection
                                    ctx={ctx}
                                    mac={mac}
                                    layouts={loaded.layouts}
                                    assignment={loaded.tag.assignment}
                                    tag={loaded.tag.tag}
                                    actions={loaded.tag.actions}
                                    aps={props.aps}
                                    drawingApWanted={loaded.tag.drawingApWanted ?? ''}
                                    onMessage={setMessage}
                                    onSaved={() => {
                                        setChanged(true);
                                        setBaseSource('layout');
                                    }}
                                />
                            )}
                        </Box>
                        {currentCard ? null : (
                            <>
                                <Divider sx={{ my: 2 }} />
                                <PagesSection
                                    ctx={ctx}
                                    mac={mac}
                                    layouts={loaded.layouts}
                                    firstLayout={loaded.tag.assignment.layout}
                                    stored={loaded.tag.pages ?? ''}
                                    shown={loaded.tag.page ?? 1}
                                    buttons={loaded.tag.actions.buttons?.list ?? null}
                                    onMessage={setMessage}
                                />
                            </>
                        )}
                        {loaded.tag.actions.buttons ? (
                            <>
                                <Divider sx={{ my: 2 }} />
                                <ButtonSection
                                    ctx={ctx}
                                    mac={mac}
                                    buttons={loaded.tag.actions.buttons}
                                    sendsTodayPress={tag.sendsTodayPress}
                                    onMessage={setMessage}
                                    onSaved={actionsSaved}
                                />
                            </>
                        ) : null}
                        {loaded.tag.actions.led ? (
                            <>
                                <Divider sx={{ my: 2 }} />
                                <LedSection
                                    ctx={ctx}
                                    mac={mac}
                                    led={loaded.tag.actions.led}
                                    onMessage={setMessage}
                                    onSaved={actionsSaved}
                                />
                            </>
                        ) : null}
                        <Divider sx={{ my: 2 }} />
                        {tag.health ? (
                            <>
                                <BatteryRadioSection
                                    ctx={ctx}
                                    tag={tag}
                                    health={tag.health}
                                />
                                <Divider sx={{ my: 2 }} />
                            </>
                        ) : null}
                        <Grid
                            container
                            spacing={2}
                        >
                            <Grid size={{ xs: 6, sm: 4 }}>
                                <TextField
                                    select
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={loaded.tag.turned ? ctx.t('Mounting direction') : ctx.t('Rotation')}
                                    value={form.rotate}
                                    onChange={e => update({ rotate: Number(e.target.value) })}
                                >
                                    {rotationOptions(
                                        loaded.tag.rotations.includes(form.rotate)
                                            ? loaded.tag.rotations
                                            : [form.rotate, ...loaded.tag.rotations],
                                        loaded.tag.turned,
                                    ).map(option => (
                                        <MenuItem
                                            key={option.value}
                                            value={option.value}
                                        >
                                            {loaded.tag.turned ? ctx.t(option.label) : option.label}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            </Grid>
                            <Grid size={{ xs: 6, sm: 4 }}>
                                <TextField
                                    select
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={ctx.t('Refresh mode')}
                                    value={form.lut}
                                    onChange={e => update({ lut: Number(e.target.value) })}
                                >
                                    {LUT_OPTIONS.map(option => (
                                        <MenuItem
                                            key={option.value}
                                            value={option.value}
                                        >
                                            {ctx.t(option.label)}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            </Grid>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <FormControlLabel
                                    sx={{ minHeight: 44 }}
                                    control={
                                        <Switch
                                            checked={!!form.invert}
                                            onChange={e => update({ invert: e.target.checked ? 1 : 0 })}
                                        />
                                    }
                                    label={ctx.t('Invert')}
                                />
                            </Grid>
                        </Grid>
                        {result ? (
                            <Alert
                                severity={result.severity}
                                sx={{ mt: 2 }}
                            >
                                {result.text}
                            </Alert>
                        ) : null}
                        <PerApTable
                            ctx={ctx}
                            perAp={perAp}
                            aps={props.aps}
                            mismatch={mismatch}
                        />
                        {loaded.tag.commands.length ? (
                            <Box sx={{ mt: 2 }}>
                                <Typography
                                    variant="subtitle2"
                                    gutterBottom
                                >
                                    {ctx.t('Commands')}
                                </Typography>
                                <Typography
                                    variant="body2"
                                    color="text.secondary"
                                    sx={{ mb: 1 }}
                                >
                                    {ctx.t('Commands reach the tag at its next check-in.')}
                                </Typography>
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                                    {loaded.tag.commands.map(cmd => (
                                        <Button
                                            key={cmd}
                                            variant="outlined"
                                            color={loaded.tag.confirmCommands.includes(cmd) ? 'error' : 'primary'}
                                            disabled={busy}
                                            onClick={() => onCommand(cmd)}
                                            sx={{ minHeight: 44 }}
                                        >
                                            {ctx.t(TAG_COMMAND_LABELS[cmd] ?? cmd)}
                                        </Button>
                                    ))}
                                </Box>
                            </Box>
                        ) : null}
                    </Box>
                ) : null}
            </DialogContent>
            <DialogActions>
                <Button
                    onClick={() => props.onClose(changed)}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Close dialog')}
                </Button>
                <Button
                    variant="contained"
                    disabled={busy || !form || !dirty}
                    onClick={() => void save()}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Save tag settings')}
                </Button>
            </DialogActions>
            <ConfirmDialog
                ctx={ctx}
                open={pendingAp !== null}
                title={ctx.t('Change drawing AP')}
                onCancel={() => setPendingAp(null)}
                onConfirm={() => {
                    if (pendingAp !== null) {
                        update({ drawingAp: pendingAp });
                    }
                    setPendingAp(null);
                }}
            >
                <Typography>
                    {ctx.t(
                        'From now on %s draws this tag. The previous AP stops drawing it. The change is sent when you save.',
                        apName(props.aps, pendingAp),
                    )}
                </Typography>
            </ConfirmDialog>
            <ConfirmDialog
                ctx={ctx}
                open={pendingCommand !== null}
                danger
                title={ctx.t('Confirm command')}
                confirmLabel={pendingCommand ? ctx.t(TAG_COMMAND_LABELS[pendingCommand]) : undefined}
                onCancel={() => setPendingCommand(null)}
                onConfirm={() => {
                    const cmd = pendingCommand;
                    setPendingCommand(null);
                    if (cmd) {
                        void runCommand(cmd, true, deleteCustom);
                    }
                }}
            >
                <Typography>
                    {pendingCommand === 'del'
                        ? ctx.t('Delete this tag at all access points? It appears again when it checks in.')
                        : ctx.t(
                              'Send "%s" to %s?',
                              pendingCommand ? ctx.t(TAG_COMMAND_LABELS[pendingCommand]) : '',
                              title,
                          )}
                </Typography>
                {pendingCommand === 'del' ? (
                    <CustomStatesNotice
                        ctx={ctx}
                        states={loaded?.tag.customStates ?? []}
                        deleteCustom={deleteCustom}
                        onDeleteCustomChange={setDeleteCustom}
                    />
                ) : null}
            </ConfirmDialog>
            <Feedback
                message={message}
                onClose={() => setMessage(null)}
            />
        </Dialog>
    );
}

import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Divider,
    FormControlLabel,
    Grid,
    MenuItem,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import SaveIcon from '@mui/icons-material/Save';
import type {
    ApView,
    GetTagAnswer,
    LayoutFile,
    SendProbeAnswer,
    SetAssignmentAnswer,
    TagActionsView,
    TagView,
} from '../../src/lib/ui/ui-types';
import { request } from './api';
import { useLatest } from './hooks';
import type { FeedbackMessage } from './Feedback';
import { parseLayoutParams, type LayoutRead } from './logic/content-form';
import { failedAtOtherAp, suggestedDrawingAp, wantedForSave } from './logic/drawing-ap';
import { apName } from './TagCard';
import {
    checkParamValues,
    paramFields,
    paramsToJson,
    paramValuesFromJson,
    readParamDefs,
    type ParamField,
    type ParamValues,
} from './logic/param-form';
import { formToTrigger, triggerToForm, type TriggerForm } from './logic/trigger-form';
import {
    PROBE_FOLLOW_MS,
    PROBE_POLL_MS,
    dialogWarnings,
    probeLock,
    probeProgress,
    probeSummary,
    type ProbeLine,
} from './logic/probe-status';
import { symbolLibrary, type SymbolLibrary, type SymbolsAnswer } from './logic/symbol-search';
import { needsAcknowledge, suggestedState } from './logic/tag-actions';
import { colorChoices } from './editor/logic/params';
import ParamsForm from './ParamsForm';
import QrNotice from './QrNotice';
import TriggerFields from './TriggerFields';
import { chartBucketMs } from '../../packages/render/src/chart';
import { qrElements } from '../../packages/render/src/qr';
import type { Layout } from '../../packages/render/src/model';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };
const FALLBACK_PALETTE = ['white', 'black', 'red'];

/** Parameter fields, palette and symbols of a layout. */
export interface LayoutInfo {
    fields: ParamField[];
    palette: string[];
    symbols?: SymbolLibrary;
    /** Layout and answer of `getLayout`, missing without a layout. */
    read?: LayoutRead;
    /** The layout has a QR code. */
    hasCode?: boolean;
    /** shortest bucket of the charts of the layout in ms, 0 without a chart */
    chartBucketMs?: number;
}

function chartBucketOf(layout: Record<string, unknown> | undefined): number {
    if (!layout || !Array.isArray(layout.elements)) {
        return 0;
    }
    try {
        return chartBucketMs(layout as unknown as Layout);
    } catch {
        return 0;
    }
}

/**
 * Parameter fields, palette and symbols of a layout for the parameter form.
 *
 * @param ctx UI context
 * @param mac tag MAC (palette of the tag)
 * @param layoutId layout file id
 * @returns the information, `null` while loading
 */
export function useLayoutInfo(ctx: UiContext, mac: string, layoutId: string): LayoutInfo | null {
    const ctxRef = useLatest(ctx);
    const [info, setInfo] = useState<LayoutInfo | null>(null);
    useEffect(() => {
        if (!layoutId) {
            setInfo({ fields: [], palette: FALLBACK_PALETTE });
            return undefined;
        }
        let cancelled = false;
        setInfo(null);
        void (async () => {
            const current = ctxRef.current;
            const answer = await request<{ ok: boolean; error?: string; layout?: Record<string, unknown> }>(
                current,
                'getLayout',
                { id: layoutId },
            );
            const layout = answer.layout;
            const fields = paramFields(
                layout
                    ? {
                          params: readParamDefs(layout.params),
                          elements: Array.isArray(layout.elements) ? layout.elements : [],
                      }
                    : undefined,
            );
            const [setup, symbols] = await Promise.all([
                fields.some(field => field.type === 'color')
                    ? request<{ ok: boolean; setup?: { palette?: Record<string, unknown> } }>(current, 'previewSetup', {
                          mac,
                          layout: { schema: 1, elements: [] },
                      })
                    : Promise.resolve(undefined),
                fields.some(field => field.type === 'symbol')
                    ? request<SymbolsAnswer>(current, 'getSymbols')
                    : Promise.resolve(undefined),
            ]);
            if (cancelled) {
                return;
            }
            const palette = setup?.ok && setup.setup?.palette ? Object.keys(setup.setup.palette) : FALLBACK_PALETTE;
            setInfo({
                fields,
                palette,
                symbols: symbolLibrary(symbols),
                read: { id: layoutId, answer },
                hasCode: qrElements(Array.isArray(layout?.elements) ? layout.elements : []).length > 0,
                chartBucketMs: chartBucketOf(layout),
            });
        })();
        return () => {
            cancelled = true;
        };
    }, [mac, layoutId, ctxRef]);
    return info;
}

function useStoredTrigger(ctx: UiContext, mac: string, given: string | undefined): string | undefined {
    const [stored, setStored] = useState<string | undefined>(given);
    const socket = ctx.socket;
    const id = `openepaperlink.${ctx.instance}.tags.${mac}.content.trigger`;
    useEffect(() => {
        if (given !== undefined) {
            setStored(given);
            return undefined;
        }
        const handler: ioBroker.StateChangeHandler = (_id, state) => {
            setStored(typeof state?.val === 'string' ? state.val : '');
        };
        Promise.resolve(socket.subscribeState(id, handler)).catch(() => setStored(''));
        return () => socket.unsubscribeState(id, handler);
    }, [socket, id, given]);
    return stored;
}

/**
 * Content type "Layout from ioBroker": layout, parameters as form (or JSON), trigger, probe.
 *
 * @param props tag, layouts and the stored assignment
 * @param props.ctx UI context
 * @param props.mac tag MAC
 * @param props.layouts layouts from `listLayouts`
 * @param props.assignment stored assignment of the tag
 * @param props.assignment.layout layout id
 * @param props.assignment.params parameters as JSON text
 * @param props.assignment.trigger trigger as JSON text (read from `content.trigger` when missing)
 * @param props.tag tag with linked and drawing AP (suggestion of the drawing AP, 3.2)
 * @param props.actions buttons of the tag (suggested data points)
 * @param props.aps access points for names
 * @param props.drawingApWanted stored wish for the drawing AP
 * @param props.onMessage shows a message
 * @param props.onSaved called after the assignment was saved
 * @returns the section
 */
export default function LayoutSection(props: {
    ctx: UiContext;
    mac: string;
    layouts: LayoutFile[];
    assignment: { layout: string; params: string; trigger?: string };
    tag: TagView;
    actions: TagActionsView;
    aps: ApView[];
    drawingApWanted: string;
    onMessage: (message: FeedbackMessage) => void;
    onSaved: () => void;
}): React.JSX.Element {
    const { ctx } = props;
    const limits = useMemo(() => ctx.limits ?? {}, [ctx.limits]);
    const [layout, setLayout] = useState(props.assignment.layout);
    const [paramsText, setParamsText] = useState(props.assignment.params);
    const [jsonMode, setJsonMode] = useState(false);
    const [values, setValues] = useState<ParamValues>({});
    const [extra, setExtra] = useState<Record<string, unknown>>({});
    const [formReady, setFormReady] = useState(false);
    const suggested = suggestedDrawingAp(props.tag);
    const [switchAp, setSwitchAp] = useState(!!props.drawingApWanted && props.drawingApWanted === suggested);
    const [savedWanted, setSavedWanted] = useState(props.drawingApWanted === suggested ? props.drawingApWanted : '');
    const wanted = wantedForSave(switchAp, suggested);
    const [trigger, setTrigger] = useState<TriggerForm>(() => triggerToForm(props.assignment.trigger));
    const [triggerTouched, setTriggerTouched] = useState(false);
    const [saved, setSaved] = useState({
        layout: props.assignment.layout,
        params: props.assignment.params,
        trigger: '',
    });
    const [busy, setBusy] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const [probe, setProbe] = useState<FeedbackMessage | null>(null);
    const [progress, setProgress] = useState<ProbeLine | null>(null);
    const [warning, setWarning] = useState(props.tag.contentWarning);
    const [sendsToday, setSendsToday] = useState(props.tag.sendsToday);
    const [sendsTodayAuto, setSendsTodayAuto] = useState(props.tag.sendsTodayAuto);
    const baseMinIntervalMin = props.tag.baseMinIntervalMin;
    const rateLimits = useMemo(
        () => (baseMinIntervalMin === null ? limits : { ...limits, baseMinIntervalMin }),
        [limits, baseMinIntervalMin],
    );
    const [follow, setFollow] = useState<{ shownBefore: number | null; startedAt: number } | null>(null);
    const followCtx = useLatest(ctx);

    useEffect(() => {
        if (!follow) {
            return;
        }
        let stopped = false;
        const poll = async (): Promise<void> => {
            const current = followCtx.current;
            const answer = await request<GetTagAnswer>(current, 'getTag', { mac: props.mac });
            if (stopped || !answer.ok) {
                return;
            }
            const line = probeProgress(current.t, answer.tag, follow.shownBefore, Date.now(), current.lang);
            setProgress(line);
            setWarning(answer.tag.contentWarning);
            setSendsToday(answer.tag.sendsToday);
            setSendsTodayAuto(answer.tag.sendsTodayAuto);
            if (line.done || Date.now() - follow.startedAt >= PROBE_FOLLOW_MS) {
                setFollow(null);
            }
        };
        const timer = setInterval(() => void poll(), PROBE_POLL_MS);
        return () => {
            stopped = true;
            clearInterval(timer);
        };
    }, [follow, props.mac, followCtx]);

    const info = useLayoutInfo(ctx, props.mac, layout);
    const storedTrigger = useStoredTrigger(ctx, props.mac, props.assignment.trigger);

    const read = info?.read;
    const [gone, setGone] = useState('');
    useEffect(() => {
        if (read && read.id === saved.layout) {
            setGone(!read.answer.ok && read.answer.code === 'notFound' ? read.id : '');
        }
    }, [read, saved.layout]);

    useEffect(() => {
        if (storedTrigger === undefined) {
            return;
        }
        const form = triggerToForm(storedTrigger);
        const checked = formToTrigger(form, limits);
        setSaved(prev => ({ ...prev, trigger: checked.ok ? JSON.stringify(checked.trigger) : storedTrigger }));
        if (!triggerTouched) {
            setTrigger(form);
        }
    }, [storedTrigger, triggerTouched, limits]);

    const ctxInstance = ctx.instance;
    const paramsTextRef = useLatest(paramsText);
    useEffect(() => {
        if (!info) {
            setFormReady(false);
            return;
        }
        const parsed = paramValuesFromJson(info.fields, paramsTextRef.current);
        if (parsed.ok) {
            const base = `openepaperlink.${ctxInstance}.tags.${props.mac}`;
            const offered = { ...parsed.values };
            for (const field of info.fields) {
                offered[field.key] ||= suggestedState(field.suggest, base, props.actions);
            }
            setValues(offered);
            setExtra(parsed.extra);
            setFormReady(true);
        } else {
            setJsonMode(true);
            setFormReady(false);
        }
    }, [info, paramsTextRef, ctxInstance, props.mac, props.actions]);

    const fields = info?.fields ?? [];
    const formErrors = checkParamValues(fields, values, {
        colorNames: info?.palette ? colorChoices(info.palette) : undefined,
        symbols: info?.symbols?.codes,
    });
    const jsonParsed = parseLayoutParams(paramsText);
    const currentParams = jsonMode || !formReady ? paramsText : paramsToJson(fields, values, extra);
    const paramsOk = jsonMode || !formReady ? jsonParsed.ok : Object.keys(formErrors).length === 0;
    const triggerResult = formToTrigger(trigger, limits);
    const triggerText = triggerResult.ok ? JSON.stringify(triggerResult.trigger) : '';
    const normalizedParams = (text: string): string => {
        const parsed = parseLayoutParams(text);
        return parsed.ok && Object.keys(parsed.value).length ? JSON.stringify(parsed.value) : '';
    };
    const dirty =
        layout !== saved.layout ||
        normalizedParams(currentParams) !== normalizedParams(saved.params) ||
        (triggerResult.ok && triggerText !== saved.trigger) ||
        wanted !== savedWanted;

    const switchMode = (json: boolean): void => {
        if (json) {
            setParamsText(paramsToJson(fields, values, extra));
            setJsonMode(true);
            return;
        }
        const parsed = paramValuesFromJson(fields, paramsText);
        if (!parsed.ok) {
            return;
        }
        setValues(parsed.values);
        setExtra(parsed.extra);
        setFormReady(true);
        setJsonMode(false);
    };

    const save = async (wantedNow: string = wanted): Promise<void> => {
        if (!paramsOk || !triggerResult.ok) {
            return;
        }
        const params = normalizedParams(currentParams);
        setBusy(true);
        const answer = await request<SetAssignmentAnswer>(ctx, 'setAssignment', {
            mac: props.mac,
            source: 'layout',
            layout,
            params,
            trigger: triggerResult.trigger,
            drawingApWanted: wantedNow,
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
        setSaved({ layout, params, trigger: triggerText });
        setSavedWanted(wantedNow);
        setParamsText(params);
        props.onMessage({ severity: 'success', text: ctx.t('Assignment saved') });
        props.onSaved();
    };

    const sendProbe = async (): Promise<void> => {
        setBusy(true);
        setFollow(null);
        setProgress(null);
        setProbe({ severity: 'info', text: ctx.t('Sending probe...') });
        const before = await request<GetTagAnswer>(ctx, 'getTag', { mac: props.mac });
        const shownBefore = before.ok ? before.tag.lastShown : null;
        const answer = await request<SendProbeAnswer>(ctx, 'sendProbe', { mac: props.mac });
        setBusy(false);
        setProbe(probeSummary(ctx.t, answer, Date.now(), ctx.lang));
        if (answer.ok) {
            setWarning(answer.warning ?? '');
        }
        if (answer.ok && !answer.skipped) {
            const waiting = {
                contentState: 'waiting',
                lastShown: null,
                lastError: '',
                expectedAt: answer.expectedAt ?? null,
            };
            setProgress(probeProgress(ctx.t, waiting, shownBefore, Date.now(), ctx.lang));
            setFollow({ shownBefore, startedAt: Date.now() });
        }
    };

    const known = props.layouts.some(l => l.id === layout);
    const jsonSwitchBlocked = jsonMode && !paramValuesFromJson(fields, paramsText).ok;
    const warnings = dialogWarnings(ctx.t, {
        warning,
        saved: saved.layout ?? '',
        chosen: layout ?? '',
        gone,
        answer: read?.id === layout ? read.answer : undefined,
    });
    const lock = probeLock(ctx.t, { busy, dirty, savedLayout: saved.layout ?? '' });
    return (
        <Box data-testid="tag-layout-section">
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
                        slotProps={{ htmlInput: { 'data-testid': 'tag-layout' } }}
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
                <Grid size={12}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="subtitle2">{ctx.t('Parameters')}</Typography>
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={jsonMode}
                                    disabled={jsonSwitchBlocked}
                                    data-testid="tag-params-json"
                                    onChange={event => switchMode(event.target.checked)}
                                />
                            }
                            label={ctx.t('JSON')}
                            sx={{ minHeight: 44, mr: 0 }}
                        />
                    </Box>
                    {warnings.layout ? (
                        <Alert
                            severity="warning"
                            sx={{ mb: 1 }}
                            data-testid="tag-layout-warning"
                        >
                            {warnings.layout.map(line => (
                                <div key={line}>{line}</div>
                            ))}
                        </Alert>
                    ) : null}
                    {jsonMode ? (
                        <TextField
                            fullWidth
                            multiline
                            minRows={3}
                            label={ctx.t('Parameters (JSON)')}
                            value={paramsText}
                            error={!jsonParsed.ok}
                            helperText={
                                jsonParsed.ok
                                    ? ctx.t('JSON object with the layout parameters')
                                    : ctx.t(jsonParsed.error)
                            }
                            onChange={e => setParamsText(e.target.value)}
                            slotProps={{
                                htmlInput: {
                                    spellCheck: false,
                                    style: { fontFamily: 'monospace' },
                                    'data-testid': 'tag-params-text',
                                },
                            }}
                        />
                    ) : !info ? (
                        <Typography color="text.secondary">{ctx.t('Loading...')}</Typography>
                    ) : fields.length === 0 ? (
                        <Typography
                            variant="body2"
                            color="text.secondary"
                        >
                            {layout ? ctx.t('The layout has no parameters.') : ctx.t('Choose a layout first.')}
                        </Typography>
                    ) : (
                        <ParamsForm
                            ctx={ctx}
                            fields={fields}
                            values={values}
                            errors={formErrors}
                            palette={info.palette}
                            symbols={info.symbols}
                            onChange={(key, value) => setValues(prev => ({ ...prev, [key]: value }))}
                        />
                    )}
                    {info?.hasCode && paramsOk ? (
                        <QrNotice
                            ctx={ctx}
                            mac={props.mac}
                            layout={layout}
                            params={currentParams}
                        />
                    ) : null}
                    {needsAcknowledge(
                        fields.map(field => field.suggest),
                        props.actions,
                    ) ? (
                        <Alert
                            severity="info"
                            sx={{ mt: 1 }}
                            data-testid="tag-needs-acknowledge"
                        >
                            {ctx.t(
                                'This layout shows when a button was last pressed. Switch on "Acknowledge" for a button below.',
                            )}
                        </Alert>
                    ) : null}
                    {!jsonMode && Object.keys(extra).length ? (
                        <Typography
                            variant="caption"
                            color="text.secondary"
                        >
                            {ctx.t('Kept values the layout does not declare: %s', Object.keys(extra).join(', '))}
                        </Typography>
                    ) : null}
                </Grid>
                {suggested && failedAtOtherAp(props.tag) ? (
                    <Grid size={12}>
                        <Alert
                            severity="error"
                            data-testid="tag-wrong-drawing-ap"
                            action={
                                <Button
                                    color="inherit"
                                    size="small"
                                    disabled={busy || switchAp}
                                    data-testid="tag-wrong-drawing-ap-switch"
                                    onClick={() => {
                                        setSwitchAp(true);
                                        void save(suggested);
                                    }}
                                >
                                    {ctx.t('Switch drawing AP to %s', apName(props.aps, suggested))}
                                </Button>
                            }
                        >
                            {ctx.t(
                                'Not shown: the content waits at the drawing AP %s, but the tag is connected to %s and fetches it only there. Switch the drawing AP to %s and send again.',
                                apName(props.aps, props.tag.drawingAp),
                                apName(props.aps, props.tag.linkAp),
                                apName(props.aps, suggested),
                            )}
                        </Alert>
                    </Grid>
                ) : null}
                {suggested ? (
                    <Grid size={12}>
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={switchAp}
                                    data-testid="tag-assignment-switch-ap"
                                    onChange={event => setSwitchAp(event.target.checked)}
                                />
                            }
                            label={ctx.t(
                                'With the next send, %s draws the tag (suggested: the AP the tag is connected to, no notification between the APs needed)',
                                apName(props.aps, suggested),
                            )}
                        />
                    </Grid>
                ) : null}
                <Grid size={12}>
                    <Divider sx={{ mb: 1 }} />
                    <Typography
                        variant="subtitle2"
                        sx={{ mb: 1.5 }}
                    >
                        {ctx.t('Trigger')}
                    </Typography>
                    {storedTrigger === undefined ? (
                        <Typography color="text.secondary">{ctx.t('Loading...')}</Typography>
                    ) : (
                        <TriggerFields
                            ctx={ctx}
                            form={trigger}
                            limits={rateLimits}
                            sendsToday={sendsToday}
                            sendsTodayAuto={sendsTodayAuto}
                            chartBucketMs={info?.chartBucketMs ?? 0}
                            onChange={form => {
                                setTriggerTouched(true);
                                setTrigger(form);
                            }}
                        />
                    )}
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
            {warnings.content ? (
                <Alert
                    severity="warning"
                    sx={{ mt: 1 }}
                    data-testid="tag-content-warning"
                >
                    {warnings.content.map(line => (
                        <div key={line}>{line}</div>
                    ))}
                </Alert>
            ) : null}
            {progress ? (
                <Alert
                    severity={progress.severity}
                    sx={{ mt: 1 }}
                    data-testid="tag-probe-progress"
                >
                    {progress.text}
                </Alert>
            ) : null}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                <Button
                    variant="contained"
                    startIcon={<SaveIcon />}
                    disabled={busy || !paramsOk || !triggerResult.ok || !layout || storedTrigger === undefined}
                    data-testid="tag-assignment-save"
                    onClick={() => void save()}
                    sx={{ minHeight: 44 }}
                >
                    {dirty ? ctx.t('Save assignment *') : ctx.t('Save assignment')}
                </Button>
                <span title={lock.reason}>
                    <Button
                        variant="outlined"
                        startIcon={<SendIcon />}
                        disabled={lock.locked}
                        data-testid="tag-send-probe"
                        onClick={() => void sendProbe()}
                        sx={{ minHeight: 44 }}
                    >
                        {ctx.t('Send probe')}
                    </Button>
                </span>
            </Box>
            {lock.reason ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 1 }}
                    data-testid="tag-send-probe-locked"
                >
                    {lock.reason}
                </Typography>
            ) : null}
        </Box>
    );
}

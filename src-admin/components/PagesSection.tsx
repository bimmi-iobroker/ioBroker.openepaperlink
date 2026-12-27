import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    FormControlLabel,
    Grid,
    IconButton,
    MenuItem,
    Paper,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import DeleteIcon from '@mui/icons-material/Delete';
import SaveIcon from '@mui/icons-material/Save';
import type { LayoutFile, TagButtonView, UiAnswer } from '../../src/lib/ui/ui-types';
import { request } from './api';
import { useLatest } from './hooks';
import { DEFAULT_COMPARISON, ConditionEditor } from './editor/ConditionEditor';
import { colorChoices } from './editor/logic/params';
import type { FeedbackMessage } from './Feedback';
import { useLayoutInfo } from './LayoutSection';
import { checkParamValues, paramsToJson, paramValuesFromJson } from './logic/param-form';
import {
    PAGES_MAX,
    PLAN_TIMES_MAX,
    WEEKDAYS,
    addPage,
    formToPages,
    movePage,
    pagesToForm,
    removePage,
    type ButtonRole,
    type PageForm,
    type PagesForm,
} from './logic/pages-form';
import ParamsForm from './ParamsForm';
import TriggerFields from './TriggerFields';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };
const BUDGET_DELAY_MS = 600;

interface PagePlanAnswer extends UiAnswer {
    pages?: string;
    budget?: {
        sends: number;
        changes: number;
        ticks: number;
        plusChanges: boolean;
        plusConditions: boolean;
        limit: number;
        level: 'ok' | 'hint' | 'warn';
    };
}

interface SetPagesAnswer extends UiAnswer {
    text?: string;
}

/** Properties of the section "Pages". */
export interface PagesSectionProps {
    ctx: UiContext;
    mac: string;
    layouts: LayoutFile[];
    /** Layout of page 1 (`content.layout`). */
    firstLayout: string;
    /** Stored `content.pages`. */
    stored: string;
    /** Page the tag shows. */
    shown: number;
    /** Buttons of the tag, `null` without buttons. */
    buttons: TagButtonView[] | null;
    onMessage: (message: FeedbackMessage) => void;
}

function defaultPageButtons(buttons: TagButtonView[] | null, current: PagesForm['buttons']): PagesForm['buttons'] {
    if (!buttons || Object.keys(current).length > 0) {
        return current;
    }
    const numbers = new Set(buttons.map(button => button.button));
    return {
        ...(numbers.has(1) ? { 1: 'next' as const } : {}),
        ...(numbers.has(2) ? { 2: 'prev' as const } : {}),
    };
}

function PageCard(props: {
    ctx: UiContext;
    mac: string;
    number: number;
    page: PageForm;
    count: number;
    layouts: LayoutFile[];
    shown: boolean;
    onChange: (page: PageForm) => void;
    onMove: (step: -1 | 1) => void;
    onRemove: () => void;
}): React.JSX.Element {
    const { ctx, page } = props;
    const info = useLayoutInfo(ctx, props.mac, page.layout);
    const parsed = info ? paramValuesFromJson(info.fields, page.params) : undefined;
    const fields = info?.fields ?? [];
    const values = parsed?.ok ? parsed.values : {};
    const errors = checkParamValues(fields, values, {
        colorNames: info?.palette ? colorChoices(info.palette) : undefined,
        symbols: info?.symbols?.codes,
    });
    const set = (patch: Partial<PageForm>): void => props.onChange({ ...page, ...patch });
    return (
        <Paper
            variant="outlined"
            sx={{ p: 2, mb: 2 }}
            data-testid={`tag-page-${props.number}`}
        >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <Typography
                    variant="subtitle2"
                    sx={{ flexGrow: 1 }}
                >
                    {ctx.t('Page %s', props.number)}
                    {props.shown ? ` (${ctx.t('shown now')})` : ''}
                </Typography>
                <IconButton
                    aria-label={ctx.t('Up')}
                    disabled={props.number === 2}
                    onClick={() => props.onMove(-1)}
                >
                    <ArrowUpwardIcon />
                </IconButton>
                <IconButton
                    aria-label={ctx.t('Down')}
                    disabled={props.number === props.count}
                    onClick={() => props.onMove(1)}
                >
                    <ArrowDownwardIcon />
                </IconButton>
                <IconButton
                    aria-label={ctx.t('Delete page')}
                    onClick={props.onRemove}
                >
                    <DeleteIcon />
                </IconButton>
            </Box>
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
                        value={page.layout}
                        onChange={event => set({ layout: event.target.value, params: '' })}
                    >
                        {props.layouts.map(file => (
                            <MenuItem
                                key={file.id}
                                value={file.id}
                            >
                                {file.name || file.id}
                            </MenuItem>
                        ))}
                        {page.layout && !props.layouts.some(file => file.id === page.layout) ? (
                            <MenuItem value={page.layout}>{page.layout}</MenuItem>
                        ) : null}
                    </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        fullWidth
                        sx={FIELD_SX}
                        label={ctx.t('Name of the page')}
                        value={page.name}
                        helperText={ctx.t('Empty = name of the layout')}
                        onChange={event => set({ name: event.target.value })}
                    />
                </Grid>
                <Grid size={12}>
                    {info && fields.length > 0 && parsed?.ok ? (
                        <ParamsForm
                            ctx={ctx}
                            fields={fields}
                            values={values}
                            errors={errors}
                            palette={info.palette}
                            symbols={info.symbols}
                            onChange={(key, value) =>
                                set({ params: paramsToJson(fields, { ...values, [key]: value }, parsed.extra) })
                            }
                        />
                    ) : fields.length > 0 ? (
                        <TextField
                            fullWidth
                            multiline
                            label={ctx.t('Parameters (JSON)')}
                            value={page.params}
                            onChange={event => set({ params: event.target.value })}
                        />
                    ) : null}
                </Grid>
                <Grid size={12}>
                    <Typography
                        variant="body2"
                        sx={{ mb: 1 }}
                    >
                        {ctx.t('Trigger')}
                    </Typography>
                    <TriggerFields
                        ctx={ctx}
                        form={page.trigger}
                        limits={ctx.limits ?? {}}
                        chartBucketMs={info?.chartBucketMs ?? 0}
                        page
                        onChange={trigger => set({ trigger })}
                    />
                </Grid>
                <Grid size={12}>
                    <FormControlLabel
                        control={
                            <Switch
                                checked={!!page.when}
                                onChange={event => set({ when: event.target.checked ? DEFAULT_COMPARISON : undefined })}
                            />
                        }
                        label={ctx.t('Show only when a condition holds')}
                        sx={{ minHeight: 44 }}
                    />
                    {page.when ? (
                        <ConditionEditor
                            ctx={ctx}
                            value={page.when}
                            params={undefined}
                            statesOnly
                            onChange={when => set({ when })}
                        />
                    ) : null}
                </Grid>
            </Grid>
        </Paper>
    );
}

function budgetText(ctx: UiContext, budget: NonNullable<PagePlanAnswer['budget']>): string {
    const base = ctx.t(
        'The plan needs about %s sends a day (%s page changes, %s trigger sends); daily limit %s.',
        budget.sends,
        budget.changes,
        budget.ticks,
        budget.limit,
    );
    const extra = [
        budget.plusChanges ? ctx.t('Plus sends after data changes.') : '',
        budget.plusConditions ? ctx.t('Conditions can add page changes.') : '',
    ];
    return [base, ...extra].filter(Boolean).join(' ');
}

/**
 * Pages of a tag: pages 2 to n, plan, buttons and return time; the budget line comes from the adapter.
 *
 * @param props tag, layouts, stored pages and handlers
 * @returns the section
 */
export default function PagesSection(props: PagesSectionProps): React.JSX.Element {
    const { ctx } = props;
    const [form, setForm] = useState<PagesForm>(() => pagesToForm(props.stored));
    const [saved, setSaved] = useState(props.stored);
    const [open, setOpen] = useState(() => props.stored.trim() !== '');
    const [busy, setBusy] = useState(false);
    const [plan, setPlan] = useState<PagePlanAnswer | null>(null);
    const result = useMemo(() => formToPages(form), [form]);
    const draft = result.ok ? (result.value === '' ? '' : JSON.stringify(result.value)) : null;
    const savedDraft = useMemo(() => {
        const normalized = formToPages(pagesToForm(saved));
        return normalized.ok ? (normalized.value === '' ? '' : JSON.stringify(normalized.value)) : saved;
    }, [saved]);
    const dirty = draft !== null && draft !== savedDraft;
    const count = form.pages.length + 1;
    const update = (patch: Partial<PagesForm>): void => setForm(prev => ({ ...prev, ...patch }));
    const ctxRef = useLatest(ctx);

    useEffect(() => {
        if (draft === null) {
            return undefined;
        }
        let cancelled = false;
        const timer = setTimeout(() => {
            void request<PagePlanAnswer>(ctxRef.current, 'getPagePlan', {
                mac: props.mac,
                pages: draft === '' ? '' : JSON.parse(draft),
            }).then(answer => {
                if (!cancelled) {
                    setPlan(answer);
                }
            });
        }, BUDGET_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [draft, props.mac, ctxRef]);

    const save = async (): Promise<void> => {
        if (!result.ok) {
            return;
        }
        setBusy(true);
        const answer = await request<SetPagesAnswer>(ctx, 'setPages', { mac: props.mac, pages: result.value });
        setBusy(false);
        if (answer.ok) {
            setSaved(answer.text ?? '');
            props.onMessage({ severity: 'success', text: ctx.t('Pages saved') });
        } else {
            props.onMessage({ severity: 'error', text: answer.error ?? ctx.t('Pages not saved') });
        }
    };

    const roles: { value: ButtonRole; label: string }[] = [
        { value: 'actions', label: ctx.t('Actions of the button') },
        { value: 'next', label: ctx.t('Next page') },
        { value: 'prev', label: ctx.t('Previous page') },
        { value: 'home', label: ctx.t('Page of the plan') },
        ...Array.from({ length: count }, (_unused, index) => ({
            value: `page:${index + 1}` as ButtonRole,
            label: ctx.t('Page %s', String(index + 1)),
        })),
    ];

    if (!open) {
        return (
            <Box data-testid="tag-pages">
                <Typography variant="subtitle2">{ctx.t('Pages')}</Typography>
                <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mb: 1 }}
                >
                    {ctx.t('A tag can show several layouts and change them by button, plan or condition.')}
                </Typography>
                <Button
                    startIcon={<AddIcon />}
                    onClick={() => {
                        setForm(prev => ({ ...prev, buttons: defaultPageButtons(props.buttons, prev.buttons) }));
                        setOpen(true);
                    }}
                >
                    {ctx.t('Set up pages')}
                </Button>
            </Box>
        );
    }

    return (
        <Box data-testid="tag-pages">
            <Typography variant="subtitle2">{ctx.t('Pages')}</Typography>
            <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mb: 2 }}
            >
                {ctx.t('Page 1 is the layout above. Every page change is a send and costs battery.')}
            </Typography>
            <Paper
                variant="outlined"
                sx={{ p: 2, mb: 2 }}
            >
                <Grid
                    container
                    spacing={2}
                    sx={{ alignItems: 'center' }}
                >
                    <Grid size={{ xs: 12, sm: 6 }}>
                        <Typography variant="subtitle2">
                            {ctx.t('Page %s', 1)}: {props.firstLayout || '-'}
                            {props.shown === 1 ? ` (${ctx.t('shown now')})` : ''}
                        </Typography>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                        <TextField
                            fullWidth
                            sx={FIELD_SX}
                            label={ctx.t('Name of the page')}
                            value={form.startName}
                            helperText={ctx.t('Empty = name of the layout')}
                            onChange={event => update({ startName: event.target.value })}
                        />
                    </Grid>
                </Grid>
            </Paper>
            {form.pages.map((page, index) => (
                <PageCard
                    key={index}
                    ctx={ctx}
                    mac={props.mac}
                    number={index + 2}
                    page={page}
                    count={count}
                    layouts={props.layouts}
                    shown={props.shown === index + 2}
                    onChange={next => update({ pages: form.pages.map((entry, i) => (i === index ? next : entry)) })}
                    onMove={step => setForm(prev => movePage(prev, index, step))}
                    onRemove={() => setForm(prev => removePage(prev, index))}
                />
            ))}
            <Button
                startIcon={<AddIcon />}
                disabled={count >= PAGES_MAX}
                onClick={() => setForm(prev => addPage(prev))}
                sx={{ mb: 2 }}
            >
                {ctx.t('Add page')}
            </Button>
            <Typography
                variant="subtitle2"
                sx={{ mt: 1 }}
            >
                {ctx.t('Plan')}
            </Typography>
            <TextField
                select
                sx={{ ...FIELD_SX, minWidth: 220, my: 1 }}
                label={ctx.t('Plan')}
                value={form.plan}
                onChange={event => update({ plan: event.target.value as PagesForm['plan'] })}
            >
                <MenuItem value="none">{ctx.t('No plan (page 1)')}</MenuItem>
                <MenuItem value="times">{ctx.t('Times of day')}</MenuItem>
                <MenuItem value="cycle">{ctx.t('Cycle')}</MenuItem>
            </TextField>
            {form.plan === 'times' ? (
                <Box sx={{ mb: 2 }}>
                    {form.times.map((entry, index) => {
                        const setEntry = (patch: Partial<typeof entry>): void =>
                            update({ times: form.times.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
                        return (
                            <Box
                                key={index}
                                sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 1 }}
                            >
                                <TextField
                                    type="time"
                                    sx={{ ...FIELD_SX, width: 130 }}
                                    label={ctx.t('Time')}
                                    value={entry.at}
                                    onChange={event => setEntry({ at: event.target.value })}
                                />
                                <TextField
                                    select
                                    sx={{ ...FIELD_SX, width: 120 }}
                                    label={ctx.t('Page')}
                                    value={entry.page}
                                    onChange={event => setEntry({ page: Number(event.target.value) })}
                                >
                                    {Array.from({ length: count }, (_unused, i) => (
                                        <MenuItem
                                            key={i + 1}
                                            value={i + 1}
                                        >
                                            {i + 1}
                                        </MenuItem>
                                    ))}
                                </TextField>
                                {WEEKDAYS.map(day => (
                                    <FormControlLabel
                                        key={day.day}
                                        sx={{ mr: 0 }}
                                        control={
                                            <Checkbox
                                                checked={entry.days.includes(day.day)}
                                                onChange={event =>
                                                    setEntry({
                                                        days: event.target.checked
                                                            ? [...entry.days, day.day]
                                                            : entry.days.filter(other => other !== day.day),
                                                    })
                                                }
                                            />
                                        }
                                        label={ctx.t(day.label)}
                                    />
                                ))}
                                <IconButton
                                    aria-label={ctx.t('Delete')}
                                    onClick={() => update({ times: form.times.filter((_row, i) => i !== index) })}
                                >
                                    <DeleteIcon />
                                </IconButton>
                            </Box>
                        );
                    })}
                    <Button
                        startIcon={<AddIcon />}
                        disabled={form.times.length >= PLAN_TIMES_MAX}
                        onClick={() =>
                            update({ times: [...form.times, { page: 1, at: '', days: [1, 2, 3, 4, 5, 6, 7] }] })
                        }
                    >
                        {ctx.t('Add time')}
                    </Button>
                </Box>
            ) : null}
            {form.plan === 'cycle' ? (
                <Grid
                    container
                    spacing={2}
                    sx={{ mb: 2 }}
                >
                    {Array.from({ length: count }, (_unused, index) => (
                        <Grid
                            key={index}
                            size={{ xs: 6, sm: 3 }}
                        >
                            <TextField
                                fullWidth
                                type="number"
                                sx={FIELD_SX}
                                label={ctx.t('Page %s (min)', index + 1)}
                                value={form.cycle[index] ?? ''}
                                onChange={event =>
                                    update({
                                        cycle: Array.from({ length: count }, (_u, i) =>
                                            i === index ? event.target.value : (form.cycle[i] ?? ''),
                                        ),
                                    })
                                }
                            />
                        </Grid>
                    ))}
                </Grid>
            ) : null}
            {props.buttons && props.buttons.length > 0 ? (
                <>
                    <Typography variant="subtitle2">{ctx.t('Buttons')}</Typography>
                    <Grid
                        container
                        spacing={2}
                        sx={{ my: 1 }}
                    >
                        {props.buttons.map(button => (
                            <Grid
                                key={button.button}
                                size={{ xs: 12, sm: 4 }}
                            >
                                <TextField
                                    select
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={ctx.t('Button %s', button.button)}
                                    value={form.buttons[String(button.button)] ?? 'actions'}
                                    onChange={event =>
                                        update({
                                            buttons: {
                                                ...form.buttons,
                                                [String(button.button)]: event.target.value as ButtonRole,
                                            },
                                        })
                                    }
                                >
                                    {roles.map(role => (
                                        <MenuItem
                                            key={role.value}
                                            value={role.value}
                                        >
                                            {role.label}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            </Grid>
                        ))}
                    </Grid>
                </>
            ) : null}
            <TextField
                type="number"
                sx={{ ...FIELD_SX, width: 260, my: 1 }}
                label={ctx.t('Back to the plan page after (min)')}
                value={form.homeAfterMin}
                helperText={ctx.t('After a button or command; 0 = stay')}
                onChange={event => update({ homeAfterMin: event.target.value })}
            />
            {result.ok ? null : (
                <Alert
                    severity="error"
                    sx={{ my: 1 }}
                >
                    {result.page ? `${ctx.t('Page %s', result.page)}: ` : ''}
                    {ctx.t(result.error)}
                </Alert>
            )}
            {plan?.ok && plan.budget ? (
                <Alert
                    severity={
                        plan.budget.level === 'warn' ? 'error' : plan.budget.level === 'hint' ? 'warning' : 'info'
                    }
                    sx={{ my: 1 }}
                    data-testid="tag-pages-budget"
                >
                    {budgetText(ctx, plan.budget)}
                </Alert>
            ) : plan && !plan.ok && plan.error ? (
                <Alert
                    severity="error"
                    sx={{ my: 1 }}
                >
                    {plan.error}
                </Alert>
            ) : null}
            <Button
                variant="contained"
                startIcon={<SaveIcon />}
                disabled={!dirty || busy}
                onClick={() => void save()}
                sx={{ mt: 1 }}
            >
                {ctx.t('Save pages')}
            </Button>
        </Box>
    );
}

import type React from 'react';
import { Alert, Box, Button, Divider, IconButton, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import type {
    ChartElement,
    ChartSeries,
    ColorRule,
    Layout,
    LayoutElement,
    ParamDef,
    StateBinding,
    SymbolElement,
    SymbolVariant,
    ValueFormat,
} from '../../../packages/render/src/model';
import { SYMBOL_FONTS, type SymbolFamily } from '../../../packages/render/src/symbol-fonts';
import { useFontUpload } from '../FontUpload';
import type { SymbolLibrary } from '../logic/symbol-search';
import type { UiContext } from '../types';
import {
    ColorRulesEditor,
    ConditionEditor,
    DEFAULT_COMPARISON,
    ThresholdEditor,
    VisibleIfEditor,
} from './ConditionEditor';
import { bindingWithUse, defaultFont, parseValue, stateUseOptions, valueText } from './editor-helpers';
import type { EditorAction, EditorState, ElementPatch } from './logic/editor-state';
import { paramListIssues, parseParamDefault, sanitizeParamKey, type ParamType } from './logic/params';
import {
    chooseSymbol,
    hasSymbolPlaceholder,
    namesMissingIn,
    symbolLimit,
    withSymbolFont,
    type SymbolPatch,
} from './logic/symbol-choice';
import { findElement } from './logic/tree';
import {
    BoolProp,
    ColorField,
    FontField,
    TextSizeField,
    NumField,
    SelectProp,
    StateField,
    TextProp,
    ValueTextField,
    type FontChoices,
    type ParamBinding,
} from './PropertyFields';
import AiImageFields, { type AiEditorContext } from './AiImageFields';
import QrFields from './QrFields';
import { qrMinSide, sideFloor } from './logic/qr';
import { secretParamKeys } from '../../../packages/render/src/qr';
import ImageUpload from './ImageUpload';
import SymbolPicker from './SymbolPicker';
import { shownType, typeLabel } from './TilePalette';

/** Properties of the property panel. */
export interface PropertiesPanelProps {
    ctx: UiContext;
    state: EditorState;
    dispatch: (action: EditorAction) => void;
    palette: readonly string[];
    fonts: FontChoices;
    symbols: SymbolLibrary | undefined;
    /** A symbol font was uploaded from the panel. */
    onFontUploaded?: () => void;
    /** Draft as rendered, preview tag and values, for the AI picture. */
    ai?: AiEditorContext;
}

const COLOR_PROPS: Record<LayoutElement['type'], ColorRule['prop'][]> = {
    text: ['color'],
    value: ['color'],
    line: ['color'],
    symbol: ['color'],
    trend: ['color', 'fill'],
    box: ['fill', 'border'],
    circle: ['fill', 'border'],
    polygon: ['fill', 'border'],
    bar: ['fill', 'border'],
    image: [],
    chart: [],
    group: ['color', 'fill', 'border'],
};

function Grid2(props: { children: React.ReactNode }): React.JSX.Element {
    return <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>{props.children}</Box>;
}

function Section(props: { title: string; children: React.ReactNode }): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Divider sx={{ mt: 0.5 }} />
            <Typography variant="subtitle2">{props.title}</Typography>
            {props.children}
        </Box>
    );
}

function pointsText(points: [number, number][]): string {
    return points.map(([x, y]) => `${x},${y}`).join(' ');
}

function parsePoints(text: string): [number, number][] | undefined {
    const parts = text
        .trim()
        .split(/[\s;]+/)
        .filter(Boolean);
    const points: [number, number][] = [];
    for (const part of parts) {
        const [x, y] = part.split(',').map(Number);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            return undefined;
        }
        points.push([Math.round(x), Math.round(y)]);
    }
    return points.length >= 3 ? points : undefined;
}

function parseFixed(text: string): string | number | boolean | null {
    return parseValue(text) ?? null;
}

function parseNumberOrNull(text: string): number | null {
    const trimmed = text.trim();
    const number = Number(trimmed);
    return trimmed === '' || !Number.isFinite(number) ? null : number;
}

function SourceEditor(props: {
    ctx: UiContext;
    source: StateBinding | { value: string | number | boolean | null };
    numeric?: boolean;
    binding?: ParamBinding;
    onChange: (source: StateBinding | { value: string | number | boolean | null }) => void;
}): React.JSX.Element {
    const { ctx, source } = props;
    const isState = 'state' in source;
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <SelectProp
                label={ctx.t('Source')}
                value={isState ? 'state' : 'value'}
                options={[
                    { value: 'state', label: ctx.t('Data point') },
                    { value: 'value', label: ctx.t('Fixed value') },
                ]}
                onChange={kind => props.onChange(kind === 'state' ? { state: '' } : { value: null })}
            />
            {'state' in source ? (
                <StateBindingFields
                    ctx={ctx}
                    value={source}
                    binding={props.binding}
                    onChange={props.onChange}
                />
            ) : props.numeric ? (
                <ValueTextField
                    label={ctx.t('Fixed value')}
                    value={typeof source.value === 'number' ? source.value : null}
                    toText={value => (value === null ? '' : String(value))}
                    parse={parseNumberOrNull}
                    onChange={value => props.onChange({ value })}
                />
            ) : (
                <ValueTextField
                    label={ctx.t('Fixed value')}
                    value={source.value}
                    toText={valueText}
                    parse={parseFixed}
                    onChange={value => props.onChange({ value })}
                />
            )}
        </Box>
    );
}

function StateBindingFields(props: {
    ctx: UiContext;
    value: StateBinding;
    binding?: ParamBinding;
    onChange: (value: StateBinding) => void;
}): React.JSX.Element {
    const { ctx, value } = props;
    return (
        <Box sx={{ display: 'flex', gap: 0.5 }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <StateField
                    ctx={ctx}
                    value={value.state}
                    binding={props.binding}
                    onChange={state => props.onChange({ ...value, state })}
                />
            </Box>
            <Box sx={{ width: 90, flexShrink: 0 }}>
                <SelectProp
                    label={ctx.t('Use')}
                    value={value.use ?? 'val'}
                    options={stateUseOptions(ctx)}
                    onChange={use => props.onChange(bindingWithUse(value.state, use))}
                />
            </Box>
        </Box>
    );
}

function FormatEditor(props: {
    ctx: UiContext;
    value: ValueFormat | undefined;
    onChange: (value: ValueFormat | undefined) => void;
}): React.JSX.Element {
    const { ctx } = props;
    const format = props.value ?? {};
    const set = (patch: Partial<ValueFormat>): void => {
        const next: Record<string, unknown> = { ...format, ...patch };
        for (const [key, value] of Object.entries(next)) {
            if (value === undefined || value === '') {
                delete next[key];
            }
        }
        props.onChange(Object.keys(next).length ? next : undefined);
    };
    return (
        <Grid2>
            <NumField
                label={ctx.t('Decimals')}
                value={format.decimals}
                optional
                min={0}
                max={10}
                onChange={decimals => set({ decimals })}
            />
            <SelectProp
                label={ctx.t('Decimal separator')}
                value={format.decimalSeparator ?? ''}
                options={[
                    { value: '', label: ctx.t('Default') },
                    { value: ',', label: ',' },
                    { value: '.', label: '.' },
                ]}
                onChange={decimalSeparator => set({ decimalSeparator })}
            />
            <NumField
                label={ctx.t('Factor')}
                value={format.factor}
                optional
                step={0.001}
                onChange={factor => set({ factor })}
            />
            <TextProp
                ctx={ctx}
                label={ctx.t('Unit')}
                value={format.unit}
                stateInsert
                testId="editor-prop-unit"
                onChange={unit => set({ unit })}
            />
            <Box sx={{ gridColumn: 'span 2' }}>
                <TextProp
                    label={ctx.t('Date format')}
                    value={format.date}
                    helperText={ctx.t('Tokens YYYY, YY, MM, DD, hh, mm, ss, e.g. DD.MM.YYYY hh:mm')}
                    onChange={date => set({ date })}
                />
            </Box>
            <Box sx={{ gridColumn: 'span 2' }}>
                <SelectProp
                    label={ctx.t('Time since')}
                    value={format.since ?? ''}
                    options={[
                        { value: '', label: ctx.t('Off') },
                        { value: 'day', label: ctx.t('In days (today, 3 days ago)') },
                        { value: 'hour', label: ctx.t('In hours (below one hour the time of day)') },
                        { value: 'auto', label: ctx.t('In hours on the first day, then in days') },
                    ]}
                    onChange={since =>
                        set({
                            since: (since || undefined) as ValueFormat['since'],
                            date: since ? (format.date ?? 'DD.MM.YYYY') : format.date,
                        })
                    }
                />
            </Box>
        </Grid2>
    );
}

function VariantsEditor(props: {
    ctx: UiContext;
    element: SymbolElement;
    library: SymbolLibrary | undefined;
    params: readonly ParamDef[] | undefined;
    onSymbol: (index: number, choice: { family: SymbolFamily; name: string }) => void;
    onChange: (value: SymbolVariant[] | undefined) => void;
}): React.JSX.Element {
    const { ctx, element } = props;
    const list = element.variants ?? [];
    const set = (next: SymbolVariant[]): void => props.onChange(next.length ? next : undefined);
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {list.map((variant, index) => (
                <Box
                    key={index}
                    sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}
                >
                    <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
                        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                            <SymbolPicker
                                ctx={ctx}
                                library={props.library}
                                font={element.font}
                                value={variant.symbol}
                                code={variant.code}
                                limit={symbolLimit(element, index)}
                                onChange={choice => props.onSymbol(index, choice)}
                            />
                        </Box>
                        <IconButton
                            size="small"
                            onClick={() => set(list.filter((_v, i) => i !== index))}
                        >
                            <DeleteIcon fontSize="small" />
                        </IconButton>
                    </Box>
                    <ConditionEditor
                        ctx={ctx}
                        value={variant.when}
                        params={props.params}
                        onChange={when => set(list.map((v, i) => (i === index ? { ...v, when } : v)))}
                    />
                </Box>
            ))}
            <Button
                size="small"
                startIcon={<AddIcon />}
                onClick={() => set([...list, { when: DEFAULT_COMPARISON, symbol: element.symbol, code: element.code }])}
                sx={{ alignSelf: 'flex-start' }}
            >
                {ctx.t('Add variant')}
            </Button>
        </Box>
    );
}

function SymbolProperties(props: {
    ctx: UiContext;
    element: SymbolElement;
    library: SymbolLibrary | undefined;
    fonts: FontChoices;
    params: readonly ParamDef[] | undefined;
    update: (patch: SymbolPatch) => void;
    onFontUploaded?: () => void;
    children: React.ReactNode;
}): React.JSX.Element {
    const { ctx, element, library, update } = props;
    const upload = useFontUpload(ctx, () => props.onFontUploaded?.());
    const choose = (index: number | undefined, choice: { family: SymbolFamily; name: string }): void => {
        if (library) {
            update(chooseSymbol(element, index, choice, library.codes, props.fonts.onAll));
        }
    };
    const missing = !props.fonts.unknown && !props.fonts.onAll.includes(element.font);
    return (
        <>
            <SymbolPicker
                ctx={ctx}
                library={library}
                font={element.font}
                value={element.symbol}
                code={element.code}
                limit={symbolLimit(element, undefined)}
                onChange={choice => choose(undefined, choice)}
            />
            {hasSymbolPlaceholder(element) ? (
                <SelectProp
                    label={ctx.t('Symbol font')}
                    value={element.font}
                    options={SYMBOL_FONTS.map(font => ({
                        value: font,
                        label: font,
                        disabled: namesMissingIn(element, font, library?.codes).length > 0,
                    }))}
                    helperText={ctx.t('Decides which names the parameter may have.')}
                    onChange={font => update(withSymbolFont(element, font, library?.codes))}
                />
            ) : (
                <Typography
                    variant="caption"
                    color="text.secondary"
                    data-testid="symbol-font"
                >
                    {ctx.t('Symbol font')}: {element.font}
                </Typography>
            )}
            {missing ? (
                <Box
                    data-testid="symbol-font-missing"
                    sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
                >
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ flexGrow: 1, minWidth: 0 }}
                    >
                        {ctx.t('Not on all APs: the layout is sent as image until the font is uploaded.')}
                    </Typography>
                    {SYMBOL_FONTS.includes(element.font) ? (
                        <Button
                            size="small"
                            variant="outlined"
                            disabled={upload.busy}
                            onClick={() => void upload.start(element.font)}
                        >
                            {ctx.t('Upload now')}
                        </Button>
                    ) : null}
                </Box>
            ) : null}
            {upload.error ? (
                <Alert
                    severity="error"
                    onClose={() => upload.setError('')}
                >
                    {upload.error}
                </Alert>
            ) : null}
            {upload.resultView}
            {upload.dialog}
            {props.children}
            <Section title={ctx.t('Variants by condition')}>
                <VariantsEditor
                    ctx={ctx}
                    element={element}
                    library={library}
                    params={props.params}
                    onSymbol={choose}
                    onChange={variants => update({ variants })}
                />
            </Section>
        </>
    );
}

const PARAM_TYPE_LABELS: Record<ParamType, string> = {
    string: 'Text',
    number: 'Number',
    state: 'Data point',
    color: 'Colour',
    symbol: 'Symbol',
};

function ParamsEditor(props: {
    ctx: UiContext;
    layout: Layout;
    palette: readonly string[];
    onChange: (value: ParamDef[] | undefined) => void;
}): React.JSX.Element {
    const { ctx } = props;
    const list = props.layout.params ?? [];
    const issues = paramListIssues(props.layout);
    const secret = secretParamKeys(props.layout);
    const set = (next: ParamDef[]): void => props.onChange(next.length ? next : undefined);
    const replace = (index: number, patch: Partial<ParamDef>): void =>
        set(
            list.map((param, i) => {
                if (i !== index) {
                    return param;
                }
                const next: ParamDef = { ...param, ...patch };
                if (next.default === undefined) {
                    delete next.default;
                }
                return next;
            }),
        );
    return (
        <Box
            data-testid="editor-params"
            sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
        >
            <Typography
                variant="body2"
                color="text.secondary"
            >
                {ctx.t('Use {{param.key}} in texts and state IDs. Without default the tag must set the value.')}
            </Typography>
            {list.map((param, index) => (
                <Box
                    key={index}
                    data-testid={`editor-param-${index}`}
                    sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 0.5, alignItems: 'start' }}
                >
                    <TextProp
                        label={ctx.t('Key')}
                        value={param.key}
                        onChange={key => replace(index, { key: sanitizeParamKey(key) })}
                    />
                    <SelectProp
                        label={ctx.t('Type')}
                        value={param.type ?? 'string'}
                        options={Object.entries(PARAM_TYPE_LABELS).map(([value, label]) => ({
                            value,
                            label: ctx.t(label),
                        }))}
                        onChange={type =>
                            replace(index, {
                                type: type as ParamType,
                                default: parseParamDefault(
                                    type as ParamType,
                                    param.default === undefined ? '' : String(param.default),
                                ),
                            })
                        }
                    />
                    <IconButton
                        size="small"
                        aria-label={ctx.t('Delete')}
                        onClick={() => set(list.filter((_p, i) => i !== index))}
                    >
                        <DeleteIcon fontSize="small" />
                    </IconButton>
                    <Box sx={{ gridColumn: 'span 2' }}>
                        {param.type === 'color' ? (
                            <ColorField
                                ctx={ctx}
                                label={ctx.t('Default')}
                                value={typeof param.default === 'string' ? param.default : undefined}
                                palette={props.palette}
                                optional
                                onChange={value => replace(index, { default: value })}
                            />
                        ) : param.type === 'state' ? (
                            <StateField
                                ctx={ctx}
                                label={ctx.t('Default (empty = required)')}
                                value={typeof param.default === 'string' ? param.default : ''}
                                onChange={value => replace(index, { default: parseParamDefault('state', value) })}
                            />
                        ) : secret.includes(param.key) ? (
                            <Typography
                                variant="body2"
                                color="text.secondary"
                            >
                                {ctx.t('Password of a QR code: no default, it is set at the tag')}
                            </Typography>
                        ) : (
                            <ValueTextField<string | number | undefined>
                                label={ctx.t('Default (empty = required)')}
                                value={param.default}
                                toText={value => (value === undefined ? '' : String(value))}
                                parse={text => parseParamDefault(param.type, text)}
                                onChange={value => replace(index, { default: value })}
                            />
                        )}
                    </Box>
                </Box>
            ))}
            {issues.undeclared.length ? (
                <Alert
                    severity="warning"
                    action={
                        <Button
                            size="small"
                            data-testid="editor-params-declare"
                            onClick={() =>
                                set([...list, ...issues.undeclared.map(key => ({ key, type: 'string' as const }))])
                            }
                        >
                            {ctx.t('Add')}
                        </Button>
                    }
                >
                    {ctx.t('Used but not declared: %s', issues.undeclared.join(', '))}
                </Alert>
            ) : null}
            {issues.duplicate.length || issues.emptyKeys.length ? (
                <Alert severity="error">{ctx.t('Every parameter needs its own key.')}</Alert>
            ) : null}
            {issues.badDefault.length ? (
                <Alert severity="warning">
                    {ctx.t('Default does not fit the type: %s', issues.badDefault.join(', '))}
                </Alert>
            ) : null}
            {issues.unused.length ? (
                <Typography
                    variant="caption"
                    color="text.secondary"
                >
                    {ctx.t('Not used yet: %s', issues.unused.join(', '))}
                </Typography>
            ) : null}
            <Button
                size="small"
                startIcon={<AddIcon />}
                data-testid="editor-param-add"
                onClick={() => {
                    let n = list.length + 1;
                    while (list.some(param => param.key === `param${n}`)) {
                        n += 1;
                    }
                    set([...list, { key: `param${n}`, type: 'string', default: '' }]);
                }}
                sx={{ alignSelf: 'flex-start' }}
            >
                {ctx.t('Add parameter')}
            </Button>
        </Box>
    );
}

function HistoryInstanceField(props: {
    ctx: UiContext;
    value: string | undefined;
    onChange: (value: string | undefined) => void;
}): React.JSX.Element {
    const { ctx } = props;
    return (
        <TextProp
            label={ctx.t('History instance')}
            value={props.value}
            helperText={ctx.t('e.g. influxdb.0, history.0 or sql.0; empty = default history of the system')}
            onChange={value => props.onChange(value.trim() || undefined)}
        />
    );
}

const MAX_CHART_SERIES = 2;

function ChartProperties(props: {
    ctx: UiContext;
    element: ChartElement;
    palette: readonly string[];
    fonts: FontChoices;
    binding: ParamBinding;
    onChange: (patch: Record<string, unknown>) => void;
}): React.JSX.Element {
    const { ctx, element, onChange } = props;
    const setSeries = (index: number, patch: Partial<ChartSeries>): void =>
        onChange({
            series: element.series.map((entry, i) => {
                if (i !== index) {
                    return entry;
                }
                const next: Record<string, unknown> = { ...entry, ...patch };
                for (const [key, value] of Object.entries(next)) {
                    if (value === undefined) {
                        delete next[key];
                    }
                }
                return next as unknown as ChartSeries;
            }),
        });
    const num = (key: 'x' | 'y' | 'w' | 'h', label: string, min?: number): React.JSX.Element => (
        <NumField
            label={label}
            value={element[key]}
            min={min}
            onChange={value => onChange({ [key]: value })}
        />
    );
    const labels = element.labels;
    return (
        <Box
            data-testid="editor-chart"
            sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
        >
            <Grid2>
                {num('x', 'X')}
                {num('y', 'Y')}
                {num('w', ctx.t('Width'), 1)}
                {num('h', ctx.t('Height'), 1)}
            </Grid2>
            <Section title={ctx.t('Series')}>
                {element.series.map((series, index) => (
                    <Box
                        key={index}
                        data-testid={`editor-chart-series-${index}`}
                        sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}
                    >
                        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'flex-start' }}>
                            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                <StateField
                                    ctx={ctx}
                                    label={ctx.t('State of series %s', index + 1)}
                                    value={series.source.state}
                                    binding={props.binding}
                                    onChange={state => setSeries(index, { source: { ...series.source, state } })}
                                />
                            </Box>
                            {element.series.length > 1 ? (
                                <IconButton
                                    size="small"
                                    aria-label={ctx.t('Delete')}
                                    onClick={() => onChange({ series: element.series.filter((_s, i) => i !== index) })}
                                    sx={{ mt: 0.5 }}
                                >
                                    <DeleteIcon fontSize="small" />
                                </IconButton>
                            ) : null}
                        </Box>
                        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0.5 }}>
                            <ColorField
                                ctx={ctx}
                                label={ctx.t('Colour')}
                                value={series.color}
                                palette={props.palette}
                                optional
                                onChange={value => setSeries(index, { color: value })}
                            />
                            <SelectProp
                                label={ctx.t('Line width')}
                                value={String(series.width ?? 1)}
                                options={['1', '2', '3'].map(value => ({ value, label: value }))}
                                onChange={value => setSeries(index, { width: Number(value) as 1 | 2 | 3 })}
                            />
                            <SelectProp
                                label={ctx.t('Style')}
                                value={series.style ?? 'line'}
                                options={[
                                    { value: 'line', label: ctx.t('Line') },
                                    { value: 'step', label: ctx.t('Steps') },
                                ]}
                                onChange={value => setSeries(index, { style: value as 'line' | 'step' })}
                            />
                        </Box>
                    </Box>
                ))}
                {element.series.length < MAX_CHART_SERIES ? (
                    <Button
                        size="small"
                        startIcon={<AddIcon />}
                        data-testid="editor-chart-add-series"
                        onClick={() =>
                            onChange({
                                series: [...element.series, { source: { state: '' }, color: 'black', width: 1 }],
                            })
                        }
                        sx={{ alignSelf: 'flex-start' }}
                    >
                        {ctx.t('Add series')}
                    </Button>
                ) : null}
            </Section>
            <Section title={ctx.t('Time range and axis')}>
                <Grid2>
                    <NumField
                        label={ctx.t('Hours')}
                        value={element.hours}
                        min={1}
                        testId="editor-chart-hours"
                        onChange={hours => hours && hours > 0 && onChange({ hours })}
                    />
                    <SelectProp
                        label={ctx.t('Aggregation')}
                        value={element.aggregate}
                        options={[
                            { value: 'average', label: ctx.t('Average') },
                            { value: 'minmax', label: ctx.t('Minimum and maximum') },
                            { value: 'last', label: ctx.t('Last value') },
                        ]}
                        onChange={aggregate => onChange({ aggregate })}
                    />
                    <NumField
                        label={ctx.t('Axis minimum (empty = auto)')}
                        value={element.min}
                        optional
                        step={0.1}
                        onChange={min => onChange({ min })}
                    />
                    <NumField
                        label={ctx.t('Axis maximum (empty = auto)')}
                        value={element.max}
                        optional
                        step={0.1}
                        onChange={max => onChange({ max })}
                    />
                    <NumField
                        label={ctx.t('Grid lines')}
                        value={element.grid?.lines}
                        optional
                        min={0}
                        onChange={lines => onChange({ grid: lines ? { ...element.grid, lines } : undefined })}
                    />
                    {element.grid ? (
                        <ColorField
                            ctx={ctx}
                            label={ctx.t('Grid colour')}
                            value={element.grid.color}
                            palette={props.palette}
                            optional
                            onChange={value => onChange({ grid: { ...element.grid, color: value } })}
                        />
                    ) : null}
                </Grid2>
                <HistoryInstanceField
                    ctx={ctx}
                    value={element.instance}
                    onChange={instance => onChange({ instance })}
                />
            </Section>
            <Section title={ctx.t('Axis labels')}>
                <BoolProp
                    label={ctx.t('Show minimum and maximum')}
                    value={!!labels}
                    onChange={on =>
                        onChange({
                            labels: on
                                ? { font: defaultFont(props.fonts.onAll), size: 10, color: 'black', decimals: 0 }
                                : undefined,
                        })
                    }
                />
                {labels ? (
                    <>
                        <FontField
                            ctx={ctx}
                            value={labels.font}
                            fonts={props.fonts}
                            onChange={font => onChange({ labels: { ...labels, font } })}
                        />
                        <Grid2>
                            <TextSizeField
                                ctx={ctx}
                                font={labels.font}
                                value={labels.size}
                                onChange={size => size && size > 0 && onChange({ labels: { ...labels, size } })}
                            />
                            <NumField
                                label={ctx.t('Decimals')}
                                value={labels.decimals}
                                optional
                                min={0}
                                max={6}
                                onChange={decimals => onChange({ labels: { ...labels, decimals } })}
                            />
                            <ColorField
                                ctx={ctx}
                                label={ctx.t('Colour')}
                                value={labels.color}
                                palette={props.palette}
                                optional
                                onChange={value => onChange({ labels: { ...labels, color: value } })}
                            />
                        </Grid2>
                    </>
                ) : null}
            </Section>
        </Box>
    );
}

function LayoutProperties(props: PropertiesPanelProps): React.JSX.Element {
    const { ctx, state, dispatch } = props;
    const layout: Layout = state.layout;
    const fixed = layout.size && layout.size !== 'tag' ? layout.size : undefined;
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Typography variant="subtitle2">{ctx.t('Layout')}</Typography>
            <TextProp
                label={ctx.t('Name')}
                value={layout.name}
                onChange={name => dispatch({ type: 'updateLayout', patch: { name } })}
            />
            <SelectProp
                label={ctx.t('Size')}
                value={fixed ? 'fixed' : 'tag'}
                options={[
                    { value: 'fixed', label: ctx.t('Fixed size') },
                    { value: 'tag', label: ctx.t('Size of the tag') },
                ]}
                onChange={mode =>
                    dispatch({
                        type: 'updateLayout',
                        patch: { size: mode === 'tag' ? 'tag' : { w: state.labelSize.w, h: state.labelSize.h } },
                    })
                }
            />
            {fixed ? (
                <Grid2>
                    <NumField
                        label={ctx.t('Width')}
                        value={fixed.w}
                        min={1}
                        onChange={w =>
                            w && w > 0 && dispatch({ type: 'updateLayout', patch: { size: { ...fixed, w } } })
                        }
                    />
                    <NumField
                        label={ctx.t('Height')}
                        value={fixed.h}
                        min={1}
                        onChange={h =>
                            h && h > 0 && dispatch({ type: 'updateLayout', patch: { size: { ...fixed, h } } })
                        }
                    />
                </Grid2>
            ) : null}
            <ColorField
                ctx={ctx}
                label={ctx.t('Background')}
                value={layout.background}
                palette={props.palette}
                optional
                onChange={background => dispatch({ type: 'updateLayout', patch: { background } })}
            />
            <Section title={ctx.t('Parameters')}>
                <ParamsEditor
                    ctx={ctx}
                    layout={layout}
                    palette={props.palette}
                    onChange={params => dispatch({ type: 'updateLayout', patch: { params } })}
                />
            </Section>
        </Box>
    );
}

function ElementProperties(props: PropertiesPanelProps & { element: LayoutElement }): React.JSX.Element {
    const { ctx, element, dispatch, palette } = props;
    const id = element.id ?? '';
    const params = props.state.layout.params;
    const update = (patch: Record<string, unknown>): void =>
        dispatch({ type: 'update', ids: [id], patch: patch as ElementPatch });
    const bind = (type: ParamType, base?: string): ParamBinding => ({
        params: params ?? [],
        type,
        base,
        onCreate: def => dispatch({ type: 'updateLayout', patch: { params: [...(params ?? []), def] } }),
    });
    const codeSide = element.type === 'image' && element.qr ? qrMinSide(element.qr) : undefined;
    const num = (key: string, label: string, optional = false, min?: number, floor?: number): React.JSX.Element => (
        <NumField
            key={key}
            label={label}
            value={(element as unknown as Record<string, number | undefined>)[key]}
            optional={optional}
            min={min}
            floor={floor}
            onChange={value => update({ [key]: value })}
        />
    );
    const color = (key: string, label: string, optional = true): React.JSX.Element => (
        <ColorField
            key={key}
            ctx={ctx}
            label={label}
            value={(element as unknown as Record<string, string | undefined>)[key]}
            palette={palette}
            optional={optional}
            onChange={value => update({ [key]: value })}
        />
    );
    const align = (value: string | undefined): React.JSX.Element => (
        <SelectProp
            label={ctx.t('Alignment')}
            value={value ?? 'left'}
            options={[
                { value: 'left', label: ctx.t('Left') },
                { value: 'center', label: ctx.t('Centre') },
                { value: 'right', label: ctx.t('Right') },
            ]}
            onChange={next => update({ align: next === 'left' ? undefined : next })}
        />
    );

    let specific: React.ReactNode = null;
    switch (element.type) {
        case 'text':
            specific = (
                <>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                    </Grid2>
                    <TextProp
                        ctx={ctx}
                        label={ctx.t('Text')}
                        value={element.text}
                        multiline
                        stateInsert
                        testId="editor-prop-text"
                        helperText={ctx.t('Placeholders: {{param.key}}, {{state:id}}')}
                        binding={bind('string', element.name ?? element.text)}
                        onChange={text => update({ text })}
                    />
                    <FontField
                        ctx={ctx}
                        value={element.font}
                        fonts={props.fonts}
                        onChange={font => update({ font })}
                    />
                    <Grid2>
                        <TextSizeField
                            ctx={ctx}
                            font={element.font}
                            value={element.size}
                            onChange={size => size && size > 0 && update({ size })}
                        />
                        {color('color', ctx.t('Colour'))}
                        {align(element.align)}
                        {num('maxWidth', ctx.t('Maximum width'), true, 1)}
                        {num('lineHeight', ctx.t('Line height'), true, 1)}
                        {num('maxLines', ctx.t('Most lines'), true, 1)}
                    </Grid2>
                    <BoolProp
                        label={ctx.t('Shorten with ellipsis')}
                        value={element.ellipsis}
                        onChange={ellipsis => update({ ellipsis: ellipsis || undefined })}
                    />
                    <BoolProp
                        label={ctx.t('Wrap at word boundaries within the maximum width')}
                        value={element.wrap}
                        onChange={wrap => update({ wrap: wrap || undefined })}
                    />
                </>
            );
            break;
        case 'value':
            specific = (
                <>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                    </Grid2>
                    <SourceEditor
                        ctx={ctx}
                        source={element.source}
                        binding={bind('state')}
                        onChange={source => update({ source })}
                    />
                    <Grid2>
                        <TextProp
                            ctx={ctx}
                            label={ctx.t('Prefix')}
                            value={element.prefix}
                            stateInsert
                            testId="editor-prop-prefix"
                            onChange={prefix => update({ prefix: prefix || undefined })}
                        />
                        <TextProp
                            ctx={ctx}
                            label={ctx.t('Fallback text')}
                            value={element.fallback}
                            stateInsert
                            testId="editor-prop-fallback"
                            onChange={fallback => update({ fallback: fallback || undefined })}
                        />
                    </Grid2>
                    <FormatEditor
                        ctx={ctx}
                        value={element.format}
                        onChange={format => update({ format })}
                    />
                    <FontField
                        ctx={ctx}
                        value={element.font}
                        fonts={props.fonts}
                        onChange={font => update({ font })}
                    />
                    <Grid2>
                        <TextSizeField
                            ctx={ctx}
                            font={element.font}
                            value={element.size}
                            onChange={size => size && size > 0 && update({ size })}
                        />
                        {color('color', ctx.t('Colour'))}
                        {align(element.align)}
                        {num('maxWidth', ctx.t('Maximum width'), true, 1)}
                        {num('lineHeight', ctx.t('Line height'), true, 1)}
                        {num('maxLines', ctx.t('Most lines'), true, 1)}
                    </Grid2>
                    <BoolProp
                        label={ctx.t('Wrap at word boundaries within the maximum width')}
                        value={element.wrap}
                        onChange={wrap => update({ wrap: wrap || undefined })}
                    />
                    <ThresholdEditor
                        ctx={ctx}
                        value={element.thresholds}
                        palette={palette}
                        onChange={thresholds => update({ thresholds })}
                    />
                </>
            );
            break;
        case 'box':
            specific = (
                <Grid2>
                    {num('x', 'X')}
                    {num('y', 'Y')}
                    {num('w', ctx.t('Width'), false, 1)}
                    {num('h', ctx.t('Height'), false, 1)}
                    {color('fill', ctx.t('Fill'))}
                    {color('border', ctx.t('Border'))}
                    {num('borderWidth', ctx.t('Border width'), true, 0)}
                    {num('radius', ctx.t('Corner radius'), true, 0)}
                </Grid2>
            );
            break;
        case 'line':
            specific = (
                <>
                    <Grid2>
                        {num('x1', 'X1')}
                        {num('y1', 'Y1')}
                        {num('x2', 'X2')}
                        {num('y2', 'Y2')}
                        {color('color', ctx.t('Colour'))}
                        {num('width', ctx.t('Line width'), true, 1)}
                    </Grid2>
                    <BoolProp
                        label={ctx.t('Dashed')}
                        value={!!element.dash}
                        onChange={dashed => update({ dash: dashed ? [4, 2] : undefined })}
                    />
                    {element.dash ? (
                        <Grid2>
                            <NumField
                                label={ctx.t('Dash')}
                                value={element.dash[0]}
                                min={1}
                                onChange={value => value && update({ dash: [value, element.dash?.[1] ?? 2] })}
                            />
                            <NumField
                                label={ctx.t('Gap')}
                                value={element.dash[1]}
                                min={1}
                                onChange={value => value && update({ dash: [element.dash?.[0] ?? 4, value] })}
                            />
                        </Grid2>
                    ) : null}
                </>
            );
            break;
        case 'circle': {
            const ellipse = element.r === undefined;
            specific = (
                <>
                    <SelectProp
                        label={ctx.t('Shape')}
                        value={ellipse ? 'ellipse' : 'circle'}
                        options={[
                            { value: 'circle', label: ctx.t('Circle') },
                            { value: 'ellipse', label: ctx.t('Ellipse') },
                        ]}
                        onChange={shape =>
                            shape === 'ellipse'
                                ? update({ r: undefined, rx: element.r ?? 10, ry: element.r ?? 10 })
                                : update({ r: element.rx ?? element.ry ?? 10, rx: undefined, ry: undefined })
                        }
                    />
                    <Grid2>
                        {num('x', ctx.t('Centre X'))}
                        {num('y', ctx.t('Centre Y'))}
                        {ellipse ? num('rx', ctx.t('Radius X'), false, 0) : num('r', ctx.t('Radius'), false, 0)}
                        {ellipse ? num('ry', ctx.t('Radius Y'), false, 0) : null}
                        {color('fill', ctx.t('Fill'))}
                        {color('border', ctx.t('Border'))}
                        {num('borderWidth', ctx.t('Border width'), true, 0)}
                    </Grid2>
                </>
            );
            break;
        }
        case 'polygon':
            specific = (
                <>
                    <ValueTextField
                        label={ctx.t('Points (x,y separated by spaces)')}
                        value={element.points}
                        toText={pointsText}
                        parse={text => parsePoints(text) ?? element.points}
                        onChange={points => update({ points })}
                    />
                    <Grid2>
                        {color('fill', ctx.t('Fill'))}
                        {color('border', ctx.t('Border'))}
                    </Grid2>
                </>
            );
            break;
        case 'symbol':
            specific = (
                <>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                    </Grid2>
                    <SymbolProperties
                        ctx={ctx}
                        element={element}
                        library={props.symbols}
                        fonts={props.fonts}
                        params={params}
                        update={update}
                        onFontUploaded={props.onFontUploaded}
                    >
                        <Grid2>
                            {num('size', ctx.t('Size'), false, 1)}
                            {color('color', ctx.t('Colour'))}
                            {align(element.align)}
                        </Grid2>
                    </SymbolProperties>
                </>
            );
            break;
        case 'trend':
            specific = (
                <>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                        {num('w', ctx.t('Width'), false, 1)}
                        {num('h', ctx.t('Height'), false, 1)}
                    </Grid2>
                    <StateBindingFields
                        ctx={ctx}
                        value={element.source}
                        binding={bind('state')}
                        onChange={source => update({ source })}
                    />
                    <SelectProp
                        label={ctx.t('Mode')}
                        value={element.mode}
                        options={[
                            { value: 'previous', label: ctx.t('Compare with previous value') },
                            { value: 'history', label: ctx.t('Compare with the history') },
                            { value: 'bool', label: ctx.t('Boolean state (true rises)') },
                        ]}
                        onChange={mode =>
                            update(mode === 'history' ? { mode } : { mode, windowMin: undefined, instance: undefined })
                        }
                    />
                    {element.mode === 'history' ? (
                        <>
                            <NumField
                                label={ctx.t('Window in minutes (empty = 60)')}
                                value={element.windowMin}
                                optional
                                min={1}
                                testId="editor-trend-window"
                                onChange={windowMin => update({ windowMin })}
                            />
                            <HistoryInstanceField
                                ctx={ctx}
                                value={element.instance}
                                onChange={instance => update({ instance })}
                            />
                        </>
                    ) : null}
                    <Grid2>
                        <SelectProp
                            label={ctx.t('Style')}
                            value={element.style}
                            options={[
                                { value: 'arrow', label: ctx.t('Arrow') },
                                { value: 'diamond', label: ctx.t('Diamond with arrow') },
                            ]}
                            onChange={style => update({ style })}
                        />
                        {element.mode !== 'bool' ? num('tolerance', ctx.t('Tolerance'), true, 0) : null}
                        {color('color', ctx.t('Colour'))}
                        {color('background', ctx.t('Background'))}
                    </Grid2>
                </>
            );
            break;
        case 'chart':
            specific = (
                <ChartProperties
                    ctx={ctx}
                    element={element}
                    palette={palette}
                    fonts={props.fonts}
                    binding={bind('state')}
                    onChange={update}
                />
            );
            break;
        case 'bar':
            specific = (
                <>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                        {num('w', ctx.t('Width'), false, 1)}
                        {num('h', ctx.t('Height'), false, 1)}
                    </Grid2>
                    <SourceEditor
                        ctx={ctx}
                        source={element.source}
                        numeric
                        binding={bind('state')}
                        onChange={source => update({ source })}
                    />
                    <Grid2>
                        {num('min', ctx.t('Minimum'))}
                        {num('max', ctx.t('Maximum'))}
                        <SelectProp
                            label={ctx.t('Direction')}
                            value={element.direction ?? 'right'}
                            options={[
                                { value: 'right', label: ctx.t('To the right') },
                                { value: 'left', label: ctx.t('To the left') },
                                { value: 'up', label: ctx.t('Upwards') },
                                { value: 'down', label: ctx.t('Downwards') },
                            ]}
                            onChange={direction => update({ direction })}
                        />
                        {color('fill', ctx.t('Fill'))}
                        {color('background', ctx.t('Background'))}
                        {color('border', ctx.t('Border'))}
                        {num('borderWidth', ctx.t('Border width'), true, 0)}
                    </Grid2>
                    <ThresholdEditor
                        ctx={ctx}
                        value={element.thresholds}
                        palette={palette}
                        onChange={thresholds => update({ thresholds })}
                    />
                </>
            );
            break;
        case 'image':
            specific = (
                <>
                    <Alert severity="info">{ctx.t('Image elements are sent only as image (traffic light red).')}</Alert>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                        {num('w', ctx.t('Width'), false, 1, codeSide && sideFloor(element.w, codeSide))}
                        {num('h', ctx.t('Height'), false, 1, codeSide && sideFloor(element.h, codeSide))}
                    </Grid2>
                    {element.qr ? null : (
                        <>
                            {element.ai ? null : (
                                <>
                                    <TextProp
                                        label={ctx.t('Adapter (file storage)')}
                                        value={element.adapter}
                                        onChange={adapter => update({ adapter: adapter.trim() })}
                                    />
                                    <TextProp
                                        label={ctx.t('Path')}
                                        value={element.path}
                                        onChange={path => update({ path: path.trim() })}
                                    />
                                    <ImageUpload
                                        ctx={ctx}
                                        onUploaded={(adapter, path) => update({ adapter, path })}
                                    />
                                </>
                            )}
                            <NumField
                                label={ctx.t('Threshold (0 to 255)')}
                                value={element.threshold}
                                optional
                                min={0}
                                max={255}
                                onChange={threshold => update({ threshold })}
                            />
                            <SelectProp
                                label={ctx.t('Fit')}
                                value={element.fit ?? 'stretch'}
                                options={[
                                    { value: 'stretch', label: ctx.t('Stretch (distorts)') },
                                    { value: 'contain', label: ctx.t('Whole picture, keep proportions') },
                                    { value: 'cover', label: ctx.t('Fill the box, crop') },
                                ]}
                                onChange={fit =>
                                    update({ fit: fit === 'contain' || fit === 'cover' ? fit : undefined })
                                }
                            />
                            <BoolProp
                                label={ctx.t('Dithering (grey tones as a dot pattern)')}
                                value={element.dither}
                                onChange={dither => update({ dither: dither || undefined })}
                            />
                            <BoolProp
                                label={ctx.t('Nearest colour of the tag, no dot pattern')}
                                value={element.nearest}
                                onChange={nearest => update({ nearest: nearest || undefined })}
                            />
                        </>
                    )}
                    {element.qr ? (
                        <Section title={ctx.t('QR code')}>
                            <QrFields
                                key={element.id}
                                ctx={ctx}
                                element={{ ...element, qr: element.qr }}
                                layout={props.state.layout}
                                tagSize={props.state.labelSize}
                                bind={base => bind('string', base)}
                                dispatch={dispatch}
                            />
                        </Section>
                    ) : null}
                    {element.ai ? (
                        <Section title={ctx.t('AI picture')}>
                            <AiImageFields
                                key={element.id}
                                ctx={ctx}
                                element={element}
                                ai={props.ai}
                                binding={bind('state')}
                                onChange={ai => update({ ai })}
                            />
                        </Section>
                    ) : null}
                </>
            );
            break;
        case 'group':
            specific = (
                <>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                        {num('w', ctx.t('Width'), true, 1)}
                        {num('h', ctx.t('Height'), true, 1)}
                    </Grid2>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                    >
                        {ctx.t('%s elements in the group', element.elements.length)}
                    </Typography>
                </>
            );
            break;
    }

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Typography variant="subtitle2">
                {typeLabel(ctx, shownType(element))} ({id})
            </Typography>
            <TextProp
                label={ctx.t('Name in the layer list')}
                value={element.name}
                onChange={name => update({ name: name || undefined })}
            />
            <BoolProp
                label={ctx.t('Locked')}
                value={element.locked}
                onChange={locked => dispatch({ type: 'lock', ids: [id], locked })}
            />
            {specific}
            <Divider sx={{ mt: 0.5 }} />
            <VisibleIfEditor
                ctx={ctx}
                value={element.visibleIf}
                params={params}
                onChange={visibleIf => update({ visibleIf })}
            />
            {COLOR_PROPS[element.type].length ? (
                <>
                    <Divider sx={{ mt: 0.5 }} />
                    <ColorRulesEditor
                        ctx={ctx}
                        value={element.colorIf}
                        props={COLOR_PROPS[element.type]}
                        palette={palette}
                        params={params}
                        onChange={colorIf => update({ colorIf })}
                    />
                </>
            ) : null}
        </Box>
    );
}

/**
 * Properties of the selected element (all fields of its type, colours from the palette, fonts, state, conditions,
 * colour rules, symbols), or of the layout when nothing is selected.
 *
 * @param props state, dispatch, palette, fonts, symbols
 * @returns the panel
 */
export default function PropertiesPanel(props: PropertiesPanelProps): React.JSX.Element {
    const { ctx, state } = props;
    const selection = state.selection;
    const element = selection.length === 1 ? findElement(state.layout.elements, selection[0]) : undefined;
    return (
        <Box
            data-testid="editor-props"
            sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
        >
            {selection.length === 0 ? <LayoutProperties {...props} /> : null}
            {element ? (
                <ElementProperties
                    key={element.id}
                    {...props}
                    element={element}
                />
            ) : null}
            {selection.length > 1 ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t('%s elements selected', selection.length)}
                </Typography>
            ) : null}
        </Box>
    );
}

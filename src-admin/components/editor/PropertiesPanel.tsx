import type React from 'react';
import { Alert, Box, Button, Divider, IconButton, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import type {
    ColorRule,
    Layout,
    LayoutElement,
    ParamDef,
    StateBinding,
    SymbolVariant,
    ValueFormat,
} from '../../../packages/render/src/model';
import type { UiContext } from '../types';
import {
    ColorRulesEditor,
    ConditionEditor,
    DEFAULT_COMPARISON,
    ThresholdEditor,
    VisibleIfEditor,
} from './ConditionEditor';
import { parseValue, SYMBOL_FONTS, valueText } from './editor-helpers';
import type { EditorAction, EditorState, ElementPatch } from './logic/editor-state';
import { isDisabledTile } from './logic/tiles';
import { findElement } from './logic/tree';
import {
    BoolProp,
    ColorField,
    FontField,
    NumField,
    SelectProp,
    StateField,
    TextProp,
    ValueTextField,
    type FontChoices,
} from './PropertyFields';
import SymbolPicker from './SymbolPicker';
import { typeLabel } from './TilePalette';

/** Properties of the property panel. */
export interface PropertiesPanelProps {
    ctx: UiContext;
    state: EditorState;
    dispatch: (action: EditorAction) => void;
    palette: readonly string[];
    fonts: FontChoices;
    symbols: Record<string, Record<string, number>> | undefined;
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
                    { value: 'state', label: ctx.t('State') },
                    { value: 'value', label: ctx.t('Fixed value') },
                ]}
                onChange={kind => props.onChange(kind === 'state' ? { state: '' } : { value: null })}
            />
            {'state' in source ? (
                <StateBindingFields
                    ctx={ctx}
                    value={source}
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
    onChange: (value: StateBinding) => void;
}): React.JSX.Element {
    const { ctx, value } = props;
    return (
        <Box sx={{ display: 'flex', gap: 0.5 }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <StateField
                    ctx={ctx}
                    value={value.state}
                    onChange={state => props.onChange({ ...value, state })}
                />
            </Box>
            <Box sx={{ width: 90, flexShrink: 0 }}>
                <SelectProp
                    label={ctx.t('Use')}
                    value={value.use ?? 'val'}
                    options={[
                        { value: 'val', label: ctx.t('Value') },
                        { value: 'ts', label: ctx.t('Updated') },
                        { value: 'lc', label: ctx.t('Changed') },
                    ]}
                    onChange={use =>
                        props.onChange(
                            use === 'val' ? { state: value.state } : { state: value.state, use: use as 'ts' | 'lc' },
                        )
                    }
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
                label={ctx.t('Unit')}
                value={format.unit}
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
        </Grid2>
    );
}

function VariantsEditor(props: {
    ctx: UiContext;
    font: string;
    symbols: Record<string, number> | undefined;
    value: SymbolVariant[] | undefined;
    params: readonly ParamDef[] | undefined;
    onChange: (value: SymbolVariant[] | undefined) => void;
}): React.JSX.Element {
    const { ctx } = props;
    const list = props.value ?? [];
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
                                font={props.font}
                                symbols={props.symbols}
                                value={variant.symbol}
                                code={variant.code}
                                onChange={(symbol, code) =>
                                    set(list.map((v, i) => (i === index ? { ...v, symbol, code } : v)))
                                }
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
                onClick={() => {
                    const first = Object.entries(props.symbols ?? {})[0];
                    set([...list, { when: DEFAULT_COMPARISON, symbol: first?.[0] ?? '', code: first?.[1] ?? 0xe000 }]);
                }}
                sx={{ alignSelf: 'flex-start' }}
            >
                {ctx.t('Add variant')}
            </Button>
        </Box>
    );
}

function ParamsEditor(props: {
    ctx: UiContext;
    value: ParamDef[] | undefined;
    onChange: (value: ParamDef[] | undefined) => void;
}): React.JSX.Element {
    const { ctx } = props;
    const list = props.value ?? [];
    const set = (next: ParamDef[]): void => props.onChange(next.length ? next : undefined);
    const replace = (index: number, patch: Partial<ParamDef>): void =>
        set(list.map((param, i) => (i === index ? { ...param, ...patch } : param)));
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {list.map((param, index) => (
                <Box
                    key={index}
                    sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 0.5, alignItems: 'center' }}
                >
                    <TextProp
                        label={ctx.t('Key')}
                        value={param.key}
                        onChange={key => replace(index, { key: key.replace(/[^A-Za-z0-9_]/g, '') })}
                    />
                    <SelectProp
                        label={ctx.t('Type')}
                        value={param.type ?? 'string'}
                        options={[
                            { value: 'string', label: ctx.t('Text') },
                            { value: 'number', label: ctx.t('Number') },
                            { value: 'state', label: ctx.t('State') },
                            { value: 'color', label: ctx.t('Colour') },
                            { value: 'symbol', label: ctx.t('Symbol') },
                        ]}
                        onChange={type => replace(index, { type: type as ParamDef['type'] })}
                    />
                    <ValueTextField
                        label={ctx.t('Default')}
                        value={param.default}
                        toText={value => (value === undefined ? '' : String(value))}
                        parse={text => {
                            const parsed = parseValue(text);
                            return typeof parsed === 'number' || typeof parsed === 'string' ? parsed : undefined;
                        }}
                        onChange={value => replace(index, { default: value })}
                    />
                    <IconButton
                        size="small"
                        onClick={() => set(list.filter((_p, i) => i !== index))}
                    >
                        <DeleteIcon fontSize="small" />
                    </IconButton>
                </Box>
            ))}
            <Button
                size="small"
                startIcon={<AddIcon />}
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
                    value={layout.params}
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
    const num = (key: string, label: string, optional = false, min?: number): React.JSX.Element => (
        <NumField
            key={key}
            label={label}
            value={(element as unknown as Record<string, number | undefined>)[key]}
            optional={optional}
            min={min}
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
                        label={ctx.t('Text')}
                        value={element.text}
                        multiline
                        helperText={ctx.t('Placeholders: {{param.key}}')}
                        onChange={text => update({ text })}
                    />
                    <FontField
                        ctx={ctx}
                        value={element.font}
                        fonts={props.fonts}
                        onChange={font => update({ font })}
                    />
                    <Grid2>
                        {num('size', ctx.t('Size'), false, 1)}
                        {color('color', ctx.t('Colour'))}
                        {align(element.align)}
                        {num('maxWidth', ctx.t('Maximum width'), true, 1)}
                        {num('lineHeight', ctx.t('Line height'), true, 1)}
                    </Grid2>
                    <BoolProp
                        label={ctx.t('Shorten with ellipsis')}
                        value={element.ellipsis}
                        onChange={ellipsis => update({ ellipsis: ellipsis || undefined })}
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
                        onChange={source => update({ source })}
                    />
                    <Grid2>
                        <TextProp
                            label={ctx.t('Prefix')}
                            value={element.prefix}
                            onChange={prefix => update({ prefix: prefix || undefined })}
                        />
                        <TextProp
                            label={ctx.t('Fallback text')}
                            value={element.fallback}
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
                        {num('size', ctx.t('Size'), false, 1)}
                        {color('color', ctx.t('Colour'))}
                        {align(element.align)}
                        {num('maxWidth', ctx.t('Maximum width'), true, 1)}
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
                    <SelectProp
                        label={ctx.t('Symbol font')}
                        value={element.font}
                        options={SYMBOL_FONTS.map(font => ({ value: font, label: font }))}
                        helperText={
                            props.fonts.onAll.includes(element.font)
                                ? undefined
                                : ctx.t('Not on all APs: the layout goes the image way until the font is uploaded.')
                        }
                        onChange={font => update({ font })}
                    />
                    <SymbolPicker
                        ctx={ctx}
                        font={element.font}
                        symbols={props.symbols?.[element.font]}
                        value={element.symbol}
                        code={element.code}
                        onChange={(symbol, code) => update({ symbol, code })}
                    />
                    <Grid2>
                        {num('size', ctx.t('Size'), false, 1)}
                        {color('color', ctx.t('Colour'))}
                        {align(element.align)}
                    </Grid2>
                    <Section title={ctx.t('Variants by condition')}>
                        <VariantsEditor
                            ctx={ctx}
                            font={element.font}
                            symbols={props.symbols?.[element.font]}
                            value={element.variants}
                            params={params}
                            onChange={variants => update({ variants })}
                        />
                    </Section>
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
                        onChange={source => update({ source })}
                    />
                    <Grid2>
                        <SelectProp
                            label={ctx.t('Mode')}
                            value={element.mode}
                            options={[
                                { value: 'previous', label: ctx.t('Compare with previous value') },
                                { value: 'bool', label: ctx.t('Boolean state (true rises)') },
                            ]}
                            onChange={mode => update({ mode })}
                        />
                        <SelectProp
                            label={ctx.t('Style')}
                            value={element.style}
                            options={[
                                { value: 'arrow', label: ctx.t('Arrow') },
                                { value: 'diamond', label: ctx.t('Diamond with arrow') },
                            ]}
                            onChange={style => update({ style })}
                        />
                        {element.mode === 'previous' ? num('tolerance', ctx.t('Tolerance'), true, 0) : null}
                        {color('color', ctx.t('Colour'))}
                        {color('background', ctx.t('Background'))}
                    </Grid2>
                </>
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
                    <Alert severity="info">{ctx.t('Images only go the image way (traffic light red).')}</Alert>
                    <Grid2>
                        {num('x', 'X')}
                        {num('y', 'Y')}
                        {num('w', ctx.t('Width'), false, 1)}
                        {num('h', ctx.t('Height'), false, 1)}
                    </Grid2>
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
                    <NumField
                        label={ctx.t('Threshold (0 to 255)')}
                        value={element.threshold}
                        optional
                        min={0}
                        max={255}
                        onChange={threshold => update({ threshold })}
                    />
                </>
            );
            break;
        case 'group':
            specific = (
                <>
                    {isDisabledTile(element) ? (
                        <Alert severity="info">{ctx.t('Placeholder: charts follow in stage 5.')}</Alert>
                    ) : null}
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
                {typeLabel(ctx, element.type)} ({id})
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

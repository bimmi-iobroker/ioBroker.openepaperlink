import type React from 'react';
import { Box, Button, IconButton, Tooltip, Typography, useTheme } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import type {
    ColorRule,
    CompareOp,
    Comparison,
    Condition,
    Operand,
    ParamDef,
    Threshold,
    ioBrokerLikeValue,
} from '../../../packages/render/src/model';
import type { UiContext } from '../types';
import { parseCompareValue, parseValue, valueText } from './editor-helpers';
import { ColorField, SelectProp, StateField, ValueTextField } from './PropertyFields';

const OPERATORS: readonly CompareOp[] = ['==', '!=', '<', '<=', '>', '>='];

/** A comparison that is complete enough to start with. */
export const DEFAULT_COMPARISON: Comparison = { source: { state: '' }, op: '==', value: true };

type ConditionKind = 'compare' | 'all' | 'any';
type OperandKind = 'state' | 'param' | 'value';

function parseOperandValue(text: string): ioBrokerLikeValue {
    return parseValue(text) ?? null;
}

function kindOf(condition: Condition): ConditionKind {
    return 'all' in condition ? 'all' : 'any' in condition ? 'any' : 'compare';
}

function operandKind(operand: Operand): OperandKind {
    return 'state' in operand ? 'state' : 'param' in operand ? 'param' : 'value';
}

function partsOf(condition: Condition): Condition[] {
    return 'all' in condition ? condition.all : 'any' in condition ? condition.any : [condition];
}

/** Properties of the condition editor. */
export interface ConditionEditorProps {
    ctx: UiContext;
    value: Condition;
    params: readonly ParamDef[] | undefined;
    onChange: (value: Condition) => void;
    onRemove?: () => void;
    depth?: number;
}

/**
 * Editor of a condition: comparison of a state, parameter or fixed value with a value, or all/any of conditions
 * (nested).
 *
 * @param props context, condition, layout parameters and handlers
 * @returns the editor
 */
export function ConditionEditor(props: ConditionEditorProps): React.JSX.Element {
    const { ctx, value } = props;
    const theme = useTheme();
    const kind = kindOf(value);
    const depth = props.depth ?? 0;

    const setKind = (next: string): void => {
        if (next === kind) {
            return;
        }
        if (next === 'compare') {
            const first = partsOf(value).find(part => kindOf(part) === 'compare');
            props.onChange(first ?? DEFAULT_COMPARISON);
        } else {
            const parts = kind === 'compare' ? [value] : partsOf(value);
            props.onChange(next === 'all' ? { all: parts } : { any: parts });
        }
    };

    const setParts = (parts: Condition[]): void => {
        props.onChange(kind === 'all' ? { all: parts } : { any: parts });
    };

    return (
        <Box
            sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
                p: 1,
                border: `1px solid ${theme.palette.divider}`,
                borderRadius: 1,
            }}
        >
            <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
                <SelectProp
                    label={ctx.t('Condition')}
                    value={kind}
                    options={[
                        { value: 'compare', label: ctx.t('Comparison') },
                        { value: 'all', label: ctx.t('All of (and)') },
                        { value: 'any', label: ctx.t('Any of (or)') },
                    ]}
                    onChange={setKind}
                />
                {props.onRemove ? (
                    <Tooltip title={ctx.t('Remove')}>
                        <IconButton
                            size="small"
                            onClick={props.onRemove}
                        >
                            <DeleteIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                ) : null}
            </Box>
            {kind === 'compare' ? (
                <ComparisonFields
                    ctx={ctx}
                    value={value as Comparison}
                    params={props.params}
                    onChange={props.onChange}
                />
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, pl: 1 }}>
                    {partsOf(value).map((part, index) => (
                        <ConditionEditor
                            key={index}
                            ctx={ctx}
                            value={part}
                            params={props.params}
                            depth={depth + 1}
                            onChange={next => {
                                const parts = [...partsOf(value)];
                                parts[index] = next;
                                setParts(parts);
                            }}
                            onRemove={() => setParts(partsOf(value).filter((_part, i) => i !== index))}
                        />
                    ))}
                    <Button
                        size="small"
                        startIcon={<AddIcon />}
                        onClick={() => setParts([...partsOf(value), DEFAULT_COMPARISON])}
                        sx={{ alignSelf: 'flex-start' }}
                    >
                        {ctx.t('Add condition')}
                    </Button>
                </Box>
            )}
        </Box>
    );
}

function ComparisonFields(props: {
    ctx: UiContext;
    value: Comparison;
    params: readonly ParamDef[] | undefined;
    onChange: (value: Comparison) => void;
}): React.JSX.Element {
    const { ctx, value } = props;
    const source = value.source;
    const sourceKind = operandKind(source);

    const setSourceKind = (next: string): void => {
        if (next === sourceKind) {
            return;
        }
        const operand: Operand =
            next === 'state'
                ? { state: '' }
                : next === 'param'
                  ? { param: props.params?.[0]?.key ?? '' }
                  : { value: null };
        props.onChange({ ...value, source: operand });
    };

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <SelectProp
                label={ctx.t('Compare')}
                value={sourceKind}
                options={[
                    { value: 'state', label: ctx.t('Data point') },
                    { value: 'param', label: ctx.t('Parameter') },
                    { value: 'value', label: ctx.t('Fixed value') },
                ]}
                onChange={setSourceKind}
            />
            {'state' in source ? (
                <Box sx={{ display: 'flex', gap: 0.5 }}>
                    <Box sx={{ flexGrow: 1 }}>
                        <StateField
                            ctx={ctx}
                            value={source.state}
                            onChange={state => props.onChange({ ...value, source: { ...source, state } })}
                        />
                    </Box>
                    <Box sx={{ width: 90, flexShrink: 0 }}>
                        <SelectProp
                            label={ctx.t('Use')}
                            value={source.use ?? 'val'}
                            options={[
                                { value: 'val', label: ctx.t('Value') },
                                { value: 'ts', label: ctx.t('Updated') },
                                { value: 'lc', label: ctx.t('Changed') },
                            ]}
                            onChange={use =>
                                props.onChange({
                                    ...value,
                                    source:
                                        use === 'val'
                                            ? { state: source.state }
                                            : { state: source.state, use: use as 'ts' | 'lc' },
                                })
                            }
                        />
                    </Box>
                </Box>
            ) : null}
            {'param' in source ? (
                <SelectProp
                    label={ctx.t('Parameter')}
                    value={source.param}
                    options={(props.params ?? []).map(param => ({ value: param.key, label: param.key }))}
                    onChange={param => props.onChange({ ...value, source: { param } })}
                />
            ) : null}
            {'value' in source ? (
                <ValueTextField
                    label={ctx.t('Fixed value')}
                    value={source.value}
                    toText={valueText}
                    parse={parseOperandValue}
                    onChange={fixed => props.onChange({ ...value, source: { value: fixed } })}
                />
            ) : null}
            <Box sx={{ display: 'flex', gap: 0.5 }}>
                <Box sx={{ width: 80, flexShrink: 0 }}>
                    <SelectProp
                        label={ctx.t('Operator')}
                        value={value.op}
                        options={OPERATORS.map(op => ({ value: op, label: op }))}
                        onChange={op => props.onChange({ ...value, op: op as CompareOp })}
                    />
                </Box>
                <ValueTextField
                    label={ctx.t('Value')}
                    value={value.value}
                    toText={String}
                    parse={parseCompareValue}
                    onChange={next => props.onChange({ ...value, value: next })}
                />
            </Box>
        </Box>
    );
}

/** Properties of the "visible if" editor. */
export interface VisibleIfEditorProps {
    ctx: UiContext;
    value: Condition | undefined;
    params: readonly ParamDef[] | undefined;
    onChange: (value: Condition | undefined) => void;
}

/**
 * "Visible if": off, or a condition.
 *
 * @param props context, condition and handler
 * @returns the editor
 */
export function VisibleIfEditor(props: VisibleIfEditorProps): React.JSX.Element {
    const { ctx } = props;
    return (
        <Box data-testid="editor-visible-if">
            <Typography variant="subtitle2">{ctx.t('Visible if')}</Typography>
            {props.value ? (
                <ConditionEditor
                    ctx={ctx}
                    value={props.value}
                    params={props.params}
                    onChange={props.onChange}
                    onRemove={() => props.onChange(undefined)}
                />
            ) : (
                <Button
                    size="small"
                    startIcon={<AddIcon />}
                    onClick={() => props.onChange(DEFAULT_COMPARISON)}
                >
                    {ctx.t('Add condition')}
                </Button>
            )}
        </Box>
    );
}

/** Properties of the colour rule editor. */
export interface ColorRulesEditorProps {
    ctx: UiContext;
    value: readonly ColorRule[] | undefined;
    props: readonly ColorRule['prop'][];
    palette: readonly string[];
    params: readonly ParamDef[] | undefined;
    onChange: (value: ColorRule[] | undefined) => void;
}

/**
 * Colour rules (`colorIf`): property, condition and colour; the first matching rule wins.
 *
 * @param props context, rules, colour properties of the element, palette and handler
 * @returns the editor
 */
export function ColorRulesEditor(props: ColorRulesEditorProps): React.JSX.Element {
    const { ctx } = props;
    const theme = useTheme();
    const rules = props.value ?? [];
    const propLabel = (prop: ColorRule['prop']): string =>
        prop === 'color' ? ctx.t('Colour') : prop === 'fill' ? ctx.t('Fill') : ctx.t('Border');
    const set = (next: ColorRule[]): void => props.onChange(next.length ? next : undefined);
    return (
        <Box data-testid="editor-color-rules">
            <Typography variant="subtitle2">{ctx.t('Colour by condition')}</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {rules.map((rule, index) => (
                    <Box
                        key={index}
                        sx={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 1,
                            p: 1,
                            border: `1px solid ${theme.palette.divider}`,
                            borderRadius: 1,
                        }}
                    >
                        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
                            <SelectProp
                                label={ctx.t('Property')}
                                value={rule.prop}
                                options={props.props.map(prop => ({ value: prop, label: propLabel(prop) }))}
                                onChange={prop =>
                                    set(
                                        rules.map((r, i) =>
                                            i === index ? { ...r, prop: prop as ColorRule['prop'] } : r,
                                        ),
                                    )
                                }
                            />
                            <ColorField
                                ctx={ctx}
                                label={ctx.t('Colour')}
                                value={rule.color}
                                palette={props.palette}
                                onChange={color =>
                                    set(rules.map((r, i) => (i === index ? { ...r, color: color ?? 'black' } : r)))
                                }
                            />
                            <Tooltip title={ctx.t('Remove')}>
                                <IconButton
                                    size="small"
                                    onClick={() => set(rules.filter((_r, i) => i !== index))}
                                >
                                    <DeleteIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        </Box>
                        <ConditionEditor
                            ctx={ctx}
                            value={rule.when}
                            params={props.params}
                            onChange={when => set(rules.map((r, i) => (i === index ? { ...r, when } : r)))}
                        />
                    </Box>
                ))}
                <Button
                    size="small"
                    startIcon={<AddIcon />}
                    disabled={props.props.length === 0}
                    onClick={() =>
                        set([
                            ...rules,
                            {
                                prop: props.props[0],
                                when: DEFAULT_COMPARISON,
                                color: props.palette.includes('red') ? 'red' : 'black',
                            },
                        ])
                    }
                    sx={{ alignSelf: 'flex-start' }}
                >
                    {ctx.t('Add colour rule')}
                </Button>
            </Box>
        </Box>
    );
}

/** Properties of the threshold editor. */
export interface ThresholdEditorProps {
    ctx: UiContext;
    value: readonly Threshold[] | undefined;
    palette: readonly string[];
    onChange: (value: Threshold[] | undefined) => void;
}

/**
 * Colour by the own value (`thresholds` of value and fill level elements): operator, value, colour.
 *
 * @param props context, thresholds, palette and handler
 * @returns the editor
 */
export function ThresholdEditor(props: ThresholdEditorProps): React.JSX.Element {
    const { ctx } = props;
    const list = props.value ?? [];
    const set = (next: Threshold[]): void => props.onChange(next.length ? next : undefined);
    return (
        <Box>
            <Typography variant="subtitle2">{ctx.t('Colour by own value')}</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {list.map((entry, index) => (
                    <Box
                        key={index}
                        sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}
                    >
                        <Box sx={{ width: 80, flexShrink: 0 }}>
                            <SelectProp
                                label={ctx.t('Operator')}
                                value={entry.op}
                                options={OPERATORS.map(op => ({ value: op, label: op }))}
                                onChange={op =>
                                    set(list.map((t, i) => (i === index ? { ...t, op: op as CompareOp } : t)))
                                }
                            />
                        </Box>
                        <ValueTextField
                            label={ctx.t('Value')}
                            value={entry.value}
                            toText={String}
                            parse={parseCompareValue}
                            onChange={next => set(list.map((t, i) => (i === index ? { ...t, value: next } : t)))}
                        />
                        <ColorField
                            ctx={ctx}
                            label={ctx.t('Colour')}
                            value={entry.color}
                            palette={props.palette}
                            onChange={color =>
                                set(list.map((t, i) => (i === index ? { ...t, color: color ?? 'black' } : t)))
                            }
                        />
                        <IconButton
                            size="small"
                            onClick={() => set(list.filter((_t, i) => i !== index))}
                        >
                            <DeleteIcon fontSize="small" />
                        </IconButton>
                    </Box>
                ))}
                <Button
                    size="small"
                    startIcon={<AddIcon />}
                    onClick={() =>
                        set([...list, { op: '>', value: 0, color: props.palette.includes('red') ? 'red' : 'black' }])
                    }
                    sx={{ alignSelf: 'flex-start' }}
                >
                    {ctx.t('Add threshold')}
                </Button>
            </Box>
        </Box>
    );
}

import type React from 'react';
import { useState } from 'react';
import { Box, IconButton, Tooltip, Typography, useTheme } from '@mui/material';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LayersIcon from '@mui/icons-material/Layers';
import LayersClearIcon from '@mui/icons-material/LayersClear';
import LockIcon from '@mui/icons-material/Lock';
import LockOpenIcon from '@mui/icons-material/LockOpen';
import AlignHorizontalCenterIcon from '@mui/icons-material/AlignHorizontalCenter';
import VerticalAlignBottomIcon from '@mui/icons-material/VerticalAlignBottom';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import type { ElementReport } from '../../../packages/render/src/index';
import type { LayoutElement } from '../../../packages/render/src/model';
import type { UiContext } from '../types';
import type { EditorAction, EditorState } from './logic/editor-state';
import { reasonText } from './logic/messages';
import { isDisabledTile } from './logic/tiles';
import { findElement, isLocked } from './logic/tree';
import { tileLabel, typeLabel } from './TilePalette';
import type { TileKind } from './logic/tiles';

/** Properties of the layer list. */
export interface LayersPanelProps {
    ctx: UiContext;
    state: EditorState;
    dispatch: (action: EditorAction) => void;
    reports: readonly ElementReport[] | undefined;
}

/** Properties of a traffic light dot. */
export interface TrafficLightProps {
    ctx: UiContext;
    level: ElementReport['level'] | undefined;
    reasons: readonly string[];
    testId?: string;
}

/**
 * Traffic light dot with the reasons as tooltip.
 *
 * @param props level, reasons and test id
 * @returns the dot
 */
export function TrafficLight(props: TrafficLightProps): React.JSX.Element {
    const theme = useTheme();
    const color =
        props.level === 'green'
            ? theme.palette.success.main
            : props.level === 'yellow'
              ? theme.palette.warning.main
              : props.level === 'red'
                ? theme.palette.error.main
                : theme.palette.action.disabled;
    const title = props.reasons.length
        ? props.reasons.map(reason => reasonText(props.ctx.t, reason, props.ctx.lang)).join('; ')
        : props.ctx.t('No remarks');
    return (
        <Tooltip title={title}>
            <Box
                component="span"
                data-testid={props.testId}
                data-level={props.level ?? 'none'}
                sx={{
                    display: 'inline-block',
                    flexShrink: 0,
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: color,
                    border: `1px solid ${theme.palette.divider}`,
                }}
            />
        </Tooltip>
    );
}

function elementTitle(ctx: UiContext, element: LayoutElement): string {
    if (element.name) {
        return element.name;
    }
    if (element.type === 'group' && element.tile) {
        return tileLabel(ctx, element.tile as TileKind);
    }
    if (element.type === 'text') {
        return `${typeLabel(ctx, element.type)}: ${element.text.slice(0, 24)}`;
    }
    if (element.type === 'value' && 'state' in element.source && element.source.state) {
        return `${typeLabel(ctx, element.type)}: ${element.source.state.split('.').slice(-2).join('.')}`;
    }
    if (element.type === 'symbol') {
        return `${typeLabel(ctx, element.type)}: ${element.symbol}`;
    }
    return typeLabel(ctx, element.type === 'image' && element.ai ? 'aiImage' : element.type);
}

/**
 * Layer list: elements top first, groups can be opened, order, lock, delete, duplicate, group and ungroup; the
 * traffic light of every top level element shows the reasons as tooltip.
 *
 * @param props state, dispatch, reports of the compile result
 * @returns the panel
 */
export default function LayersPanel(props: LayersPanelProps): React.JSX.Element {
    const { ctx, state, dispatch } = props;
    const theme = useTheme();
    const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
    const selection = state.selection;
    const hasSelection = selection.length > 0;
    const selectedGroups = selection.filter(id => findElement(state.layout.elements, id)?.type === 'group');
    const allLocked = hasSelection && selection.every(id => isLocked(state.layout.elements, id));

    const toggleOpen = (id: string): void => {
        setOpen(prev => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    };

    const renderRows = (elements: readonly LayoutElement[], depth: number): React.ReactNode[] =>
        [...elements].reverse().flatMap(element => {
            const id = element.id ?? '';
            const selected = selection.includes(id);
            const report = depth === 0 ? props.reports?.find(entry => entry.id === id) : undefined;
            const isGroup = element.type === 'group';
            const expanded = open.has(id);
            const row = (
                <Box
                    key={id}
                    data-testid={`editor-layer-${id}`}
                    data-selected={selected ? 'true' : 'false'}
                    onClick={event =>
                        dispatch({ type: 'select', ids: [id], mode: event.shiftKey ? 'toggle' : 'replace' })
                    }
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.5,
                        pl: 0.5 + depth * 2,
                        pr: 0.5,
                        minHeight: 30,
                        cursor: 'pointer',
                        borderRadius: 1,
                        backgroundColor: selected ? theme.palette.action.selected : undefined,
                        '&:hover': { backgroundColor: theme.palette.action.hover },
                        opacity: isGroup && isDisabledTile(element) ? 0.6 : 1,
                    }}
                >
                    {isGroup ? (
                        <IconButton
                            size="small"
                            sx={{ p: 0.25 }}
                            onClick={event => {
                                event.stopPropagation();
                                toggleOpen(id);
                            }}
                        >
                            {expanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
                        </IconButton>
                    ) : (
                        <Box sx={{ width: 26, flexShrink: 0 }} />
                    )}
                    {depth === 0 ? (
                        <TrafficLight
                            ctx={ctx}
                            level={report?.level}
                            reasons={report?.reasons ?? []}
                            testId={`editor-traffic-${id}`}
                        />
                    ) : null}
                    <Typography
                        variant="body2"
                        noWrap
                        sx={{ flexGrow: 1, minWidth: 0 }}
                    >
                        {elementTitle(ctx, element)}
                    </Typography>
                    <IconButton
                        size="small"
                        sx={{ p: 0.25 }}
                        title={element.locked ? ctx.t('Unlock') : ctx.t('Lock')}
                        onClick={event => {
                            event.stopPropagation();
                            dispatch({ type: 'lock', ids: [id], locked: !element.locked });
                        }}
                    >
                        {element.locked ? (
                            <LockIcon fontSize="small" />
                        ) : (
                            <LockOpenIcon
                                fontSize="small"
                                sx={{ opacity: 0.35 }}
                            />
                        )}
                    </IconButton>
                </Box>
            );
            return isGroup && expanded ? [row, ...renderRows(element.elements, depth + 1)] : [row];
        });

    const action = (
        title: string,
        icon: React.ReactNode,
        disabled: boolean,
        run: () => void,
        testId?: string,
    ): React.JSX.Element => (
        <Tooltip title={title}>
            <span>
                <IconButton
                    size="small"
                    disabled={disabled}
                    aria-label={title}
                    data-testid={testId}
                    onClick={run}
                >
                    {icon}
                </IconButton>
            </span>
        </Tooltip>
    );

    return (
        <Box data-testid="editor-layers">
            <Typography variant="subtitle2">{ctx.t('Layers')}</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.25, mb: 0.5 }}>
                {action(ctx.t('Up'), <ArrowUpwardIcon fontSize="small" />, !hasSelection, () =>
                    dispatch({ type: 'order', to: 'up' }),
                )}
                {action(ctx.t('Down'), <ArrowDownwardIcon fontSize="small" />, !hasSelection, () =>
                    dispatch({ type: 'order', to: 'down' }),
                )}
                {action(ctx.t('To the top'), <VerticalAlignTopIcon fontSize="small" />, !hasSelection, () =>
                    dispatch({ type: 'order', to: 'top' }),
                )}
                {action(ctx.t('To the bottom'), <VerticalAlignBottomIcon fontSize="small" />, !hasSelection, () =>
                    dispatch({ type: 'order', to: 'bottom' }),
                )}
                {action(
                    ctx.t('Centre horizontally on the label'),
                    <AlignHorizontalCenterIcon fontSize="small" />,
                    !hasSelection || allLocked,
                    () => dispatch({ type: 'centerHorizontally' }),
                    'editor-center-horizontal',
                )}
                {action(ctx.t('Duplicate'), <ContentCopyIcon fontSize="small" />, !hasSelection, () =>
                    dispatch({ type: 'duplicate' }),
                )}
                {action(ctx.t('Group'), <LayersIcon fontSize="small" />, selection.length < 2, () =>
                    dispatch({ type: 'group' }),
                )}
                {action(ctx.t('Ungroup'), <LayersClearIcon fontSize="small" />, selectedGroups.length === 0, () =>
                    dispatch({ type: 'ungroup' }),
                )}
                {action(
                    allLocked ? ctx.t('Unlock') : ctx.t('Lock'),
                    allLocked ? <LockOpenIcon fontSize="small" /> : <LockIcon fontSize="small" />,
                    !hasSelection,
                    () => dispatch({ type: 'lock', locked: !allLocked }),
                )}
                {action(ctx.t('Delete'), <DeleteIcon fontSize="small" />, !hasSelection, () =>
                    dispatch({ type: 'delete' }),
                )}
            </Box>
            {state.layout.elements.length === 0 ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t('No elements yet. Add a tile or an element.')}
                </Typography>
            ) : (
                <Box>{renderRows(state.layout.elements, 0)}</Box>
            )}
        </Box>
    );
}

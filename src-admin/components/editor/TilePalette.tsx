import type React from 'react';
import { Box, Button, Tooltip, Typography } from '@mui/material';
import type { LayoutElement } from '../../../packages/render/src/model';
import type { UiContext } from '../types';
import { ADDABLE_TYPES, type AddableType } from './editor-helpers';
import { TILE_CATALOG, type TileKind } from './logic/tiles';

/** Properties of the building box. */
export interface TilePaletteProps {
    ctx: UiContext;
    disabled: boolean;
    onTile: (kind: TileKind) => void;
    onElement: (type: AddableType) => void;
}

/**
 * Display name of a tile.
 *
 * @param ctx UI context
 * @param kind tile kind
 * @returns translated name
 */
export function tileLabel(ctx: UiContext, kind: TileKind): string {
    switch (kind) {
        case 'header':
            return ctx.t('Header');
        case 'field1':
            return ctx.t('1 field');
        case 'field2':
            return ctx.t('2 fields');
        case 'field4':
            return ctx.t('4 fields');
        case 'valueTrend':
            return ctx.t('Value with trend');
        case 'level':
            return ctx.t('Fill level');
        case 'chart':
            return ctx.t('Chart');
    }
}

/**
 * Display name of an element type.
 *
 * @param ctx UI context
 * @param type element type
 * @returns translated name
 */
export function typeLabel(ctx: UiContext, type: string): string {
    switch (type) {
        case 'text':
            return ctx.t('Text');
        case 'value':
            return ctx.t('Value');
        case 'box':
            return ctx.t('Box');
        case 'line':
            return ctx.t('Line');
        case 'circle':
            return ctx.t('Circle');
        case 'polygon':
            return ctx.t('Polygon');
        case 'symbol':
            return ctx.t('Symbol');
        case 'trend':
            return ctx.t('Trend');
        case 'bar':
            return ctx.t('Fill level');
        case 'image':
            return ctx.t('Image');
        case 'aiImage':
            return ctx.t('AI picture');
        case 'qr':
            return ctx.t('QR code');
        case 'chart':
            return ctx.t('Chart');
        case 'group':
            return ctx.t('Group');
        default:
            return type;
    }
}

/**
 * Element type as the editor names it: images with an AI picture or a QR code have their own names.
 *
 * @param element element
 * @returns type for {@link typeLabel}
 */
export function shownType(element: LayoutElement): string {
    if (element.type !== 'image') {
        return element.type;
    }
    return element.ai ? 'aiImage' : element.qr ? 'qr' : element.type;
}

/**
 * Building box: tiles in AP look and single elements.
 *
 * @param props context and handlers
 * @returns the building box
 */
export default function TilePalette(props: TilePaletteProps): React.JSX.Element {
    const { ctx } = props;
    return (
        <Box>
            <Typography
                variant="subtitle2"
                sx={{ mb: 0.5 }}
            >
                {ctx.t('Tiles')}
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.5, mb: 1.5 }}>
                {TILE_CATALOG.map(entry => {
                    const button = (
                        <Button
                            key={entry.kind}
                            size="small"
                            variant="outlined"
                            data-testid={`editor-tile-${entry.kind}`}
                            disabled={props.disabled || entry.disabled}
                            onClick={() => props.onTile(entry.kind)}
                            sx={{ textTransform: 'none', justifyContent: 'flex-start', minHeight: 32 }}
                        >
                            {tileLabel(ctx, entry.kind)}
                        </Button>
                    );
                    return entry.disabled ? (
                        <Tooltip
                            key={entry.kind}
                            title={ctx.t('Follows in stage 5')}
                        >
                            <span style={{ display: 'grid' }}>{button}</span>
                        </Tooltip>
                    ) : (
                        button
                    );
                })}
            </Box>
            <Typography
                variant="subtitle2"
                sx={{ mb: 0.5 }}
            >
                {ctx.t('Elements')}
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.5 }}>
                {ADDABLE_TYPES.map(type => (
                    <Button
                        key={type}
                        size="small"
                        variant="outlined"
                        data-testid={`editor-add-${type}`}
                        disabled={props.disabled}
                        onClick={() => props.onElement(type)}
                        sx={{ textTransform: 'none', justifyContent: 'flex-start', minHeight: 32 }}
                    >
                        {typeLabel(ctx, type)}
                    </Button>
                ))}
            </Box>
        </Box>
    );
}

import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    LinearProgress,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableRow,
    Typography,
} from '@mui/material';
import type {
    ApView,
    FontOverviewAp,
    FontOverviewRow,
    FontOverviewState,
    GetFontsAnswer,
    LayoutRef,
} from '../../src/lib/ui/ui-types';
import { request } from './api';
import { useFontAlign } from './FontAlign';
import { useFontUpload } from './FontUpload';
import { useLatest } from './hooks';
import { alignRows, apsNotReady, sortedRows } from './logic/font-align';
import { formatBytes } from './logic/format';
import { apName } from './TagCard';
import type { UiContext } from './types';

const STATE_COLORS: Record<FontOverviewState, string> = {
    ok: 'success.main',
    missing: 'warning.main',
    different: 'warning.main',
    outdated: 'text.secondary',
    unknown: 'text.secondary',
};

const NAME_SX = {
    position: 'sticky',
    left: 0,
    zIndex: 1,
    backgroundColor: 'background.paper',
    backgroundImage: 'var(--Paper-overlay)',
    minWidth: 130,
    maxWidth: 220,
    overflowWrap: 'anywhere',
} as const;

function stateLabel(ctx: UiContext, row: FontOverviewRow, cell: FontOverviewAp): string {
    switch (cell.state) {
        case 'ok':
            return ctx.t('On the AP');
        case 'missing':
            return row.outdated ? '-' : ctx.t('Not on the AP');
        case 'different':
            return ctx.t('Other size (%s)', cell.files.map(file => formatBytes(file.size, ctx.lang)).join(', '));
        case 'outdated':
            return ctx.t('outdated version, no longer used');
        case 'unknown':
            return ctx.t('Font list not read yet');
    }
}

function kindLabel(ctx: UiContext, kind: FontOverviewRow['kind']): string {
    switch (kind) {
        case 'bundled':
            return ctx.t('Shipped with the adapter');
        case 'generated':
            return ctx.t('Built by the adapter');
        case 'foreign':
            return ctx.t('Other origin');
    }
}

function usedByLabel(ctx: UiContext, users: LayoutRef[]): string {
    if (users.length === 0) {
        return ctx.t('No layout');
    }
    return users.length === 1 ? users[0].name : ctx.t('%s and %s more', users[0].name, users.length - 1);
}

/**
 * Fonts of all APs side by side (3.8): origin, size and state per AP, the layouts that use a font, upload of single
 * fonts and the alignment of all APs.
 *
 * @param props AP of the open dialog and the list of APs
 * @param props.ctx UI context
 * @param props.ap access point of the dialog, its column comes first
 * @param props.aps all access points
 * @param props.onBusy called when an upload or the alignment starts and ends
 * @returns the section
 */
export default function FontSection(props: {
    ctx: UiContext;
    ap: ApView;
    aps: ApView[];
    onBusy: (busy: boolean) => void;
}): React.JSX.Element {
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
    const align = useFontAlign(ctx, fonts, props.aps, () => load());
    const busy = upload.busy || align.busy;
    const onBusyRef = useLatest(props.onBusy);
    useEffect(() => onBusyRef.current(busy), [busy, onBusyRef]);
    const shownError = error || upload.error;
    const views = [...(fonts?.aps ?? [])].sort((a, b) => Number(b.apKey === ap.key) - Number(a.apKey === ap.key));
    const rows = sortedRows(fonts?.overview ?? []);
    const waiting = apsNotReady(fonts?.aps ?? [], props.aps);
    const offline = (key: string): boolean => props.aps.find(entry => entry.key === key)?.online === false;
    const foreignDiffers = rows.some(row => row.kind === 'foreign' && row.differs);

    return (
        <Box data-testid="ap-fonts">
            <Typography
                variant="subtitle2"
                gutterBottom
            >
                {ctx.t('Fonts and space')}
            </Typography>
            {upload.busy || (!fonts && !shownError) ? <LinearProgress sx={{ my: 1 }} /> : null}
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
                    <Box sx={{ overflowX: 'auto' }}>
                        <Table
                            size="small"
                            data-testid="font-table"
                        >
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={NAME_SX}>{ctx.t('Font')}</TableCell>
                                    {views.map(view => (
                                        <TableCell key={view.apKey}>
                                            {apName(props.aps, view.apKey)}
                                            <Typography
                                                variant="caption"
                                                color="text.secondary"
                                                component="div"
                                            >
                                                {ctx.t('Free space')}: {formatBytes(view.fsFree, ctx.lang) || '?'}
                                                {offline(view.apKey) ? `, ${ctx.t('offline')}` : ''}
                                            </Typography>
                                        </TableCell>
                                    ))}
                                    <TableCell>{ctx.t('Used by layouts')}</TableCell>
                                    <TableCell />
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {rows.map(row => (
                                    <TableRow
                                        key={`${row.kind}-${row.name}`}
                                        data-testid={`font-row-${row.name}`}
                                    >
                                        <TableCell sx={NAME_SX}>
                                            {row.name}
                                            <Typography
                                                variant="caption"
                                                color="text.secondary"
                                                component="div"
                                            >
                                                {kindLabel(ctx, row.kind)}
                                                {row.bytes === null ? '' : `, ${formatBytes(row.bytes, ctx.lang)}`}
                                            </Typography>
                                        </TableCell>
                                        {views.map(view => {
                                            const cell = row.aps.find(entry => entry.apKey === view.apKey);
                                            return (
                                                <TableCell
                                                    key={view.apKey}
                                                    sx={{ color: cell ? STATE_COLORS[cell.state] : undefined }}
                                                >
                                                    {cell ? stateLabel(ctx, row, cell) : '?'}
                                                </TableCell>
                                            );
                                        })}
                                        <TableCell title={row.usedBy.map(user => user.name).join(', ')}>
                                            {usedByLabel(ctx, row.usedBy)}
                                        </TableCell>
                                        <TableCell align="right">
                                            {row.uploadable && row.differs ? (
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    disabled={busy}
                                                    data-testid={`ap-font-upload-${row.name}`}
                                                    onClick={() => void upload.start(row.name)}
                                                    sx={{ minHeight: 44 }}
                                                >
                                                    {row.aps.some(cell => cell.state === 'different')
                                                        ? ctx.t('Check and replace')
                                                        : ctx.t('Upload now')}
                                                </Button>
                                            ) : null}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Box>
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        component="div"
                        sx={{ my: 1 }}
                    >
                        {ctx.t('Compared by name and size. "Used by layouts" counts the stored layouts only.')}{' '}
                        {foreignDiffers ? ctx.t('The adapter does not upload fonts of other origin.') : ''}
                    </Typography>
                    {waiting.length ? (
                        <Alert
                            severity="info"
                            sx={{ my: 1 }}
                        >
                            {ctx.t(
                                'Aligning needs all APs online with their font list read. Not ready: %s',
                                waiting.map(key => apName(props.aps, key)).join(', '),
                            )}
                        </Alert>
                    ) : null}
                    <Button
                        variant="outlined"
                        disabled={busy || waiting.length > 0 || alignRows(rows).length === 0}
                        data-testid="font-align"
                        onClick={() => void align.start()}
                        sx={{ minHeight: 44 }}
                    >
                        {ctx.t('Align fonts')}
                    </Button>
                </>
            ) : null}
            {align.view}
            {upload.resultView}
            {align.dialog}
            {upload.dialog}
        </Box>
    );
}

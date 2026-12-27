import type React from 'react';
import { useState } from 'react';
import {
    Alert,
    Box,
    Checkbox,
    LinearProgress,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableRow,
    Typography,
} from '@mui/material';
import type { ApView, GetFontsAnswer, PlanFontUploadAnswer } from '../../src/lib/ui/ui-types';
import { request } from './api';
import ConfirmDialog from './ConfirmDialog';
import { planStateLabel, uploadResultLabel } from './FontUpload';
import {
    alignItem,
    alignRows,
    runAlignment,
    spaceAfter,
    type AlignItem,
    type AlignRefusal,
    type AlignResult,
} from './logic/font-align';
import { formatBytes } from './logic/format';
import { apName } from './TagCard';
import type { UiContext } from './types';

function refusalLabel(ctx: UiContext, item: AlignItem): string {
    const texts: Record<AlignRefusal, string> = {
        conflict: ctx.t('A different file with this name is on the AP, it is not overwritten'),
        noSpace: ctx.t('Not enough free space'),
        unknownSpace: ctx.t('Free space unknown'),
        blocked: ctx.t('Writing blocked (development lock)'),
        planFailed: item.error || ctx.t('Unknown error'),
    };
    return item.refusal ? texts[item.refusal] : '';
}

function resultLabel(ctx: UiContext, result: AlignResult['result']): string {
    switch (result) {
        case 'done':
            return ctx.t('Uploaded');
        case 'refused':
            return ctx.t('Not uploaded, an AP cannot take the font');
        case 'changed':
            return ctx.t('Not uploaded, the APs changed since the list was shown');
        case 'failed':
            return ctx.t('Failed, the run was stopped');
        case 'notTried':
            return ctx.t('Not tried');
    }
}

/** State and parts of the font alignment. */
export interface FontAlignFlow {
    busy: boolean;
    /** Plans every font an AP lacks and opens the list. */
    start: () => Promise<void>;
    /** List with check marks; render it once. */
    dialog: React.JSX.Element;
    /** Progress and result, or null. */
    view: React.JSX.Element | null;
}

/**
 * Brings the shipped fonts and pixel font files to all APs: a real plan per file, one list with size, state per AP and
 * check marks, then one upload after the other. Nothing is written without the confirmation of the list.
 *
 * @param ctx UI context
 * @param fonts answer of `getFonts`
 * @param aps access points for names
 * @param onDone called after the uploads
 * @returns state and parts of the flow
 */
export function useFontAlign(
    ctx: UiContext,
    fonts: GetFontsAnswer | null,
    aps: ApView[],
    onDone: () => void | Promise<void>,
): FontAlignFlow {
    const [items, setItems] = useState<AlignItem[] | null>(null);
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
    const [progress, setProgress] = useState('');
    const [results, setResults] = useState<AlignResult[] | null>(null);
    const [nothing, setNothing] = useState(false);

    const start = async (): Promise<void> => {
        setResults(null);
        setNothing(false);
        const rows = alignRows(fonts?.overview ?? []);
        const planned: AlignItem[] = [];
        for (const [index, row] of rows.entries()) {
            setProgress(ctx.t('Checking %s of %s: %s', index + 1, rows.length, row.name));
            const item = alignItem(row, await request<PlanFontUploadAnswer>(ctx, 'planFontUpload', { name: row.name }));
            if (item) {
                planned.push(item);
            }
        }
        setProgress('');
        if (planned.length === 0) {
            setNothing(true);
            return;
        }
        setChosen(new Set(planned.filter(item => item.suggested).map(item => item.name)));
        setItems(planned);
    };

    const list = items ?? [];
    const { free, tooLittle } = spaceAfter(list, chosen);
    const canUpload = list.length > 0 && chosen.size > 0 && tooLittle.length === 0;

    const run = async (): Promise<void> => {
        const selected = list.filter(item => chosen.has(item.name));
        setItems(null);
        const answer = await runAlignment(
            selected,
            (command, message) => request(ctx, command, message),
            index => setProgress(ctx.t('Uploading %s of %s: %s', index + 1, selected.length, selected[index].name)),
        );
        setProgress('');
        setResults(answer);
        await onDone();
    };

    const toggle = (name: string): void => {
        const next = new Set(chosen);
        if (!next.delete(name)) {
            next.add(name);
        }
        setChosen(next);
    };

    const apKeys = fonts?.aps.map(view => view.apKey) ?? [];
    const dialog = (
        <ConfirmDialog
            ctx={ctx}
            open={items !== null}
            title={ctx.t('Align the fonts of all APs?')}
            confirmLabel={`${ctx.t('Upload now')} (${chosen.size})`}
            confirmDisabled={!canUpload}
            maxWidth="md"
            onCancel={() => setItems(null)}
            onConfirm={() => void run()}
        >
            <Typography gutterBottom>
                {ctx.t(
                    'Checked fonts are uploaded to every AP that lacks them. Only an earlier version shipped by the adapter is replaced.',
                )}
            </Typography>
            <Box sx={{ overflowX: 'auto' }}>
                <Table
                    size="small"
                    data-testid="font-align-list"
                >
                    <TableHead>
                        <TableRow>
                            <TableCell padding="checkbox" />
                            <TableCell>{ctx.t('Font')}</TableCell>
                            <TableCell>{ctx.t('Size')}</TableCell>
                            {apKeys.map(key => (
                                <TableCell key={key}>{apName(aps, key)}</TableCell>
                            ))}
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {list.map(item => (
                            <TableRow key={item.name}>
                                <TableCell padding="checkbox">
                                    <Checkbox
                                        checked={chosen.has(item.name)}
                                        disabled={item.refusal !== undefined}
                                        onChange={() => toggle(item.name)}
                                        slotProps={{
                                            input: {
                                                'aria-label': item.name,
                                                'data-testid': `font-align-${item.name}`,
                                            } as React.InputHTMLAttributes<HTMLInputElement>,
                                        }}
                                    />
                                </TableCell>
                                <TableCell sx={{ overflowWrap: 'anywhere' }}>
                                    {item.name}
                                    {item.refusal ? (
                                        <Typography
                                            variant="caption"
                                            color="warning.main"
                                            component="div"
                                        >
                                            {refusalLabel(ctx, item)}
                                        </Typography>
                                    ) : null}
                                </TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatBytes(item.bytes, ctx.lang)}</TableCell>
                                {apKeys.map(key => {
                                    const entry = item.aps.find(plan => plan.apKey === key);
                                    return (
                                        <TableCell key={key}>
                                            {entry ? planStateLabel(ctx, entry.state) : '?'}
                                        </TableCell>
                                    );
                                })}
                            </TableRow>
                        ))}
                        <TableRow data-testid="font-align-space">
                            <TableCell padding="checkbox" />
                            <TableCell colSpan={2}>{ctx.t('Free afterwards')}</TableCell>
                            {apKeys.map(key => (
                                <TableCell
                                    key={key}
                                    sx={{ color: tooLittle.includes(key) ? 'error.main' : undefined }}
                                >
                                    {formatBytes(free[key] ?? null, ctx.lang) || '?'}
                                </TableCell>
                            ))}
                        </TableRow>
                    </TableBody>
                </Table>
            </Box>
            {tooLittle.length ? (
                <Alert
                    severity="warning"
                    sx={{ mt: 1 }}
                >
                    {ctx.t(
                        'Not enough space for all checked fonts, at least %s must stay free on each AP.',
                        formatBytes(Math.max(...list.map(item => item.minFreeAfter)), ctx.lang),
                    )}
                </Alert>
            ) : null}
        </ConfirmDialog>
    );

    let view: React.JSX.Element | null = null;
    if (progress) {
        view = (
            <Box sx={{ my: 1 }}>
                <Typography variant="body2">{progress}</Typography>
                <LinearProgress />
            </Box>
        );
    } else if (nothing) {
        view = (
            <Alert
                severity="success"
                sx={{ my: 1 }}
            >
                {ctx.t('All APs already have the fonts of the adapter.')}
            </Alert>
        );
    } else if (results) {
        view = (
            <Alert
                severity={results.every(entry => entry.result === 'done') ? 'success' : 'warning'}
                sx={{ my: 1 }}
                data-testid="font-align-result"
            >
                <Box
                    component="ul"
                    sx={{ m: 0, pl: 2.5 }}
                >
                    {results.map(entry => (
                        <li key={entry.name}>
                            {entry.name}: {resultLabel(ctx, entry.result)}
                            {entry.result === 'done' ? null : (
                                <>
                                    {entry.aps.map(ap => (
                                        <div key={ap.apKey}>
                                            {apName(aps, ap.apKey)}: {uploadResultLabel(ctx, ap.result)}
                                            {ap.message ? ` (${ap.message})` : ''}
                                        </div>
                                    ))}
                                    {entry.aps.length === 0 && entry.error ? <div>{entry.error}</div> : null}
                                </>
                            )}
                        </li>
                    ))}
                </Box>
            </Alert>
        );
    }
    return { busy: progress !== '', start, dialog, view };
}

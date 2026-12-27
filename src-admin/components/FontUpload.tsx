import type React from 'react';
import { useState } from 'react';
import { Alert, Box, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type {
    FontPlanState,
    FontUploadResult,
    PlanFontUploadAnswer,
    UploadFontAnswer,
} from '../../src/lib/ui/ui-types';
import { request } from './api';
import ConfirmDialog from './ConfirmDialog';
import { formatBytes } from './logic/format';
import type { UiContext } from './types';

export function planStateLabel(ctx: UiContext, state: FontPlanState): string {
    switch (state) {
        case 'upload':
            return ctx.t('Will be uploaded');
        case 'replace':
            return ctx.t('An earlier version shipped by the adapter is deleted and replaced');
        case 'present':
            return ctx.t('Already present');
        case 'conflict':
            return ctx.t('A different file with this name is on the AP, it is not overwritten');
        case 'noSpace':
            return ctx.t('Not enough free space');
        case 'unknownSpace':
            return ctx.t('Free space unknown');
        case 'blocked':
            return ctx.t('Writing blocked (development lock)');
    }
}

export function uploadResultLabel(ctx: UiContext, result: FontUploadResult): string {
    switch (result) {
        case 'uploaded':
            return ctx.t('Uploaded');
        case 'present':
            return ctx.t('Already present');
        case 'conflict':
            return ctx.t('A different file with this name is on the AP, it is not overwritten');
        case 'noSpace':
            return ctx.t('Not enough free space');
        case 'blocked':
            return ctx.t('Writing blocked (development lock)');
        case 'error':
            return ctx.t('Error');
        case 'skipped':
            return ctx.t('Not written: not every AP can take the font');
    }
}

/** State and parts of the font upload flow (3.8): plan, confirmation dialog, upload, result. */
export interface FontUploadFlow {
    busy: boolean;
    error: string;
    setError: (error: string) => void;
    /** Plans the upload of a font and opens the confirmation dialog. */
    start: (name: string) => Promise<void>;
    /** Confirmation dialog; render it once. */
    dialog: React.JSX.Element;
    /** Result of the last upload, or null. */
    resultView: React.JSX.Element | null;
}

/**
 * Upload of a shipped font or a pixel font file to every AP after confirmation, shared by the AP dialog and the size
 * display of the editor: `planFontUpload`, dialog with size, free space before and after per AP, `uploadFont` with the
 * token of the plan, result per AP.
 *
 * @param ctx UI context
 * @param onDone called after an upload (also a failed one), e.g. to load the font lists again
 * @returns state and parts of the flow
 */
export function useFontUpload(ctx: UiContext, onDone: () => void | Promise<void>): FontUploadFlow {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [plan, setPlan] = useState<PlanFontUploadAnswer | null>(null);
    const [result, setResult] = useState<UploadFontAnswer | null>(null);

    const start = async (name: string): Promise<void> => {
        setBusy(true);
        setResult(null);
        const answer = await request<PlanFontUploadAnswer>(ctx, 'planFontUpload', { name });
        setBusy(false);
        if (!answer.ok) {
            setError(answer.error ?? ctx.t('Unknown error'));
            return;
        }
        setError('');
        setPlan(answer);
    };

    const upload = async (): Promise<void> => {
        const name = plan?.name;
        const token = plan?.token;
        setPlan(null);
        if (!name || !token) {
            return;
        }
        setBusy(true);
        const answer = await request<UploadFontAnswer>(ctx, 'uploadFont', { name, token, confirmed: true });
        setBusy(false);
        if (!answer.results) {
            setError(answer.error ?? ctx.t('Unknown error'));
            return;
        }
        setResult(answer);
        await onDone();
    };

    const canUpload =
        plan?.aps.some(entry => entry.state === 'upload' || entry.state === 'replace') === true &&
        plan.aps.every(entry => entry.state === 'upload' || entry.state === 'replace' || entry.state === 'present');

    const dialog = (
        <ConfirmDialog
            ctx={ctx}
            open={plan !== null}
            title={ctx.t('Upload font?')}
            confirmLabel={ctx.t('Upload now')}
            onCancel={() => setPlan(null)}
            onConfirm={() => {
                if (canUpload) {
                    void upload();
                }
            }}
        >
            {plan ? (
                <>
                    <Typography gutterBottom>
                        {ctx.t('Font')}: {plan.name} | {ctx.t('Size')}: {formatBytes(plan.bytes, ctx.lang)} (
                        {ctx.t('%s bytes', plan.bytes)})
                    </Typography>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        gutterBottom
                    >
                        {ctx.t(
                            'The font is uploaded to all APs. At least %s must stay free on each AP.',
                            formatBytes(plan.minFreeAfter, ctx.lang),
                        )}
                    </Typography>
                    <Box sx={{ overflowX: 'auto' }}>
                        <Table size="small">
                            <TableHead>
                                <TableRow>
                                    <TableCell>{ctx.t('AP')}</TableCell>
                                    <TableCell>{ctx.t('Free now')}</TableCell>
                                    <TableCell>{ctx.t('Free afterwards')}</TableCell>
                                    <TableCell>{ctx.t('Status')}</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {plan.aps.map(entry => (
                                    <TableRow key={entry.apKey}>
                                        <TableCell>{entry.apKey}</TableCell>
                                        <TableCell>{formatBytes(entry.fsFree, ctx.lang) || '?'}</TableCell>
                                        <TableCell>
                                            {entry.state === 'upload' || entry.state === 'replace'
                                                ? formatBytes(entry.fsFreeAfter, ctx.lang) || '?'
                                                : '-'}
                                        </TableCell>
                                        <TableCell>{planStateLabel(ctx, entry.state)}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Box>
                    {canUpload ? null : (
                        <Alert
                            severity="warning"
                            sx={{ mt: 1 }}
                        >
                            {ctx.t('There is no AP the font can be uploaded to.')}
                        </Alert>
                    )}
                </>
            ) : null}
        </ConfirmDialog>
    );
    const resultView = result ? (
        <Alert
            severity={result.ok ? 'success' : 'warning'}
            sx={{ my: 1 }}
        >
            <Typography variant="body2">{ctx.t('Upload of %s', result.name)}</Typography>
            <Box
                component="ul"
                sx={{ m: 0, pl: 2.5 }}
            >
                {result.results.map(entry => (
                    <li key={entry.apKey}>
                        {entry.apKey}: {uploadResultLabel(ctx, entry.result)}
                        {entry.message && entry.result !== 'uploaded' ? ` (${entry.message})` : ''}
                    </li>
                ))}
            </Box>
        </Alert>
    ) : null;
    return { busy, error, setError, start, dialog, resultView };
}

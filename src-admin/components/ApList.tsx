import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Card,
    CardActionArea,
    CardContent,
    Chip,
    Grid,
    LinearProgress,
    Stack,
    Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import type { GetTagsAnswer } from '../../src/lib/ui/ui-types';
import { request } from './api';
import ApSettingsDialog from './ApSettingsDialog';
import { useInterval, useLatest } from './hooks';
import type { UiContext } from './types';

const RELOAD_MS = 30_000;

/**
 * Access points as tiles; a click opens the AP settings.
 *
 * @param props context from the shell
 * @param props.ctx UI context
 * @returns the list
 */
export default function ApList(props: { ctx: UiContext }): React.JSX.Element {
    const ctxRef = useLatest(props.ctx);
    const { ctx } = props;
    const [data, setData] = useState<GetTagsAnswer | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [openAp, setOpenAp] = useState<string | null>(null);

    const load = useCallback(async (): Promise<void> => {
        setLoading(true);
        const answer = await request<GetTagsAnswer>(ctxRef.current, 'getTags');
        setLoading(false);
        if (answer.ok) {
            setData(answer);
            setError('');
        } else {
            setError(answer.error ?? ctxRef.current.t('Unknown error'));
        }
    }, [ctxRef]);

    useEffect(() => {
        void load();
    }, [load, ctx.instance]);

    const intervalLoad = useCallback(() => void load(), [load]);
    useInterval(intervalLoad, RELOAD_MS);

    const aps = data?.aps ?? [];
    return (
        <Box>
            <Box sx={{ height: 4, mb: 1 }}>{loading ? <LinearProgress /> : null}</Box>
            {error ? (
                <Alert
                    severity="error"
                    sx={{ mb: 2 }}
                >
                    {error}
                </Alert>
            ) : null}
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
                <Button
                    startIcon={<RefreshIcon />}
                    onClick={() => void load()}
                    disabled={loading}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Reload')}
                </Button>
            </Box>
            {data && !aps.length ? (
                <Typography
                    color="text.secondary"
                    sx={{ py: 4, textAlign: 'center' }}
                >
                    {ctx.t('No access points configured')}
                </Typography>
            ) : null}
            <Grid
                container
                spacing={2}
            >
                {aps.map(ap => (
                    <Grid
                        key={ap.key}
                        size={{ xs: 12, sm: 6, md: 4, lg: 3, xl: 2 }}
                    >
                        <Card
                            variant="outlined"
                            sx={{ height: '100%' }}
                        >
                            <CardActionArea
                                onClick={() => setOpenAp(ap.key)}
                                sx={{ height: '100%', minHeight: 44 }}
                            >
                                <CardContent>
                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                        <Typography
                                            variant="subtitle1"
                                            noWrap
                                            sx={{ flexGrow: 1 }}
                                        >
                                            {ap.alias || ap.key}
                                        </Typography>
                                        <Chip
                                            size="small"
                                            color={ap.online ? 'success' : 'error'}
                                            label={ap.online ? ctx.t('online') : ctx.t('offline')}
                                        />
                                    </Box>
                                    <Stack spacing={0.25}>
                                        <Typography
                                            variant="body2"
                                            color="text.secondary"
                                            noWrap
                                        >
                                            {ap.key} | {ap.host}
                                        </Typography>
                                        <Typography variant="body2">
                                            {ctx.t('Firmware')}: {ap.firmware || '?'}
                                        </Typography>
                                        <Typography variant="body2">
                                            {ctx.t('Channel')}: {ap.channel ?? '?'}
                                        </Typography>
                                        <Typography variant="body2">
                                            {ctx.t('Entries in the AP database (all APs, AP displays included)')}:{' '}
                                            {ap.tagCount}
                                        </Typography>
                                    </Stack>
                                    {ap.sleepWarning ? (
                                        <Alert
                                            severity="warning"
                                            sx={{ mt: 1 }}
                                        >
                                            {ctx.t(
                                                'AP settings keep the tags awake (shorter wait during setup or shortest sleep time); this drains the batteries',
                                            )}
                                        </Alert>
                                    ) : null}
                                    {ap.noCheckin ? (
                                        <Alert
                                            severity="error"
                                            sx={{ mt: 1 }}
                                        >
                                            {ctx.t(
                                                'None of the %s tags watched here has checked in since %s. Tags that check in at another AP do not count here.',
                                                ap.watchedTags,
                                                ap.lastCheckin ? new Date(ap.lastCheckin).toLocaleString() : '?',
                                            )}
                                        </Alert>
                                    ) : null}
                                    {ap.crashed ? (
                                        <Alert
                                            severity="error"
                                            sx={{ mt: 1 }}
                                        >
                                            {ctx.t(
                                                'Crash at %s: %s',
                                                ap.lastCrash ? new Date(ap.lastCrash).toLocaleString() : '?',
                                                ap.lastCrashText || '?',
                                            )}
                                        </Alert>
                                    ) : null}
                                    {ap.radioDown ? (
                                        <Alert
                                            severity="warning"
                                            sx={{ mt: 1 }}
                                        >
                                            {ctx.t('Radio module not online')}
                                        </Alert>
                                    ) : null}
                                    {ap.firmwareUpdate ? (
                                        <Alert
                                            severity="info"
                                            sx={{ mt: 1 }}
                                        >
                                            {ctx.t('Firmware %s available (install it at the AP)', ap.firmwareUpdate)}
                                        </Alert>
                                    ) : null}
                                </CardContent>
                            </CardActionArea>
                        </Card>
                    </Grid>
                ))}
            </Grid>
            {openAp ? (
                <ApSettingsDialog
                    ctx={ctx}
                    apKey={openAp}
                    aps={aps}
                    onClose={changed => {
                        setOpenAp(null);
                        if (changed) {
                            void load();
                        }
                    }}
                />
            ) : null}
        </Box>
    );
}

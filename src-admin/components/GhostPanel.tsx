import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    LinearProgress,
    List,
    ListItem,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Paper,
    Typography,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import RefreshIcon from '@mui/icons-material/Refresh';
import type { GetGhostsAnswer, RemoveGhostsAnswer } from '../../src/lib/ui/ui-types';
import { request } from './api';
import ConfirmDialog from './ConfirmDialog';
import CustomStatesNotice from './CustomStatesNotice';
import type { FeedbackMessage } from './Feedback';
import { useLatest, useNow } from './hooks';
import { buildRemoveRequest, customStatesOf, entryKey } from './logic/ghosts';
import TimeText from './TimeText';
import type { UiContext } from './types';

function toggle(set: Set<string>, key: string): Set<string> {
    const next = new Set(set);
    if (next.has(key)) {
        next.delete(key);
    } else {
        next.add(key);
    }
    return next;
}

function GhostRow(props: {
    checked: boolean;
    primary: string;
    secondary: React.ReactNode;
    onToggle: () => void;
}): React.JSX.Element {
    return (
        <ListItem disablePadding>
            <ListItemButton
                onClick={props.onToggle}
                sx={{ minHeight: 48 }}
            >
                <ListItemIcon>
                    <Checkbox
                        edge="start"
                        checked={props.checked}
                        tabIndex={-1}
                        disableRipple
                    />
                </ListItemIcon>
                <ListItemText
                    primary={props.primary}
                    secondary={props.secondary}
                />
            </ListItemButton>
        </ListItem>
    );
}

/**
 * Lists ghost tags (objects without AP entry, stale AP entries) and removes them on request.
 *
 * @param props context from the shell
 * @param props.ctx UI context
 * @returns the panel
 */
export default function GhostPanel(props: { ctx: UiContext }): React.JSX.Element {
    const { ctx } = props;
    const ctxRef = useLatest(ctx);
    const now = useNow();
    const [data, setData] = useState<GetGhostsAnswer | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [objects, setObjects] = useState<Set<string>>(new Set());
    const [entries, setEntries] = useState<Set<string>>(new Set());
    const [ask, setAsk] = useState(false);
    const [deleteCustom, setDeleteCustom] = useState(false);
    const [result, setResult] = useState<FeedbackMessage | null>(null);

    const load = useCallback(async (): Promise<void> => {
        setBusy(true);
        const answer = await request<GetGhostsAnswer>(ctxRef.current, 'getGhosts');
        setBusy(false);
        if (!answer.ok) {
            setError(answer.error ?? ctxRef.current.t('Unknown error'));
            return;
        }
        setError('');
        setData(answer);
        setObjects(prev => new Set(answer.objects.map(o => o.mac).filter(mac => prev.has(mac))));
        setEntries(prev => new Set(answer.apEntries.map(entryKey).filter(key => prev.has(key))));
    }, [ctxRef]);

    useEffect(() => {
        void load();
    }, [load, ctx.instance]);

    const count = objects.size + entries.size;

    const remove = async (): Promise<void> => {
        setAsk(false);
        if (!data) {
            return;
        }
        setBusy(true);
        const answer = await request<RemoveGhostsAnswer>(
            ctx,
            'removeGhosts',
            buildRemoveRequest(objects, entries, data.apEntries, deleteCustom),
        );
        setBusy(false);
        if (answer.code === 'blocked') {
            setResult({ severity: 'warning', text: ctx.t('Writing blocked') });
            return;
        }
        const removed = (answer.removedObjects?.length ?? 0) + (answer.removedEntries?.length ?? 0);
        const failed = answer.failed ?? [];
        if (!answer.ok && !removed && !failed.length) {
            setResult({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            return;
        }
        const lines = [ctx.t('Removed: %s', removed)];
        const kept = answer.keptStates ?? [];
        if (kept.length) {
            lines.push(ctx.t('Kept because of settings of other adapters: %s', kept.join(', ')));
        }
        if (failed.length) {
            lines.push(
                ctx.t('Failed: %s', failed.map(f => `${f.mac}${f.ap ? ` @ ${f.ap}` : ''} (${f.error})`).join(', ')),
            );
        }
        setResult({ severity: failed.length || kept.length ? 'warning' : 'success', text: lines.join('. ') });
        setObjects(new Set());
        setEntries(new Set());
        await load();
    };

    return (
        <Box>
            <Box sx={{ height: 4, mb: 1 }}>{busy ? <LinearProgress /> : null}</Box>
            {error ? (
                <Alert
                    severity="error"
                    sx={{ mb: 2 }}
                >
                    {error}
                </Alert>
            ) : null}
            {data ? (
                <Alert
                    severity="info"
                    sx={{ mb: 2 }}
                >
                    {ctx.t(
                        'Tags that no AP has seen for %s days are marked as offline. They are only removed here, on request.',
                        data.ghostDays,
                    )}
                </Alert>
            ) : null}
            {result ? (
                <Alert
                    severity={result.severity}
                    sx={{ mb: 2 }}
                    onClose={() => setResult(null)}
                >
                    {result.text}
                </Alert>
            ) : null}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 2 }}>
                <Button
                    variant="contained"
                    color="error"
                    startIcon={<DeleteIcon />}
                    disabled={busy || !count}
                    onClick={() => {
                        setDeleteCustom(false);
                        setAsk(true);
                    }}
                    sx={{ minHeight: 44 }}
                >
                    {count ? ctx.t('Remove (%s)', count) : ctx.t('Remove')}
                </Button>
                <Button
                    startIcon={<RefreshIcon />}
                    disabled={busy}
                    onClick={() => void load()}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Reload')}
                </Button>
            </Box>
            <Paper
                variant="outlined"
                sx={{ mb: 2 }}
            >
                <Typography
                    variant="subtitle1"
                    sx={{ px: 2, pt: 1.5 }}
                >
                    {ctx.t('ioBroker objects without entry at an AP')}
                </Typography>
                <List>
                    {data?.objects.length ? (
                        data.objects.map(object => (
                            <GhostRow
                                key={object.mac}
                                checked={objects.has(object.mac)}
                                onToggle={() => setObjects(prev => toggle(prev, object.mac))}
                                primary={object.alias ? `${object.alias} (${object.mac})` : object.mac}
                                secondary={
                                    <>
                                        {ctx.t('Last seen')}:{' '}
                                        <TimeText
                                            ctx={ctx}
                                            ts={object.lastSeen}
                                            now={now}
                                        />
                                        {object.customStates?.length
                                            ? ` | ${ctx.t('%s data points with settings of other adapters', object.customStates.length)}`
                                            : null}
                                    </>
                                }
                            />
                        ))
                    ) : (
                        <ListItem>
                            <ListItemText secondary={ctx.t('None')} />
                        </ListItem>
                    )}
                </List>
            </Paper>
            <Paper variant="outlined">
                <Typography
                    variant="subtitle1"
                    sx={{ px: 2, pt: 1.5 }}
                >
                    {ctx.t('Stale entries at the access points')}
                </Typography>
                <List>
                    {data?.apEntries.length ? (
                        data.apEntries.map(entry => {
                            const key = entryKey(entry);
                            return (
                                <GhostRow
                                    key={key}
                                    checked={entries.has(key)}
                                    onToggle={() => setEntries(prev => toggle(prev, key))}
                                    primary={entry.alias ? `${entry.alias} (${entry.mac})` : entry.mac}
                                    secondary={
                                        <>
                                            {ctx.t('AP')}: {entry.ap} | {ctx.t('Last seen')}:{' '}
                                            <TimeText
                                                ctx={ctx}
                                                ts={entry.lastSeen}
                                                now={now}
                                            />
                                        </>
                                    }
                                />
                            );
                        })
                    ) : (
                        <ListItem>
                            <ListItemText secondary={ctx.t('None')} />
                        </ListItem>
                    )}
                </List>
            </Paper>
            <ConfirmDialog
                ctx={ctx}
                open={ask}
                danger
                title={ctx.t('Remove %s entries?', count)}
                confirmLabel={ctx.t('Remove')}
                onCancel={() => setAsk(false)}
                onConfirm={() => void remove()}
            >
                <Typography gutterBottom>
                    {ctx.t('%s ioBroker objects and %s AP entries are removed.', objects.size, entries.size)}
                </Typography>
                <Typography color="text.secondary">
                    {ctx.t(
                        'AP entries are removed with the delete command at the respective AP. The AP passes the deletion on to all APs.',
                    )}
                </Typography>
                <CustomStatesNotice
                    ctx={ctx}
                    states={data ? customStatesOf(data.objects, objects) : []}
                    deleteCustom={deleteCustom}
                    onDeleteCustomChange={setDeleteCustom}
                />
            </ConfirmDialog>
        </Box>
    );
}

import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Grid, LinearProgress, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import type { GetTagsAnswer } from '../../src/lib/ui/ui-types';
import { request } from './api';
import { useInterval, useLatest, useNow } from './hooks';
import { DEFAULT_FILTER, filterTags, roomOptions, type SortKey, type TagFilter } from './logic/filter';
import TagCard from './TagCard';
import TagFilterBar from './TagFilterBar';
import TagSettingsDialog from './TagSettingsDialog';
import type { UiContext } from './types';

const RELOAD_MS = 30_000;

/**
 * Tag list with filter bar; a click opens the tag settings.
 *
 * @param props context from the shell
 * @param props.ctx UI context
 * @returns the list
 */
export default function TagList(props: { ctx: UiContext }): React.JSX.Element {
    const { ctx } = props;
    const ctxRef = useLatest(ctx);
    const now = useNow();
    const [data, setData] = useState<GetTagsAnswer | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState<TagFilter>(DEFAULT_FILTER);
    const [sort, setSort] = useState<SortKey>('alias');
    const [openMac, setOpenMac] = useState<string | null>(null);
    const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

    useEffect(() => {
        const pattern = `openepaperlink.${ctx.instance}.tags.*.content.state`;
        const onChange = (): void => {
            if (reloadTimer.current) {
                clearTimeout(reloadTimer.current);
            }
            reloadTimer.current = setTimeout(() => void load(), 1_000);
        };
        void ctx.socket.subscribeState(pattern, onChange);
        return () => {
            ctx.socket.unsubscribeState(pattern, onChange);
            if (reloadTimer.current) {
                clearTimeout(reloadTimer.current);
            }
        };
    }, [ctx.socket, ctx.instance, load]);

    const tags = data?.tags ?? [];
    const aps = data?.aps ?? [];
    const visible = useMemo(() => filterTags(tags, filter, sort, ctx.lang), [tags, filter, sort, ctx.lang]);
    const rooms = useMemo(() => roomOptions(tags, ctx.lang), [tags, ctx.lang]);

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
            <TagFilterBar
                ctx={ctx}
                filter={filter}
                sort={sort}
                rooms={rooms}
                hasNoRoom={tags.some(tag => !tag.room)}
                aps={aps}
                onFilter={setFilter}
                onSort={setSort}
            />
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1, gap: 1 }}>
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t('%s of %s tags', visible.length, tags.length)}
                </Typography>
                <Button
                    startIcon={<RefreshIcon />}
                    onClick={() => void load()}
                    disabled={loading}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Reload')}
                </Button>
            </Box>
            {data && !visible.length ? (
                <Typography
                    color="text.secondary"
                    sx={{ py: 4, textAlign: 'center' }}
                >
                    {tags.length ? ctx.t('No tag matches the filter') : ctx.t('No tags found')}
                </Typography>
            ) : null}
            <Grid
                container
                spacing={2}
            >
                {visible.map(tag => (
                    <Grid
                        key={tag.mac}
                        size={{ xs: 12, sm: 6, md: 4, lg: 3, xl: 2 }}
                    >
                        <TagCard
                            ctx={ctx}
                            tag={tag}
                            aps={aps}
                            maxSendsPerDay={data?.maxSendsPerDay ?? 0}
                            now={now}
                            onOpen={setOpenMac}
                        />
                    </Grid>
                ))}
            </Grid>
            {openMac ? (
                <TagSettingsDialog
                    ctx={ctx}
                    mac={openMac}
                    aps={aps}
                    onClose={changed => {
                        setOpenMac(null);
                        if (changed) {
                            void load();
                        }
                    }}
                />
            ) : null}
        </Box>
    );
}

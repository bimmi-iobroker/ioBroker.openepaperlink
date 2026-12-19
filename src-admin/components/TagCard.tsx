import type React from 'react';
import { sendsTodayText } from './logic/tag-card';
import { Box, Card, CardActionArea, CardContent, Chip, Stack, Tooltip, Typography } from '@mui/material';
import type { ApView, TagView } from '../../src/lib/ui/ui-types';
import { batteryInfo } from './logic/battery';
import { cardForecast } from './logic/tag-health';
import { STATUS_LABELS, roomName, tagStatus, tagSubtitle, type TagStatus } from './logic/filter';
import TimeText from './TimeText';
import type { UiContext } from './types';
import { failedAtOtherAp, lastErrorText, radioPathChanged } from './logic/drawing-ap';

const STATUS_COLORS: Record<TagStatus, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
    waiting: 'info',
    shown: 'success',
    error: 'error',
    layoutMissing: 'warning',
    apContent: 'default',
    offline: 'warning',
    ghost: 'default',
};

/**
 * AP alias for a key.
 *
 * @param aps known access points
 * @param key AP key or null
 * @returns alias, key or an empty string
 */
export function apName(aps: ApView[], key: string | null): string {
    if (!key) {
        return '';
    }
    return aps.find(ap => ap.key === key)?.alias || key;
}

function Preview(props: { ctx: UiContext; tag: TagView }): React.JSX.Element {
    const { ctx, tag } = props;
    const [width, height] = tag.turned ? [tag.height, tag.width] : [tag.width, tag.height];
    const ratio = width > 0 && height > 0 ? `${width} / ${height}` : '2 / 1';
    const failed = tag.previewError ? ctx.t('AP preview not readable: %s', tag.previewError) : '';
    return (
        <Tooltip
            title={
                tag.previewKind === 'adapter'
                    ? [ctx.t('Preview of the adapter, no AP preview yet'), failed].filter(Boolean).join(' ')
                    : failed
            }
        >
            <Box
                sx={{
                    position: 'relative',
                    aspectRatio: ratio,
                    maxHeight: 180,
                    width: '100%',
                    bgcolor: 'action.hover',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    borderRadius: 1,
                }}
            >
                {tag.previewUrl ? (
                    <Box
                        component="img"
                        src={tag.previewUrl}
                        alt={tag.alias || tag.mac}
                        loading="lazy"
                        sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                    />
                ) : (
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ textAlign: 'center', px: 1 }}
                    >
                        {ctx.t('No preview yet (%s x %s)', tag.width, tag.height)}
                        {failed ? <br /> : null}
                        {failed ? ctx.t('AP preview not readable') : null}
                    </Typography>
                )}
                {tag.previewKind === 'adapter' ? (
                    <Chip
                        size="small"
                        variant="outlined"
                        data-testid={`tag-preview-adapter-${tag.mac}`}
                        label={ctx.t('Adapter preview')}
                        sx={{ position: 'absolute', left: 4, bottom: 4, bgcolor: 'background.paper' }}
                    />
                ) : null}
            </Box>
        </Tooltip>
    );
}

function Line(props: { label: string; children: React.ReactNode; color?: string }): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, minWidth: 0 }}>
            <Typography
                variant="body2"
                color="text.secondary"
                noWrap
            >
                {props.label}
            </Typography>
            <Typography
                variant="body2"
                color={props.color}
                noWrap
                sx={{ textAlign: 'right' }}
            >
                {props.children}
            </Typography>
        </Box>
    );
}

/**
 * Tile of one tag in the list.
 *
 * @param props tag, APs and click handler
 * @param props.ctx UI context
 * @param props.tag the tag
 * @param props.aps known access points
 * @param props.maxSendsPerDay daily send limit, 0 without limit
 * @param props.now current time
 * @param props.onOpen called on click
 * @returns the card
 */
export default function TagCard(props: {
    ctx: UiContext;
    tag: TagView;
    aps: ApView[];
    maxSendsPerDay: number;
    now: number;
    onOpen: (mac: string) => void;
}): React.JSX.Element {
    const { ctx, tag, aps } = props;
    const battery = batteryInfo(tag, ctx.lang);
    const forecast = tag.health ? cardForecast(tag.health, ctx.t) : '';
    const room = roomName(tag, ctx.lang);
    const sends = sendsTodayText(tag.sendsToday, tag.dailyLimit, props.maxSendsPerDay);
    return (
        <Card
            variant="outlined"
            sx={{ height: '100%', opacity: tag.available ? 1 : 0.75 }}
        >
            <CardActionArea
                onClick={() => props.onOpen(tag.mac)}
                disabled={tag.knownAt.length === 0}
                sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}
            >
                <Box sx={{ p: 1 }}>
                    <Preview
                        ctx={ctx}
                        tag={tag}
                    />
                </Box>
                <CardContent sx={{ pt: 0, flexGrow: 1 }}>
                    <Typography
                        variant="subtitle1"
                        noWrap
                        title={tag.alias || tag.mac}
                    >
                        {tag.alias || tag.mac}
                    </Typography>
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        component="div"
                        noWrap
                    >
                        {tagSubtitle(tag, room || ctx.t('No room'))}
                    </Typography>
                    <Stack
                        spacing={0.25}
                        sx={{ mt: 1 }}
                    >
                        <Line
                            label={ctx.t('Battery')}
                            color={battery.level === 'low' ? 'error.main' : undefined}
                        >
                            {battery.text || ctx.t('unknown')}
                        </Line>
                        {forecast ? <Line label={ctx.t('Forecast')}>{forecast}</Line> : null}
                        <Line label={ctx.t('Last seen')}>
                            <TimeText
                                ctx={ctx}
                                ts={tag.lastSeen}
                                now={props.now}
                                past
                            />
                        </Line>
                        <Line label={ctx.t('Linked AP')}>{apName(aps, tag.linkAp) || ctx.t('None')}</Line>
                        <Line label={ctx.t('Drawing AP')}>{apName(aps, tag.drawingAp) || ctx.t('None')}</Line>
                        <Line label={ctx.t('Sends today')}>{sends}</Line>
                    </Stack>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                        {tagStatus(tag).map(status => (
                            <Tooltip
                                key={status}
                                title={
                                    status === 'error'
                                        ? failedAtOtherAp(tag)
                                            ? ctx.t(
                                                  'Not shown: the content waits at the drawing AP %s, but the tag is connected to %s. Switch the drawing AP in the tag settings.',
                                                  apName(aps, tag.drawingAp),
                                                  apName(aps, tag.linkAp),
                                              )
                                            : lastErrorText(ctx.t, tag.lastError)
                                        : status === 'layoutMissing'
                                          ? ctx.t(
                                                'The assigned layout "%s" does not exist any more. Please choose another one.',
                                                tag.layoutMissing ?? '',
                                            )
                                          : status === 'apContent'
                                            ? ctx.t(
                                                  'The tag shows the content mode "%s" of the AP, not a layout sent by the adapter.',
                                                  tag.contentModeName,
                                              )
                                            : ''
                                }
                            >
                                <Chip
                                    size="small"
                                    color={STATUS_COLORS[status]}
                                    label={
                                        status === 'waiting' && tag.pending > 0
                                            ? `${ctx.t(STATUS_LABELS[status])} (${tag.pending})`
                                            : ctx.t(STATUS_LABELS[status])
                                    }
                                />
                            </Tooltip>
                        ))}
                        {tag.health?.signal === 'weak' ? (
                            <Tooltip title={ctx.t('The tag reached its AP poorly on at least 3 of the last 7 days.')}>
                                <Chip
                                    size="small"
                                    color="warning"
                                    label={ctx.t('Weak radio')}
                                />
                            </Tooltip>
                        ) : null}
                        {tag.triggerMode !== 'command' && tag.sendsToday >= tag.dailyLimit ? (
                            <Tooltip
                                title={ctx.t(
                                    'Daily limit of %s sends reached: until midnight only probe, editor and commands with new content send.',
                                    tag.dailyLimit,
                                )}
                            >
                                <Chip
                                    size="small"
                                    color="warning"
                                    data-testid={`tag-daily-limit-${tag.mac}`}
                                    label={ctx.t('Daily limit reached')}
                                />
                            </Tooltip>
                        ) : null}
                        {radioPathChanged(tag) ? (
                            <Tooltip
                                title={ctx.t(
                                    'The tag is connected to %s. Choosing it as drawing AP is suggested; it changes only on your click.',
                                    apName(aps, tag.linkAp),
                                )}
                            >
                                <Chip
                                    size="small"
                                    color="info"
                                    label={ctx.t('Radio path changed')}
                                />
                            </Tooltip>
                        ) : null}
                    </Box>
                </CardContent>
            </CardActionArea>
        </Card>
    );
}

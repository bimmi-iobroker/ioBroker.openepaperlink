import type React from 'react';
import { Box, Typography } from '@mui/material';
import type { TagHealthView, TagView } from '../../src/lib/ui/ui-types';
import { forecastText, signalText, voltageText } from './logic/tag-health';
import type { UiContext } from './types';

/** Properties of the section "Battery and radio". */
export interface BatteryRadioSectionProps {
    ctx: UiContext;
    tag: TagView;
    health: TagHealthView;
}

function Row(props: { label: string; children: React.ReactNode }): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', py: 0.25 }}>
            <Typography
                variant="body2"
                color="text.secondary"
                sx={{ minWidth: 140 }}
            >
                {props.label}
            </Typography>
            <Typography
                variant="body2"
                sx={{ flex: '1 1 200px' }}
            >
                {props.children}
            </Typography>
        </Box>
    );
}

/**
 * Battery forecast and radio check of a tag (display only).
 *
 * @param props tag and context
 * @returns the section
 */
export default function BatteryRadioSection(props: BatteryRadioSectionProps): React.JSX.Element {
    const { ctx, tag, health } = props;
    const date = (ts: number): string => new Date(ts).toLocaleDateString(ctx.lang);
    return (
        <Box data-testid="tag-battery-radio">
            <Typography
                variant="subtitle2"
                sx={{ mb: 0.5 }}
            >
                {ctx.t('Battery and radio')}
            </Typography>
            <Row label={ctx.t('Voltage')}>{voltageText(tag.batteryMv, health, ctx.lang, ctx.t)}</Row>
            <Row label={ctx.t('Forecast')}>{forecastText(health, ctx.lang, ctx.t)}</Row>
            <Row label={ctx.t('Battery changed')}>
                {health.batteryChanged !== null ? date(health.batteryChanged) : ctx.t('not detected')}
                {health.possibleChange !== null
                    ? ` (${ctx.t('possible change on %s: voltage rose without a restart', date(health.possibleChange))})`
                    : ''}
            </Row>
            <Row label={ctx.t('Radio')}>{signalText(health, ctx.t)}</Row>
            <Typography
                variant="caption"
                color="text.secondary"
                component="div"
                sx={{ mt: 0.5 }}
            >
                {ctx.t(
                    'The tag measures the signal itself. Another AP or another place can help; the AP is changed only in "Drawing AP".',
                )}
            </Typography>
        </Box>
    );
}

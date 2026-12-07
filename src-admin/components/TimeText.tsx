import type React from 'react';
import { Tooltip } from '@mui/material';
import { formatAbsolute, formatPast, formatRelative } from './logic/format';
import type { UiContext } from './types';

/**
 * Relative time with the absolute time as tooltip.
 *
 * @param props context, time and current time
 * @param props.ctx UI context
 * @param props.ts time in ms since epoch
 * @param props.now current time
 * @param props.empty text when there is no time
 * @param props.past the time lies in the past (a little in the future reads as now)
 * @returns the time text
 */
export default function TimeText(props: {
    ctx: UiContext;
    ts: number | null | undefined;
    now: number;
    empty?: string;
    past?: boolean;
}): React.JSX.Element {
    if (props.ts === null || props.ts === undefined) {
        return <span>{props.empty ?? props.ctx.t('never')}</span>;
    }
    return (
        <Tooltip title={formatAbsolute(props.ts, props.ctx.lang)}>
            <span>{(props.past ? formatPast : formatRelative)(props.ts, props.now, props.ctx.lang)}</span>
        </Tooltip>
    );
}

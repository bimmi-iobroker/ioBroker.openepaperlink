import type React from 'react';
import { Box, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { ApView, TagSettings } from '../../src/lib/ui/ui-types';
import { LUT_OPTIONS, rotationLabel } from './logic/content-form';
import { apName } from './TagCard';
import type { UiContext } from './types';

type Row = { label: string; value: (settings: TagSettings) => string };

/**
 * Table of the settings read at every AP (field x AP).
 *
 * @param props settings per AP
 * @param props.ctx UI context
 * @param props.perAp settings per AP key
 * @param props.aps access points for the aliases
 * @param props.mismatch fields that differ after writing
 * @returns the table or nothing without data
 */
export default function PerApTable(props: {
    ctx: UiContext;
    perAp: Record<string, TagSettings>;
    aps: ApView[];
    mismatch?: string[];
}): React.JSX.Element | null {
    const { ctx } = props;
    const keys = Object.keys(props.perAp);
    if (!keys.length) {
        return null;
    }
    const lutLabel = (lut: number): string => {
        const option = LUT_OPTIONS.find(o => o.value === lut);
        return option ? ctx.t(option.label) : String(lut);
    };
    const rows: (Row & { key: string })[] = [
        { key: 'alias', label: ctx.t('Alias'), value: s => s.alias },
        { key: 'contentMode', label: ctx.t('Content type'), value: s => String(s.contentMode) },
        { key: 'modeConfig', label: ctx.t('Parameters'), value: s => JSON.stringify(s.modeConfig ?? {}) },
        { key: 'rotate', label: ctx.t('Rotation'), value: s => rotationLabel(s.rotate) },
        { key: 'lut', label: ctx.t('Refresh mode'), value: s => lutLabel(s.lut) },
        { key: 'invert', label: ctx.t('Invert'), value: s => (s.invert ? ctx.t('yes') : ctx.t('no')) },
    ];
    return (
        <Box sx={{ mt: 2 }}>
            <Typography
                variant="subtitle2"
                gutterBottom
            >
                {ctx.t('Settings per access point')}
            </Typography>
            <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                    <TableHead>
                        <TableRow>
                            <TableCell>{ctx.t('Field')}</TableCell>
                            {keys.map(key => (
                                <TableCell key={key}>{apName(props.aps, key)}</TableCell>
                            ))}
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {rows.map(row => {
                            const values = keys.map(key => row.value(props.perAp[key]));
                            const differs = new Set(values).size > 1 || !!props.mismatch?.includes(row.key);
                            return (
                                <TableRow key={row.key}>
                                    <TableCell sx={{ color: differs ? 'warning.main' : undefined }}>
                                        {row.label}
                                    </TableCell>
                                    {values.map((value, index) => (
                                        <TableCell
                                            key={keys[index]}
                                            sx={{ wordBreak: 'break-all', maxWidth: 240 }}
                                        >
                                            {value}
                                        </TableCell>
                                    ))}
                                </TableRow>
                            );
                        })}
                    </TableBody>
                </Table>
            </Box>
        </Box>
    );
}

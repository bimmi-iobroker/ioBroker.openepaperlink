import type React from 'react';
import { Grid, MenuItem, TextField } from '@mui/material';
import type { FormParam } from './logic/content-form';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

/**
 * Parameter form of an AP content card.
 *
 * @param props parameters, values and errors
 * @param props.ctx UI context
 * @param props.params normalized card parameters
 * @param props.values current values
 * @param props.errors message key per invalid parameter
 * @param props.onChange called with key and new value
 * @returns the form fields
 */
export default function CardParamsForm(props: {
    ctx: UiContext;
    params: FormParam[];
    values: Record<string, string>;
    errors: Record<string, string>;
    onChange: (key: string, value: string) => void;
}): React.JSX.Element {
    const { ctx } = props;
    return (
        <Grid
            container
            spacing={2}
        >
            {props.params.map(param => {
                const value = props.values[param.key] ?? '';
                const error = props.errors[param.key];
                const helper = error ? ctx.t(error) : param.desc;
                if (param.kind === 'select') {
                    return (
                        <Grid
                            key={param.key}
                            size={{ xs: 12, sm: 6 }}
                        >
                            <TextField
                                select
                                fullWidth
                                sx={FIELD_SX}
                                label={param.name}
                                value={param.options.some(o => o.value === value) ? value : ''}
                                error={!!error}
                                helperText={helper}
                                onChange={e => props.onChange(param.key, e.target.value)}
                            >
                                {param.options.map(option => (
                                    <MenuItem
                                        key={option.value}
                                        value={option.value}
                                    >
                                        {option.label}
                                    </MenuItem>
                                ))}
                            </TextField>
                        </Grid>
                    );
                }
                return (
                    <Grid
                        key={param.key}
                        size={{ xs: 12, sm: 6 }}
                    >
                        <TextField
                            fullWidth
                            sx={FIELD_SX}
                            label={param.name}
                            value={value}
                            error={!!error}
                            helperText={helper}
                            type={param.kind === 'int' || param.kind === 'number' ? 'number' : 'text'}
                            disabled={param.kind === 'ro'}
                            slotProps={{
                                htmlInput: {
                                    readOnly: param.kind === 'ro',
                                    inputMode: param.kind === 'int' ? 'numeric' : undefined,
                                    step: param.kind === 'int' ? 1 : undefined,
                                },
                            }}
                            onChange={e => props.onChange(param.key, e.target.value)}
                        />
                    </Grid>
                );
            })}
        </Grid>
    );
}

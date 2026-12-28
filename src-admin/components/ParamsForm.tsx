import type React from 'react';
import { useState } from 'react';
import { Alert, Autocomplete, Box, Grid, IconButton, MenuItem, TextField, Tooltip, useTheme } from '@mui/material';
import ListIcon from '@mui/icons-material/List';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { DialogSelectID, type Connection, type IobTheme } from '@iobroker/gui-components';
import {
    codeValueOfState,
    stateOfCodeValue,
    symbolChoices,
    type ParamField,
    type ParamValues,
} from './logic/param-form';
import { searchNames, type SymbolLibrary } from './logic/symbol-search';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

function helper(ctx: UiContext, field: ParamField, error: string | undefined): string {
    if (error) {
        return ctx.t(error);
    }
    if (field.required) {
        return ctx.t('Required');
    }
    return ctx.t('Empty = default: %s', field.defaultText === '' ? '""' : field.defaultText);
}

function StateParam(props: {
    ctx: UiContext;
    field: ParamField;
    value: string;
    error?: string;
    onChange: (value: string) => void;
}): React.JSX.Element {
    const { ctx, field } = props;
    const theme = useTheme();
    const [open, setOpen] = useState(false);
    return (
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
            <TextField
                fullWidth
                sx={FIELD_SX}
                label={field.key}
                value={props.value}
                error={!!props.error}
                helperText={field.code && !props.error ? undefined : helper(ctx, field, props.error)}
                slotProps={{ htmlInput: { 'data-testid': `tag-param-${field.key}`, spellCheck: false } }}
                onChange={event => props.onChange(event.target.value)}
            />
            <Tooltip title={ctx.t('Select data point')}>
                <IconButton
                    onClick={() => setOpen(true)}
                    data-testid={`tag-param-${field.key}-select`}
                    sx={{ width: 44, height: 44, flexShrink: 0 }}
                >
                    <ListIcon />
                </IconButton>
            </Tooltip>
            {open ? (
                <DialogSelectID
                    dialogName="openepaperlink.params"
                    imagePrefix="../.."
                    socket={ctx.socket as unknown as Connection}
                    theme={theme as unknown as IobTheme}
                    themeType={ctx.themeType}
                    lang={ctx.lang}
                    selected={props.value}
                    onClose={() => setOpen(false)}
                    onOk={selected => {
                        const id = Array.isArray(selected) ? selected[0] : selected;
                        if (id) {
                            props.onChange(id);
                        }
                        setOpen(false);
                    }}
                />
            ) : null}
        </Box>
    );
}

function CodeParam(props: {
    ctx: UiContext;
    field: ParamField;
    value: string;
    error?: string;
    onChange: (value: string) => void;
}): React.JSX.Element {
    const { ctx, field, value } = props;
    const [visible, setVisible] = useState(false);
    const state = field.code ? stateOfCodeValue(value) : undefined;
    const secret = field.secret === true;
    const plain = secret && !props.error ? ctx.t('Empty = tag without the code') : helper(ctx, field, props.error);
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {field.code ? (
                <TextField
                    select
                    size="small"
                    label={ctx.t('%s from', field.key)}
                    value={state === undefined ? 'text' : 'state'}
                    slotProps={{ htmlInput: { 'data-testid': `tag-param-${field.key}-source` } }}
                    onChange={event => props.onChange(event.target.value === 'state' ? codeValueOfState('') : '')}
                >
                    <MenuItem value="text">{ctx.t('Text')}</MenuItem>
                    <MenuItem value="state">{ctx.t('Data point')}</MenuItem>
                </TextField>
            ) : null}
            {state !== undefined ? (
                <StateParam
                    ctx={ctx}
                    field={field}
                    value={state}
                    error={props.error}
                    onChange={id => props.onChange(codeValueOfState(id.trim()))}
                />
            ) : (
                <TextField
                    fullWidth
                    sx={FIELD_SX}
                    label={field.key}
                    value={value}
                    error={!!props.error}
                    helperText={plain}
                    type={secret && !visible ? 'password' : 'text'}
                    slotProps={{
                        htmlInput: { 'data-testid': `tag-param-${field.key}`, autoComplete: 'new-password' },
                        input: secret
                            ? {
                                  endAdornment: (
                                      <IconButton
                                          aria-label={ctx.t('Show password')}
                                          onClick={() => setVisible(prev => !prev)}
                                      >
                                          {visible ? <VisibilityOffIcon /> : <VisibilityIcon />}
                                      </IconButton>
                                  ),
                              }
                            : undefined,
                    }}
                    onChange={event => props.onChange(event.target.value)}
                />
            )}
            {secret && state === undefined ? (
                <Alert
                    severity="warning"
                    data-testid={`tag-param-${field.key}-warning`}
                >
                    {ctx.t(
                        'The password is then readable in the objects of ioBroker. A data point of its own is safer.',
                    )}
                </Alert>
            ) : null}
        </Box>
    );
}

/**
 * Form of the layout parameters of a tag: one field per parameter of the layout (text, number, state with object
 * browser, colour from the palette, symbol from the catalogue). An empty field takes the default of the layout.
 *
 * @param props fields, values, errors and handler
 * @param props.ctx UI context
 * @param props.fields parameter fields of the layout
 * @param props.values typed values
 * @param props.errors message key per invalid parameter
 * @param props.palette colour names of the tag
 * @param props.symbols symbols with their search terms
 * @param props.onChange called with key and new value
 * @returns the form
 */
export default function ParamsForm(props: {
    ctx: UiContext;
    fields: readonly ParamField[];
    values: ParamValues;
    errors: Record<string, string>;
    palette: readonly string[];
    symbols: SymbolLibrary | undefined;
    onChange: (key: string, value: string) => void;
}): React.JSX.Element {
    const { ctx } = props;
    return (
        <Grid
            container
            spacing={2}
            data-testid="tag-params-form"
        >
            {props.fields.map(field => {
                const value = props.values[field.key] ?? '';
                const error = props.errors[field.key];
                const set = (next: string): void => props.onChange(field.key, next);
                let input: React.JSX.Element;
                switch (field.type) {
                    case 'state':
                        input = (
                            <StateParam
                                ctx={ctx}
                                field={field}
                                value={value}
                                error={error}
                                onChange={set}
                            />
                        );
                        break;
                    case 'color': {
                        const options = props.palette.some(name => name.toLowerCase() === value.toLowerCase())
                            ? props.palette
                            : value
                              ? [...props.palette, value]
                              : props.palette;
                        input = (
                            <TextField
                                select
                                fullWidth
                                sx={FIELD_SX}
                                label={field.key}
                                value={value}
                                error={!!error}
                                helperText={helper(ctx, field, error)}
                                slotProps={{ htmlInput: { 'data-testid': `tag-param-${field.key}` } }}
                                onChange={event => set(event.target.value)}
                            >
                                <MenuItem value="">{ctx.t('Default')}</MenuItem>
                                {options.map(name => (
                                    <MenuItem
                                        key={name}
                                        value={name}
                                    >
                                        <Box
                                            component="span"
                                            sx={{
                                                display: 'inline-block',
                                                width: 14,
                                                height: 14,
                                                mr: 1,
                                                verticalAlign: 'middle',
                                                backgroundColor: name,
                                                border: 1,
                                                borderColor: 'divider',
                                            }}
                                        />
                                        {name}
                                    </MenuItem>
                                ))}
                            </TextField>
                        );
                        break;
                    }
                    case 'symbol':
                        input = (
                            <Autocomplete
                                freeSolo
                                options={symbolChoices(field, props.symbols?.codes)}
                                filterOptions={(options, state) =>
                                    searchNames(props.symbols, options, state.inputValue, field.fonts)
                                }
                                value={value}
                                onInputChange={(_event, next) => set(next)}
                                renderInput={params => (
                                    <TextField
                                        {...params}
                                        sx={FIELD_SX}
                                        label={field.key}
                                        error={!!error}
                                        helperText={helper(ctx, field, error)}
                                        slotProps={{
                                            ...params.slotProps,
                                            htmlInput: {
                                                ...params.slotProps.htmlInput,
                                                'data-testid': `tag-param-${field.key}`,
                                            },
                                        }}
                                    />
                                )}
                            />
                        );
                        break;
                    default:
                        input =
                            field.code || field.secret ? (
                                <CodeParam
                                    ctx={ctx}
                                    field={field}
                                    value={value}
                                    error={error}
                                    onChange={set}
                                />
                            ) : (
                                <TextField
                                    fullWidth
                                    sx={FIELD_SX}
                                    label={field.key}
                                    value={value}
                                    error={!!error}
                                    helperText={helper(ctx, field, error)}
                                    type={field.type === 'number' ? 'number' : 'text'}
                                    slotProps={{ htmlInput: { 'data-testid': `tag-param-${field.key}` } }}
                                    onChange={event => set(event.target.value)}
                                />
                            );
                }
                return (
                    <Grid
                        key={field.key}
                        size={{ xs: 12, sm: 6 }}
                    >
                        {input}
                    </Grid>
                );
            })}
        </Grid>
    );
}

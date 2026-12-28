import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
    Box,
    Checkbox,
    Divider,
    FormControlLabel,
    IconButton,
    ListSubheader,
    Menu,
    MenuItem,
    TextField,
    Tooltip,
    useTheme,
} from '@mui/material';
import DataObjectIcon from '@mui/icons-material/DataObject';
import ListIcon from '@mui/icons-material/List';
import LinkIcon from '@mui/icons-material/Link';
import { DialogSelectID, type Connection, type IobTheme } from '@iobroker/gui-components';
import type { ParamDef } from '../../../packages/render/src/model';
import { PIXEL_FONTS } from '../../../packages/render/src/pixel-font';
import { SYMBOL_FONTS } from '../../../packages/render/src/symbol-fonts';
import type { UiContext } from '../types';
import type { FontChoices } from './logic/fonts';
import {
    ACCENT_HINT,
    boundParamKey,
    colorChoices,
    colorLabel,
    paramForField,
    placeholder,
    swatchColor,
    type ParamType,
} from './logic/params';
import { insertAtCaret, statePlaceholder } from './logic/text-insert';

const DENSE = { size: 'small' as const, fullWidth: true };

/** Properties of a number field. */
export interface NumFieldProps {
    label: string;
    value: number | undefined;
    onChange: (value: number | undefined) => void;
    optional?: boolean;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    testId?: string;
    /** Smaller numbers are not reported; when the field is left it goes back to this number. */
    floor?: number;
}

/**
 * Number input that keeps what the user types (e.g. `-` or `1.`) and reports finite numbers only.
 *
 * @param props label, value and handler
 * @returns the field
 */
export function NumField(props: NumFieldProps): React.JSX.Element {
    const [text, setText] = useState(props.value === undefined ? '' : String(props.value));
    useEffect(() => {
        setText(prev => {
            const parsed = prev.trim() === '' ? undefined : Number(prev);
            return parsed === props.value ? prev : props.value === undefined ? '' : String(props.value);
        });
    }, [props.value]);
    const parsed = text.trim() === '' ? undefined : Number(text);
    const invalid = (parsed === undefined && !props.optional) || (parsed !== undefined && !Number.isFinite(parsed));
    const floor = props.floor;
    const tooSmall = floor !== undefined && parsed !== undefined && parsed < floor;
    return (
        <TextField
            {...DENSE}
            label={props.label}
            value={text}
            error={invalid || tooSmall}
            disabled={props.disabled}
            type="number"
            onBlur={() => {
                if (tooSmall) {
                    setText(String(floor));
                    props.onChange(floor);
                }
            }}
            slotProps={{
                htmlInput: { min: props.min, max: props.max, step: props.step ?? 1, 'data-testid': props.testId },
            }}
            onChange={event => {
                const next = event.target.value;
                setText(next);
                const number = next.trim() === '' ? undefined : Number(next);
                if (number !== undefined && floor !== undefined && number < floor) {
                    return;
                }
                if (number === undefined ? props.optional : Number.isFinite(number)) {
                    props.onChange(number);
                }
            }}
        />
    );
}

/** Properties of a text field. */
export interface TextPropProps {
    label: string;
    value: string | undefined;
    onChange: (value: string) => void;
    multiline?: boolean;
    helperText?: string;
    disabled?: boolean;
    /** Offers binding the field to a layout parameter. */
    binding?: ParamBinding;
    ctx?: UiContext;
    /** Offers the button "Insert data point" (object browser, `{{state:<id>}}` at the caret); needs `ctx`. */
    stateInsert?: boolean;
    testId?: string;
}

/** Properties of the object browser dialog. */
interface StateDialogProps {
    ctx: UiContext;
    selected: string;
    dialogName: string;
    onClose: () => void;
    onPick: (id: string) => void;
}

function StateDialog(props: StateDialogProps): React.JSX.Element {
    const theme = useTheme();
    return (
        <DialogSelectID
            dialogName={props.dialogName}
            imagePrefix="../.."
            socket={props.ctx.socket as unknown as Connection}
            theme={theme as unknown as IobTheme}
            themeType={props.ctx.themeType}
            lang={props.ctx.lang}
            selected={props.selected}
            onClose={props.onClose}
            onOk={selected => {
                const id = Array.isArray(selected) ? selected[0] : selected;
                if (id) {
                    props.onPick(id);
                }
                props.onClose();
            }}
        />
    );
}

/** Properties of the button "Insert data point". */
export interface StateInsertButtonProps {
    ctx: UiContext;
    onPick: (id: string) => void;
    testId?: string;
    /** Size of the icon button (default small). */
    size?: 'small' | 'medium';
}

/**
 * Button "Insert data point": opens the object browser of ioBroker and reports the chosen id.
 *
 * @param props context, handler, test id
 * @returns the button and, when open, the object browser
 */
export function StateInsertButton(props: StateInsertButtonProps): React.JSX.Element {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Tooltip title={props.ctx.t('Insert data point')}>
                <IconButton
                    size={props.size ?? 'small'}
                    data-testid={props.testId}
                    aria-label={props.ctx.t('Insert data point')}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => setOpen(true)}
                    sx={{ mt: 0.5 }}
                >
                    <DataObjectIcon fontSize="small" />
                </IconButton>
            </Tooltip>
            {open ? (
                <StateDialog
                    ctx={props.ctx}
                    selected=""
                    dialogName="openepaperlink.insert"
                    onClose={() => setOpen(false)}
                    onPick={props.onPick}
                />
            ) : null}
        </>
    );
}

/**
 * Text input, with a button to bind it to a layout parameter when `binding` and `ctx` are given.
 *
 * @param props label, value and handler
 * @returns the field
 */
export function TextProp(props: TextPropProps): React.JSX.Element {
    const bound = boundParamKey(props.value);
    const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const caret = useRef<{ start: number | null; end: number | null }>({ start: null, end: null });
    const remember = (): void => {
        const input = inputRef.current;
        if (input) {
            caret.current = { start: input.selectionStart, end: input.selectionEnd };
        }
    };
    const insertState = (id: string): void => {
        const result = insertAtCaret(props.value ?? '', statePlaceholder(id), caret.current.start, caret.current.end);
        props.onChange(result.text);
        caret.current = { start: result.caret, end: result.caret };
        requestAnimationFrame(() => {
            const input = inputRef.current;
            if (input) {
                input.focus();
                input.setSelectionRange(result.caret, result.caret);
            }
        });
    };
    const field = (
        <TextField
            {...DENSE}
            label={props.label}
            value={props.value ?? ''}
            multiline={props.multiline}
            minRows={props.multiline ? 2 : undefined}
            helperText={bound && props.ctx ? props.ctx.t('Bound to parameter %s', bound) : props.helperText}
            disabled={props.disabled}
            inputRef={inputRef}
            slotProps={{ htmlInput: { 'data-testid': props.testId, onSelect: remember, onKeyUp: remember } }}
            onBlur={remember}
            onChange={event => {
                caret.current = { start: event.target.selectionStart, end: event.target.selectionEnd };
                props.onChange(event.target.value);
            }}
        />
    );
    const withInsert = props.stateInsert && props.ctx && !props.disabled;
    if ((!props.binding || !props.ctx) && !withInsert) {
        return field;
    }
    return (
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
            {field}
            {withInsert && props.ctx ? (
                <StateInsertButton
                    ctx={props.ctx}
                    testId={props.testId ? `${props.testId}-insert` : undefined}
                    onPick={insertState}
                />
            ) : null}
            {props.binding && props.ctx ? (
                <ParamBindButton
                    ctx={props.ctx}
                    value={props.value ?? ''}
                    binding={props.binding}
                    onChange={props.onChange}
                />
            ) : null}
        </Box>
    );
}

/** Parameters a field can be bound to, and how a new one is added to the layout. */
export interface ParamBinding {
    /** Parameters of the layout. */
    params: readonly ParamDef[];
    /** Type of the parameter the field needs. */
    type: ParamType;
    /** Adds a new parameter to the layout. */
    onCreate: (def: ParamDef) => void;
    /** Name the key of a new parameter is derived from (default: the field value). */
    base?: string;
}

/**
 * Button with a menu that binds a field to a layout parameter (`{{param.<key>}}`): a parameter of the same type, a
 * new parameter (the current value becomes its default when it fits) or no parameter (back to the default value).
 *
 * @param props context, field value, binding and handler
 * @param props.ctx UI context
 * @param props.value current field value
 * @param props.binding parameters and creation
 * @param props.onChange sets the field value
 * @returns the button and its menu
 */
export function ParamBindButton(props: {
    ctx: UiContext;
    value: string;
    binding: ParamBinding;
    onChange: (value: string) => void;
}): React.JSX.Element {
    const { ctx, binding } = props;
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const bound = boundParamKey(props.value);
    const matching = binding.params.filter(param => param.key !== '' && (param.type ?? 'string') === binding.type);
    const close = (): void => setAnchor(null);
    return (
        <>
            <Tooltip title={bound ? ctx.t('Bound to parameter %s', bound) : ctx.t('Bind to parameter')}>
                <IconButton
                    size="small"
                    color={bound ? 'primary' : 'default'}
                    data-testid="editor-bind-param"
                    onClick={event => setAnchor(event.currentTarget)}
                    sx={{ mt: 0.5 }}
                >
                    <LinkIcon />
                </IconButton>
            </Tooltip>
            <Menu
                anchorEl={anchor}
                open={anchor !== null}
                onClose={close}
            >
                <ListSubheader>{ctx.t('Bind to parameter')}</ListSubheader>
                {matching.map(param => (
                    <MenuItem
                        key={param.key}
                        selected={param.key === bound}
                        data-testid={`editor-bind-${param.key}`}
                        onClick={() => {
                            props.onChange(placeholder(param.key));
                            close();
                        }}
                    >
                        {param.key}
                    </MenuItem>
                ))}
                <MenuItem
                    data-testid="editor-bind-new"
                    onClick={() => {
                        const def = paramForField(binding.type, props.value, binding.params, binding.base);
                        binding.onCreate(def);
                        props.onChange(placeholder(def.key));
                        close();
                    }}
                >
                    {ctx.t('New parameter')}
                </MenuItem>
                {bound ? <Divider /> : null}
                {bound ? (
                    <MenuItem
                        data-testid="editor-bind-remove"
                        onClick={() => {
                            const def = binding.params.find(param => param.key === bound);
                            props.onChange(def?.default === undefined ? '' : String(def.default));
                            close();
                        }}
                    >
                        {ctx.t('Remove binding')}
                    </MenuItem>
                ) : null}
            </Menu>
        </>
    );
}

/** Properties of a text field that holds a parsed value. */
export interface ValueTextFieldProps<T> {
    label: string;
    value: T;
    toText: (value: T) => string;
    parse: (text: string) => T;
    onChange: (value: T) => void;
    testId?: string;
    helperText?: string;
}

/**
 * Text input for a parsed value (number, boolean or text) that keeps what the user types, e.g. `1.` before `1.5`.
 *
 * @param props label, value, conversions and handler
 * @returns the field
 */
export function ValueTextField<T>(props: ValueTextFieldProps<T>): React.JSX.Element {
    const { value, toText, parse } = props;
    const [text, setText] = useState(toText(value));
    useEffect(() => {
        setText(prev => (Object.is(parse(prev), value) ? prev : toText(value)));
    }, [value, toText, parse]);
    return (
        <TextField
            {...DENSE}
            label={props.label}
            value={text}
            helperText={props.helperText}
            slotProps={{ htmlInput: { 'data-testid': props.testId } }}
            onChange={event => {
                setText(event.target.value);
                props.onChange(parse(event.target.value));
            }}
        />
    );
}

/** Option of a select field. */
export interface SelectOption {
    value: string;
    label: string;
    disabled?: boolean;
}

/** Properties of a select field. */
export interface SelectPropProps {
    label: string;
    value: string | undefined;
    options: readonly SelectOption[];
    onChange: (value: string) => void;
    helperText?: string;
    disabled?: boolean;
}

/**
 * Select field; an unknown current value is shown as extra entry.
 *
 * @param props label, value, options and handler
 * @returns the field
 */
export function SelectProp(props: SelectPropProps): React.JSX.Element {
    const value = props.value ?? '';
    const options = props.options.some(option => option.value === value)
        ? props.options
        : [...props.options, { value, label: value }];
    return (
        <TextField
            {...DENSE}
            select
            label={props.label}
            value={value}
            helperText={props.helperText}
            disabled={props.disabled}
            onChange={event => props.onChange(event.target.value)}
        >
            {options.map(option => (
                <MenuItem
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                >
                    {option.label || ' '}
                </MenuItem>
            ))}
        </TextField>
    );
}

/** Properties of a check box. */
export interface BoolPropProps {
    label: string;
    value: boolean | undefined;
    onChange: (value: boolean) => void;
    disabled?: boolean;
}

/**
 * Check box with label.
 *
 * @param props label, value and handler
 * @returns the check box
 */
export function BoolProp(props: BoolPropProps): React.JSX.Element {
    return (
        <FormControlLabel
            control={
                <Checkbox
                    size="small"
                    checked={props.value === true}
                    disabled={props.disabled}
                    onChange={event => props.onChange(event.target.checked)}
                />
            }
            label={props.label}
        />
    );
}

/** Properties of a colour field. */
export interface ColorFieldProps {
    ctx: UiContext;
    label: string;
    value: string | undefined;
    palette: readonly string[];
    optional?: boolean;
    onChange: (value: string | undefined) => void;
}

/**
 * Colour choice from the palette of the tag only; a colour outside the palette is shown with a hint.
 *
 * @param props context, label, value, palette and handler
 * @returns the field
 */
export function ColorField(props: ColorFieldProps): React.JSX.Element {
    const { ctx } = props;
    const value = props.value ?? '';
    const choices = colorChoices(props.palette);
    const inPalette = value === '' || choices.some(name => name.toLowerCase() === value.toLowerCase());
    return (
        <TextField
            {...DENSE}
            select
            label={props.label}
            value={value}
            error={!inPalette}
            helperText={
                inPalette
                    ? value.toLowerCase() === 'accent'
                        ? ctx.t(ACCENT_HINT)
                        : undefined
                    : ctx.t('Not a colour of the tag palette: the AP dithers it (traffic light yellow)')
            }
            onChange={event => props.onChange(event.target.value === '' ? undefined : event.target.value)}
        >
            {props.optional || value === '' ? <MenuItem value="">{ctx.t('None')}</MenuItem> : null}
            {choices.map(name => (
                <MenuItem
                    key={name}
                    value={name}
                >
                    <ColorSwatch color={swatchColor(name, props.palette)} />
                    {colorLabel(ctx.t, name)}
                </MenuItem>
            ))}
            {inPalette ? null : (
                <MenuItem value={value}>
                    <ColorSwatch color={value} />
                    {value}
                </MenuItem>
            )}
        </TextField>
    );
}

function ColorSwatch(props: { color: string }): React.JSX.Element {
    const theme = useTheme();
    return (
        <Box
            component="span"
            sx={{
                display: 'inline-block',
                width: 14,
                height: 14,
                mr: 1,
                verticalAlign: 'middle',
                backgroundColor: props.color,
                border: `1px solid ${theme.palette.divider}`,
            }}
        />
    );
}

const PIXEL_FONT_LABELS: Record<string, string> = {
    'BarlowPixel-SemiBold': 'Barlow SemiBold pixel',
    'BarlowPixel-Regular': 'Barlow Regular pixel',
    'BarlowPixel-SemiBoldStrong': 'Barlow SemiBold pixel strong',
};

/**
 * Display name of a font: pixel fonts get their translated name, other fonts keep the file name.
 *
 * @param ctx UI context
 * @param name font name
 * @returns the name to show
 */
export function fontLabel(ctx: UiContext, name: string): string {
    const label = PIXEL_FONT_LABELS[name];
    return label ? ctx.t(label) : name;
}

export type { FontChoices };

/** Properties of the font choice. */
export interface FontFieldProps {
    ctx: UiContext;
    value: string;
    fonts: FontChoices;
    onChange: (value: string) => void;
}

/**
 * Font choice: fonts on all APs, below them shipped fonts that still need an upload (traffic light red, image way).
 *
 * @param props context, value, fonts and handler
 * @returns the field
 */
export function FontField(props: FontFieldProps): React.JSX.Element {
    const { ctx, value } = props;
    const neutral = props.fonts.neutral === true;
    const fonts: FontChoices = {
        onAll: props.fonts.onAll.filter(name => !SYMBOL_FONTS.includes(name)),
        uploadNeeded: props.fonts.uploadNeeded.filter(name => !SYMBOL_FONTS.includes(name)),
    };
    const pixel = Object.keys(PIXEL_FONTS);
    const known = fonts.onAll.includes(value) || fonts.uploadNeeded.includes(value) || pixel.includes(value);
    const missing = fonts.uploadNeeded.includes(value) && !fonts.onAll.includes(value);
    const needsUpload = missing && !neutral;
    return (
        <TextField
            {...DENSE}
            select
            label={ctx.t('Font')}
            value={value}
            error={needsUpload}
            helperText={
                needsUpload
                    ? ctx.t(
                          'Upload needed: the element is red and the layout is sent as image. Upload the font in the AP settings (Fonts and space).',
                      )
                    : missing
                      ? ctx.t(
                            'Without a target tag this cannot be checked; the traffic light shows it once a target is chosen.',
                        )
                      : pixel.includes(value)
                        ? ctx.t(
                              'Pixel font: whole pixels. Sent as JSON when its files are on all APs, otherwise the layout is sent as image.',
                          )
                        : undefined
            }
            onChange={event => props.onChange(event.target.value)}
        >
            <ListSubheader>{neutral ? ctx.t('On all APs') : ctx.t('On the APs of the target')}</ListSubheader>
            {fonts.onAll.map(name => (
                <MenuItem
                    key={`all-${name}`}
                    value={name}
                >
                    {name}
                </MenuItem>
            ))}
            <ListSubheader>{ctx.t('Pixel fonts')}</ListSubheader>
            {pixel.map(name => (
                <MenuItem
                    key={`px-${name}`}
                    value={name}
                >
                    {fontLabel(ctx, name)}
                </MenuItem>
            ))}
            {fonts.uploadNeeded.length ? <ListSubheader>{ctx.t('Upload needed')}</ListSubheader> : null}
            {fonts.uploadNeeded
                .filter(name => !fonts.onAll.includes(name))
                .map(name => (
                    <MenuItem
                        key={`up-${name}`}
                        value={name}
                    >
                        {name}
                    </MenuItem>
                ))}
            {known ? null : <ListSubheader>{ctx.t('Other')}</ListSubheader>}
            {known ? null : <MenuItem value={value}>{value}</MenuItem>}
        </TextField>
    );
}

/** Properties of the text size field. */
export interface TextSizeFieldProps {
    ctx: UiContext;
    font: string;
    value: number | undefined;
    onChange: (value: number | undefined) => void;
}

/**
 * Text size: a number for TrueType and VLW fonts, a choice of the sizes for a pixel font. A size the pixel font lacks
 * (from an import or the library) stays selectable and tells which size draws it.
 *
 * @param props context, font, value and handler
 * @returns the field
 */
export function TextSizeField(props: TextSizeFieldProps): React.JSX.Element {
    const { ctx, value } = props;
    const sizes = PIXEL_FONTS[props.font];
    if (!sizes) {
        return (
            <NumField
                label={ctx.t('Size')}
                value={value}
                min={1}
                onChange={props.onChange}
            />
        );
    }
    const drawn = sizes.filter(size => value !== undefined && size <= value).pop();
    const missing = value !== undefined && !sizes.includes(value);
    return (
        <TextField
            {...DENSE}
            select
            label={ctx.t('Size')}
            value={value ?? ''}
            data-testid="editor-pixel-size"
            helperText={
                !missing
                    ? undefined
                    : drawn === undefined
                      ? ctx.t('Below %s px the TrueType font draws the text', String(sizes[0]))
                      : ctx.t('No %s px: drawn in %s px', String(value), String(drawn))
            }
            onChange={event => props.onChange(Number(event.target.value))}
        >
            {missing ? <MenuItem value={value}>{value}</MenuItem> : null}
            {sizes.map(size => (
                <MenuItem
                    key={size}
                    value={size}
                >
                    {size}
                </MenuItem>
            ))}
        </TextField>
    );
}

/** Properties of a state field. */
export interface StateFieldProps {
    ctx: UiContext;
    label?: string;
    value: string;
    onChange: (value: string) => void;
    /** Offers binding the state id to a layout parameter of type `state`. */
    binding?: ParamBinding;
}

/**
 * State id input with the object browser of ioBroker (`DialogSelectID`).
 *
 * @param props context, value and handler
 * @returns the field and, when open, the object browser
 */
export function StateField(props: StateFieldProps): React.JSX.Element {
    const { ctx } = props;
    const [open, setOpen] = useState(false);
    const bound = boundParamKey(props.value);
    return (
        <Box
            data-testid="editor-state-field"
            sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}
        >
            <TextField
                {...DENSE}
                label={props.label ?? ctx.t('Data point')}
                value={props.value}
                error={props.value === ''}
                helperText={bound ? ctx.t('Bound to parameter %s', bound) : undefined}
                onChange={event => props.onChange(event.target.value.trim())}
            />
            {props.binding ? (
                <ParamBindButton
                    ctx={ctx}
                    value={props.value}
                    binding={props.binding}
                    onChange={props.onChange}
                />
            ) : null}
            <Tooltip title={ctx.t('Select data point')}>
                <IconButton
                    size="small"
                    data-testid="editor-state-field-select"
                    onClick={() => setOpen(true)}
                    sx={{ mt: 0.5 }}
                >
                    <ListIcon />
                </IconButton>
            </Tooltip>
            {open ? (
                <StateDialog
                    ctx={ctx}
                    dialogName="openepaperlink.editor"
                    selected={bound ? '' : props.value}
                    onClose={() => setOpen(false)}
                    onPick={props.onChange}
                />
            ) : null}
        </Box>
    );
}

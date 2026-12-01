import type React from 'react';
import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    TextField,
    Tooltip,
    Typography,
    useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import type { LayoutFile, TagView } from '../../../src/lib/ui/ui-types';
import ConfirmDialog from '../ConfirmDialog';
import type { UiContext } from '../types';
import { DEFAULT_LABEL_SIZE, type Size } from './logic/editor-state';
import { isValidLayoutId, suggestCopyId } from './logic/layout-io';
import { NumField, SelectProp } from './PropertyFields';

/** Answer of a delete attempt. */
export interface DeleteResult {
    ok: boolean;
    error?: string;
    /** Tags the layout is assigned to (delete needs a second confirmation). */
    users?: string[];
}

/** Properties of the layout list. */
export interface LayoutListProps {
    ctx: UiContext;
    layouts: readonly LayoutFile[];
    tags: readonly TagView[];
    openId: string | null;
    unsaved: readonly string[];
    busy: boolean;
    onOpen: (id: string) => void;
    onCreate: (id: string, name: string, size: Size | 'tag') => Promise<string | null>;
    onCopy: (id: string, newId: string, name: string) => Promise<string | null>;
    onDelete: (id: string, confirmed: boolean) => Promise<DeleteResult>;
    onDialog: (open: boolean) => void;
}

function tagName(tag: TagView): string {
    return tag.alias || tag.mac;
}

/**
 * Layout list with new, copy and delete (with a confirmation, and a second one when tags use the layout).
 *
 * @param props layouts, tags and handlers
 * @returns the list
 */
export default function LayoutList(props: LayoutListProps): React.JSX.Element {
    const { ctx } = props;
    const theme = useTheme();
    const [create, setCreate] = useState<{
        id: string;
        name: string;
        mode: string;
        w: number;
        h: number;
        error: string;
    } | null>(null);
    const [copy, setCopy] = useState<{ source: string; id: string; name: string; error: string } | null>(null);
    const [remove, setRemove] = useState<{ id: string; users?: string[]; error?: string } | null>(null);

    const ids = props.layouts.map(layout => layout.id);
    const setDialog = (open: boolean): void => props.onDialog(open);

    const openCreate = (): void => {
        setDialog(true);
        setCreate({ id: '', name: '', mode: 'fixed', w: DEFAULT_LABEL_SIZE.w, h: DEFAULT_LABEL_SIZE.h, error: '' });
    };

    const submitCreate = async (): Promise<void> => {
        if (!create) {
            return;
        }
        if (!isValidLayoutId(create.id)) {
            setCreate({ ...create, error: ctx.t('ID: 1 to 40 characters a-z, 0-9, _ or -') });
            return;
        }
        if (ids.includes(create.id)) {
            setCreate({ ...create, error: ctx.t('A layout with this ID exists already') });
            return;
        }
        let size: Size | 'tag' = { w: create.w, h: create.h };
        if (create.mode === 'tag') {
            size = 'tag';
        } else if (create.mode.startsWith('mac:')) {
            const tag = props.tags.find(entry => `mac:${entry.mac}` === create.mode);
            size = tag ? { w: tag.width, h: tag.height } : size;
        }
        if (size !== 'tag' && !(size.w > 0 && size.h > 0)) {
            setCreate({ ...create, error: ctx.t('Width and height must be greater than 0') });
            return;
        }
        const error = await props.onCreate(create.id, create.name || create.id, size);
        if (error) {
            setCreate({ ...create, error });
            return;
        }
        setCreate(null);
        setDialog(false);
    };

    const openCopy = (source: LayoutFile): void => {
        setDialog(true);
        setCopy({
            source: source.id,
            id: suggestCopyId(source.id, ids),
            name: `${source.name} (${ctx.t('copy')})`,
            error: '',
        });
    };

    const submitCopy = async (): Promise<void> => {
        if (!copy) {
            return;
        }
        if (!isValidLayoutId(copy.id)) {
            setCopy({ ...copy, error: ctx.t('ID: 1 to 40 characters a-z, 0-9, _ or -') });
            return;
        }
        if (ids.includes(copy.id)) {
            setCopy({ ...copy, error: ctx.t('A layout with this ID exists already') });
            return;
        }
        const error = await props.onCopy(copy.source, copy.id, copy.name || copy.id);
        if (error) {
            setCopy({ ...copy, error });
            return;
        }
        setCopy(null);
        setDialog(false);
    };

    const confirmRemove = async (): Promise<void> => {
        if (!remove) {
            return;
        }
        const second = remove.users !== undefined;
        const result = await props.onDelete(remove.id, second);
        if (!result.ok && result.users?.length && !second) {
            setRemove({ id: remove.id, users: result.users });
            return;
        }
        if (!result.ok) {
            setRemove({ ...remove, error: result.error ?? ctx.t('Unknown error') });
            return;
        }
        setRemove(null);
        setDialog(false);
    };

    const userNames = (remove?.users ?? []).map(mac => {
        const tag = props.tags.find(entry => entry.mac === mac.toUpperCase());
        return tag ? `${tagName(tag)} (${tag.mac})` : mac;
    });

    return (
        <Box data-testid="editor-layout-list">
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                <Typography variant="subtitle2">{ctx.t('Layouts')}</Typography>
                <Button
                    size="small"
                    variant="contained"
                    startIcon={<AddIcon />}
                    data-testid="editor-new"
                    disabled={props.busy}
                    onClick={openCreate}
                >
                    {ctx.t('New')}
                </Button>
            </Box>
            {props.layouts.length === 0 ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t('No layouts saved yet')}
                </Typography>
            ) : null}
            {props.layouts.map(layout => {
                const selected = layout.id === props.openId;
                const unsaved = props.unsaved.includes(layout.id);
                return (
                    <Box
                        key={layout.id}
                        data-testid={`editor-layout-${layout.id}`}
                        onClick={() => props.onOpen(layout.id)}
                        sx={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 0.5,
                            px: 0.5,
                            py: 0.25,
                            borderRadius: 1,
                            cursor: 'pointer',
                            backgroundColor: selected ? theme.palette.action.selected : undefined,
                            '&:hover': { backgroundColor: theme.palette.action.hover },
                        }}
                    >
                        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                            <Typography
                                variant="body2"
                                noWrap
                                sx={{ fontWeight: selected ? 600 : undefined }}
                            >
                                {layout.name}
                                {unsaved ? ' *' : ''}
                            </Typography>
                            <Typography
                                variant="caption"
                                color="text.secondary"
                                noWrap
                                component="div"
                            >
                                {layout.id} |{' '}
                                {layout.width && layout.height
                                    ? `${layout.width} x ${layout.height}`
                                    : ctx.t('Size of the tag')}
                            </Typography>
                        </Box>
                        <Tooltip title={ctx.t('Copy')}>
                            <IconButton
                                size="small"
                                onClick={event => {
                                    event.stopPropagation();
                                    openCopy(layout);
                                }}
                            >
                                <ContentCopyIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                        <Tooltip title={ctx.t('Delete')}>
                            <IconButton
                                size="small"
                                onClick={event => {
                                    event.stopPropagation();
                                    setDialog(true);
                                    setRemove({ id: layout.id });
                                }}
                            >
                                <DeleteIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                    </Box>
                );
            })}

            <Dialog
                open={create !== null}
                onClose={() => {
                    setCreate(null);
                    setDialog(false);
                }}
                maxWidth="xs"
                fullWidth
            >
                <DialogTitle>{ctx.t('New layout')}</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: '8px !important' }}>
                    <TextField
                        size="small"
                        label={ctx.t('ID')}
                        value={create?.id ?? ''}
                        autoFocus
                        helperText={ctx.t('a-z, 0-9, _ and -, at most 40 characters')}
                        slotProps={{ htmlInput: { 'data-testid': 'editor-new-id' } }}
                        onChange={event =>
                            create && setCreate({ ...create, id: event.target.value.toLowerCase(), error: '' })
                        }
                    />
                    <TextField
                        size="small"
                        label={ctx.t('Name')}
                        value={create?.name ?? ''}
                        slotProps={{ htmlInput: { 'data-testid': 'editor-new-name' } }}
                        onChange={event => create && setCreate({ ...create, name: event.target.value })}
                    />
                    <SelectProp
                        label={ctx.t('Size')}
                        value={create?.mode ?? 'fixed'}
                        options={[
                            { value: 'fixed', label: ctx.t('Fixed size') },
                            { value: 'tag', label: ctx.t('Size of the tag it is shown on') },
                            ...props.tags.map(tag => ({
                                value: `mac:${tag.mac}`,
                                label: `${tagName(tag)} (${tag.width} x ${tag.height})`,
                            })),
                        ]}
                        onChange={mode => create && setCreate({ ...create, mode })}
                    />
                    {create?.mode === 'fixed' ? (
                        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                            <NumField
                                label={ctx.t('Width')}
                                value={create.w}
                                min={1}
                                onChange={w => setCreate({ ...create, w: w ?? 0 })}
                            />
                            <NumField
                                label={ctx.t('Height')}
                                value={create.h}
                                min={1}
                                onChange={h => setCreate({ ...create, h: h ?? 0 })}
                            />
                        </Box>
                    ) : null}
                    {create?.error ? <Alert severity="error">{create.error}</Alert> : null}
                </DialogContent>
                <DialogActions>
                    <Button
                        onClick={() => {
                            setCreate(null);
                            setDialog(false);
                        }}
                    >
                        {ctx.t('Cancel')}
                    </Button>
                    <Button
                        variant="contained"
                        disabled={props.busy}
                        data-testid="editor-new-create"
                        onClick={() => void submitCreate()}
                    >
                        {ctx.t('Create')}
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog
                open={copy !== null}
                onClose={() => {
                    setCopy(null);
                    setDialog(false);
                }}
                maxWidth="xs"
                fullWidth
            >
                <DialogTitle>{ctx.t('Copy layout')}</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: '8px !important' }}>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                    >
                        {ctx.t('The stored version of "%s" is copied.', copy?.source ?? '')}
                    </Typography>
                    <TextField
                        size="small"
                        label={ctx.t('ID')}
                        value={copy?.id ?? ''}
                        onChange={event =>
                            copy && setCopy({ ...copy, id: event.target.value.toLowerCase(), error: '' })
                        }
                    />
                    <TextField
                        size="small"
                        label={ctx.t('Name')}
                        value={copy?.name ?? ''}
                        onChange={event => copy && setCopy({ ...copy, name: event.target.value })}
                    />
                    {copy?.error ? <Alert severity="error">{copy.error}</Alert> : null}
                </DialogContent>
                <DialogActions>
                    <Button
                        onClick={() => {
                            setCopy(null);
                            setDialog(false);
                        }}
                    >
                        {ctx.t('Cancel')}
                    </Button>
                    <Button
                        variant="contained"
                        disabled={props.busy}
                        onClick={() => void submitCopy()}
                    >
                        {ctx.t('Copy')}
                    </Button>
                </DialogActions>
            </Dialog>

            <ConfirmDialog
                ctx={ctx}
                open={remove !== null}
                danger
                title={
                    remove?.users
                        ? ctx.t('Layout is in use. Delete anyway?')
                        : ctx.t('Delete layout "%s"?', remove?.id ?? '')
                }
                confirmLabel={ctx.t('Delete')}
                onCancel={() => {
                    setRemove(null);
                    setDialog(false);
                }}
                onConfirm={() => void confirmRemove()}
            >
                {remove?.users ? (
                    <>
                        <Typography gutterBottom>{ctx.t('These tags show the layout:')}</Typography>
                        <Box
                            component="ul"
                            sx={{ mt: 0 }}
                        >
                            {userNames.map(name => (
                                <li key={name}>{name}</li>
                            ))}
                        </Box>
                        <Alert severity="warning">
                            {ctx.t('The tags keep their current picture but cannot be rendered again.')}
                        </Alert>
                    </>
                ) : (
                    <Typography>{ctx.t('The layout file is deleted. This cannot be undone.')}</Typography>
                )}
                {remove?.error ? (
                    <Alert
                        severity="error"
                        sx={{ mt: 1 }}
                    >
                        {remove.error}
                    </Alert>
                ) : null}
            </ConfirmDialog>
        </Box>
    );
}

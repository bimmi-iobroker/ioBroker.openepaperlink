import type React from 'react';
import { useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    List,
    ListItemButton,
    ListItemText,
    ListSubheader,
    MenuItem,
    TextField,
    Typography,
} from '@mui/material';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import FileUploadIcon from '@mui/icons-material/FileUpload';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooks';
import type { FeedbackMessage } from '../Feedback';
import type { UiContext } from '../types';
import { call } from './editor-helpers';
import VisImport from './VisImport';
import { isValidLayoutId } from './logic/layout-io';
import {
    bindingList,
    canTurn,
    exportFilename,
    exportFileText,
    LIBRARY_SIZE_TEXTS,
    libraryKindId,
    libraryLabel,
    libraryNote,
    librarySizeGroups,
    readImportFile,
    sizeKey,
    sortLibrary,
    templateSize,
    type LibraryEntry,
    type LibrarySizeEntry,
} from './logic/library';

/** Properties of the library, export and import buttons. */
export interface LayoutExchangeProps {
    ctx: UiContext;
    /** Layout open in the editor (export target). */
    openId: string | null;
    /** The open layout has unsaved changes (the export takes the stored version). */
    dirty: boolean;
    busy: boolean;
    /** Size of the tag selected in the editor; the library opens in this size. */
    tagSize?: { w: number; h: number };
    /** Sizes of the user's tags, offered first in the size field. */
    ownSizes: readonly { w: number; h: number }[];
    /** Ids of the stored layouts. */
    ids: readonly string[];
    onMessage: (message: FeedbackMessage) => void;
    /** Called with the id of a new layout (copied or imported). */
    onAdded: (id: string) => Promise<void>;
    onDialog: (open: boolean) => void;
}

function download(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Buttons of the layout area: copy a template from the library ("From library"), export the open layout as JSON
 * file (with the list of the bindings taken out) and import a layout file (new id when the id is taken).
 *
 * @param props context, open layout and handlers
 * @returns the buttons and their dialogs
 */
export default function LayoutExchange(props: LayoutExchangeProps): React.JSX.Element {
    const { ctx } = props;
    const fileRef = useRef<HTMLInputElement | null>(null);
    const [library, setLibrary] = useState<{
        items: LibraryEntry[];
        sizes: LibrarySizeEntry[];
        size: string;
        turned: boolean;
        tested: boolean;
        offered: boolean;
        loading: boolean;
        error: string;
        chosen: string;
        id: string;
        name: string;
    } | null>(null);
    const [exported, setExported] = useState<{ filename: string; bindings: { key: string; value: string }[] } | null>(
        null,
    );
    const [working, setWorking] = useState(false);

    const closeLibrary = (): void => {
        setLibrary(null);
        props.onDialog(false);
    };

    const loadLibrary = async (key: string, turned: boolean): Promise<void> => {
        const size = templateSize(key, turned);
        const answer = await call<{
            items?: LibraryEntry[];
            sizes?: LibrarySizeEntry[];
            tested?: boolean;
            offered?: boolean;
        }>(ctx, 'getLibrary', size ? { size } : {});
        setLibrary(prev =>
            prev && prev.size === key && prev.turned === turned
                ? {
                      ...prev,
                      loading: false,
                      sizes: answer.ok ? (answer.sizes ?? prev.sizes) : prev.sizes,
                      items:
                          answer.ok && size && answer.offered !== false
                              ? sortLibrary(answer.items ?? [], size, text => ctx.t(text))
                              : [],
                      tested: answer.tested !== false,
                      offered: answer.offered !== false,
                      error: answer.ok ? '' : (answer.error ?? ctx.t('Unknown error')),
                  }
                : prev,
        );
    };

    const openLibrary = async (): Promise<void> => {
        props.onDialog(true);
        const key = props.tagSize && props.tagSize.w > 0 && props.tagSize.h > 0 ? sizeKey(props.tagSize) : '';
        setLibrary({
            items: [],
            sizes: [],
            size: key,
            turned: false,
            tested: true,
            offered: true,
            loading: true,
            error: '',
            chosen: '',
            id: '',
            name: '',
        });
        await loadLibrary(key, false);
    };

    const chooseSize = async (key: string, wanted: boolean): Promise<void> => {
        const turned = wanted && canTurn(key);
        setLibrary(prev =>
            prev ? { ...prev, size: key, turned, items: [], chosen: '', loading: true, error: '' } : prev,
        );
        await loadLibrary(key, turned);
    };

    const sizeHint = (key: string, tested: boolean, offered: boolean): string => {
        if (!key) {
            return ctx.t(LIBRARY_SIZE_TEXTS.choose);
        }
        if (!offered) {
            return ctx.t(LIBRARY_SIZE_TEXTS.notOffered);
        }
        if (!tested) {
            return ctx.t(LIBRARY_SIZE_TEXTS.untested);
        }
        return props.tagSize && key === sizeKey(props.tagSize) ? ctx.t(LIBRARY_SIZE_TEXTS.selectedTag) : '';
    };

    const sizeChoices = (sizes: readonly LibrarySizeEntry[]): React.ReactNode[] => {
        const groups = librarySizeGroups(props.ownSizes, sizes);
        const label = (size: { w: number; h: number; types?: number }): string =>
            `${size.w} x ${size.h}${size.types ? ` (${ctx.t(LIBRARY_SIZE_TEXTS.types, String(size.types))})` : ''}`;
        const items: React.ReactNode[] = [];
        if (groups.own.length > 0) {
            items.push(<ListSubheader key="own">{ctx.t(LIBRARY_SIZE_TEXTS.own)}</ListSubheader>);
            for (const size of groups.own) {
                items.push(
                    <MenuItem
                        key={`own-${sizeKey(size)}`}
                        value={sizeKey(size)}
                    >
                        {label(size)}
                    </MenuItem>,
                );
            }
        }
        items.push(<ListSubheader key="all">{ctx.t(LIBRARY_SIZE_TEXTS.all)}</ListSubheader>);
        for (const size of groups.all) {
            items.push(
                <MenuItem
                    key={`all-${sizeKey(size)}`}
                    value={sizeKey(size)}
                >
                    {label(size)}
                </MenuItem>,
            );
        }
        return items;
    };

    const choose = (item: LibraryEntry): void => {
        setLibrary(prev =>
            prev ? { ...prev, chosen: item.id, id: '', name: ctx.t(libraryLabel(item)), error: '' } : prev,
        );
    };

    const copy = async (): Promise<void> => {
        if (!library?.chosen) {
            return;
        }
        if (library.id !== '' && !isValidLayoutId(library.id)) {
            setLibrary({ ...library, error: ctx.t('ID: 1 to 40 characters a-z, 0-9, _ or -') });
            return;
        }
        if (library.id !== '' && props.ids.includes(library.id)) {
            setLibrary({ ...library, error: ctx.t('A layout with this ID exists already') });
            return;
        }
        setWorking(true);
        const message: Record<string, unknown> = { libraryId: libraryKindId({ id: library.chosen }) };
        const size = templateSize(library.size, library.turned);
        if (size) {
            message.size = size;
        }
        if (library.id) {
            message.id = library.id;
        }
        if (library.name) {
            message.name = library.name;
        }
        const answer = await call<{ id?: string; font?: string }>(ctx, 'copyFromLibrary', message);
        setWorking(false);
        if (!answer.ok || !answer.id) {
            setLibrary({
                ...library,
                error:
                    answer.code === 'exists'
                        ? ctx.t('A layout with this ID exists already')
                        : (answer.error ?? ctx.t('Unknown error')),
            });
            return;
        }
        closeLibrary();
        props.onMessage({
            severity: 'success',
            text: ctx.t('Template copied as "%s". Texts use the font %s.', answer.id, answer.font ?? '?'),
        });
        await props.onAdded(answer.id);
    };

    const exportOpen = async (): Promise<void> => {
        if (!props.openId) {
            return;
        }
        setWorking(true);
        const answer = await call<{ file?: unknown; filename?: string; bindings?: Record<string, string> }>(
            ctx,
            'exportLayout',
            { id: props.openId },
        );
        setWorking(false);
        if (!answer.ok || answer.file === undefined) {
            props.onMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            return;
        }
        const filename = exportFilename(answer.filename, props.openId);
        download(filename, exportFileText(answer.file));
        props.onDialog(true);
        setExported({ filename, bindings: bindingList(answer.bindings) });
    };

    const importFile = async (file: File): Promise<void> => {
        const checked = readImportFile(await file.text());
        if (!checked.ok) {
            props.onMessage({ severity: 'error', text: ctx.t(checked.error) });
            return;
        }
        setWorking(true);
        const answer = await call<{ id?: string; renamed?: boolean; problems?: string[] }>(ctx, 'importLayout', {
            file: checked.file,
        });
        setWorking(false);
        if (!answer.ok || !answer.id) {
            const details = answer.problems?.length ? answer.problems.join('; ') : (answer.error ?? '');
            props.onMessage({ severity: 'error', text: ctx.t('Import failed: %s', details) });
            return;
        }
        props.onMessage(
            answer.renamed
                ? {
                      severity: 'warning',
                      text: ctx.t('The ID was taken. The layout was imported as "%s".', answer.id),
                  }
                : { severity: 'success', text: ctx.t('Layout imported as "%s"', answer.id) },
        );
        await props.onAdded(answer.id);
    };

    const disabled = props.busy || working;
    return (
        <Box
            data-testid="editor-exchange"
            sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mt: 1 }}
        >
            <Button
                size="small"
                variant="outlined"
                startIcon={<LibraryBooksIcon />}
                data-testid="editor-library"
                disabled={disabled}
                onClick={() => void openLibrary()}
                sx={{ justifyContent: 'flex-start', textTransform: 'none' }}
            >
                {ctx.t('From library')}
            </Button>
            <VisImport
                ctx={ctx}
                disabled={disabled}
                onMessage={props.onMessage}
                onAdded={props.onAdded}
                onDialog={props.onDialog}
            />
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.5 }}>
                <Button
                    size="small"
                    variant="outlined"
                    startIcon={<FileDownloadIcon />}
                    data-testid="editor-export"
                    disabled={disabled || !props.openId}
                    title={props.dirty ? ctx.t('Exports the stored version; save first to include the changes.') : ''}
                    onClick={() => void exportOpen()}
                    sx={{ textTransform: 'none' }}
                >
                    {ctx.t('Export')}
                </Button>
                <Button
                    size="small"
                    variant="outlined"
                    startIcon={<FileUploadIcon />}
                    data-testid="editor-import"
                    disabled={disabled}
                    onClick={() => fileRef.current?.click()}
                    sx={{ textTransform: 'none' }}
                >
                    {ctx.t('Import')}
                </Button>
            </Box>
            <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                hidden
                data-testid="editor-import-file"
                onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) {
                        void importFile(file);
                    }
                }}
            />

            <Dialog
                open={library !== null}
                onClose={closeLibrary}
                maxWidth="sm"
                fullWidth
            >
                <DialogTitle>{ctx.t('Template from the library')}</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {library ? (
                        <TextField
                            select
                            size="small"
                            sx={{ mt: 1 }}
                            label={ctx.t(LIBRARY_SIZE_TEXTS.label)}
                            value={library.size}
                            helperText={sizeHint(library.size, library.tested, library.offered)}
                            slotProps={{
                                htmlInput: { 'data-testid': 'editor-library-size' },
                                select: { MenuProps: { slotProps: { paper: { sx: { maxHeight: 360 } } } } },
                            }}
                            onChange={event => void chooseSize(event.target.value, library.turned)}
                        >
                            {sizeChoices(library.sizes)}
                        </TextField>
                    ) : null}
                    {library && canTurn(library.size) ? (
                        <TextField
                            select
                            size="small"
                            label={ctx.t(LIBRARY_SIZE_TEXTS.mounting)}
                            value={library.turned ? 'turned' : 'upright'}
                            slotProps={{ htmlInput: { 'data-testid': 'editor-library-mounting' } }}
                            onChange={event => void chooseSize(library.size, event.target.value === 'turned')}
                        >
                            <MenuItem value="upright">{ctx.t(LIBRARY_SIZE_TEXTS.upright)}</MenuItem>
                            <MenuItem value="turned">{ctx.t(LIBRARY_SIZE_TEXTS.turned)}</MenuItem>
                        </TextField>
                    ) : null}
                    {library?.loading ? <Typography>{ctx.t('Loading...')}</Typography> : null}
                    <List
                        dense
                        data-testid="editor-library-list"
                        sx={{ maxHeight: 320, overflow: 'auto' }}
                    >
                        {(library?.items ?? []).map(item => {
                            const available = item.available !== false;
                            const parameters = item.params?.length
                                ? `${ctx.t('Parameters')}: ${item.params.map(p => p.key).join(', ')}`
                                : '';
                            const note = libraryNote(item) ? ctx.t(libraryNote(item)) : '';
                            const secondary = available
                                ? [parameters, note].filter(Boolean).join(' | ')
                                : ctx.t(LIBRARY_SIZE_TEXTS.notAvailable);
                            return (
                                <ListItemButton
                                    key={item.id}
                                    selected={item.id === library?.chosen}
                                    disabled={!available}
                                    data-testid={`editor-library-${libraryKindId(item)}`}
                                    onClick={() => choose(item)}
                                >
                                    <ListItemText
                                        primary={ctx.t(libraryLabel(item))}
                                        secondary={secondary}
                                    />
                                </ListItemButton>
                            );
                        })}
                    </List>
                    {library?.chosen ? (
                        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                            <TextField
                                size="small"
                                label={ctx.t('ID (empty = automatic)')}
                                value={library.id}
                                slotProps={{ htmlInput: { 'data-testid': 'editor-library-id' } }}
                                onChange={event =>
                                    setLibrary({ ...library, id: event.target.value.toLowerCase(), error: '' })
                                }
                            />
                            <TextField
                                size="small"
                                label={ctx.t('Name')}
                                value={library.name}
                                onChange={event => setLibrary({ ...library, name: event.target.value })}
                            />
                        </Box>
                    ) : null}
                    {library?.error ? <Alert severity="error">{library.error}</Alert> : null}
                </DialogContent>
                <DialogActions>
                    <Button onClick={closeLibrary}>{ctx.t('Cancel')}</Button>
                    <Button
                        variant="contained"
                        data-testid="editor-library-copy"
                        disabled={!library?.chosen || working}
                        onClick={() => void copy()}
                    >
                        {ctx.t('Copy to my layouts')}
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog
                open={exported !== null}
                onClose={() => {
                    setExported(null);
                    props.onDialog(false);
                }}
                maxWidth="sm"
                fullWidth
            >
                <DialogTitle>{ctx.t('Layout exported')}</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <Typography>{ctx.t('The file "%s" was downloaded.', exported?.filename ?? '')}</Typography>
                    {exported?.bindings.length ? (
                        <>
                            <Alert severity="info">
                                {ctx.t(
                                    'State IDs and image paths are not in the file. They became parameters without default; whoever imports the file assigns them per tag. Values in this layout:',
                                )}
                            </Alert>
                            <Box
                                component="table"
                                data-testid="editor-export-bindings"
                                sx={{ fontSize: 13, '& td': { pr: 2, verticalAlign: 'top', wordBreak: 'break-all' } }}
                            >
                                <tbody>
                                    {exported.bindings.map(binding => (
                                        <tr key={binding.key}>
                                            <td>{binding.key}</td>
                                            <td>{binding.value}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Box>
                        </>
                    ) : (
                        <Typography color="text.secondary">
                            {ctx.t('The layout has no fixed state bindings.')}
                        </Typography>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button
                        variant="contained"
                        data-testid="editor-export-close"
                        onClick={() => {
                            setExported(null);
                            props.onDialog(false);
                        }}
                    >
                        {ctx.t('Close dialog')}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

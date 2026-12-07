import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    InputAdornment,
    TextField,
    Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import type { UiContext } from '../types';
import { call, instanceKey } from './editor-helpers';
import { fromBase64 } from './preview';

const MAX_SHOWN = 240;

const loadedFaces = new Map<string, Promise<string | undefined>>();

function fontFamilyFor(ctx: UiContext, font: string): Promise<string | undefined> {
    const key = `${instanceKey(ctx)}|${font}`;
    let pending = loadedFaces.get(key);
    if (!pending) {
        pending = (async () => {
            const answer = await call<{ data?: string }>(ctx, 'getFont', { name: font });
            if (!answer.ok || !answer.data || typeof FontFace === 'undefined') {
                return undefined;
            }
            const family = `oepl-symbols-${font.replace(/[^a-z0-9]/gi, '-')}`;
            try {
                const bytes = fromBase64(answer.data);
                const face = new FontFace(family, bytes.buffer as ArrayBuffer);
                await face.load();
                document.fonts.add(face);
                return family;
            } catch {
                return undefined;
            }
        })();
        loadedFaces.set(key, pending);
    }
    return pending;
}

/** Properties of the symbol picker. */
export interface SymbolPickerProps {
    ctx: UiContext;
    font: string;
    symbols: Record<string, number> | undefined;
    value: string;
    code: number;
    onChange: (name: string, code: number) => void;
}

/**
 * Symbol choice: search by name in the name list of the symbol font, preview with the font file of the adapter
 * (falls back to the name when the font cannot be shown).
 *
 * @param props context, font, names, current symbol and handler
 * @returns the button and the dialog
 */
export default function SymbolPicker(props: SymbolPickerProps): React.JSX.Element {
    const { ctx, font } = props;
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [family, setFamily] = useState<string | undefined>(undefined);

    useEffect(() => {
        let cancelled = false;
        void fontFamilyFor(ctx, font).then(result => {
            if (!cancelled) {
                setFamily(result);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [ctx, font]);

    const matches = useMemo(() => {
        const needle = search.trim().toLowerCase();
        return Object.entries(props.symbols ?? {})
            .filter(([name]) => needle === '' || name.toLowerCase().includes(needle))
            .sort(([a], [b]) => a.localeCompare(b));
    }, [props.symbols, search]);

    const glyph = (code: number, size: number): React.JSX.Element | null =>
        family ? (
            <Box
                component="span"
                sx={{ fontFamily: family, fontSize: size, lineHeight: 1, minWidth: size, textAlign: 'center' }}
            >
                {String.fromCodePoint(code)}
            </Box>
        ) : null;

    return (
        <Box>
            <Button
                variant="outlined"
                size="small"
                fullWidth
                onClick={() => setOpen(true)}
                sx={{ textTransform: 'none', justifyContent: 'flex-start', gap: 1 }}
            >
                {glyph(props.code, 22)}
                <span>
                    {props.value || ctx.t('Choose symbol')} (U+{props.code.toString(16).toUpperCase()})
                </span>
            </Button>
            <Dialog
                open={open}
                onClose={() => setOpen(false)}
                maxWidth="md"
                fullWidth
            >
                <DialogTitle>
                    {ctx.t('Choose symbol')}: {font}
                </DialogTitle>
                <DialogContent dividers>
                    <TextField
                        size="small"
                        fullWidth
                        autoFocus
                        value={search}
                        placeholder={ctx.t('Search by name')}
                        onChange={event => setSearch(event.target.value)}
                        slotProps={{
                            input: {
                                startAdornment: (
                                    <InputAdornment position="start">
                                        <SearchIcon fontSize="small" />
                                    </InputAdornment>
                                ),
                            },
                        }}
                        sx={{ mb: 1 }}
                    />
                    {props.symbols === undefined ? (
                        <Typography color="text.secondary">{ctx.t('Symbol list not available')}</Typography>
                    ) : null}
                    <Box
                        sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 0.5 }}
                    >
                        {matches.slice(0, MAX_SHOWN).map(([name, code]) => (
                            <Button
                                key={name}
                                size="small"
                                variant={name === props.value ? 'contained' : 'text'}
                                onClick={() => {
                                    props.onChange(name, code);
                                    setOpen(false);
                                }}
                                sx={{ textTransform: 'none', justifyContent: 'flex-start', gap: 1, minWidth: 0 }}
                            >
                                {glyph(code, 22)}
                                <Box
                                    component="span"
                                    sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                >
                                    {name}
                                </Box>
                            </Button>
                        ))}
                    </Box>
                    {matches.length > MAX_SHOWN ? (
                        <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ mt: 1 }}
                        >
                            {ctx.t('%s more, refine the search', matches.length - MAX_SHOWN)}
                        </Typography>
                    ) : null}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setOpen(false)}>{ctx.t('Close dialog')}</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    InputAdornment,
    TextField,
    Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { MDI_FULL_FONT, WEATHER_SYMBOL_FONT, type SymbolFamily } from '../../../packages/render/src/symbol-fonts';
import { GROUP_LABELS, searchSymbols, type SymbolEntry, type SymbolLibrary } from '../logic/symbol-search';
import type { UiContext } from '../types';
import { call, instanceKey } from './editor-helpers';
import { shownSymbol } from './logic/symbol-choice';
import { fromBase64 } from './preview';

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

/**
 * Loads fonts of the adapter for the page.
 *
 * @param ctx UI context
 * @param fonts font files
 * @returns CSS font family by font file, without the fonts that cannot be shown
 */
function useFontFamilies(ctx: UiContext, fonts: readonly string[]): Record<string, string | undefined> {
    const [families, setFamilies] = useState<Record<string, string | undefined>>({});
    const key = [...new Set(fonts)].sort().join('|');
    useEffect(() => {
        let cancelled = false;
        for (const font of key.split('|')) {
            void fontFamilyFor(ctx, font).then(family => {
                if (!cancelled) {
                    setFamilies(known => (known[font] === family ? known : { ...known, [font]: family }));
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [ctx, key]);
    return families;
}

const GRID_SX = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
    gap: 0.5,
    '& > button': {
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        minWidth: 0,
        minHeight: 36,
        px: 0.75,
        py: 0.25,
        border: '1px solid transparent',
        borderRadius: 1,
        background: 'none',
        color: 'text.primary',
        font: 'inherit',
        fontSize: 13,
        textAlign: 'left',
        cursor: 'pointer',
    },
    '& > button:hover, & > button:focus-visible': { backgroundColor: 'action.hover', borderColor: 'divider' },
    '& > button[aria-pressed="true"]': { backgroundColor: 'action.selected', borderColor: 'primary.main' },
    '& > button > span:last-of-type': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
} as const;

const GLYPH_STYLE: React.CSSProperties = { fontSize: 24, lineHeight: 1, width: 28, flexShrink: 0, textAlign: 'center' };

/** Properties of the symbol picker. */
export interface SymbolPickerProps {
    ctx: UiContext;
    library: SymbolLibrary | undefined;
    /** Font, name and code of the element. */
    font: string;
    value: string;
    code: number;
    /** Offer only the names of one font or the symbols of one family. */
    limit: { font?: string; family?: SymbolFamily };
    onChange: (choice: { family: SymbolFamily; name: string }) => void;
}

/**
 * Symbol choice over all symbol fonts of the adapter: groups, search by name and by German and English terms, preview
 * with the font files of the package (falls back to the name when a font cannot be shown).
 *
 * @param props context, symbols, current symbol, limits and handler
 * @returns the button and the dialog
 */
export default function SymbolPicker(props: SymbolPickerProps): React.JSX.Element {
    const { ctx, library, limit } = props;
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [group, setGroup] = useState('');
    const current = shownSymbol(props.font, props.value, props.code, library?.codes);
    const families = useFontFamilies(ctx, [current.font, ...(open ? [MDI_FULL_FONT, WEATHER_SYMBOL_FONT] : [])]);

    const offered = useMemo(() => {
        const names = limit.font ? library?.codes[limit.font] : undefined;
        const fontOfNames = limit.font === WEATHER_SYMBOL_FONT ? 'weather' : 'mdi';
        return (library?.entries ?? []).filter(entry =>
            limit.font
                ? entry.family === fontOfNames && names?.[entry.name] !== undefined
                : !limit.family || entry.family === limit.family,
        );
    }, [library, limit.font, limit.family]);
    const matches = useMemo(
        () => searchSymbols(group ? offered.filter(entry => entry.group === group) : offered, search),
        [offered, group, search],
    );
    const groups = (library?.groups ?? []).filter(id => offered.some(entry => entry.group === id));
    const sections: { id: string; entries: SymbolEntry[] }[] = search.trim()
        ? [{ id: '', entries: matches }]
        : groups
              .map(id => ({ id, entries: matches.filter(entry => entry.group === id) }))
              .filter(section => section.entries.length > 0);
    const isCurrent = (entry: SymbolEntry): boolean =>
        entry.name === props.value && (entry.font === current.font || entry.font === props.font);
    const label = (id: string): string => ctx.t(GROUP_LABELS[id] ?? id);
    const close = (): void => {
        setOpen(false);
        setSearch('');
        setGroup('');
    };

    return (
        <Box>
            <Button
                variant="outlined"
                size="small"
                fullWidth
                onClick={() => setOpen(true)}
                data-testid="symbol-open"
                sx={{ textTransform: 'none', justifyContent: 'flex-start', gap: 1 }}
            >
                {families[current.font] ? (
                    <span style={{ ...GLYPH_STYLE, fontFamily: families[current.font] }}>
                        {String.fromCodePoint(current.code)}
                    </span>
                ) : null}
                <span>{props.value || ctx.t('Choose symbol')}</span>
            </Button>
            <Dialog
                open={open}
                onClose={close}
                maxWidth="md"
                fullWidth
            >
                <DialogTitle>{ctx.t('Choose symbol')}</DialogTitle>
                <DialogContent
                    dividers
                    data-testid="symbol-dialog"
                >
                    <TextField
                        size="small"
                        fullWidth
                        autoFocus
                        value={search}
                        placeholder={ctx.t('Search in German or English, e.g. Katze or cat')}
                        onChange={event => {
                            setSearch(event.target.value);
                            setGroup('');
                        }}
                        slotProps={{
                            htmlInput: { 'data-testid': 'symbol-search' },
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
                    {library === undefined ? (
                        <Typography color="text.secondary">{ctx.t('Symbol list not available')}</Typography>
                    ) : null}
                    {limit.font || limit.family ? (
                        <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ mb: 1 }}
                        >
                            {limit.font
                                ? ctx.t('A name comes from a parameter: only symbols of %s.', limit.font)
                                : ctx.t('Symbol and variants share one font: only symbols of the same kind.')}
                        </Typography>
                    ) : null}
                    {groups.length > 1 ? (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 1 }}>
                            {['', ...groups].map(id => (
                                <Chip
                                    key={id || 'all'}
                                    size="small"
                                    label={id ? label(id) : ctx.t('All')}
                                    color={group === id ? 'primary' : 'default'}
                                    data-testid={`symbol-group-${id || 'all'}`}
                                    onClick={() => setGroup(id)}
                                />
                            ))}
                        </Box>
                    ) : null}
                    {sections.map(section => (
                        <Box
                            key={section.id || 'found'}
                            sx={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 320px', mb: 1 }}
                        >
                            {section.id ? (
                                <Typography
                                    variant="subtitle2"
                                    sx={{ mt: 0.5 }}
                                >
                                    {label(section.id)}
                                </Typography>
                            ) : null}
                            <Box sx={GRID_SX}>
                                {section.entries.map(entry => (
                                    <button
                                        key={`${entry.family}-${entry.name}`}
                                        type="button"
                                        title={entry.name}
                                        aria-pressed={isCurrent(entry)}
                                        data-testid={`symbol-${entry.family}-${entry.name}`}
                                        onClick={() => {
                                            props.onChange({ family: entry.family, name: entry.name });
                                            close();
                                        }}
                                    >
                                        {families[entry.font] ? (
                                            <span style={{ ...GLYPH_STYLE, fontFamily: families[entry.font] }}>
                                                {String.fromCodePoint(entry.code)}
                                            </span>
                                        ) : null}
                                        <span>{entry.name}</span>
                                    </button>
                                ))}
                            </Box>
                        </Box>
                    ))}
                    {library && matches.length === 0 ? (
                        <Typography color="text.secondary">{ctx.t('No symbol found')}</Typography>
                    ) : null}
                </DialogContent>
                <DialogActions>
                    <Button onClick={close}>{ctx.t('Close dialog')}</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

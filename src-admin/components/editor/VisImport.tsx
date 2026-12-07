import type React from 'react';
import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControlLabel,
    MenuItem,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import WebIcon from '@mui/icons-material/Web';
import type { FeedbackMessage } from '../Feedback';
import type { UiContext } from '../types';
import { call } from './editor-helpers';
import { importNoteText, importResultText } from './logic/messages';

interface VisProject {
    name: string;
    views: { name: string; w: number; h: number; widgets: number }[];
}

interface ImportAnswer {
    ok: boolean;
    error?: string;
    views?: { view: string; id: string; elements: number; notes: string[] }[];
    templates?: { id: string; views: string[]; params: string[] }[];
}

/** Properties of the VIS import button. */
export interface VisImportProps {
    ctx: UiContext;
    disabled: boolean;
    onMessage: (message: FeedbackMessage) => void;
    /** Called with the id of the first imported layout. */
    onAdded: (id: string) => Promise<void>;
    onDialog: (open: boolean) => void;
}

/**
 * Button and dialog "Import from VIS" (3.16): choose a VIS 1 project and views, check the result (notes, templates)
 * and import them as start layouts.
 *
 * @param props button and callbacks
 * @returns the button with its dialog
 */
export default function VisImport(props: VisImportProps): React.JSX.Element {
    const { ctx } = props;
    const [open, setOpen] = useState(false);
    const [projects, setProjects] = useState<VisProject[]>([]);
    const [project, setProject] = useState('');
    const [views, setViews] = useState<string[]>([]);
    const [templates, setTemplates] = useState(true);
    const [check, setCheck] = useState<ImportAnswer | null>(null);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState('');

    const close = (): void => {
        setOpen(false);
        setCheck(null);
        props.onDialog(false);
    };

    const start = async (): Promise<void> => {
        setWorking(true);
        const answer = await call<{ projects?: VisProject[] }>(ctx, 'getVisProjects', {});
        setWorking(false);
        if (!answer.ok) {
            props.onMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            return;
        }
        const list = answer.projects ?? [];
        setProjects(list);
        setProject(list[0]?.name ?? '');
        setViews(list[0]?.views.map(view => view.name) ?? []);
        setError('');
        setOpen(true);
        props.onDialog(true);
    };

    const choose = (name: string): void => {
        setProject(name);
        setViews(projects.find(entry => entry.name === name)?.views.map(view => view.name) ?? []);
        setCheck(null);
    };

    const run = async (dryRun: boolean): Promise<void> => {
        setWorking(true);
        const answer = await call<ImportAnswer>(ctx, 'importVis', { project, views, templates, dryRun });
        setWorking(false);
        if (!answer.ok) {
            setError(answer.error ?? ctx.t('Unknown error'));
            return;
        }
        setError('');
        if (dryRun) {
            setCheck(answer);
            return;
        }
        close();
        props.onMessage({
            severity: 'success',
            text: importResultText(ctx.t, {
                views: answer.views?.length ?? 0,
                templates: answer.templates?.length ?? 0,
                grouped: templates,
            }),
        });
        const first = answer.templates?.[0]?.id ?? answer.views?.[0]?.id;
        if (first) {
            await props.onAdded(first);
        }
    };

    const current = projects.find(entry => entry.name === project);
    return (
        <>
            <Button
                size="small"
                variant="outlined"
                startIcon={<WebIcon />}
                data-testid="editor-vis-import"
                disabled={props.disabled || working}
                onClick={() => void start()}
                sx={{ justifyContent: 'flex-start', textTransform: 'none' }}
            >
                {ctx.t('Import from VIS')}
            </Button>
            <Dialog
                open={open}
                onClose={close}
                fullWidth
                maxWidth="sm"
            >
                <DialogTitle>{ctx.t('Import from VIS')}</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: '8px !important' }}>
                    {projects.length === 0 ? (
                        <Typography color="text.secondary">{ctx.t('No VIS project found.')}</Typography>
                    ) : (
                        <TextField
                            select
                            fullWidth
                            label={ctx.t('VIS project')}
                            value={project}
                            onChange={event => choose(event.target.value)}
                        >
                            {projects.map(entry => (
                                <MenuItem
                                    key={entry.name}
                                    value={entry.name}
                                >
                                    {entry.name}
                                </MenuItem>
                            ))}
                        </TextField>
                    )}
                    <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                        {current?.views.map(view => (
                            <FormControlLabel
                                key={view.name}
                                control={
                                    <Checkbox
                                        checked={views.includes(view.name)}
                                        onChange={event => {
                                            setCheck(null);
                                            setViews(prev =>
                                                event.target.checked
                                                    ? [...prev, view.name]
                                                    : prev.filter(name => name !== view.name),
                                            );
                                        }}
                                    />
                                }
                                label={`${view.name} (${view.w} x ${view.h})`}
                            />
                        ))}
                    </Box>
                    <FormControlLabel
                        control={
                            <Switch
                                checked={templates}
                                onChange={event => {
                                    setCheck(null);
                                    setTemplates(event.target.checked);
                                }}
                            />
                        }
                        label={ctx.t('Combine views of the same structure into templates')}
                    />
                    {error ? <Alert severity="error">{error}</Alert> : null}
                    {check ? (
                        <Box data-testid="vis-import-check">
                            {check.views?.map(view => (
                                <Box
                                    key={view.view}
                                    sx={{ mb: 1 }}
                                >
                                    <Typography variant="subtitle2">
                                        {view.view}: {ctx.t('%s elements', view.elements)}
                                    </Typography>
                                    {view.notes.map(note => (
                                        <Typography
                                            key={note}
                                            variant="caption"
                                            component="div"
                                            color="text.secondary"
                                        >
                                            {importNoteText(ctx.t, note, ctx.lang)}
                                        </Typography>
                                    ))}
                                </Box>
                            ))}
                            {check.templates?.map(template => (
                                <Alert
                                    key={template.id}
                                    severity="info"
                                    sx={{ mb: 1 }}
                                >
                                    {ctx.t(
                                        'Template for %s with the parameters %s',
                                        template.views.join(', '),
                                        template.params.join(', '),
                                    )}
                                </Alert>
                            ))}
                        </Box>
                    ) : null}
                </DialogContent>
                <DialogActions>
                    <Button onClick={close}>{ctx.t('Cancel')}</Button>
                    <Button
                        disabled={working || !project || views.length === 0}
                        onClick={() => void run(true)}
                    >
                        {ctx.t('Check')}
                    </Button>
                    <Button
                        variant="contained"
                        disabled={working || !check}
                        data-testid="vis-import-run"
                        onClick={() => void run(false)}
                    >
                        {ctx.t('Import')}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}

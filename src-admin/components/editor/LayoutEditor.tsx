import type React from 'react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    Divider,
    FormControlLabel,
    IconButton,
    LinearProgress,
    MenuItem,
    Switch,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
    useTheme,
} from '@mui/material';
import FilterCenterFocusIcon from '@mui/icons-material/FilterCenterFocus';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import RedoIcon from '@mui/icons-material/Redo';
import SaveIcon from '@mui/icons-material/Save';
import SendIcon from '@mui/icons-material/Send';
import UndoIcon from '@mui/icons-material/Undo';
import { withAiPaths } from '../../../packages/render/src/ai-prompt';
import { collectStateIds } from '../../../packages/render/src/compiler';
import type { Layout, StateSnapshot } from '../../../packages/render/src/model';
import { isTurnedLayout } from '../../../packages/render/src/setup';
import { SYMBOL_FONTS } from '../../../packages/render/src/symbol-fonts';
import { metricsForEngine } from '../../../packages/render/src/ttf';
import type {
    GetFontsAnswer,
    GetTagsAnswer,
    LayoutFile,
    ListLayoutsAnswer,
    TagView,
} from '../../../src/lib/ui/ui-types';
import ConfirmDialog from '../ConfirmDialog';
import Feedback, { type FeedbackMessage } from '../Feedback';
import { useLatest } from '../hooks';
import type { UiContext } from '../types';
import EditorCanvas from './EditorCanvas';
import EditorFrame from './EditorFrame';
import { call, createElement, defaultFont, instanceKey, usedFonts, type AddableType } from './editor-helpers';
import LayersPanel from './LayersPanel';
import LayoutExchange from './LayoutExchange';
import LayoutList, { type DeleteResult } from './LayoutList';
import { symbolLibrary, type SymbolLibrary, type SymbolsAnswer } from '../logic/symbol-search';
import { missingAiPictures } from './logic/ai-image';
import { editorDrafts } from './logic/draft-store';
import { fontChoicesFor } from './logic/fonts';
import {
    createEditorState,
    editorReducer,
    ZOOM_MAX,
    ZOOM_MIN,
    type EditorAction,
    type EditorState,
    type MeasureValues,
    type Size,
    sendBlockedReason,
} from './logic/editor-state';
import { CENTER_CROSS_KEY, hiddenNotesKey, readPref, writePref } from './logic/device-prefs';
import { importNoteText, visibleNotes } from './logic/messages';
import { canRedo, canUndo } from './logic/history';
import { keyToAction } from './logic/keyboard';
import { DEFAULT_COLOR_NAMES, newLayout, validateLayout, type LayoutIssue } from './logic/layout-io';
import {
    instantiateForPreview,
    previewParams,
    previewProblems,
    previewTestValues,
    sizeEstimateValues,
} from './logic/params';
import { codeState, smallCodes } from './logic/qr';
import type { TileKind } from './logic/tiles';
import { rasterToRgba, type PreviewValue } from './preview';
import PropertiesPanel from './PropertiesPanel';
import { NumField } from './PropertyFields';
import SizePanel from './SizePanel';
import TestValuesPanel from './TestValuesPanel';
import TilePalette from './TilePalette';
import { targetMessage, useChartData, useLiveValues, usePreview, type PreviewTarget } from './usePreview';

type RootAction = EditorAction | { type: 'restore'; state: EditorState };

const EMBEDDED_HEIGHT = 760;
const JPEG_DELAY_MS = 1200;
const EMPTY_LAYOUT: Layout = { schema: 1, id: 'none', elements: [] };
const ZOOMS = Array.from({ length: ZOOM_MAX - ZOOM_MIN + 1 }, (_v, index) => ZOOM_MIN + index);

const lastOpened = new Map<string, string>();
const lastTarget = new Map<string, string>();
let unloadGuard = false;

function rootReducer(state: EditorState, action: RootAction): EditorState {
    return action.type === 'restore' ? action.state : editorReducer(state, action);
}

function guardUnload(): void {
    if (unloadGuard) {
        return;
    }
    unloadGuard = true;
    window.addEventListener('beforeunload', event => {
        if (editorDrafts.hasUnsaved()) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
}

function issueText(ctx: UiContext, issue: LayoutIssue): string {
    let text: string;
    switch (issue.key) {
        case 'editor_error_not_object':
            text = ctx.t('The layout is not an object');
            break;
        case 'editor_error_bad_schema':
            text = ctx.t('Unknown layout schema');
            break;
        case 'editor_error_bad_id':
            text = ctx.t('Invalid layout ID');
            break;
        case 'editor_error_bad_name':
            text = ctx.t('Invalid name');
            break;
        case 'editor_error_bad_size':
            text = ctx.t('Invalid size');
            break;
        case 'editor_error_no_elements':
            text = ctx.t('Element list missing');
            break;
        case 'editor_error_bad_element':
            text = ctx.t('Invalid element');
            break;
        case 'editor_error_unknown_type':
            text = ctx.t('Unknown element type');
            break;
        case 'editor_error_missing_field':
            text = ctx.t('Required field missing');
            break;
        case 'editor_error_bad_number':
            text = ctx.t('Invalid number');
            break;
        case 'editor_error_bad_color':
            text = ctx.t('Invalid colour');
            break;
        case 'editor_error_bad_option':
            text = ctx.t('Invalid option');
            break;
        case 'editor_error_bad_points':
            text = ctx.t('Invalid points');
            break;
        case 'editor_error_duplicate_element_id':
            text = ctx.t('Element ID used twice');
            break;
        case 'editor_error_plain_password':
            text = ctx.t('The password of a QR code must come from a data point or a parameter');
            break;
        case 'editor_error_password_outside':
            text = ctx.t('The password of a QR code is used elsewhere in the layout; it only works in the code');
            break;
        case 'editor_error_qr_too_small':
            text = ctx.t('QR code too small to be read');
            break;
    }
    return issue.path ? `${text} (${issue.path})` : text;
}

function isTextInput(element: HTMLElement | null): boolean {
    if (!element) {
        return false;
    }
    return element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName);
}

/** Properties of the layout editor. */
export interface LayoutEditorProps {
    ctx: UiContext;
}

/**
 * Layout editor of the instance settings: layout list, building box, drawing area with the preview of the shared
 * renderer, layers, properties, test values and size display. Embedded or full screen without losing changes; drafts
 * live in `editorDrafts` per instance and layout until they are saved with `saveLayout`. Never calls `onChange` of
 * the jsonConfig.
 *
 * @param props context from the shell
 * @returns the editor
 */
export default function LayoutEditor(props: LayoutEditorProps): React.JSX.Element {
    const { ctx } = props;
    const inst = instanceKey(ctx);
    const theme = useTheme();
    const ctxRef = useLatest(ctx);
    const [state, dispatch] = useReducer(rootReducer, undefined, () => createEditorState(EMPTY_LAYOUT));
    const stateRef = useLatest(state);
    const [openId, setOpenId] = useState<string | null>(null);
    const openIdRef = useLatest(openId);
    const [layouts, setLayouts] = useState<LayoutFile[]>([]);
    const [tags, setTags] = useState<TagView[]>([]);
    const [fontsInfo, setFontsInfo] = useState<GetFontsAnswer | null>(null);
    const [symbols, setSymbols] = useState<SymbolLibrary | undefined>(undefined);
    const [targetMac, setTargetMacState] = useState<string>(() => lastTarget.get(inst) ?? '');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<FeedbackMessage | null>(null);
    const [issues, setIssues] = useState<LayoutIssue[]>([]);
    const [conflict, setConflict] = useState<{ version: number | null } | null>(null);
    const [pendingOpen, setPendingOpen] = useState<string | null>(null);
    const [askSend, setAskSend] = useState(false);
    const [childDialog, setChildDialog] = useState(false);
    const [jpeg, setJpeg] = useState<{ bytes?: number; loading: boolean; error?: string }>({ loading: false });
    const [centerCross, setCenterCross] = useState<boolean>(() => readPref(CENTER_CROSS_KEY, true));
    const [hiddenNotes, setHiddenNotes] = useState<{ key: string; notes: string[] }>({ key: '', notes: [] });
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const dialogOpen = childDialog || pendingOpen !== null || conflict !== null || askSend;
    const dialogOpenRef = useLatest(dialogOpen);
    const editorDispatch = dispatch as (action: EditorAction) => void;

    const setTargetMac = (mac: string): void => {
        lastTarget.set(inst, mac);
        setTargetMacState(mac);
    };

    const loadLayouts = useCallback(async (): Promise<void> => {
        const answer = await call<ListLayoutsAnswer>(ctxRef.current, 'listLayouts');
        if (answer.ok) {
            setLayouts(answer.layouts ?? []);
        } else {
            setMessage({ severity: 'error', text: answer.error ?? ctxRef.current.t('Unknown error') });
        }
    }, [ctxRef]);

    const openLayout = useCallback(
        async (id: string): Promise<void> => {
            const current = stateRef.current;
            const draft = editorDrafts.get(inst, id);
            if (draft?.dirty) {
                dispatch({ type: 'restore', state: { ...draft, view: current.view, valueMode: current.valueMode } });
                setOpenId(id);
                lastOpened.set(inst, id);
                return;
            }
            setBusy(true);
            const answer = await call<{ layout?: Layout }>(ctxRef.current, 'getLayout', { id });
            setBusy(false);
            if (!answer.ok || !answer.layout) {
                setMessage({ severity: 'error', text: answer.error ?? ctxRef.current.t('Unknown error') });
                if (answer.code === 'notFound') {
                    lastOpened.delete(inst);
                }
                return;
            }
            dispatch({ type: 'load', layout: answer.layout, version: answer.layout.version });
            setOpenId(id);
            lastOpened.set(inst, id);
        },
        [inst, ctxRef, stateRef],
    );

    useEffect(() => {
        guardUnload();
        void loadLayouts();
        void (async () => {
            const [tagAnswer, fontAnswer, symbolAnswer] = await Promise.all([
                call<GetTagsAnswer>(ctxRef.current, 'getTags'),
                call<GetFontsAnswer>(ctxRef.current, 'getFonts'),
                call<SymbolsAnswer>(ctxRef.current, 'getSymbols'),
            ]);
            if (tagAnswer.ok) {
                setTags((tagAnswer.tags ?? []).filter(tag => !tag.ghost));
            }
            if (fontAnswer.ok) {
                setFontsInfo(fontAnswer);
            }
            if (symbolAnswer.ok) {
                setSymbols(symbolLibrary(symbolAnswer));
            }
        })();
        const initial = lastOpened.get(inst);
        if (initial) {
            void openLayout(initial);
        }
    }, [inst, ctxRef, loadLayouts, openLayout]);

    useEffect(() => {
        if (openId) {
            editorDrafts.set(inst, openId, state);
        }
    }, [inst, openId, state]);

    const tag = tags.find(entry => entry.mac === targetMac);
    const fixedSize = state.layout.size && state.layout.size !== 'tag' ? state.layout.size : undefined;
    const sizeW = fixedSize?.w ?? tag?.width ?? state.labelSize.w;
    const sizeH = fixedSize?.h ?? tag?.height ?? state.labelSize.h;
    const previewTarget = useMemo<PreviewTarget>(
        () => ({ mac: tag?.mac, size: { w: sizeW, h: sizeH } }),
        [tag?.mac, sizeW, sizeH],
    );

    const params = useMemo(
        () => previewParams(state.layout.testValues, state.layout.params),
        [state.layout.testValues, state.layout.params],
    );
    const instance = useMemo(
        () => instantiateForPreview(state.layout, params, symbols?.codes),
        [state.layout, params, symbols],
    );
    const aiAdapter = inst;
    const { layout: renderLayout, stateIds } = useMemo(() => {
        const filled = withAiPaths(instance.layout, aiAdapter);
        return codeState(
            filled,
            collectStateIds(filled).filter(id => id !== ''),
        );
    }, [instance.layout, aiAdapter]);
    const liveValues = useLiveValues(ctx, stateIds, state.valueMode === 'live');
    const testValues = state.layout.testValues;
    const shownTestValues = useMemo(
        () => previewTestValues(testValues, state.layout.params, params),
        [testValues, state.layout.params, params],
    );
    const problems = useMemo(
        () => previewProblems(instance.problems, state.valueMode, shownTestValues, state.layout.params),
        [instance.problems, state.valueMode, shownTestValues, state.layout.params],
    );
    const values = useMemo(() => {
        const result: Record<string, PreviewValue | undefined> = {};
        for (const [key, value] of Object.entries(state.valueMode === 'test' ? shownTestValues : (testValues ?? {}))) {
            if (state.valueMode === 'test' || key.startsWith('param.')) {
                result[key] = { val: value };
            }
        }
        if (state.valueMode === 'live') {
            for (const id of stateIds) {
                result[id] = liveValues[id];
            }
        }
        return result;
    }, [testValues, shownTestValues, state.valueMode, stateIds, liveValues]);
    const plainValues = useMemo(() => {
        const result: Record<string, PreviewValue['val']> = {};
        for (const [key, value] of Object.entries(values)) {
            if (value) {
                result[key] = value.val;
            }
        }
        if (state.valueMode === 'test') {
            for (const id of stateIds) {
                if (!(id in result)) {
                    result[id] = null;
                }
            }
        }
        return result;
    }, [values, state.valueMode, stateIds]);

    const chartData = useChartData(ctx, renderLayout, state.valueMode, plainValues);
    const [setupReload, setSetupReload] = useState(0);
    const preview = usePreview(ctx, renderLayout, previewTarget, values, chartData, setupReload);
    const chartErrors = Object.entries(chartData?.errors ?? {});
    const setup = preview.setup?.setup;
    const compile = preview.result?.compile ?? null;
    const palette = useMemo(() => (setup ? Object.keys(setup.palette) : ['white', 'black']), [setup]);

    const drawnWidth = setup?.width ?? sizeW;
    const measureValues = useMemo<MeasureValues>(() => {
        const states: Record<string, StateSnapshot | undefined> = {};
        for (const id of stateIds) {
            const value = values[id];
            states[id] = value ? { val: value.val, ts: value.ts ?? 0, lc: value.lc ?? 0 } : undefined;
        }
        const measured: Record<string, unknown> = {};
        for (const def of renderLayout.params ?? []) {
            if (def.default !== undefined) {
                measured[def.key] = def.default;
            }
        }
        return { states, params: { ...measured, ...params }, width: drawnWidth, language: setup?.language };
    }, [stateIds, values, renderLayout.params, params, drawnWidth, setup?.language]);
    useEffect(() => {
        editorDispatch({ type: 'setMeasureValues', values: measureValues });
    }, [measureValues, openId, editorDispatch]);

    const notesKey = openId ? hiddenNotesKey(inst, openId) : '';
    const hiddenForLayout =
        hiddenNotes.key === notesKey ? hiddenNotes.notes : notesKey ? readPref<string[]>(notesKey, []) : [];
    const shownNotes = visibleNotes(state.layout.importNotes, hiddenForLayout);
    const hideNotes = (): void => {
        if (!notesKey) {
            return;
        }
        const notes = [...new Set([...hiddenForLayout, ...(state.layout.importNotes ?? [])])];
        writePref(notesKey, notes);
        setHiddenNotes({ key: notesKey, notes });
    };
    const toggleCenterCross = (): void => {
        setCenterCross(prev => {
            writePref(CENTER_CROSS_KEY, !prev);
            return !prev;
        });
    };
    const turned = !!tag && isTurnedLayout(state.layout, tag.width, tag.height);
    const fixedSizeDiffers =
        !!tag && !!fixedSize && !turned && (fixedSize.w !== tag.width || fixedSize.h !== tag.height) && !!openId;

    useEffect(() => {
        const engine = preview.setup?.setup?.textEngine ?? 'classic';
        const metrics = Object.fromEntries(
            Object.entries(preview.fonts).map(([name, font]) => [name, metricsForEngine(font.metrics, engine)]),
        );
        editorDispatch({ type: 'setFonts', fonts: metrics });
    }, [preview.fonts, preview.setup, editorDispatch]);

    useEffect(() => {
        if (setup && (setup.width !== stateRef.current.labelSize.w || setup.height !== stateRef.current.labelSize.h)) {
            editorDispatch({ type: 'setLabelSize', size: { w: setup.width, h: setup.height } });
        }
    }, [setup, stateRef, editorDispatch]);

    const imageWay = compile?.path === 'image';
    const targetKey = JSON.stringify(targetMessage(previewTarget));
    useEffect(() => {
        if (!imageWay || !openId) {
            setJpeg({ loading: false });
            return undefined;
        }
        let cancelled = false;
        setJpeg(prev => ({ bytes: prev.bytes, loading: true }));
        const layout = state.layout;
        const timer = setTimeout(() => {
            void (async () => {
                const answer = await call<{ jpegBytes?: number }>(ctxRef.current, 'renderPreview', {
                    layout,
                    ...(JSON.parse(targetKey) as object),
                    values: sizeEstimateValues(state.valueMode, layout.testValues, plainValues),
                    forceImage: false,
                });
                if (!cancelled) {
                    setJpeg(
                        answer.ok
                            ? { bytes: answer.jpegBytes, loading: false }
                            : { loading: false, error: answer.error ?? ctxRef.current.t('Unknown error') },
                    );
                }
            })();
        }, JPEG_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [imageWay, openId, state.layout, plainValues, targetKey, ctxRef]);

    const exposed = useLatest({
        layout: state.layout,
        values: plainValues,
        target: targetMessage(previewTarget),
        raster: preview.result?.raster ?? null,
        zoom: state.zoom,
        path: preview.result?.compile.path ?? null,
        status: { dirty: state.dirty, view: state.view },
        mode: state.valueMode,
    });
    useEffect(() => {
        const api = {
            previewRgba: (): { width: number; height: number; data: number[] } => {
                const { raster, zoom } = exposed.current;
                const canvas = canvasRef.current;
                if (canvas && raster && zoom === 1) {
                    const image = canvas
                        .getContext('2d', { willReadFrequently: true })
                        ?.getImageData(0, 0, canvas.width, canvas.height);
                    if (image) {
                        return { width: image.width, height: image.height, data: Array.from(image.data) };
                    }
                }
                if (!raster) {
                    return { width: 0, height: 0, data: [] };
                }
                return { width: raster.width, height: raster.height, data: Array.from(rasterToRgba(raster)) };
            },
            layout: (): Layout => structuredClone(exposed.current.layout),
            values: (): Record<string, PreviewValue['val']> => ({ ...exposed.current.values }),
            target: (): { mac?: string; size?: Size } => ({ ...exposed.current.target }),
            path: (): string | null => exposed.current.path,
            status: (): { dirty: boolean; view: string } => ({ ...exposed.current.status }),
            adapterPreview: (): Promise<Record<string, unknown>> =>
                call<Record<string, unknown>>(ctxRef.current, 'renderPreview', {
                    layout: exposed.current.layout,
                    values: exposed.current.mode === 'test' ? exposed.current.values : undefined,
                    ...exposed.current.target,
                }),
        };
        const host = window as unknown as { __oeplEditor?: typeof api };
        host.__oeplEditor = api;
        return () => {
            if (host.__oeplEditor === api) {
                delete host.__oeplEditor;
            }
        };
    }, [exposed]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            const root = rootRef.current;
            if (!root) {
                return;
            }
            const target = event.target instanceof HTMLElement ? event.target : null;
            if (target && target !== document.body && !root.contains(target)) {
                return;
            }
            const current = stateRef.current;
            const modalOpen =
                dialogOpenRef.current || document.querySelector('.MuiDialog-root, .MuiPopover-root') !== null;
            const action = keyToAction(event, {
                dialogOpen: modalOpen,
                selectionCount: openIdRef.current ? current.selection.length : 0,
                view: current.view,
                inTextField: isTextInput(target),
            });
            if (action) {
                event.preventDefault();
                dispatch(action);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [stateRef, dialogOpenRef, openIdRef]);

    const requestOpen = (id: string): void => {
        if (id === openId) {
            return;
        }
        if (state.dirty) {
            setPendingOpen(id);
        } else {
            void openLayout(id);
        }
    };

    const save = async (): Promise<void> => {
        const current = stateRef.current;
        if (!openId) {
            return;
        }
        const found: LayoutIssue[] = [
            ...validateLayout(current.layout, { colorNames: [...DEFAULT_COLOR_NAMES, ...palette] }),
            ...smallCodes(current.layout, current.savedLayout, current.labelSize).map(id => ({
                key: 'editor_error_qr_too_small' as const,
                path: id,
            })),
        ];
        setIssues(found);
        if (found.length) {
            return;
        }
        setBusy(true);
        const sent = current.layout;
        const answer = await call<{ version?: number }>(ctx, 'saveLayout', {
            layout: sent,
            expectedVersion: current.savedVersion ?? 0,
        });
        setBusy(false);
        if (answer.code === 'conflict') {
            setConflict({ version: typeof answer.version === 'number' ? answer.version : null });
            return;
        }
        if (!answer.ok) {
            setMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
            return;
        }
        const latest = stateRef.current;
        if (latest.layout === sent) {
            dispatch({ type: 'markSaved', version: answer.version });
        } else {
            dispatch({
                type: 'restore',
                state: { ...latest, savedLayout: sent, savedVersion: answer.version, dirty: true },
            });
        }
        setMessage({ severity: 'success', text: ctx.t('Layout saved') });
        void loadLayouts();
    };

    const reloadStored = async (): Promise<void> => {
        setConflict(null);
        if (!openId) {
            return;
        }
        editorDrafts.clear(inst, openId);
        await openLayout(openId);
    };

    const createLayout = async (id: string, name: string, size: Size | 'tag'): Promise<string | null> => {
        setBusy(true);
        const layout = newLayout(id, name, size);
        const answer = await call<{ version?: number; layout?: Layout }>(ctx, 'saveLayout', {
            layout,
            create: true,
        });
        setBusy(false);
        if (!answer.ok) {
            return answer.code === 'conflict'
                ? ctx.t('A layout with this ID exists already')
                : (answer.error ?? ctx.t('Unknown error'));
        }
        await loadLayouts();
        dispatch({ type: 'load', layout: answer.layout ?? layout, version: answer.version });
        setOpenId(id);
        lastOpened.set(inst, id);
        return null;
    };

    const copyLayout = async (source: string, id: string, name: string): Promise<string | null> => {
        setBusy(true);
        const answer = await call<{ version?: number; layout?: Layout }>(ctx, 'copyLayout', {
            id: source,
            newId: id,
            name,
        });
        setBusy(false);
        if (!answer.ok || !answer.layout) {
            return answer.code === 'exists' || answer.code === 'conflict'
                ? ctx.t('A layout with this ID exists already')
                : (answer.error ?? ctx.t('Unknown error'));
        }
        await loadLayouts();
        dispatch({ type: 'load', layout: answer.layout, version: answer.version });
        setOpenId(id);
        lastOpened.set(inst, id);
        return null;
    };

    const deleteLayout = async (id: string, confirmed: boolean): Promise<DeleteResult> => {
        setBusy(true);
        const answer = await call<{ users?: string[] }>(ctx, 'deleteLayout', { id, confirmed });
        setBusy(false);
        if (!answer.ok) {
            return {
                ok: false,
                error: answer.error,
                users: answer.code === 'inUse' ? (answer.users ?? []) : undefined,
            };
        }
        editorDrafts.clear(inst, id);
        if (openIdRef.current === id) {
            const current = stateRef.current;
            dispatch({
                type: 'restore',
                state: createEditorState(EMPTY_LAYOUT, {
                    zoom: current.zoom,
                    view: current.view,
                    valueMode: current.valueMode,
                    grid: current.grid,
                    snap: current.snap,
                }),
            });
            setOpenId(null);
            lastOpened.delete(inst);
        }
        await loadLayouts();
        setMessage({ severity: 'success', text: ctx.t('Layout deleted') });
        return { ok: true };
    };

    const send = async (): Promise<void> => {
        setAskSend(false);
        if (!openId || !targetMac) {
            return;
        }
        setBusy(true);
        const answer = await call<{ queued?: boolean; skipped?: string; path?: string }>(ctx, 'render', {
            mac: targetMac,
            layout: openId,
            force: true,
        });
        setBusy(false);
        if (!answer.ok) {
            setMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
        } else {
            setMessage({
                severity: 'success',
                text: ctx.t(
                    'Sent to the tag (as %s)',
                    answer.path === 'json' ? 'JSON' : answer.path === 'image' ? ctx.t('Image') : (answer.path ?? '?'),
                ),
            });
        }
    };

    const reloadFonts = async (): Promise<void> => {
        const answer = await call<GetFontsAnswer>(ctxRef.current, 'getFonts');
        if (answer.ok) {
            setFontsInfo(answer);
        }
        setSetupReload(value => value + 1);
    };

    const onAllAps = fontsInfo?.onAllAps ?? [];
    const targetApKeys = useMemo(() => (tag ? (tag.drawingAp ? [tag.drawingAp] : tag.knownAt) : []), [tag]);
    const fontChoices = useMemo(() => fontChoicesFor(fontsInfo, targetApKeys), [fontsInfo, targetApKeys]);
    const textFont = defaultFont(onAllAps);

    const addElement = (type: AddableType): void => {
        const step = 8 + (state.layout.elements.length % 8) * 8;
        editorDispatch({
            type: 'add',
            element: createElement(type, {
                x: step,
                y: step,
                font: textFont,
                adapter: '0_userdata.0',
                size: { w: sizeW, h: sizeH },
                instance: aiAdapter,
            }),
        });
    };

    const addTile = (kind: TileKind): void => {
        editorDispatch({ type: 'addTile', kind, font: textFont, palette });
    };

    const fullscreen = state.view === 'fullscreen';
    const hasLayout = openId !== null;
    const sendBlocked = sendBlockedReason(ctx.t, { dirty: state.dirty, hasTag: !!tag });
    const symbolFontsMissing = usedFonts(state.layout).filter(
        font => SYMBOL_FONTS.includes(font) && !fontChoices.onAll.includes(font),
    );
    const previewMessage = preview.setupError || preview.renderError;

    return (
        <>
            <EditorFrame
                fullscreen={fullscreen}
                minHeight={EMBEDDED_HEIGHT}
                background={theme.palette.background.default}
            >
                <Box
                    ref={rootRef}
                    data-testid="editor-root"
                    data-view={state.view}
                    sx={{
                        height: fullscreen ? '100vh' : EMBEDDED_HEIGHT,
                        display: 'flex',
                        flexDirection: 'column',
                        boxSizing: 'border-box',
                        p: 1,
                        gap: 1,
                        minWidth: 0,
                        color: theme.palette.text.primary,
                        fontFamily: theme.typography.fontFamily,
                        backgroundColor: theme.palette.background.default,
                    }}
                >
                    <Box
                        sx={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 1,
                            p: 0.5,
                            borderBottom: `1px solid ${theme.palette.divider}`,
                        }}
                    >
                        <Button
                            variant="contained"
                            size="small"
                            startIcon={<SaveIcon />}
                            data-testid="editor-save"
                            disabled={!hasLayout || busy || !state.dirty}
                            onClick={() => void save()}
                        >
                            {ctx.t('Save')}
                        </Button>
                        {hasLayout && state.dirty ? (
                            <Chip
                                size="small"
                                color="warning"
                                data-testid="editor-dirty"
                                label={ctx.t('Unsaved changes')}
                            />
                        ) : null}
                        <Tooltip title={ctx.t('Undo (Ctrl+Z)')}>
                            <span>
                                <IconButton
                                    size="small"
                                    data-testid="editor-undo"
                                    disabled={!hasLayout || !canUndo(state.history)}
                                    onClick={() => editorDispatch({ type: 'undo' })}
                                >
                                    <UndoIcon fontSize="small" />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <Tooltip title={ctx.t('Redo (Ctrl+Y)')}>
                            <span>
                                <IconButton
                                    size="small"
                                    data-testid="editor-redo"
                                    disabled={!hasLayout || !canRedo(state.history)}
                                    onClick={() => editorDispatch({ type: 'redo' })}
                                >
                                    <RedoIcon fontSize="small" />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <Divider
                            orientation="vertical"
                            flexItem
                        />
                        <Typography variant="body2">{ctx.t('Zoom')}</Typography>
                        <ToggleButtonGroup
                            size="small"
                            exclusive
                            value={state.zoom}
                            data-testid="editor-zoom"
                            onChange={(_event, zoom: number | null) =>
                                zoom !== null && editorDispatch({ type: 'setZoom', zoom })
                            }
                        >
                            {ZOOMS.map(zoom => (
                                <ToggleButton
                                    key={zoom}
                                    value={zoom}
                                    data-testid={`editor-zoom-${zoom}`}
                                    sx={{ px: 1, py: 0.25 }}
                                >
                                    {zoom}x
                                </ToggleButton>
                            ))}
                        </ToggleButtonGroup>
                        <FormControlLabel
                            sx={{ mr: 0 }}
                            control={
                                <Switch
                                    size="small"
                                    data-testid="editor-snap"
                                    checked={state.snap}
                                    onChange={event => editorDispatch({ type: 'setSnap', snap: event.target.checked })}
                                />
                            }
                            label={ctx.t('Snap')}
                        />
                        <Tooltip title={ctx.t('Centre lines of the label (only in the editor)')}>
                            <ToggleButton
                                value="centerCross"
                                size="small"
                                selected={centerCross}
                                data-testid="editor-center-cross-toggle"
                                aria-label={ctx.t('Centre lines of the label (only in the editor)')}
                                onChange={toggleCenterCross}
                                sx={{ px: 0.75, py: 0.25 }}
                            >
                                <FilterCenterFocusIcon fontSize="small" />
                            </ToggleButton>
                        </Tooltip>
                        <Box sx={{ width: 80 }}>
                            <NumField
                                label={ctx.t('Grid')}
                                value={state.grid}
                                min={0}
                                onChange={grid => grid !== undefined && editorDispatch({ type: 'setGrid', grid })}
                            />
                        </Box>
                        <Divider
                            orientation="vertical"
                            flexItem
                        />
                        <ToggleButtonGroup
                            size="small"
                            exclusive
                            value={state.valueMode}
                            data-testid="editor-values-mode"
                            onChange={(_event, mode: 'live' | 'test' | null) =>
                                mode && editorDispatch({ type: 'setValueMode', mode })
                            }
                        >
                            <ToggleButton
                                value="test"
                                data-testid="editor-values-test"
                                sx={{ px: 1, py: 0.25 }}
                            >
                                {ctx.t('Test values')}
                            </ToggleButton>
                            <ToggleButton
                                value="live"
                                data-testid="editor-values-live"
                                sx={{ px: 1, py: 0.25 }}
                            >
                                {ctx.t('Live values')}
                            </ToggleButton>
                        </ToggleButtonGroup>
                        <TextField
                            select
                            size="small"
                            label={ctx.t('Target tag')}
                            value={tag ? targetMac : ''}
                            data-testid="editor-target"
                            onChange={event => setTargetMac(event.target.value)}
                            sx={{ minWidth: 180 }}
                        >
                            <MenuItem value="">{ctx.t('No tag (layout size)')}</MenuItem>
                            {tags.map(entry => (
                                <MenuItem
                                    key={entry.mac}
                                    value={entry.mac}
                                >
                                    {entry.alias || entry.mac} ({entry.width} x {entry.height})
                                </MenuItem>
                            ))}
                        </TextField>
                        <Tooltip title={sendBlocked}>
                            <span>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    startIcon={<SendIcon />}
                                    data-testid="editor-send"
                                    disabled={!hasLayout || busy || state.dirty || !tag}
                                    onClick={() => setAskSend(true)}
                                >
                                    {ctx.t('Send to the tag')}
                                </Button>
                            </span>
                        </Tooltip>
                        {hasLayout && !busy && sendBlocked ? (
                            <Typography
                                variant="caption"
                                color="text.secondary"
                                data-testid="editor-send-locked"
                            >
                                {sendBlocked}
                            </Typography>
                        ) : null}
                        <Box sx={{ flexGrow: 1 }} />
                        <Button
                            size="small"
                            variant="outlined"
                            data-testid="editor-fullscreen"
                            startIcon={fullscreen ? <FullscreenExitIcon /> : <FullscreenIcon />}
                            onClick={() => editorDispatch({ type: 'toggleView' })}
                        >
                            {fullscreen ? ctx.t('Back') : ctx.t('Full screen')}
                        </Button>
                    </Box>
                    <Box sx={{ height: 4, flexShrink: 0 }}>{busy ? <LinearProgress /> : null}</Box>
                    {issues.length ? (
                        <Alert
                            severity="error"
                            onClose={() => setIssues([])}
                        >
                            <Typography variant="body2">{ctx.t('The layout cannot be saved:')}</Typography>
                            <Box
                                component="ul"
                                sx={{ m: 0, pl: 2.5 }}
                            >
                                {issues.slice(0, 10).map((issue, index) => (
                                    <li key={index}>{issueText(ctx, issue)}</li>
                                ))}
                            </Box>
                        </Alert>
                    ) : null}
                    {openId && problems.length ? (
                        <Alert
                            severity="info"
                            data-testid="editor-param-problems"
                        >
                            {ctx.t(
                                'Preview without a valid value for: %s. Enter test values or defaults.',
                                problems.map(problem => problem.key).join(', '),
                            )}
                        </Alert>
                    ) : null}
                    {openId && chartErrors.length ? (
                        <Alert
                            severity="warning"
                            data-testid="editor-chart-errors"
                        >
                            {ctx.t(
                                'History not available: %s',
                                chartErrors.map(([id, text]) => (id ? `${id}: ${text}` : text)).join('; '),
                            )}
                        </Alert>
                    ) : null}
                    <Box
                        sx={{
                            flex: 1,
                            minHeight: 0,
                            display: 'grid',
                            gridTemplateColumns: 'minmax(170px, 230px) minmax(0, 1fr) minmax(250px, 340px)',
                            gap: 1,
                        }}
                    >
                        <Box sx={{ overflow: 'auto', minWidth: 0, pr: 0.5 }}>
                            <LayoutList
                                ctx={ctx}
                                layouts={layouts}
                                tags={tags}
                                openId={openId}
                                unsaved={editorDrafts.unsavedLayouts(inst)}
                                busy={busy}
                                onOpen={requestOpen}
                                onCreate={createLayout}
                                onCopy={copyLayout}
                                onDelete={deleteLayout}
                                onDialog={setChildDialog}
                            />
                            <LayoutExchange
                                ctx={ctx}
                                openId={openId}
                                dirty={state.dirty}
                                busy={busy}
                                tagSize={tag ? { w: tag.width, h: tag.height } : undefined}
                                ownSizes={tags.map(entry => ({ w: entry.width, h: entry.height }))}
                                ids={layouts.map(file => file.id)}
                                onMessage={setMessage}
                                onAdded={async id => {
                                    await loadLayouts();
                                    requestOpen(id);
                                }}
                                onDialog={setChildDialog}
                            />
                            <Divider sx={{ my: 1 }} />
                            <TilePalette
                                ctx={ctx}
                                disabled={!hasLayout}
                                onTile={addTile}
                                onElement={addElement}
                            />
                            {hasLayout && symbolFontsMissing.length && fontsInfo ? (
                                <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    component="div"
                                    sx={{ mt: 1 }}
                                >
                                    {ctx.t(
                                        'Symbol fonts not on all APs: %s. Upload them in the AP settings (Fonts and space).',
                                        symbolFontsMissing.join(', '),
                                    )}
                                </Typography>
                            ) : null}
                        </Box>
                        <Box sx={{ overflow: 'auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                            {hasLayout ? (
                                <>
                                    <Box sx={{ p: 1, overflow: 'auto', flexShrink: 0 }}>
                                        <EditorCanvas
                                            state={state}
                                            dispatch={editorDispatch}
                                            raster={preview.result?.raster ?? null}
                                            width={setup?.width ?? sizeW}
                                            height={setup?.height ?? sizeH}
                                            message={previewMessage}
                                            loading={!preview.setup && !preview.setupError}
                                            canvasRef={canvasRef}
                                            centerCross={centerCross}
                                            placeholders={{
                                                ids: missingAiPictures(renderLayout, preview.setup?.images),
                                                text: ctx.t('No AI picture yet'),
                                            }}
                                        />
                                    </Box>
                                    <Box sx={{ px: 1, maxWidth: 520 }}>
                                        <SizePanel
                                            ctx={ctx}
                                            state={state}
                                            dispatch={editorDispatch}
                                            compile={compile}
                                            jpegBytes={jpeg.bytes}
                                            jpegLoading={jpeg.loading}
                                            jpegError={jpeg.error}
                                            limits={setup?.limits}
                                            pixelMissing={setup?.pixelJson?.missing}
                                            onUploaded={() => setSetupReload(value => value + 1)}
                                        />
                                        {turned ? (
                                            <Alert
                                                severity="info"
                                                data-testid="editor-turned"
                                                sx={{ mt: 1 }}
                                            >
                                                {ctx.t('This layout is for a tag mounted turned by 90°.')}
                                            </Alert>
                                        ) : null}
                                        {fixedSizeDiffers && tag && fixedSize ? (
                                            <Alert
                                                severity="warning"
                                                data-testid="editor-size-differs"
                                                sx={{ mt: 1 }}
                                                action={
                                                    <Button
                                                        size="small"
                                                        color="inherit"
                                                        data-testid="editor-size-fit"
                                                        onClick={() =>
                                                            editorDispatch({
                                                                type: 'updateLayout',
                                                                patch: { size: { w: tag.width, h: tag.height } },
                                                            })
                                                        }
                                                    >
                                                        {ctx.t('Set the layout to the tag size')}
                                                    </Button>
                                                }
                                            >
                                                {ctx.t(
                                                    'The layout is %s, the tag %s: elements keep their place, the rest of the tag stays empty.',
                                                    `${fixedSize.w}x${fixedSize.h}`,
                                                    `${tag.width}x${tag.height}`,
                                                )}
                                            </Alert>
                                        ) : null}
                                        {shownNotes.length ? (
                                            <Alert
                                                severity="info"
                                                data-testid="editor-import-notes"
                                                sx={{ mt: 1 }}
                                                onClose={hideNotes}
                                                slotProps={{
                                                    closeButton: {
                                                        title: ctx.t('Hide these notes for this layout'),
                                                        'data-testid': 'editor-import-notes-hide',
                                                    } as object,
                                                }}
                                            >
                                                <Box sx={{ fontWeight: 600 }}>
                                                    {ctx.t('Notes of the import (%s)', shownNotes.length)}
                                                </Box>
                                                {shownNotes.map(note => (
                                                    <Box
                                                        key={note}
                                                        sx={{ fontSize: 12 }}
                                                    >
                                                        {importNoteText(ctx.t, note, ctx.lang)}
                                                    </Box>
                                                ))}
                                            </Alert>
                                        ) : null}
                                    </Box>
                                </>
                            ) : (
                                <Alert
                                    severity="info"
                                    sx={{ m: 1 }}
                                >
                                    {ctx.t('Choose a layout on the left or create a new one.')}
                                </Alert>
                            )}
                        </Box>
                        <Box sx={{ overflow: 'auto', minWidth: 0, pr: 0.5 }}>
                            {hasLayout ? (
                                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                                    <LayersPanel
                                        ctx={ctx}
                                        state={state}
                                        dispatch={editorDispatch}
                                        reports={compile?.reports}
                                    />
                                    <Divider />
                                    <PropertiesPanel
                                        ctx={ctx}
                                        state={state}
                                        dispatch={editorDispatch}
                                        palette={palette}
                                        fonts={fontChoices}
                                        symbols={symbols}
                                        onFontUploaded={() => void reloadFonts()}
                                        ai={{
                                            layout: renderLayout,
                                            mac: tag?.mac,
                                            palette: tag?.mac ? setup?.palette : undefined,
                                            values,
                                            plainValues,
                                            onPicture: () => setSetupReload(value => value + 1),
                                        }}
                                    />
                                    <Divider />
                                    <TestValuesPanel
                                        ctx={ctx}
                                        state={state}
                                        dispatch={editorDispatch}
                                        stateIds={stateIds}
                                        liveValues={liveValues}
                                    />
                                </Box>
                            ) : null}
                        </Box>
                    </Box>
                </Box>
                <ConfirmDialog
                    ctx={ctx}
                    open={pendingOpen !== null}
                    title={ctx.t('Unsaved changes')}
                    confirmLabel={ctx.t('Switch layout')}
                    onCancel={() => setPendingOpen(null)}
                    onConfirm={() => {
                        const id = pendingOpen;
                        setPendingOpen(null);
                        if (id) {
                            void openLayout(id);
                        }
                    }}
                >
                    <Typography>
                        {ctx.t(
                            'The layout "%s" has unsaved changes. They are kept as draft until the page is reloaded; save them to keep them.',
                            state.layout.name ?? openId ?? '',
                        )}
                    </Typography>
                </ConfirmDialog>
                <ConfirmDialog
                    ctx={ctx}
                    open={conflict !== null}
                    danger
                    title={ctx.t('Layout was changed elsewhere')}
                    confirmLabel={ctx.t('Load stored version')}
                    onCancel={() => setConflict(null)}
                    onConfirm={() => void reloadStored()}
                >
                    <Alert
                        severity="error"
                        sx={{ mb: 1 }}
                    >
                        {ctx.t(
                            'Your changes were not saved: the stored layout has version %s, your draft is based on version %s.',
                            conflict?.version ?? '?',
                            state.savedVersion ?? 0,
                        )}
                    </Alert>
                    <Typography>
                        {ctx.t(
                            'Cancel keeps your draft (copy what you need). Loading the stored version discards your changes.',
                        )}
                    </Typography>
                </ConfirmDialog>
                <ConfirmDialog
                    ctx={ctx}
                    open={askSend}
                    title={ctx.t('Send to the tag?')}
                    confirmLabel={ctx.t('Send')}
                    onCancel={() => setAskSend(false)}
                    onConfirm={() => void send()}
                >
                    <Typography>
                        {ctx.t(
                            'The stored layout "%s" is rendered and sent to %s now. This uses one of the sends of the day.',
                            openId ?? '',
                            tag ? tag.alias || tag.mac : '',
                        )}
                    </Typography>
                    <Typography sx={{ mt: 1 }}>
                        {ctx.t(
                            'The assignment of the tag stays; the next send of the assigned layout (trigger, probe or cmd.send) shows it again.',
                        )}
                    </Typography>
                    {tag?.linkAp && tag.drawingAp && tag.linkAp !== tag.drawingAp ? (
                        <Alert
                            severity="warning"
                            data-testid="editor-send-other-ap"
                            sx={{ mt: 1 }}
                        >
                            {ctx.t(
                                'The content goes to the drawing AP %s, but the tag is connected to %s and fetches it only there. Switch the drawing AP in the tag settings first.',
                                tag.drawingAp,
                                tag.linkAp,
                            )}
                        </Alert>
                    ) : null}
                </ConfirmDialog>
            </EditorFrame>
            <Feedback
                message={message}
                onClose={() => setMessage(null)}
            />
        </>
    );
}

import type React from 'react';
import { Box, Button, FormControlLabel, LinearProgress, Switch, Typography } from '@mui/material';
import { DEFAULT_LIMITS, type CompileLimits, type CompileResult } from '../../../packages/render/src/index';
import { useFontUpload } from '../FontUpload';
import { formatBytes } from '../logic/format';
import type { UiContext } from '../types';
import { TrafficLight } from './LayersPanel';
import type { EditorAction, EditorState } from './logic/editor-state';
import { reasonText } from './logic/messages';

/** Properties of the size display. */
export interface SizePanelProps {
    ctx: UiContext;
    state: EditorState;
    dispatch: (action: EditorAction) => void;
    compile: CompileResult | null;
    /** JPEG size of the image way from the adapter (`renderPreview`), undefined while unknown. */
    jpegBytes: number | undefined;
    jpegLoading: boolean;
    /** Limits of the adapter (from the render setup). */
    limits?: Partial<CompileLimits>;
    /** Pixel font files of the layout that are missing, with the APs they are missing on (from the render setup). */
    pixelMissing?: Record<string, string[]>;
    /** Called after a pixel font file was uploaded (loads the render setup again). */
    onUploaded?: () => void;
}

/**
 * Text of the way a layout goes, with its reason.
 *
 * @param ctx UI context
 * @param compile compile result
 * @returns translated text
 */
export function pathText(ctx: UiContext, compile: CompileResult): string {
    switch (compile.pathReason) {
        case 'json':
            return ctx.t('JSON');
        case 'pixel':
            return ctx.t('Image (pixel font): text in whole pixels');
        case 'sharp':
            return ctx.t('Image (sharpness): small text looks sharper as image');
        case 'red':
            return ctx.t('Image: an element cannot be drawn as JSON (red)');
        case 'limits':
            return ctx.t('Image: a limit of the AP is exceeded');
        case 'forced':
            return ctx.t('Image: forced');
    }
}

function Row(props: { label: string; children: React.ReactNode; testId?: string }): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
            <Typography
                variant="body2"
                color="text.secondary"
            >
                {props.label}
            </Typography>
            <Typography
                variant="body2"
                data-testid={props.testId}
                sx={{ textAlign: 'right' }}
            >
                {props.children}
            </Typography>
        </Box>
    );
}

/**
 * Size display: traffic light of the layout, way with reason, JSON bytes, elements, estimated render time, the JPEG
 * size on the image way and the switch "prefer JSON".
 *
 * @param props state, compile result, JPEG size
 * @returns the panel
 */
export default function SizePanel(props: SizePanelProps): React.JSX.Element {
    const { ctx, compile } = props;
    const upload = useFontUpload(ctx, () => props.onUploaded?.());
    const missing = Object.entries(props.pixelMissing ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const limits = { ...DEFAULT_LIMITS, ...props.limits };
    const number = (value: number, digits = 0): string =>
        new Intl.NumberFormat(ctx.lang, { maximumFractionDigits: digits }).format(value);
    return (
        <Box
            data-testid="editor-size-panel"
            sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}
        >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <TrafficLight
                    ctx={ctx}
                    level={compile?.level}
                    reasons={compile?.reasons ?? []}
                    testId="editor-traffic-layout"
                />
                <Typography variant="subtitle2">{ctx.t('Size and way')}</Typography>
            </Box>
            {compile ? (
                <>
                    <Row
                        label={ctx.t('Way')}
                        testId="editor-path"
                    >
                        {pathText(ctx, compile)}
                    </Row>
                    <Row label={ctx.t('JSON')}>
                        {formatBytes(compile.bytes, ctx.lang)} / {formatBytes(limits.maxBytes, ctx.lang)}
                    </Row>
                    <Row label={ctx.t('Elements')}>
                        {number(compile.elements)} / {number(limits.maxElements)}
                    </Row>
                    <Row label={ctx.t('Render time on the AP')}>
                        {ctx.t('about %s s', number(compile.renderEstimate, 1))} / {number(limits.maxRenderSeconds, 1)}{' '}
                        s
                    </Row>
                    {compile.path === 'image' ? (
                        <Row label={ctx.t('JPEG')}>
                            {props.jpegBytes !== undefined
                                ? ctx.t('about %s', formatBytes(props.jpegBytes, ctx.lang))
                                : props.jpegLoading
                                  ? '...'
                                  : '?'}
                        </Row>
                    ) : null}
                    {compile.reasons.length || compile.notes?.length ? (
                        <Box
                            component="ul"
                            sx={{ m: 0, pl: 2.5 }}
                            data-testid="editor-reasons"
                        >
                            {[...compile.reasons, ...(compile.notes ?? [])].map(reason => (
                                <Typography
                                    key={reason}
                                    component="li"
                                    variant="caption"
                                    color="text.secondary"
                                >
                                    {reasonText(ctx.t, reason)}
                                </Typography>
                            ))}
                        </Box>
                    ) : null}
                    {missing.length ? (
                        <Box data-testid="editor-pixel-missing">
                            <Typography
                                variant="caption"
                                color="text.secondary"
                            >
                                {ctx.t('Pixel font files for the JSON way missing:')}
                            </Typography>
                            {missing.map(([file, aps]) => (
                                <Box
                                    key={file}
                                    sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}
                                >
                                    <Typography
                                        variant="caption"
                                        sx={{ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                                    >
                                        {ctx.t('%s on AP %s', file, aps.join(', '))}
                                    </Typography>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        disabled={upload.busy}
                                        data-testid={`editor-pixel-upload-${file}`}
                                        onClick={() => void upload.start(file)}
                                        sx={{ minHeight: 44 }}
                                    >
                                        {ctx.t('Upload...')}
                                    </Button>
                                </Box>
                            ))}
                            {upload.busy ? <LinearProgress sx={{ my: 0.5 }} /> : null}
                            {upload.error ? (
                                <Typography
                                    variant="caption"
                                    color="error"
                                >
                                    {upload.error}
                                </Typography>
                            ) : null}
                        </Box>
                    ) : null}
                    {upload.resultView}
                </>
            ) : (
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t('No preview yet')}
                </Typography>
            )}
            <FormControlLabel
                control={
                    <Switch
                        size="small"
                        checked={props.state.layout.preferJson === true}
                        onChange={event =>
                            props.dispatch({
                                type: 'updateLayout',
                                patch: { preferJson: event.target.checked ? true : undefined },
                            })
                        }
                    />
                }
                label={ctx.t('Prefer JSON (small text stays JSON)')}
            />
            {upload.dialog}
        </Box>
    );
}

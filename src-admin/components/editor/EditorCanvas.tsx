import type React from 'react';
import { useEffect, useRef } from 'react';
import { Alert, Box, CircularProgress, useTheme } from '@mui/material';
import type { Raster } from '../../../packages/render/src/index';
import type { LayoutElement } from '../../../packages/render/src/model';
import { absoluteElementBounds, measureOptions, type EditorAction, type EditorState } from './logic/editor-state';
import { elementBounds, HANDLES, type Handle, type Rect } from './logic/geometry';
import { findElement, isLocked, parentOffset } from './logic/tree';
import { rasterToRgba } from './preview';

/** Properties of the drawing area. */
export interface EditorCanvasProps {
    state: EditorState;
    dispatch: (action: EditorAction) => void;
    raster: Raster | null;
    width: number;
    height: number;
    message?: string;
    loading?: boolean;
    canvasRef: React.RefObject<HTMLCanvasElement | null>;
    /** Show the faint centre cross of the label (editor only, never in the preview image). */
    centerCross?: boolean;
    /** Elements drawn as a gray area with a text (AI pictures without a picture, editor only). */
    placeholders?: { ids: string[]; text: string };
}

type Drag =
    | { kind: 'move'; ids: string[] }
    | { kind: 'resize'; id: string; handle: Handle }
    | { kind: 'point'; id: string; point: 1 | 2 };

interface DragState {
    drag: Drag;
    key: string;
    startX: number;
    startY: number;
    moved: boolean;
}

const DRAG_THRESHOLD_PX = 3;
const HANDLE_PX = 8;

const HANDLE_CURSORS: Record<Handle, string> = {
    n: 'ns-resize',
    s: 'ns-resize',
    e: 'ew-resize',
    w: 'ew-resize',
    ne: 'nesw-resize',
    sw: 'nesw-resize',
    nw: 'nwse-resize',
    se: 'nwse-resize',
};

let gestureCounter = 0;

function absoluteBounds(state: EditorState, id: string): Rect | undefined {
    return absoluteElementBounds(state, state.layout, id);
}

function contains(rect: Rect, x: number, y: number, tolerance: number): boolean {
    return (
        x >= rect.x - tolerance &&
        x < rect.x + Math.max(1, rect.w) + tolerance &&
        y >= rect.y - tolerance &&
        y < rect.y + Math.max(1, rect.h) + tolerance
    );
}

function topmostAt(state: EditorState, x: number, y: number, tolerance: number): string | undefined {
    const elements = state.layout.elements;
    const options = measureOptions(state);
    for (let i = elements.length - 1; i >= 0; i--) {
        const element = elements[i];
        if (element.id !== undefined && contains(elementBounds(element, options), x, y, tolerance)) {
            return element.id;
        }
    }
    return undefined;
}

function handlePosition(rect: Rect, handle: Handle): { x: number; y: number } {
    const x = handle.includes('w') ? rect.x : handle.includes('e') ? rect.x + rect.w : rect.x + rect.w / 2;
    const y = handle.includes('n') ? rect.y : handle.includes('s') ? rect.y + rect.h : rect.y + rect.h / 2;
    return { x, y };
}

function linePoints(element: LayoutElement, offset: { x: number; y: number }): { x: number; y: number }[] {
    return element.type === 'line'
        ? [
              { x: element.x1 + offset.x, y: element.y1 + offset.y },
              { x: element.x2 + offset.x, y: element.y2 + offset.y },
          ]
        : [];
}

function paint(canvas: HTMLCanvasElement, raster: Raster, zoom: number): void {
    canvas.width = raster.width * zoom;
    canvas.height = raster.height * zoom;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
        return;
    }
    context.imageSmoothingEnabled = false;
    const image = new ImageData(rasterToRgba(raster), raster.width, raster.height);
    if (zoom === 1) {
        context.putImageData(image, 0, 0);
        return;
    }
    const source = document.createElement('canvas');
    source.width = raster.width;
    source.height = raster.height;
    source.getContext('2d', { willReadFrequently: true })?.putImageData(image, 0, 0);
    context.drawImage(source, 0, 0, raster.width * zoom, raster.height * zoom);
}

/**
 * Drawing area: the preview raster in its own canvas, above it a layer with selection frames, handles and guides.
 * Click selects, Shift adds or removes, a click into the empty area clears the selection; dragging moves, the
 * handles resize, the end points of a line move one by one.
 *
 * @param props state, dispatch, raster and size
 * @returns the drawing area
 */
export default function EditorCanvas(props: EditorCanvasProps): React.JSX.Element {
    const { state, dispatch, raster, canvasRef } = props;
    const theme = useTheme();
    const zoom = state.zoom;
    const width = raster?.width ?? props.width;
    const height = raster?.height ?? props.height;
    const dragRef = useRef<DragState | null>(null);
    const overlayRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas && raster) {
            paint(canvas, raster, zoom);
        }
    }, [raster, zoom, canvasRef]);

    const toLabel = (event: React.PointerEvent): { x: number; y: number } => {
        const rect = overlayRef.current?.getBoundingClientRect();
        return {
            x: Math.floor((event.clientX - (rect?.left ?? 0)) / zoom),
            y: Math.floor((event.clientY - (rect?.top ?? 0)) / zoom),
        };
    };

    const startDrag = (event: React.PointerEvent, drag: Drag): void => {
        gestureCounter += 1;
        dragRef.current = {
            drag,
            key: `pointer-${gestureCounter}`,
            startX: event.clientX,
            startY: event.clientY,
            moved: false,
        };
        overlayRef.current?.setPointerCapture(event.pointerId);
    };

    const onPointerDown = (event: React.PointerEvent): void => {
        if (event.button !== 0) {
            return;
        }
        event.preventDefault();
        overlayRef.current?.focus();
        const target = event.target as Element;
        const handle = target.getAttribute('data-handle') as Handle | null;
        const handleId = target.getAttribute('data-element');
        if (handleId && handle) {
            startDrag(event, { kind: 'resize', id: handleId, handle });
            return;
        }
        const point = target.getAttribute('data-point');
        if (handleId && point) {
            startDrag(event, { kind: 'point', id: handleId, point: point === '1' ? 1 : 2 });
            return;
        }
        const { x, y } = toLabel(event);
        const tolerance = Math.max(1, Math.ceil(3 / zoom));
        const inSelection = state.selection.filter(id => {
            const rect = absoluteBounds(state, id);
            return rect ? contains(rect, x, y, tolerance) : false;
        });
        if (inSelection.length > 0 && !event.shiftKey) {
            startDrag(event, { kind: 'move', ids: [...state.selection] });
            return;
        }
        const hit = topmostAt(state, x, y, tolerance);
        if (!hit) {
            if (!event.shiftKey) {
                dispatch({ type: 'select', ids: [] });
            }
            return;
        }
        if (event.shiftKey) {
            dispatch({ type: 'select', ids: [hit], mode: 'toggle' });
            return;
        }
        dispatch({ type: 'select', ids: [hit] });
        startDrag(event, { kind: 'move', ids: [hit] });
    };

    const onPointerMove = (event: React.PointerEvent): void => {
        const current = dragRef.current;
        if (!current) {
            return;
        }
        const screenDx = event.clientX - current.startX;
        const screenDy = event.clientY - current.startY;
        if (!current.moved && Math.abs(screenDx) < DRAG_THRESHOLD_PX && Math.abs(screenDy) < DRAG_THRESHOLD_PX) {
            return;
        }
        current.moved = true;
        const dx = Math.round(screenDx / zoom);
        const dy = Math.round(screenDy / zoom);
        const drag = current.drag;
        if (drag.kind === 'move') {
            dispatch({ type: 'move', ids: drag.ids, dx, dy, gesture: current.key });
        } else if (drag.kind === 'resize') {
            dispatch({ type: 'resize', id: drag.id, handle: drag.handle, dx, dy, gesture: current.key });
        } else {
            dispatch({ type: 'moveLinePoint', id: drag.id, point: drag.point, dx, dy, gesture: current.key });
        }
    };

    const onPointerUp = (event: React.PointerEvent): void => {
        const current = dragRef.current;
        dragRef.current = null;
        if (overlayRef.current?.hasPointerCapture(event.pointerId)) {
            overlayRef.current.releasePointerCapture(event.pointerId);
        }
        if (current?.moved) {
            dispatch({ type: 'endGesture' });
        }
    };

    const accent = theme.palette.primary.main;
    const guideColor = theme.palette.secondary.main;
    const single = state.selection.length === 1 ? state.selection[0] : undefined;
    const singleElement = single ? findElement(state.layout.elements, single) : undefined;
    const singleLocked = single ? isLocked(state.layout.elements, single) : true;

    return (
        <Box sx={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
            <Box
                sx={{
                    position: 'relative',
                    width: width * zoom,
                    height: height * zoom,
                    outline: `1px solid ${theme.palette.divider}`,
                    backgroundColor: '#ffffff',
                }}
            >
                <canvas
                    ref={canvasRef}
                    data-testid="editor-preview"
                    width={width * zoom}
                    height={height * zoom}
                    style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        width: width * zoom,
                        height: height * zoom,
                        imageRendering: 'pixelated',
                    }}
                />
                <div
                    ref={overlayRef}
                    data-testid="editor-overlay"
                    tabIndex={-1}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    style={{
                        position: 'absolute',
                        inset: 0,
                        touchAction: 'none',
                        outline: 'none',
                        cursor: 'default',
                    }}
                >
                    <svg
                        width={width * zoom}
                        height={height * zoom}
                        style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}
                    >
                        {props.centerCross ? (
                            <g
                                data-testid="editor-center-cross"
                                pointerEvents="none"
                                stroke={theme.palette.text.disabled}
                                strokeOpacity={0.45}
                                strokeWidth={1}
                                strokeDasharray="2 4"
                            >
                                <line
                                    x1={Math.floor(width / 2) * zoom}
                                    x2={Math.floor(width / 2) * zoom}
                                    y1={0}
                                    y2={height * zoom}
                                />
                                <line
                                    x1={0}
                                    x2={width * zoom}
                                    y1={Math.floor(height / 2) * zoom}
                                    y2={Math.floor(height / 2) * zoom}
                                />
                            </g>
                        ) : null}
                        {(props.placeholders?.ids ?? []).map(id => {
                            const rect = absoluteBounds(state, id);
                            if (!rect) {
                                return null;
                            }
                            return (
                                <g
                                    key={`ph-${id}`}
                                    data-testid="editor-ai-placeholder"
                                    pointerEvents="none"
                                >
                                    <rect
                                        x={rect.x * zoom}
                                        y={rect.y * zoom}
                                        width={Math.max(1, rect.w) * zoom}
                                        height={Math.max(1, rect.h) * zoom}
                                        fill="#9e9e9e"
                                        fillOpacity={0.55}
                                    />
                                    <text
                                        x={(rect.x + rect.w / 2) * zoom}
                                        y={(rect.y + rect.h / 2) * zoom}
                                        textAnchor="middle"
                                        dominantBaseline="middle"
                                        fill="#212121"
                                        fontSize={12}
                                    >
                                        {props.placeholders!.text}
                                    </text>
                                </g>
                            );
                        })}
                        {state.selection.map(id => {
                            const rect = absoluteBounds(state, id);
                            if (!rect) {
                                return null;
                            }
                            return (
                                <rect
                                    key={id}
                                    x={rect.x * zoom - 0.5}
                                    y={rect.y * zoom - 0.5}
                                    width={Math.max(1, rect.w) * zoom + 1}
                                    height={Math.max(1, rect.h) * zoom + 1}
                                    fill="transparent"
                                    stroke={accent}
                                    strokeWidth={1}
                                    strokeDasharray={isLocked(state.layout.elements, id) ? '2 2' : '4 2'}
                                    style={{ cursor: 'move' }}
                                />
                            );
                        })}
                        {state.guides.map((guide, index) =>
                            guide.axis === 'x' ? (
                                <line
                                    key={`g${index}`}
                                    x1={guide.pos * zoom}
                                    x2={guide.pos * zoom}
                                    y1={0}
                                    y2={height * zoom}
                                    stroke={guideColor}
                                    strokeWidth={1}
                                    pointerEvents="none"
                                />
                            ) : (
                                <line
                                    key={`g${index}`}
                                    y1={guide.pos * zoom}
                                    y2={guide.pos * zoom}
                                    x1={0}
                                    x2={width * zoom}
                                    stroke={guideColor}
                                    strokeWidth={1}
                                    pointerEvents="none"
                                />
                            ),
                        )}
                        {single && singleElement && !singleLocked && singleElement.type === 'line'
                            ? linePoints(singleElement, parentOffset(state.layout.elements, single)).map(
                                  (point, index) => (
                                      <circle
                                          key={`p${index}`}
                                          data-element={single}
                                          data-point={String(index + 1)}
                                          cx={(point.x + 0.5) * zoom}
                                          cy={(point.y + 0.5) * zoom}
                                          r={HANDLE_PX / 2}
                                          fill={theme.palette.background.paper}
                                          stroke={accent}
                                          style={{ cursor: 'crosshair' }}
                                      />
                                  ),
                              )
                            : null}
                        {single && singleElement && !singleLocked && singleElement.type !== 'line'
                            ? HANDLES.map(handle => {
                                  const rect = absoluteBounds(state, single);
                                  if (!rect) {
                                      return null;
                                  }
                                  const position = handlePosition(rect, handle);
                                  return (
                                      <rect
                                          key={handle}
                                          data-element={single}
                                          data-handle={handle}
                                          x={position.x * zoom - HANDLE_PX / 2}
                                          y={position.y * zoom - HANDLE_PX / 2}
                                          width={HANDLE_PX}
                                          height={HANDLE_PX}
                                          fill={theme.palette.background.paper}
                                          stroke={accent}
                                          style={{ cursor: HANDLE_CURSORS[handle] }}
                                      />
                                  );
                              })
                            : null}
                    </svg>
                </div>
            </Box>
            {props.loading ? (
                <CircularProgress
                    size={20}
                    sx={{ position: 'absolute', right: 4, top: 4 }}
                />
            ) : null}
            {props.message ? (
                <Alert
                    severity="warning"
                    sx={{ mt: 1, lineHeight: 1.4 }}
                >
                    {props.message}
                </Alert>
            ) : null}
        </Box>
    );
}

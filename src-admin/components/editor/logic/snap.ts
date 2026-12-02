import type { Handle, Rect } from './geometry';

/** Guide line shown while snapping: a vertical line at `pos` for axis `x`, a horizontal one for axis `y`. */
export interface Guide {
    axis: 'x' | 'y';
    pos: number;
}

/** Inputs for snapping. */
export interface SnapOptions {
    /** Grid size in pixels; 0 or 1 switches the grid off. */
    grid: number;
    /** Label size (edges and centre are snap targets). */
    labelSize: { w: number; h: number };
    /** Bounding rectangles of the other elements (edges and centres are snap targets). */
    others: readonly Rect[];
    /** Snap distance to edges and centres in pixels. */
    threshold?: number;
}

/** Corrected move or resize distance and the guides to show. */
export interface SnapResult {
    dx: number;
    dy: number;
    guides: Guide[];
}

/** Default snap distance to edges and centres. */
export const SNAP_THRESHOLD = 4;

type Axis = 'x' | 'y';

function targets(axis: Axis, options: SnapOptions): number[] {
    const size = axis === 'x' ? options.labelSize.w : options.labelSize.h;
    const result = [0, Math.floor(size / 2), size];
    for (const rect of options.others) {
        const start = axis === 'x' ? rect.x : rect.y;
        const extent = axis === 'x' ? rect.w : rect.h;
        if (extent > 1) {
            result.push(start, start + Math.floor(extent / 2), start + extent);
        } else {
            result.push(start);
        }
    }
    return result;
}

function nearest(
    edges: readonly number[],
    candidates: readonly number[],
    threshold: number,
): { delta: number; pos: number } | undefined {
    let best: { delta: number; pos: number } | undefined;
    for (const edge of edges) {
        for (const target of candidates) {
            const delta = target - edge;
            if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) {
                best = { delta, pos: target };
            }
        }
    }
    return best;
}

function gridDelta(pos: number, grid: number): number {
    return grid > 1 ? Math.round(pos / grid) * grid - pos : 0;
}

function snapAxis(
    axis: Axis,
    edges: readonly number[],
    gridEdge: number,
    options: SnapOptions,
    guides: Guide[],
): number {
    const hit = nearest(edges, targets(axis, options), options.threshold ?? SNAP_THRESHOLD);
    if (hit) {
        guides.push({ axis, pos: hit.pos });
        return hit.delta;
    }
    return gridDelta(gridEdge, options.grid);
}

/**
 * Snaps a move: edges and centre of the moved rectangle snap to label edges and centre and to edges and centres of
 * other elements within the threshold; otherwise the left/top edge snaps to the grid.
 *
 * @param rect bounding rectangle before the move
 * @param dx wanted horizontal distance
 * @param dy wanted vertical distance
 * @param options grid, label size, other elements
 * @returns corrected distances and guides
 */
export function snapMove(rect: Rect, dx: number, dy: number, options: SnapOptions): SnapResult {
    const guides: Guide[] = [];
    const x = rect.x + Math.round(dx);
    const y = rect.y + Math.round(dy);
    const ddx = snapAxis('x', [x, x + Math.floor(rect.w / 2), x + rect.w], x, options, guides);
    const ddy = snapAxis('y', [y, y + Math.floor(rect.h / 2), y + rect.h], y, options, guides);
    return { dx: Math.round(dx) + ddx, dy: Math.round(dy) + ddy, guides };
}

/**
 * Snaps a resize: only the dragged edges snap (to targets within the threshold, else to the grid).
 *
 * @param rect bounding rectangle before the resize
 * @param handle dragged handle
 * @param dx wanted horizontal drag distance
 * @param dy wanted vertical drag distance
 * @param options grid, label size, other elements
 * @returns corrected distances and guides
 */
export function snapResize(rect: Rect, handle: Handle, dx: number, dy: number, options: SnapOptions): SnapResult {
    const guides: Guide[] = [];
    let ddx = 0;
    let ddy = 0;
    if (handle.includes('e') || handle.includes('w')) {
        const edge = handle.includes('e') ? rect.x + rect.w + Math.round(dx) : rect.x + Math.round(dx);
        ddx = snapAxis('x', [edge], edge, options, guides);
    }
    if (handle.includes('n') || handle.includes('s')) {
        const edge = handle.includes('s') ? rect.y + rect.h + Math.round(dy) : rect.y + Math.round(dy);
        ddy = snapAxis('y', [edge], edge, options, guides);
    }
    return { dx: Math.round(dx) + ddx, dy: Math.round(dy) + ddy, guides };
}

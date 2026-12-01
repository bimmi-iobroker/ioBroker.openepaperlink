import type { FirmwareElement } from './compiler';

/** Direction an arrow points to. */
export type ArrowDirection = 'up' | 'down' | 'left' | 'right';

type Color = number | string;

interface Frame {
    x: number;
    y: number;
    w: number;
    h: number;
    direction: ArrowDirection;
}

function crossLength(frame: Frame): number {
    return frame.direction === 'up' || frame.direction === 'down' ? frame.w : frame.h;
}

function mainLength(frame: Frame): number {
    return frame.direction === 'up' || frame.direction === 'down' ? frame.h : frame.w;
}

function framePoint(frame: Frame, u: number, v: number): [number, number] {
    switch (frame.direction) {
        case 'up':
            return [frame.x + u, frame.y + v];
        case 'down':
            return [frame.x + u, frame.y + frame.h - 1 - v];
        case 'left':
            return [frame.x + v, frame.y + u];
        default:
            return [frame.x + frame.w - 1 - v, frame.y + u];
    }
}

function frameBox(frame: Frame, u: number, v: number, du: number, dv: number): [number, number, number, number] {
    switch (frame.direction) {
        case 'up':
            return [frame.x + u, frame.y + v, du, dv];
        case 'down':
            return [frame.x + u, frame.y + frame.h - v - dv, du, dv];
        case 'left':
            return [frame.x + v, frame.y + u, dv, du];
        default:
            return [frame.x + frame.w - v - dv, frame.y + u, dv, du];
    }
}

function triangle(points: [number, number][], color: Color): FirmwareElement {
    return { triangle: [...points.flat().map(Math.round), color] };
}

/**
 * Arrow made of a triangle and a box inside the box `x, y, w, h`, as in the probe of stage 0. For an upward arrow in
 * a 68 x 68 box the tip lies 12 px below the top edge, the triangle base 30 px below it with a half width of 15 px,
 * the shaft is 10 px wide and ends 54 px below the top edge; other sizes scale these ratios, other directions mirror
 * (down) or turn (left, right) the upward arrow pixel by pixel.
 *
 * @param x - left
 * @param y - top
 * @param w - width
 * @param h - height
 * @param direction - direction of the tip
 * @param color - firmware colour
 */
export function arrowShapes(
    x: number,
    y: number,
    w: number,
    h: number,
    direction: ArrowDirection,
    color: Color,
): FirmwareElement[] {
    const frame: Frame = { x, y, w, h, direction };
    const cross = crossLength(frame);
    const length = mainLength(frame);
    const centre = Math.floor(cross / 2);
    const tip = Math.round((length * 12) / 68);
    const base = Math.round((length * 30) / 68);
    const end = Math.round((length * 54) / 68);
    const half = Math.round((cross * 15) / 68);
    const shaft = Math.max(1, Math.round((cross * 5) / 68));
    const result: FirmwareElement[] = [
        triangle(
            [
                framePoint(frame, centre, tip),
                framePoint(frame, centre - half, base),
                framePoint(frame, centre + half, base),
            ],
            color,
        ),
    ];
    if (end > base) {
        result.push({ box: [...frameBox(frame, centre - shaft, base, 2 * shaft, end - base), color] });
    }
    return result;
}

/**
 * Caret (a lone triangle, like the `menu-*` symbols) inside the box `x, y, w, h`: tip 10/24, base 15/24 of the box
 * from the leading edge, half width 5/24.
 *
 * @param x - left
 * @param y - top
 * @param w - width
 * @param h - height
 * @param direction - direction of the tip
 * @param color - firmware colour
 */
export function caretShapes(
    x: number,
    y: number,
    w: number,
    h: number,
    direction: ArrowDirection,
    color: Color,
): FirmwareElement[] {
    const frame: Frame = { x, y, w, h, direction };
    const cross = crossLength(frame);
    const length = mainLength(frame);
    const centre = Math.floor(cross / 2);
    const tip = Math.round((length * 10) / 24);
    const base = Math.round((length * 15) / 24);
    const half = Math.round((cross * 5) / 24);
    return [
        triangle(
            [
                framePoint(frame, centre, tip),
                framePoint(frame, centre - half, base),
                framePoint(frame, centre + half, base),
            ],
            color,
        ),
    ];
}

/**
 * Arrow of `arrowShapes` turned clockwise by `degrees` around the centre of the box (used for diagonal arrows): the
 * triangle plus the shaft as two triangles.
 *
 * @param x - left
 * @param y - top
 * @param w - width
 * @param h - height
 * @param degrees - clockwise turn from upwards, e.g. 45 for up right
 * @param color - firmware colour
 */
export function turnedArrowShapes(
    x: number,
    y: number,
    w: number,
    h: number,
    degrees: number,
    color: Color,
): FirmwareElement[] {
    const side = Math.min(w, h);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const angle = (degrees * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const turn = (u: number, v: number): [number, number] => [cx + u * cos - v * sin, cy + u * sin + v * cos];
    const top = -side / 2;
    const tip = top + (side * 12) / 68;
    const base = top + (side * 30) / 68;
    const end = top + (side * 54) / 68;
    const half = (side * 15) / 68;
    const shaft = Math.max(1, (side * 5) / 68);
    const corners = [turn(-shaft, base), turn(shaft, base), turn(shaft, end), turn(-shaft, end)];
    return [
        triangle([turn(0, tip), turn(-half, base), turn(half, base)], color),
        triangle([corners[0], corners[1], corners[2]], color),
        triangle([corners[0], corners[2], corners[3]], color),
    ];
}

/**
 * Diamond outline inside the box `x, y, w, h`: the corners lie on the middles of the box edges (right and bottom
 * corner on `x + w` and `y + h`), drawn as two filled triangles in `color` and an inner diamond 3 px smaller in
 * `background`.
 *
 * @param x - left
 * @param y - top
 * @param w - width
 * @param h - height
 * @param color - firmware colour of the outline
 * @param background - firmware colour inside
 */
export function diamondShapes(
    x: number,
    y: number,
    w: number,
    h: number,
    color: Color,
    background: Color,
): FirmwareElement[] {
    const cx = x + Math.floor(w / 2);
    const cy = y + Math.floor(h / 2);
    const diamond = (inset: number, fill: Color): FirmwareElement[] => {
        const left: [number, number] = [x + inset, cy];
        const top: [number, number] = [cx, y + inset];
        const right: [number, number] = [x + w - inset, cy];
        const bottom: [number, number] = [cx, y + h - inset];
        return [triangle([left, top, right], fill), triangle([left, right, bottom], fill)];
    };
    return [...diamond(0, color), ...diamond(3, background)];
}

const DIRECT: Record<string, ArrowDirection> = {
    'arrow-up': 'up',
    'arrow-down': 'down',
    'arrow-left': 'left',
    'arrow-right': 'right',
    'trending-neutral': 'right',
};

const TURNED: Record<string, number> = {
    'arrow-top-right': 45,
    'trending-up': 45,
    'arrow-bottom-right': 135,
    'trending-down': 135,
};

const CARETS: Record<string, ArrowDirection> = {
    'menu-up': 'up',
    'menu-down': 'down',
    'menu-left': 'left',
    'menu-right': 'right',
};

/** Symbol names that have a shape replacement when the symbol font is missing on an AP. */
export const SHAPE_SYMBOLS: string[] = [...Object.keys(DIRECT), ...Object.keys(TURNED), ...Object.keys(CARETS)];

/**
 * Shape replacement of a known arrow or trend symbol inside the square box `x, y, size, size`, or `undefined` for
 * other names.
 *
 * @param name - symbol name, e.g. `arrow-up`
 * @param x - left
 * @param y - top
 * @param size - side of the box
 * @param color - firmware colour
 */
export function symbolShapes(
    name: string,
    x: number,
    y: number,
    size: number,
    color: Color,
): FirmwareElement[] | undefined {
    if (DIRECT[name]) {
        return arrowShapes(x, y, size, size, DIRECT[name], color);
    }
    if (TURNED[name] !== undefined) {
        return turnedArrowShapes(x, y, size, size, TURNED[name], color);
    }
    if (CARETS[name]) {
        return caretShapes(x, y, size, size, CARETS[name], color);
    }
    return undefined;
}

import type { ImageElement, Layout, LayoutElement, ParamDef, QrOptions } from '../../../../packages/render/src/model';
import {
    minQrSide,
    QR_GOOD_SCALE,
    qrModules,
    qrReferenceContent,
    secretParamKeys,
    secretStateIds,
    withExamplePassword,
} from '../../../../packages/render/src/qr';
import type { Handle, Rect } from './geometry';
import { placeholder, suggestParamKey } from './params';

const NEW_LINK = 'https://example.org';
const EXAMPLE_NETWORK = 'Guest';
const OPEN_NETWORK = 'open';

/**
 * Smallest side of a code in the editor: 3 px per module, contents from parameters and states count like an example.
 *
 * @param qr settings of the code
 * @returns pixels
 */
export function qrMinSide(qr: QrOptions): number {
    return minQrSide(qrReferenceContent(qr));
}

/** Size of a code in its box and how readable that is. */
export interface QrFit {
    rating: 'good' | 'small';
    /** Modules per side without margin; 0 when the content fits in no code. */
    size: number;
    /** Pixels per module. */
    scale: number;
    /** Smallest side that is well readable. */
    min: number;
}

/** Width and height in pixels. */
export interface Sides {
    w: number;
    h: number;
}

type CodeElement = ImageElement & { qr: QrOptions };

function placedCodes(
    elements: readonly LayoutElement[],
    tag: Sides,
    dx = 0,
    dy = 0,
): (Sides & { code: CodeElement })[] {
    const seen = (start: number, side: number, limit: number): number =>
        Math.max(0, Math.min(limit, Math.round(start) + Math.round(side)) - Math.max(0, Math.round(start)));
    return elements.flatMap(element => {
        if (element.type === 'group') {
            return placedCodes(element.elements, tag, dx + element.x, dy + element.y);
        }
        return element.type === 'image' && element.qr
            ? [
                  {
                      code: element as CodeElement,
                      w: seen(element.x + dx, element.w, tag.w),
                      h: seen(element.y + dy, element.h, tag.h),
                  },
              ]
            : [];
    });
}

/**
 * Part of a code element that is on the tag; the rest beyond the edge is not drawn.
 *
 * @param layout layout of the editor
 * @param id element id
 * @param tag size of the tag
 * @returns sides of that part
 */
export function visibleSides(layout: Layout, id: string, tag: Sides): Sides {
    const found = placedCodes(layout.elements, tag).find(({ code }) => code.id === id);
    return { w: found?.w ?? 0, h: found?.h ?? 0 };
}

/**
 * Readability of the code of an element.
 *
 * @param element image element with a code
 * @param sides part of the element that is on the tag
 * @returns size and rating
 */
export function qrFit(element: CodeElement, sides: Sides): QrFit {
    const code = qrModules(qrReferenceContent(element.qr), sides.w, sides.h);
    const scale = code?.scale ?? 0;
    return {
        rating: scale >= QR_GOOD_SCALE ? 'good' : 'small',
        size: code?.size ?? 0,
        scale,
        min: qrMinSide(element.qr),
    };
}

/**
 * New QR code with a link.
 *
 * @param at position
 * @param at.x left
 * @param at.y top
 * @param instance instance, e.g. `openepaperlink.0`
 * @returns element without id
 */
export function newQrElement(at: { x: number; y: number }, instance: string): ImageElement & { qr: QrOptions } {
    const qr: QrOptions = { kind: 'text', text: NEW_LINK };
    const side = qrMinSide(qr);
    return { type: 'image', x: at.x, y: at.y, w: side, h: side, adapter: instance, path: '', qr };
}

function replaceElement(
    elements: readonly LayoutElement[],
    id: string,
    change: (element: LayoutElement) => LayoutElement,
): LayoutElement[] {
    return elements.map(element => {
        if (element.id === id) {
            return change(element);
        }
        return element.type === 'group'
            ? { ...element, elements: replaceElement(element.elements, id, change) }
            : element;
    });
}

/**
 * Changes a code between link and Wi-Fi access. A Wi-Fi code gets its parameters (name, encryption, secret password),
 * existing ones are used again; a box that is too small grows.
 *
 * @param layout layout of the editor
 * @param id element id
 * @param kind new kind
 * @returns changed parts of the layout
 */
export function switchQrKind(
    layout: Layout,
    id: string,
    kind: QrOptions['kind'],
): Pick<Layout, 'elements' | 'params' | 'testValues'> {
    let params: ParamDef[] | undefined = layout.params;
    let testValues = layout.testValues;
    let qr: QrOptions = { kind: 'text', text: NEW_LINK };
    if (kind === 'wifi') {
        const bind = (def: ParamDef): string => {
            const known = params?.find(param => param.key === def.key);
            if (known && (known.type ?? 'string') === 'string' && known.secret === def.secret) {
                return placeholder(def.key);
            }
            const key = suggestParamKey(def.key, params);
            params = [...(params ?? []), { ...def, key }];
            if (def.key === 'ssid') {
                testValues = { ...testValues, [`param.${key}`]: EXAMPLE_NETWORK };
            }
            return placeholder(key);
        };
        qr = {
            kind,
            ssid: bind({ key: 'ssid', type: 'string' }),
            security: bind({ key: 'security', type: 'string', default: 'WPA' }),
            password: bind({ key: 'password', type: 'string', secret: true }),
        };
    }
    const side = qrMinSide(qr);
    const elements = replaceElement(layout.elements, id, element =>
        element.type === 'image'
            ? { ...element, w: Math.max(element.w, side), h: Math.max(element.h, side), qr }
            : element,
    );
    return { elements, params, testValues };
}

/** Where the password of a Wi-Fi code comes from. */
export type PasswordSource = 'state' | 'param' | 'none';

/**
 * Source of the password of a code.
 *
 * @param qr settings of the code
 * @returns source
 */
export function passwordSource(qr: QrOptions): PasswordSource {
    if (qr.password === undefined) {
        return 'none';
    }
    return qr.password.includes('state:') ? 'state' : 'param';
}

/**
 * State id a password comes from.
 *
 * @param qr settings of the code
 * @returns state id (or `{{param.x}}`), empty when none is chosen
 */
export function stateOfPassword(qr: QrOptions): string {
    return /^\s*\{\{\s*state:\s*(.*?)\s*\}\}\s*$/.exec(qr.password ?? '')?.[1] ?? '';
}

/**
 * Takes the password of a code from a secret parameter; a known one is used again.
 *
 * @param layout layout of the editor
 * @param id element id
 * @returns changed parts of the layout
 */
export function bindPassword(layout: Layout, id: string): Pick<Layout, 'elements' | 'params'> {
    const known = (layout.params ?? []).find(def => def.secret === true);
    const key = known?.key ?? suggestParamKey('password', layout.params);
    const elements = replaceElement(layout.elements, id, element =>
        element.type === 'image' && element.qr
            ? { ...element, qr: { ...element.qr, password: placeholder(key) } }
            : element,
    );
    const added: ParamDef = { key, type: 'string', secret: true };
    return { elements, params: known ? layout.params : [...(layout.params ?? []), added] };
}

/**
 * Changes where the password of a code comes from. Without one the network is open, and the encryption follows.
 *
 * @param layout layout of the editor
 * @param id element id
 * @param source new source
 * @returns changed parts of the layout
 */
export function withPasswordSource(
    layout: Layout,
    id: string,
    source: PasswordSource,
): Pick<Layout, 'elements' | 'params'> {
    const bound = source === 'param' ? bindPassword(layout, id) : { elements: layout.elements, params: layout.params };
    const hasSecurity = (layout.params ?? []).some(def => def.key === 'security' && !def.secret);
    const elements = replaceElement(bound.elements, id, element => {
        if (element.type !== 'image' || !element.qr) {
            return element;
        }
        const { password, ...qr } = element.qr;
        if (source === 'none') {
            return { ...element, qr: { ...qr, security: OPEN_NETWORK } };
        }
        const security = qr.security === OPEN_NETWORK ? (hasSecurity ? placeholder('security') : 'WPA') : qr.security;
        return { ...element, qr: { ...qr, security, password: source === 'state' ? '{{state:}}' : password } };
    });
    return { elements, params: bound.params };
}

/**
 * Shortens a drag of a handle so that a code does not get smaller than allowed. A code that is already smaller can
 * only grow.
 *
 * @param rect box before the drag
 * @param handle dragged handle
 * @param dx horizontal drag distance
 * @param dy vertical drag distance
 * @param min smallest side
 * @returns allowed distances
 */
export function limitQrDrag(
    rect: Rect,
    handle: Handle,
    dx: number,
    dy: number,
    min: number,
): { dx: number; dy: number } {
    const spareX = Math.max(0, rect.w - min);
    const spareY = Math.max(0, rect.h - min);
    return {
        dx: handle.includes('w') ? Math.min(dx, spareX) : handle.includes('e') ? Math.max(dx, 0 - spareX) : dx,
        dy: handle.includes('n') ? Math.min(dy, spareY) : handle.includes('s') ? Math.max(dy, 0 - spareY) : dy,
    };
}

/**
 * Smallest side a number field of a code accepts.
 *
 * @param current side now
 * @param min smallest side that is well readable
 * @returns pixels
 */
export function sideFloor(current: number, min: number): number {
    return Math.min(current, min);
}

/**
 * Codes with less than 3 px per module; codes that were too small in the stored layout already and got neither smaller
 * nor another content are left out, so that an old layout can still be saved.
 *
 * @param layout layout to save
 * @param saved stored layout
 * @param tag size of the tag
 * @returns element ids
 */
export function smallCodes(layout: Layout, saved: Layout | undefined, tag: Sides): string[] {
    const before = placedCodes(saved?.elements ?? [], tag);
    return placedCodes(layout.elements, tag)
        .filter(({ code, w, h }) => {
            const old = before.find(item => item.code.id === code.id);
            const kept = old && old.w <= w && old.h <= h && JSON.stringify(old.code.qr) === JSON.stringify(code.qr);
            return !kept && qrFit(code, { w, h }).rating === 'small';
        })
        .map(({ code }) => code.id ?? '');
}

/**
 * Layout and states of the preview without passwords: Wi-Fi codes get the example password, and the states a password
 * comes from are neither subscribed nor shown.
 *
 * @param layout layout with parameters filled in
 * @param stateIds state ids of the layout
 * @returns layout and state ids for the preview
 */
export function codeState(layout: Layout, stateIds: readonly string[]): { layout: Layout; stateIds: string[] } {
    const secret = secretStateIds(layout.elements);
    return { layout: withExamplePassword(layout), stateIds: stateIds.filter(id => !secret.includes(id)) };
}

/**
 * Parameters with a test value in the editor: all but the secret ones.
 *
 * @param layout layout of the editor
 * @returns parameter definitions
 */
export function openParams(layout: Layout): ParamDef[] {
    const secret = secretParamKeys(layout);
    return (layout.params ?? []).filter(def => !secret.includes(def.key));
}

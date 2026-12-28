import { encode } from 'uqr';
import { applyParams, applyStates, textStateIds } from './format';
import type { ImageElement, Layout, LayoutElement, ParamDef, QrOptions, StateSnapshot } from './model';

/** White modules around a code (ISO/IEC 18004). */
export const QR_QUIET = 4;
/** Pixels per module from which on a code is well readable; the editor allows nothing smaller. */
export const QR_GOOD_SCALE = 3;
/** Pixels per module down to which a code is drawn at all. */
export const QR_MIN_SCALE = 2;

/** Why a code is not drawn, or only hard to read; never names the content. */
export type QrReason =
    'name missing' | 'password missing' | 'text missing' | 'security not supported' | 'too small' | 'hard to read';

/** Modules of a code (rows of `0` and `1`) with the pixels per module. */
export interface QrModules {
    size: number;
    scale: number;
    modules: string;
}

/** What the compiler did with one QR element, without its content. */
export interface QrReport {
    id: string;
    kind: 'text' | 'wifi';
    /** Place of the drawn code with its margin; missing when nothing was drawn. */
    x?: number;
    y?: number;
    /** Modules per side without margin. */
    size?: number;
    /** Pixels per module. */
    scale?: number;
    reason?: QrReason;
}

type WifiFields = Pick<QrOptions, 'ssid' | 'security' | 'password' | 'hidden'>;

const WHOLE_PARAM = /^\s*\{\{\s*param\.([a-zA-Z0-9_]+)\s*\}\}\s*$/;
const WHOLE_STATE = /^\s*\{\{\s*state:([^{}\s]+)\s*\}\}\s*$/;
const STATE_OF_PARAM = /^\s*\{\{\s*state:\{\{\s*param\.([a-zA-Z0-9_]+)\s*\}\}\s*\}\}\s*$/;
const ANY_PLACEHOLDER = /\{\{\s*state:\{\{[^{}]*\}\}\s*\}\}|\{\{[^{}]*\}\}/g;
const REFERENCE_SSID = 'Beispielnetz';
const REFERENCE_PASS = 'Beispiel-1234567';
const REFERENCE_TEXT_BYTES = 32;

/** Password the editor and previews draw instead of the real one. */
export const QR_EXAMPLE_PASSWORD = REFERENCE_PASS;

function asText(value: unknown): string | undefined {
    return typeof value === 'number' ? String(value) : typeof value === 'string' ? value : undefined;
}

function escapeWifi(text: string): string {
    return text.replace(/[\\;,:"]/g, '\\$&');
}

function wifiType(security: string): { type: 'WPA' | 'WEP' | 'nopass'; wpa3?: boolean } | undefined {
    const name = security.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (['open', 'none', 'nopass', 'off'].includes(name)) {
        return { type: 'nopass' };
    }
    if (/eap|enterprise|8021x|radius/.test(name)) {
        return undefined;
    }
    if (name.includes('wep')) {
        return { type: 'WEP' };
    }
    if (/wpa3|sae/.test(name) && !/wpa2|psk|mixed|transition/.test(name)) {
        return { type: 'WPA', wpa3: true };
    }
    return name === '' || /wpa|psk/.test(name) ? { type: 'WPA' } : undefined;
}

/**
 * Text of a Wi-Fi code (`WIFI:T:WPA;S:<name>;P:<password>;;`). Values of hex characters stay without quotes like in the
 * codes Android makes itself. A network counts as open only when it says so or when there is no password field at all.
 *
 * @param fields - name, encryption and password, placeholders already filled in
 */
export function wifiContent(fields: WifiFields): { content: string } | { reason: QrReason } {
    const ssid = fields.ssid ?? '';
    const security = fields.security?.trim() ?? '';
    if (ssid === '') {
        return { reason: 'name missing' };
    }
    const kind = security === '' && fields.password === undefined ? { type: 'nopass' as const } : wifiType(security);
    if (!kind) {
        return { reason: 'security not supported' };
    }
    const open = kind.type === 'nopass';
    if (!open && !fields.password) {
        return { reason: 'password missing' };
    }
    const parts = [
        `T:${kind.type}`,
        ...('wpa3' in kind && kind.wpa3 ? ['R:1'] : []),
        `S:${escapeWifi(ssid)}`,
        ...(open ? [] : [`P:${escapeWifi(fields.password!)}`]),
        ...(fields.hidden === true ? ['H:true'] : []),
    ];
    return { content: `WIFI:${parts.join(';')};;` };
}

function encodeQr(content: string, ecc: 'L' | 'M'): { size: number; data: boolean[][] } | undefined {
    try {
        return encode(content, { ecc, boostEcc: true, border: 0 });
    } catch {
        return undefined;
    }
}

/**
 * Modules of a code for a box: level M, or L when M has less than 3 px per module and L gives larger ones; then the
 * highest level of the same size. Undefined when no code can hold the content.
 *
 * @param content - text of the code
 * @param w - width of the box in pixels
 * @param h - height of the box in pixels
 */
export function qrModules(content: string, w: number, h: number): QrModules | undefined {
    const side = Math.min(w, h);
    const fit = (ecc: 'L' | 'M'): QrModules | undefined => {
        const code = encodeQr(content, ecc);
        return code
            ? {
                  size: code.size,
                  scale: Math.max(0, Math.floor(side / (code.size + 2 * QR_QUIET))),
                  modules: code.data.map(row => row.map(dark => (dark ? '1' : '0')).join('')).join(''),
              }
            : undefined;
    };
    const medium = fit('M');
    if (medium && medium.scale >= QR_GOOD_SCALE) {
        return medium;
    }
    const low = fit('L');
    return low && low.scale > (medium?.scale ?? -1) ? low : medium;
}

/**
 * Smallest side of a box in which the content has 3 px per module.
 *
 * @param content - text of the code
 */
export function minQrSide(content: string): number {
    const code = encodeQr(content, 'L');
    return code ? (code.size + 2 * QR_QUIET) * QR_GOOD_SCALE : Number.POSITIVE_INFINITY;
}

function isOpenText(text: string | undefined): boolean {
    return text !== undefined && text.includes('{{');
}

/**
 * Content the editor measures a code with: fixed parts as they are; what comes from a parameter or state counts like
 * the reference (name 12, password 16 characters, text at least 32 bytes).
 *
 * @param qr - settings of the code
 */
export function qrReferenceContent(qr: QrOptions): string {
    if (qr.kind === 'wifi') {
        const result = wifiContent({
            ssid: !qr.ssid || isOpenText(qr.ssid) ? REFERENCE_SSID : qr.ssid,
            security: isOpenText(qr.security) ? 'WPA' : qr.security,
            password: qr.password === undefined ? undefined : REFERENCE_PASS,
            hidden: qr.hidden,
        });
        return 'content' in result ? result.content : `WIFI:T:WPA;S:${REFERENCE_SSID};P:${REFERENCE_PASS};;`;
    }
    const text = qr.text ?? '';
    if (text !== '' && !isOpenText(text)) {
        return text;
    }
    const fixed = text.replace(ANY_PLACEHOLDER, '');
    const missing = REFERENCE_TEXT_BYTES - new TextEncoder().encode(fixed).length;
    return fixed + 'x'.repeat(Math.max(8, missing));
}

/**
 * Text of a QR element with its placeholders filled in.
 *
 * @param qr - settings of the code
 * @param params - parameter values without secret ones
 * @param states - all state values, those of the password included
 * @param open - state values for everything but the password
 * @param secrets - values of secret parameters, for layouts that were not instantiated
 */
export function qrContent(
    qr: QrOptions,
    params: Record<string, unknown>,
    states: Record<string, StateSnapshot | undefined>,
    open: Record<string, StateSnapshot | undefined>,
    secrets: Record<string, unknown> = {},
): { content: string } | { reason: QrReason } {
    const fill = (value: unknown): string | undefined => {
        const text = asText(value);
        return text === undefined ? undefined : applyStates(applyParams(text, params), open);
    };
    if (qr.kind !== 'wifi') {
        const content = fill(qr.text) ?? '';
        return content.trim() === '' ? { reason: 'text missing' } : { content };
    }
    let password = asText(qr.password);
    if (password !== undefined && (WHOLE_PARAM.test(password) || STATE_OF_PARAM.test(password))) {
        password = applyParams(password, { ...params, ...secrets });
    }
    if (password !== undefined && WHOLE_STATE.test(password)) {
        password = applyStates(password.trim(), states);
    }
    return wifiContent({ ssid: fill(qr.ssid), security: fill(qr.security), password, hidden: qr.hidden });
}

/**
 * State ids a QR code reads.
 *
 * @param qr - settings of the code
 */
export function qrStateIds(qr: QrOptions): string[] {
    const texts = qr.kind === 'wifi' ? [qr.ssid, qr.security, qr.password] : [qr.text];
    return texts.flatMap(text => textStateIds(asText(text) ?? ''));
}

/**
 * All image elements with a QR code, also inside groups.
 *
 * @param elements - layout elements
 */
export function qrElements(elements: readonly LayoutElement[]): (ImageElement & { qr: QrOptions })[] {
    return (Array.isArray(elements) ? elements : []).flatMap((element: LayoutElement | null) =>
        element?.type === 'group'
            ? qrElements(element.elements)
            : element?.type === 'image' && element.qr
              ? [element as ImageElement & { qr: QrOptions }]
              : [],
    );
}

/**
 * Passwords of all codes as they stand in the layout.
 *
 * @param elements - layout elements
 */
export function qrPasswords(elements: readonly LayoutElement[]): string[] {
    return qrElements(elements).flatMap(element => {
        const text = asText(element.qr.password);
        return text === undefined ? [] : [text];
    });
}

/**
 * True for the only forms a stored password may have: `{{param.x}}`, `{{state:id}}` or `{{state:{{param.x}}}}`.
 *
 * @param text - value of `qr.password`
 */
export function isPasswordPlaceholder(text: string): boolean {
    return WHOLE_PARAM.test(text) || WHOLE_STATE.test(text) || STATE_OF_PARAM.test(text);
}

/**
 * Key of the parameter that names the state of a password (`{{state:{{param.x}}}}`), undefined for other forms.
 *
 * @param text - value of `qr.password`
 */
export function passwordStateParam(text: string): string | undefined {
    return STATE_OF_PARAM.exec(text)?.[1];
}

/**
 * Keys of the secret parameters of a layout: marked with `secret`, or used as the password of a code.
 *
 * @param layout - layout, not instantiated
 */
export function secretParamKeys(layout: Pick<Layout, 'params' | 'elements'>): string[] {
    const params: (ParamDef | null)[] = Array.isArray(layout.params) ? layout.params : [];
    const keys = new Set(params.flatMap(def => (def?.secret === true ? [def.key] : [])));
    for (const text of qrPasswords(layout.elements)) {
        const match = WHOLE_PARAM.exec(text);
        if (match) {
            keys.add(match[1]);
        }
    }
    return [...keys];
}

/**
 * State ids whose value is the password of a code.
 *
 * @param elements - elements of the instantiated layout
 */
export function secretStateIds(elements: readonly LayoutElement[]): string[] {
    const ids = qrPasswords(elements).flatMap(text => (WHOLE_STATE.test(text) ? textStateIds(text) : []));
    return [...new Set(ids)];
}

/**
 * Parameter values without secret ones.
 *
 * @param params - parameter values
 * @param layout - layout, instantiated or not
 */
export function publicParams(
    params: Record<string, unknown>,
    layout: Pick<Layout, 'params' | 'elements'>,
): Record<string, unknown> {
    const secret = secretParamKeys(layout);
    return secret.length === 0
        ? params
        : Object.fromEntries(Object.entries(params).filter(([key]) => !secret.includes(key)));
}

/**
 * Copy of a layout whose Wi-Fi codes have the example password, for previews.
 *
 * @param layout - layout, not changed
 */
export function withExamplePassword(layout: Layout): Layout {
    const replace = (elements: LayoutElement[]): LayoutElement[] =>
        elements.map(element => {
            if (element.type === 'group') {
                return { ...element, elements: replace(element.elements) };
            }
            return element.type === 'image' && element.qr?.password !== undefined
                ? { ...element, qr: { ...element.qr, password: QR_EXAMPLE_PASSWORD } }
                : element;
        });
    return qrPasswords(layout.elements).length === 0 ? layout : { ...layout, elements: replace(layout.elements) };
}

/**
 * State values without those of passwords, for everything outside the codes.
 *
 * @param states - state values
 * @param elements - elements of the instantiated layout
 */
export function publicStates<T>(states: Record<string, T>, elements: readonly LayoutElement[]): Record<string, T> {
    const secret = secretStateIds(elements);
    return secret.length === 0
        ? states
        : Object.fromEntries(Object.entries(states).filter(([id]) => !secret.includes(id)));
}

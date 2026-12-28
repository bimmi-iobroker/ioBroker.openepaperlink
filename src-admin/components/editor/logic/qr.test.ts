import { expect } from 'chai';
import type { ImageElement, Layout, QrOptions } from '../../../../packages/render/src/model';
import { createEditorState, editorReducer } from './editor-state';
import {
    bindPassword,
    codeState,
    limitQrDrag,
    newQrElement,
    openParams,
    passwordSource,
    qrFit,
    qrMinSide,
    sideFloor,
    smallCodes,
    stateOfPassword,
    switchQrKind,
} from './qr';

const SECRET_FIELD = '{{param.password}}';
const WIFI: QrOptions = { kind: 'wifi', ssid: '{{param.ssid}}', security: 'WPA', password: SECRET_FIELD };

function code(side: number, qr: QrOptions = WIFI, id = 'c'): ImageElement & { qr: QrOptions } {
    return { id, type: 'image', x: 10, y: 10, w: side, h: side, adapter: 'openepaperlink.0', path: '', qr };
}

function layoutOf(...elements: Layout['elements']): Layout {
    return { schema: 1, elements };
}

describe('QR code in the editor', () => {
    it('starts as a link code that is large enough', () => {
        const element = newQrElement({ x: 8, y: 16 }, 'openepaperlink.0');
        expect(element).to.deep.include({ type: 'image', x: 8, y: 16, adapter: 'openepaperlink.0', path: '' });
        expect(element.qr?.kind).to.equal('text');
        expect(element.w).to.equal(element.h);
        expect(element.w).to.be.at.least(qrMinSide(element.qr));
    });

    it('creates the parameters of a Wi-Fi code and enlarges a small box', () => {
        const link = newQrElement({ x: 0, y: 0 }, 'openepaperlink.0');
        const layout = { ...layoutOf({ ...link, id: 'c' }), params: [{ key: 'ssid', type: 'string' as const }] };
        const { elements, params } = switchQrKind(layout, 'c', 'wifi');
        expect(params?.map(def => [def.key, def.secret])).to.deep.equal([
            ['ssid', undefined],
            ['security', undefined],
            ['password', true],
        ]);
        const changed = elements[0] as ImageElement;
        expect(changed.qr).to.deep.equal({
            kind: 'wifi',
            ssid: '{{param.ssid}}',
            security: '{{param.security}}',
            password: SECRET_FIELD,
        });
        expect(changed.w).to.be.at.least(111);
        const back = switchQrKind({ ...layout, elements, params }, 'c', 'text');
        expect((back.elements[0] as ImageElement).qr?.kind).to.equal('text');
        expect(back.params).to.deep.equal(params);
    });

    it('never makes a password out of a parameter of another kind', () => {
        const layout = {
            ...layoutOf(code(120, { kind: 'text', text: 'a' })),
            params: [{ key: 'password', default: 'x' }],
        };
        const { elements, params } = switchQrKind(layout, 'c', 'wifi');
        const password = (elements[0] as ImageElement).qr?.password ?? '';
        expect(password).to.not.equal(SECRET_FIELD);
        const key = /param\.(\w+)/.exec(password)?.[1];
        expect(params?.find(def => def.key === key)?.secret).to.equal(true);
    });

    it('knows where the password comes from', () => {
        const stateField = '{{state:0_userdata.0.guest}}';
        const exported = '{{state:{{param.src}}}}';
        const from = (password?: string): string[] => {
            const qr = { ...WIFI, password };
            return [passwordSource(qr), stateOfPassword(qr)];
        };
        expect(from()).to.deep.equal(['none', '']);
        expect(from(SECRET_FIELD)).to.deep.equal(['param', '']);
        expect(from(stateField)).to.deep.equal(['state', '0_userdata.0.guest']);
        expect(from('{{state:}}')).to.deep.equal(['state', '']);
        expect(from(exported)).to.deep.equal(['state', '{{param.src}}']);
    });

    it('binds the password to a secret parameter and uses it again', () => {
        const layout = layoutOf(code(120, { ...WIFI, password: undefined }), code(120, WIFI, 'd'));
        const first = bindPassword(layout, 'c');
        expect(first.params).to.deep.equal([{ key: 'password', type: 'string', secret: true }]);
        expect((first.elements[0] as ImageElement).qr?.password).to.equal(SECRET_FIELD);
        expect(bindPassword({ ...layout, ...first }, 'd').params).to.deep.equal(first.params);
        expect(openParams({ ...layout, params: [{ key: 'a' }, ...first.params!] })).to.deep.equal([{ key: 'a' }]);
    });

    it('rates the readability by the box', () => {
        expect(qrFit(code(111))).to.include({ rating: 'good', scale: 3, min: 111 });
        expect(qrFit(code(110))).to.include({ rating: 'small', scale: 2, min: 111 });
        expect(qrFit(code(40))).to.include({ rating: 'small', scale: 1 });
    });

    it('stops dragging at the smallest size, but lets a small code grow', () => {
        const rect = { x: 0, y: 0, w: 130, h: 130 };
        expect(limitQrDrag(rect, 'se', -50, -5, 111)).to.deep.equal({ dx: -19, dy: -5 });
        expect(limitQrDrag(rect, 'nw', 50, 40, 111)).to.deep.equal({ dx: 19, dy: 19 });
        const small = { x: 0, y: 0, w: 80, h: 80 };
        expect(limitQrDrag(small, 'e', -10, 0, 111)).to.deep.equal({ dx: 0, dy: 0 });
        expect(limitQrDrag(small, 'e', 10, 0, 111)).to.deep.equal({ dx: 10, dy: 0 });
    });

    it('ends number fields at the smallest side, a smaller code may only grow', () => {
        expect(sideFloor(130, 111)).to.equal(111);
        expect(sideFloor(80, 111)).to.equal(80);
    });

    it('keeps the limit when the handle is dragged in the editor', () => {
        const state = createEditorState(layoutOf(code(130)));
        const next = editorReducer(state, { type: 'resize', id: 'c', handle: 'se', dx: -90, dy: -90, snap: false });
        expect(next.layout.elements[0]).to.include({ w: 111, h: 111 });
    });

    it('finds codes that became too small, not those that already were', () => {
        const saved = layoutOf(code(100, WIFI, 'old'), code(120, WIFI, 'new'));
        const group = { type: 'group' as const, id: 'g', x: 0, y: 0, elements: [code(90, WIFI, 'inner')] };
        const now = layoutOf(code(99, WIFI, 'old'), code(105, WIFI, 'new'), group);
        expect(smallCodes(now, saved)).to.deep.equal(['new', 'inner']);
        expect(smallCodes(now, undefined)).to.deep.equal(['old', 'new', 'inner']);
    });

    it('takes the password away from the values and the picture of the preview', () => {
        const state = '{{state:0_userdata.0.guest}}';
        const layout = {
            ...layoutOf(code(120, { ...WIFI, ssid: '{{state:a.0.name}}', password: state })),
            params: [{ key: 'password', type: 'string' as const, secret: true as const }],
        };
        const shown = codeState(layout, ['a.0.name', '0_userdata.0.guest']);
        expect(shown.stateIds).to.deep.equal(['a.0.name']);
        expect((shown.layout.elements[0] as ImageElement).qr?.password).to.equal('Beispiel-1234567');
        const plain = layoutOf({ type: 'box', x: 0, y: 0, w: 5, h: 5 });
        expect(codeState(plain, ['x']).layout).to.equal(plain);
    });
});

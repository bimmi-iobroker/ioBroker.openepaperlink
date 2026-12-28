import { expect } from 'chai';
import jsQR from 'jsqr';
import type { Rgb } from './colors';
import type { CompileContext } from './compiler';
import { exportLayout, importLayout } from './exchange';
import type { ImageElement, Layout, LayoutElement, QrOptions, StateSnapshot } from './model';
import { instantiate, ParamError } from './params';
import {
    minQrSide,
    publicStates,
    qrModules,
    qrReferenceContent,
    secretParamKeys,
    secretStateIds,
    wifiContent,
    qrPasswords,
    withExamplePassword,
    QR_EXAMPLE_PASSWORD,
} from './qr';
import type { Raster } from './raster';
import { renderLayout } from './render';
import { elementStateIds } from './resolve';
import { cleanSecrets, secretOutsideCode } from './secrets';
import { collectHistoryRequests } from './chart';

const GIVEN_BY_PARAM = '{{param.password}}';
const SIMPLE = 'abc12345';
const DIGITS = '1234567890';
const PARAM_B = '{{param.b}}';
const STATE_PASS = '{{state:a.0.pass}}';
const STATE_OF_PARAM = '{{state:{{param.pass}}}}';

const BWR: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };
const EXAMPLE_KEY = 'Beispiel-Passwort-4711';

function context(more: Partial<CompileContext> = {}): CompileContext & { renderFonts: Record<string, never> } {
    return { width: 296, height: 128, palette: BWR, fonts: {}, renderFonts: {}, ...more };
}

function qrElement(qr: QrOptions, box: Partial<ImageElement> = {}): ImageElement {
    return { id: 'code', type: 'image', x: 0, y: 0, w: 128, h: 128, adapter: 'openepaperlink.0', path: '', qr, ...box };
}

function layoutOf(...elements: LayoutElement[]): Layout {
    return { schema: 1, id: 'guest', elements };
}

function wifiLayout(more: Partial<Layout> = {}): Layout {
    return {
        ...layoutOf(
            qrElement({
                kind: 'wifi',
                ssid: '{{param.ssid}}',
                security: '{{param.security}}',
                password: GIVEN_BY_PARAM,
            }),
        ),
        params: [
            { key: 'ssid', type: 'string', default: 'Beispiel-Gast' },
            { key: 'security', type: 'string', default: 'WPA2' },
            { key: 'password', type: 'string', secret: true },
        ],
        ...more,
    };
}

function scan(raster: Raster): string | undefined {
    const data = new Uint8ClampedArray(raster.width * raster.height * 4).fill(255);
    raster.indices.forEach((index, i) => data.set(raster.colors[index], i * 4));
    return jsQR(data, raster.width, raster.height)?.data;
}

const state = (val: StateSnapshot['val']): StateSnapshot => ({ val });

describe('QR code', () => {
    describe('Wi-Fi text', () => {
        it('writes name, encryption and password', () => {
            expect(wifiContent({ ssid: 'Beispiel-Gast', security: 'WPA2', password: SIMPLE })).to.deep.equal({
                content: 'WIFI:T:WPA;S:Beispiel-Gast;P:abc12345;;',
            });
        });

        it('masks the special characters in name and password', () => {
            expect(wifiContent({ ssid: 'a;b,c:d"e\\f', security: 'wpa', password: '\\;,:"' })).to.deep.equal({
                content: 'WIFI:T:WPA;S:a\\;b\\,c\\:d\\"e\\\\f;P:\\\\\\;\\,\\:\\";;',
            });
        });

        it('keeps values of hex characters without quotes', () => {
            expect(wifiContent({ ssid: 'CAFE', security: 'wpa2', password: DIGITS })).to.deep.equal({
                content: 'WIFI:T:WPA;S:CAFE;P:1234567890;;',
            });
        });

        it('adds the hidden mark', () => {
            expect(wifiContent({ ssid: 'a', security: 'wpa', password: 'b', hidden: true })).to.deep.equal({
                content: 'WIFI:T:WPA;S:a;P:b;H:true;;',
            });
        });

        const securities: [string | undefined, string][] = [
            ['WPA2-PSK', 'WIFI:T:WPA;S:a;P:b;;'],
            ['wpapsk', 'WIFI:T:WPA;S:a;P:b;;'],
            ['WPA2/WPA3', 'WIFI:T:WPA;S:a;P:b;;'],
            ['WPA3 transition', 'WIFI:T:WPA;S:a;P:b;;'],
            ['WPA3', 'WIFI:T:WPA;R:1;S:a;P:b;;'],
            ['WPA3-SAE', 'WIFI:T:WPA;R:1;S:a;P:b;;'],
            ['WEP', 'WIFI:T:WEP;S:a;P:b;;'],
            ['open', 'WIFI:T:nopass;S:a;;'],
            ['None', 'WIFI:T:nopass;S:a;;'],
            ['', 'WIFI:T:WPA;S:a;P:b;;'],
            [undefined, 'WIFI:T:WPA;S:a;P:b;;'],
        ];
        for (const [security, content] of securities) {
            it(`understands the encryption "${security}"`, () => {
                expect(wifiContent({ ssid: 'a', security, password: 'b' })).to.deep.equal({ content });
            });
        }

        for (const security of ['WPA2-Enterprise', 'wpaeap', '802.1X', 'radius', 'something']) {
            it(`refuses the encryption "${security}"`, () => {
                expect(wifiContent({ ssid: 'a', security, password: 'b' })).to.deep.equal({
                    reason: 'security not supported',
                });
            });
        }

        it('never makes an open network of an empty password', () => {
            expect(wifiContent({ ssid: 'a', password: '' })).to.deep.equal({ reason: 'password missing' });
            expect(wifiContent({ ssid: 'a', security: 'wpa2' })).to.deep.equal({ reason: 'password missing' });
            expect(wifiContent({ ssid: 'a' })).to.deep.equal({ content: 'WIFI:T:nopass;S:a;;' });
        });

        it('needs a name', () => {
            expect(wifiContent({ ssid: '', password: 'b' })).to.deep.equal({ reason: 'name missing' });
        });
    });

    describe('size', () => {
        it('needs 111 px for the reference Wi-Fi network and 99 px for the reference link', () => {
            const wifi = qrReferenceContent({ kind: 'wifi', ssid: '{{param.a}}', password: PARAM_B });
            const link = qrReferenceContent({ kind: 'text', text: '{{param.a}}' });
            expect(new TextEncoder().encode(wifi).length).to.equal(46);
            expect(new TextEncoder().encode(link).length).to.equal(32);
            expect(minQrSide(wifi)).to.equal(111);
            expect(minQrSide(link)).to.equal(99);
        });

        it('counts fixed content as it is', () => {
            const long = `https://example.org/${'a'.repeat(100)}`;
            expect(qrReferenceContent({ kind: 'text', text: long })).to.equal(long);
            expect(minQrSide(long)).to.be.greaterThan(minQrSide('https://example.org/'));
        });

        it('takes level M at 3 px or more, L only for larger modules', () => {
            const text = 'x'.repeat(46);
            expect(qrModules(text, 123, 123)).to.include({ scale: 3, size: 33 });
            expect(qrModules(text, 111, 111)).to.include({ scale: 3, size: 29 });
            expect(qrModules(text, 110, 110)).to.include({ scale: 2 });
        });

        it('never throws for a content no code can hold', () => {
            expect(qrModules('x'.repeat(5000), 400, 400)).to.equal(undefined);
        });
    });

    describe('drawing', () => {
        const link = 'https://example.org/gäste?a=1;b=2';

        it('draws a code a decoder reads, always on the image way', () => {
            const { compile, raster } = renderLayout(layoutOf(qrElement({ kind: 'text', text: link })), context());
            expect(scan(raster)).to.equal(link);
            expect(compile.path).to.equal('image');
            expect(compile.pathReason).to.equal('red');
            expect(compile.json).to.equal('[]');
            expect(compile.qr).to.have.length(1);
            expect(compile.qr![0]).to.include({ id: 'code', kind: 'text', scale: 3 });
            expect(compile.qr![0]).not.to.have.property('reason');
        });

        it('keeps a white margin of 4 modules on a dark background', () => {
            const layout = { ...layoutOf(qrElement({ kind: 'text', text: link }, { x: 60 })), background: 'black' };
            expect(scan(renderLayout(layout, context()).raster)).to.equal(link);
        });

        it('stays inside the display when the element reaches over the edge', () => {
            const layout = layoutOf(qrElement({ kind: 'text', text: link }, { x: 170, y: -10, w: 200, h: 200 }));
            expect(scan(renderLayout(layout, context()).raster)).to.equal(link);
        });

        it('draws at 2 px with a note, at 1 px not at all', () => {
            const text = 'https://example.org/123456789012';
            const small = renderLayout(layoutOf(qrElement({ kind: 'text', text }, { w: 80, h: 80 })), context());
            expect(small.compile.qr![0]).to.include({ scale: 2, reason: 'hard to read' });
            expect(scan(small.raster)).to.equal(text);
            const tiny = renderLayout(layoutOf(qrElement({ kind: 'text', text }, { w: 50, h: 50 })), context());
            expect(tiny.compile.qr![0]).to.include({ reason: 'too small' });
            expect(scan(tiny.raster)).to.equal(undefined);
        });

        it('fills in states', () => {
            const layout = layoutOf(
                qrElement({ kind: 'wifi', ssid: '{{state:a.0.name}}', security: '', password: STATE_PASS }),
            );
            const states = { 'a.0.name': state('Beispiel-Gast'), 'a.0.pass': state(EXAMPLE_KEY) };
            expect(elementStateIds(layout.elements)).to.have.members(['a.0.name', 'a.0.pass']);
            expect(scan(renderLayout(layout, context({ states })).raster)).to.equal(
                `WIFI:T:WPA;S:Beispiel-Gast;P:${EXAMPLE_KEY};;`,
            );
        });

        it('leaves only the code out when a value is missing', () => {
            const layout = layoutOf(
                { type: 'box', x: 200, y: 0, w: 10, h: 10, fill: 'black' },
                qrElement({ kind: 'text', text: '{{state:a.0.none}}' }),
            );
            const { compile, raster } = renderLayout(layout, context());
            expect(compile.qr![0].reason).to.equal('text missing');
            expect(raster.colors[raster.indices[205]]).to.deep.equal([0, 0, 0]);
        });

        it('says nothing about the content in notes and reasons', () => {
            const layout = instantiate(wifiLayout(), { password: EXAMPLE_KEY });
            const { compile } = renderLayout(layout, context());
            const { draw, ...rest } = compile;
            expect(draw).to.have.length(1);
            expect(JSON.stringify(rest)).not.to.contain(EXAMPLE_KEY);
            expect(JSON.stringify(rest)).not.to.contain('Beispiel-Gast');
        });
    });

    describe('secret parameters', () => {
        it('reach the code and nothing else', () => {
            const layout = wifiLayout({ name: 'x {{param.password}}' });
            layout.elements.push(
                { id: 't', type: 'text', x: 0, y: 0, font: 'F.ttf', size: 20, text: 'a {{param.password}}' },
                qrElement({ kind: 'text', text: '{{param.password}}' }, { id: 'other', x: 150 }),
            );
            const result = instantiate(layout, { password: EXAMPLE_KEY });
            expect(JSON.stringify(result).split(EXAMPLE_KEY)).to.have.length(2);
            expect((result.elements[0] as ImageElement).qr!.password).to.equal(EXAMPLE_KEY);
            expect(result.params!.find(def => def.key === 'password')).to.deep.equal({
                key: 'password',
                type: 'string',
                secret: true,
            });
        });

        it('stay out of texts that get them through another parameter', () => {
            const layout = wifiLayout();
            layout.params!.push({ key: 'caption', type: 'string' });
            layout.elements.push({
                id: 't',
                type: 'text',
                x: 0,
                y: 0,
                font: 'F.ttf',
                size: 20,
                text: '{{param.caption}}',
            });
            const params = { password: EXAMPLE_KEY, caption: 'see {{param.password}}' };
            const { compile } = renderLayout(instantiate(layout, params), context({ params }));
            expect(compile.draw.filter(item => item.text)).to.have.length(1);
            expect(JSON.stringify(compile.draw.filter(item => item.text))).not.to.contain(EXAMPLE_KEY);
        });

        it('do not answer conditions', () => {
            const layout = wifiLayout();
            layout.elements.push({
                type: 'box',
                x: 200,
                y: 0,
                w: 5,
                h: 5,
                fill: 'black',
                visibleIf: { source: { param: 'password' }, op: '==', value: EXAMPLE_KEY },
            });
            const params = { password: EXAMPLE_KEY };
            const { compile } = renderLayout(instantiate(layout, params), context({ params }));
            expect(compile.draw.some(({ box }) => box)).to.equal(false);
        });

        it('are secret by their place in the code, also without a definition', () => {
            const layout = wifiLayout({ params: [{ key: 'ssid', default: 'Beispiel-Gast' }] });
            layout.elements.push({ id: 't', type: 'text', x: 0, y: 0, font: 'F', size: 9, text: '{{param.password}}' });
            expect(secretParamKeys(layout)).to.deep.equal(['password']);
            const result = instantiate(layout, { password: EXAMPLE_KEY, security: 'wpa' });
            expect(JSON.stringify(result).split(EXAMPLE_KEY)).to.have.length(2);
        });

        it('leave out only the code when they have no value', () => {
            const layout = instantiate(wifiLayout(), {});
            expect(renderLayout(layout, context()).compile.qr![0].reason).to.equal('password missing');
            expect(() => instantiate({ ...wifiLayout(), params: [{ key: 'ssid' }] }, {})).to.throw(ParamError);
        });

        it('may be a state or name one', () => {
            const states = { 'a.0.pass': state(EXAMPLE_KEY) };
            const own = instantiate(wifiLayout(), { password: STATE_PASS });
            expect(scan(renderLayout(own, context({ states })).raster)).to.contain(`P:${EXAMPLE_KEY};`);
            const layout = wifiLayout();
            (layout.elements[0] as ImageElement).qr!.password = STATE_OF_PARAM;
            layout.params!.push({ key: 'pass', type: 'state' });
            expect(secretParamKeys(layout)).to.deep.equal(['password']);
            const named = instantiate(layout, { pass: 'a.0.pass' });
            expect(secretStateIds(named.elements)).to.deep.equal(['a.0.pass']);
            expect(scan(renderLayout(named, context({ states })).raster)).to.contain(`P:${EXAMPLE_KEY};`);
        });
    });

    describe('secret states', () => {
        const source = { state: 'a.0.pass' };
        const layout = layoutOf(
            qrElement({ kind: 'wifi', ssid: 'Beispiel-Gast', password: STATE_PASS }),
            { id: 't', type: 'text', x: 0, y: 0, font: 'F', size: 9, text: 'b{{state:a.0.pass}}' },
            { type: 'box', x: 0, y: 0, w: 1, h: 1, fill: 'black', visibleIf: { source, op: '!=', value: '' } },
            { id: 'tr', type: 'trend', x: 0, y: 0, w: 9, h: 9, source, mode: 'history', style: 'arrow' },
        );

        it('have no value outside the code', () => {
            const states = { 'a.0.pass': state(EXAMPLE_KEY), 'a.0.b': state(1) };
            const { compile } = renderLayout(layout, context({ states }));
            expect(compile.qr![0].reason).to.equal(undefined);
            expect(JSON.stringify(compile.draw.filter(item => !item.qr))).not.to.contain(EXAMPLE_KEY);
            expect(publicStates(states, layout.elements)).to.deep.equal({ 'a.0.b': state(1) });
        });

        it('are not read from the history', () => {
            expect(collectHistoryRequests(layout)).to.deep.equal([]);
        });

        it('are reported when used outside', () => {
            expect(secretOutsideCode(layout)).to.equal(true);
            expect(secretOutsideCode({ ...layout, elements: layout.elements.slice(0, 1) })).to.equal(false);
            expect(secretOutsideCode(wifiLayout())).to.equal(false);
            expect(secretOutsideCode(wifiLayout({ name: '{{param.password}}' }))).to.equal(true);
            expect(secretOutsideCode(wifiLayout(), { ssid: 'a{{param.password}}' })).to.equal(true);
        });
    });

    describe('stored layouts', () => {
        it('lose default and test values of secrets', () => {
            const layout = wifiLayout({
                testValues: {
                    'param.password': EXAMPLE_KEY,
                    '{{param.password}}': EXAMPLE_KEY,
                    'a.0.pass': EXAMPLE_KEY,
                    'param.ssid': 'Beispiel-Gast',
                },
            });
            layout.params![2] = { key: 'password', type: 'string', default: EXAMPLE_KEY };
            layout.elements.push(qrElement({ kind: 'wifi', ssid: 'b', password: STATE_PASS }, { id: 'second' }));
            const clean = cleanSecrets(layout);
            expect(JSON.stringify(clean)).not.to.contain(EXAMPLE_KEY);
            expect(clean.params![2]).to.deep.equal({ key: 'password', type: 'string', secret: true });
            expect(clean.testValues).to.deep.equal({ 'param.ssid': 'Beispiel-Gast' });
            const plain = layoutOf({ type: 'box', x: 0, y: 0, w: 1, h: 1 });
            expect(cleanSecrets(plain)).to.equal(plain);
        });

        it('go through export and import without the password and without extra parameters', () => {
            const layout = wifiLayout();
            layout.params![2].default = EXAMPLE_KEY;
            const file = exportLayout(layout);
            expect(JSON.stringify(file)).not.to.contain(EXAMPLE_KEY);
            expect(file.layout.params!.map(def => def.key)).to.deep.equal(['ssid', 'security', 'password']);
            const back = importLayout(file, []).layout;
            expect(back.elements).to.deep.equal(layout.elements);
        });

        it('turn states of the code into parameters', () => {
            const layout = layoutOf(qrElement({ kind: 'wifi', ssid: '{{state:a.0.name}}', password: STATE_PASS }));
            const file = exportLayout(layout);
            expect(JSON.stringify(file)).not.to.contain('a.0.');
            const back = importLayout(file, []).layout;
            const keys = back.params!.map(def => def.key);
            expect(keys).to.have.length(2);
            const states = { 'b.0.n': state('Beispiel-Gast'), 'b.0.p': state(EXAMPLE_KEY) };
            const filled = instantiate(back, { [keys[0]]: 'b.0.n', [keys[1]]: 'b.0.p' });
            expect(scan(renderLayout(filled, context({ states })).raster)).to.contain(EXAMPLE_KEY);
        });

        it('drop the picture parameters of an export made with 0.9.0', () => {
            const file = exportLayout(wifiLayout());
            const element = file.layout.elements[0] as ImageElement;
            element.adapter = '{{param.code_adapter}}';
            element.path = '{{param.code_path}}';
            file.layout.params!.push({ key: 'code_adapter', type: 'string' }, { key: 'code_path', type: 'string' });
            const back = importLayout(file, []).layout;
            expect(back.params!.map(def => def.key)).to.deep.equal(['ssid', 'security', 'password']);
            expect(back.elements[0]).to.include({ adapter: 'openepaperlink.0', path: '' });
        });

        it('treat a password given as a number like one given as text', () => {
            const layout = layoutOf(qrElement({ kind: 'wifi', ssid: 'a', password: 12345678 as unknown as string }));
            expect(qrPasswords(layout.elements)).to.deep.equal(['12345678']);
            const shown = scan(renderLayout(withExamplePassword(layout), context()).raster);
            expect(shown).to.contain(QR_EXAMPLE_PASSWORD).and.not.to.contain('12345678');
            const file = exportLayout(wifiLayout());
            (file.layout.elements[0] as ImageElement).qr!.password = 12345678 as unknown as string;
            expect(() => importLayout(file, []))
                .to.throw()
                .with.property('message')
                .that.contains('qr.password')
                .and.does.not.contain('12345678');
        });

        it('are refused with a clear message when parameters or elements are of a wrong type', () => {
            const file = exportLayout(wifiLayout());
            const broken = (change: object): (() => unknown) => {
                return () => importLayout({ ...file, layout: { ...file.layout, ...change } }, []);
            };
            expect(broken({ params: 'x' })).to.throw('params must be a list');
            expect(broken({ params: [null] })).to.throw(/^(?!.*is not a function)(?!.*Cannot read)/);
            expect(
                secretParamKeys({ params: [null] as never, elements: [null, { type: 'group' }] as never }),
            ).to.deep.equal([]);
        });

        it('are refused with a password in plain text', () => {
            const file = exportLayout(wifiLayout());
            (file.layout.elements[0] as ImageElement).qr!.password = EXAMPLE_KEY;
            expect(() => importLayout(file, []))
                .to.throw()
                .with.property('message')
                .that.contains('qr.password')
                .and.does.not.contain(EXAMPLE_KEY);
        });
    });
});

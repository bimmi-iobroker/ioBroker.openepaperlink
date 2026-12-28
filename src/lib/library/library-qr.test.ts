import { expect } from 'chai';
import jsQR from 'jsqr';
import type { Layout } from '../../../packages/render/src/model';
import { renderLayout } from '../../../packages/render/src/render';
import { QR_EXAMPLE_PASSWORD } from '../../../packages/render/src/qr';
import { rasterToRgb, type Raster } from '../../../packages/render/src/raster';
import { findCodes } from '../content/qr-areas';
import { buildTemplate, LIBRARY_KINDS, type LibraryKind, type LibrarySize, worstValues } from './catalog';
import { sampleOf } from './sample';
import { TAG_SIZES } from './sizes';
import { TAG_PALETTES } from './tag-palettes';

const EXPECTED: [LibraryKind, string, string[]][] = [
    ['guestWifi', `WIFI:T:WPA;S:Beispielnetz;P:${QR_EXAMPLE_PASSWORD};;`, ['160x80', '212x104']],
    ['qrLink', 'https://example.org/gaeste/karte', ['160x80']],
];

const keyOf = (size: LibrarySize): string => `${size.w}x${size.h}`;

type Palette = (typeof TAG_PALETTES)[string][number];

function draw(layout: Layout, palette: Palette, kind: LibraryKind): Raster {
    const { layout: filled, context } = sampleOf(layout, {
        palette: palette.colors,
        bpp: palette.bpp,
        values: worstValues(kind),
    });
    return renderLayout(filled, context).raster;
}

function scan(layout: Layout, palette: Palette, kind: LibraryKind): string | undefined {
    const raster = draw(layout, palette, kind);
    const data = new Uint8ClampedArray(raster.width * raster.height * 4).fill(255);
    raster.indices.forEach((index, i) => data.set(raster.colors[index], i * 4));
    return jsQR(data, raster.width, raster.height)?.data;
}

describe('library templates with a QR code', function () {
    this.timeout(120_000);

    for (const [kind, content, gaps] of EXPECTED) {
        it(`${kind}: the code can be read from the picture in every size it is offered in, also turned`, () => {
            const missing: string[] = [];
            for (const size of TAG_SIZES) {
                const palettes = TAG_PALETTES[keyOf(size)];
                for (const shape of size.w === size.h ? [size] : [size, { w: size.h, h: size.w }]) {
                    const built = buildTemplate(kind, shape);
                    if (!built.available) {
                        missing.push(shape === size ? keyOf(size) : `turned ${keyOf(size)}`);
                        continue;
                    }
                    for (const palette of palettes) {
                        expect(scan(built.layout, palette, kind), keyOf(shape)).to.equal(content);
                    }
                }
            }
            expect(missing).to.deep.equal(gaps.flatMap(size => [size, `turned ${size}`]));
        });
    }

    it('asks for name and link, keeps the password secret and stores none', () => {
        const wifi = buildTemplate('guestWifi', { w: 296, h: 128 });
        const link = buildTemplate('qrLink', { w: 296, h: 128 });
        if (!wifi.available || !link.available) {
            throw new Error('not available');
        }
        const open = (layout: Layout): string[] =>
            (layout.params ?? []).filter(def => def.default === undefined && !def.secret).map(def => def.key);
        expect(open(wifi.layout)).to.deep.equal(['ssid']);
        expect(open(link.layout)).to.deep.equal(['link']);
        expect(wifi.layout.params?.find(def => def.key === 'password')).to.deep.equal({
            key: 'password',
            type: 'string',
            secret: true,
        });
        expect(Object.keys(wifi.layout.testValues ?? {})).to.deep.equal(['param.ssid']);
    });

    it('takes no other template for a picture with a code', () => {
        const found: string[] = [];
        for (const { kind } of LIBRARY_KINDS.filter(info => !EXPECTED.some(([code]) => code === info.kind))) {
            for (const size of ['200x200', '296x128', '128x296', '400x300', '800x480']) {
                const [w, h] = size.split('x').map(Number);
                const built = buildTemplate(kind, { w, h });
                const palette = TAG_PALETTES[size]?.[0] ?? TAG_PALETTES['296x128'][0];
                const raster = built.available ? draw(built.layout, palette, kind) : undefined;
                if (raster && findCodes({ width: w, height: h, rgb: rasterToRgb(raster) }, true).length > 0) {
                    found.push(`${kind} ${size}`);
                }
            }
        }
        expect(found).to.deep.equal([]);
    });

    it('leaves out the texts before the code and gives a large tag larger modules', () => {
        const ids = (size: LibrarySize): (string | undefined)[] => {
            const built = buildTemplate('guestWifi', size);
            return built.available ? built.layout.elements.map(element => element.id) : [];
        };
        expect(ids({ w: 128, h: 128 })).to.deep.equal(['code']);
        expect(ids({ w: 296, h: 128 })).to.deep.equal(['code', 'title', 'network']);
        const large = buildTemplate('guestWifi', { w: 800, h: 480 });
        const code = large.available ? large.layout.elements[0] : undefined;
        expect(code?.type === 'image' && code.w).to.be.at.least(370);
    });
});

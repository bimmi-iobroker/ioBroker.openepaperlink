import { expect } from 'chai';
import jsQR from 'jsqr';
import type { Rgb } from '../../../packages/render/src/colors';
import type { ImageElement, Layout } from '../../../packages/render/src/model';
import { renderLayout } from '../../../packages/render/src/render';
import { rasterToRgb } from '../../../packages/render/src/raster';
import { rotateClockwise, type DecodedImage } from '../preview/raw-decoder';
import { codesAt, coverBoxes, findCodes, QrMemory, wifiAreas, type QrArea } from './qr-areas';

const MAC = '0000AA000000000E';
const BWR: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0] };
const EXAMPLE_KEY = 'Beispiel-4711';

function wifi(box: Partial<ImageElement> = {}, kind: 'wifi' | 'text' = 'wifi'): Layout {
    const qr =
        kind === 'wifi'
            ? { kind, ssid: 'Beispiel-Gast', password: EXAMPLE_KEY }
            : { kind, text: 'https://example.org/0123456789' };
    const code: ImageElement = { type: 'image', x: 150, y: 4, w: 120, h: 120, adapter: 'a', path: '', qr, ...box };
    return {
        schema: 1,
        elements: [
            { type: 'box', x: 0, y: 0, w: 130, h: 60, fill: 'black' },
            { type: 'box', x: 10, y: 70, w: 60, h: 40, border: 'red' },
            code,
        ],
    };
}

function draw(layout: Layout, width = 296, height = 128): { image: DecodedImage; areas: QrArea[] } {
    const { compile, raster } = renderLayout(layout, { width, height, palette: BWR, fonts: {}, renderFonts: {} });
    return { image: { width, height, rgb: rasterToRgb(raster) }, areas: wifiAreas(compile.qr, width, height, false) };
}

function scan(image: DecodedImage): string | undefined {
    const data = new Uint8ClampedArray(image.width * image.height * 4).fill(255);
    for (let i = 0; i < image.width * image.height; i++) {
        data.set(image.rgb.subarray(i * 3, i * 3 + 3), i * 4);
    }
    return jsQR(data, image.width, image.height)?.data;
}

const invert = (image: DecodedImage): DecodedImage => ({ ...image, rgb: image.rgb.map(value => 255 - value) });

describe('areas of Wi-Fi codes', () => {
    const { image, areas } = draw(wifi());

    it('knows the place of a Wi-Fi code, not of a link', () => {
        expect(areas).to.have.length(1);
        expect(areas[0]).to.include({ w: 296, h: 128, scale: 3 });
        expect(draw(wifi({}, 'text')).areas).to.deep.equal([]);
    });

    for (const turns of [0, 1, 2, 3]) {
        it(`covers the code in an image turned by ${turns * 90} degrees and leaves the rest`, () => {
            const turned = rotateClockwise(image, turns);
            expect(scan(turned)).to.contain(EXAMPLE_KEY);
            const boxes = codesAt(turned, areas);
            expect(boxes).to.have.length(1);
            const covered = coverBoxes(turned, boxes, false);
            expect(scan(covered)).to.equal(undefined);
            expect(findCodes(covered)).to.deep.equal([]);
            const back = rotateClockwise(covered, 4 - turns);
            for (let y = 0; y < 128; y++) {
                const row = (y * 296 + 0) * 3;
                expect(Buffer.from(back.rgb.subarray(row, row + 140 * 3))).to.deep.equal(
                    Buffer.from(image.rgb.subarray(row, row + 140 * 3)),
                );
            }
            expect(scan(turned)).to.contain(EXAMPLE_KEY);
        });
    }

    it('finds the area of an image for a tag mounted turned', () => {
        const upright = draw(wifi({ x: 4, y: 150 }), 128, 296);
        const report = [{ id: 'a', kind: 'wifi' as const, ...upright.areas[0] }];
        const sent = rotateClockwise(upright.image, 1);
        const turnedAreas = wifiAreas(report, 128, 296, true);
        expect(turnedAreas[0]).to.include({ w: 296, h: 128 });
        expect(codesAt(sent, turnedAreas)).to.have.length(1);
        expect(scan(coverBoxes(sent, codesAt(sent, turnedAreas), true))).to.equal(undefined);
    });

    it('recognises the code also with swapped colours', () => {
        expect(codesAt(invert(image), areas)).to.have.length(1);
    });

    it('leaves an image alone that shows something else there', () => {
        const other = draw({ schema: 1, elements: [{ type: 'box', x: 140, y: 0, w: 156, h: 128, fill: 'black' }] });
        expect(codesAt(other.image, areas)).to.deep.equal([]);
        expect(codesAt(draw({ schema: 1, elements: [] }).image, areas)).to.deep.equal([]);
        expect(codesAt(draw(wifi(), 400, 300).image, areas)).to.deep.equal([]);
    });

    it('finds a code without knowing its place', () => {
        for (const turns of [0, 1, 2, 3]) {
            const turned = rotateClockwise(image, turns);
            const boxes = findCodes(turned);
            expect(boxes, `${turns}`).to.have.length(1);
            expect(boxes[0].w).to.be.lessThan(125);
            expect(scan(coverBoxes(turned, boxes, false))).to.equal(undefined);
        }
        expect(findCodes(invert(image))).to.have.length(1);
        expect(findCodes(draw({ schema: 1, elements: wifi().elements.slice(0, 2) }).image)).to.deep.equal([]);
    });

    it('covers the whole image when a part of a code is hidden and its place is not known', () => {
        const layout = wifi();
        layout.elements.push({ type: 'box', x: 150, y: 4, w: 60, h: 60, fill: 'black' });
        expect(findCodes(draw(layout).image, true)).to.deep.equal([{ x: 0, y: 0, w: 296, h: 128 }]);
        expect(findCodes(draw(layout).image)).to.deep.equal([]);
    });

    it('takes no small symbol for a part of a code', () => {
        const symbol = (side: number): Layout => ({
            schema: 1,
            elements: [
                { type: 'box', x: 20, y: 20, w: 7 * side, h: 7 * side, fill: 'black' },
                { type: 'box', x: 20 + side, y: 20 + side, w: 5 * side, h: 5 * side, fill: 'white' },
                { type: 'box', x: 20 + 2 * side, y: 20 + 2 * side, w: 3 * side, h: 3 * side, fill: 'black' },
            ],
        });
        expect(findCodes(draw(symbol(1)).image, true)).to.deep.equal([]);
        expect(findCodes(draw(symbol(2)).image, true)).to.have.length(1);
    });
});

describe('memory of the areas', () => {
    const area: QrArea = { w: 296, h: 128, x: 150, y: 4, size: 29, scale: 3 };
    const files = (
        text?: string,
    ): { text?: string; read: () => Promise<string | undefined>; write: (m: string, t: string) => Promise<void> } => ({
        text,
        read(this: { text?: string }) {
            return Promise.resolve(this.text);
        },
        write(this: { text?: string }, _mac: string, value: string) {
            this.text = value;
            return Promise.resolve();
        },
    });

    it('keeps every place a code ever had', async () => {
        const store = files();
        await new QrMemory(store).remember(MAC, [area]);
        await new QrMemory(store).remember(MAC, [{ ...area, x: 10 }, area]);
        expect((await new QrMemory(store).load(MAC))?.areas).to.deep.equal([area, { ...area, x: 10 }]);
        expect(await new QrMemory(files()).load(MAC)).to.equal(undefined);
    });

    it('searches the whole image after an unreadable file, also later', async () => {
        const store = files('{"areas":[{');
        const memory = new QrMemory(store);
        expect(await memory.load(MAC)).to.deep.equal({ areas: [], search: true });
        await memory.remember(MAC, [area]);
        expect(await new QrMemory(store).load(MAC)).to.deep.equal({ areas: [area], search: true });
    });

    it('keeps the doubt about a missing file', async () => {
        const store = files();
        await new QrMemory(store).remember(MAC, [area]);
        expect(await new QrMemory(store).load(MAC)).to.deep.equal({ areas: [area], search: true });
    });

    it('passes on a failed write and does not count it as stored', async () => {
        const store = { ...files(), write: () => Promise.reject(new Error('disk full')) };
        const memory = new QrMemory(store);
        let failed = 0;
        await memory.remember(MAC, [area]).catch(() => failed++);
        await memory.remember(MAC, [area]).catch(() => failed++);
        expect(failed).to.equal(2);
        expect(await memory.load(MAC)).to.equal(undefined);
    });
});

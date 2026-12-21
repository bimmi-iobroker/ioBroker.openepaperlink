import { expect } from 'chai';
import { decodePng } from '../../../packages/render/src/node/png';
import type { DecodedImage } from './raw-decoder';
import { getTagImage, scaleImage, type TagImageHost } from './tag-image';

const MAC = '0000021EAABBCC01';

function image(width: number, height: number): DecodedImage {
    const rgb = new Uint8Array(width * height * 3);
    rgb.set([255, 0, 0], 0);
    return { width, height, rgb };
}

function host(options: {
    state?: string;
    last?: { image: DecodedImage; at: number };
    read?: { ok: true; upright: DecodedImage; at: number } | { ok: false; error: string };
}): TagImageHost & { reads: number; files: Map<string, Buffer>; dataFiles: Map<string, Buffer> } {
    const result = {
        reads: 0,
        files: new Map<string, Buffer>(),
        dataFiles: new Map<string, Buffer>(),
        namespace: 'openepaperlink.0',
        tagName: (mac: string) => (mac === MAC ? 'Kitchen' : undefined),
        contentState: () => Promise.resolve(options.state ?? 'shown'),
        lastImage: () => options.last,
        read: () => {
            result.reads++;
            return Promise.resolve(options.read);
        },
        writeFile: (name: string, data: Buffer) => Promise.resolve(void result.files.set(name, data)),
        writeDataFile: (name: string, data: Buffer) => {
            result.dataFiles.set(name, data);
            return Promise.resolve(`/data/${name}`);
        },
    };
    return result;
}

describe('tag image (getTagImage)', () => {
    it('scales the remembered image without smoothing and stores it twice, one file per scale', async () => {
        const h = host({ last: { image: image(296, 128), at: 1000 } });
        const answer = await getTagImage(h, MAC, {});
        expect(answer).to.deep.include({
            ok: true,
            mac: MAC,
            name: 'Kitchen',
            width: 592,
            height: 256,
            scale: 2,
            readAt: 1000,
            state: 'shown',
            file: `iobfile://openepaperlink.0.previews/${MAC}-image-2.png`,
            path: `/data/tag-image/${MAC}-2.png`,
            url: `/files/openepaperlink.0.previews/${MAC}-image-2.png`,
        });
        expect(answer).to.not.have.property('data');
        expect(h.reads).to.equal(0);
        const png = decodePng(h.files.get(`${MAC}-image-2.png`)!);
        expect([png.width, png.height]).to.deep.equal([592, 256]);
        expect([...png.rgb.slice(0, 3)]).to.deep.equal([255, 0, 0]);
        expect([...png.rgb.slice(3, 6)]).to.deep.equal([255, 0, 0]);
        expect([...png.rgb.slice(6, 9)]).to.deep.equal([0, 0, 0]);
        expect(h.dataFiles.get(`tag-image/${MAC}-2.png`)).to.deep.equal(h.files.get(`${MAC}-image-2.png`));
    });

    it('caps the scale at 2048 pixels on the long side and adds Base64 only on request', async () => {
        const h = host({ last: { image: image(800, 480), at: 1 } });
        const answer = await getTagImage(h, MAC, { scale: 4, data: true });
        expect(answer).to.include({ scale: 2, width: 1600, height: 960 });
        expect(answer.data).to.be.a('string');
        expect(Buffer.from(answer.data as string, 'base64')).to.deep.equal(h.files.get(`${MAC}-image-2.png`));
    });

    it('reads fresh on request, or when nothing is remembered', async () => {
        const read = { ok: true as const, upright: image(10, 5), at: 5000 };
        expect(
            await getTagImage(host({ last: { image: image(10, 5), at: 1 }, read }), MAC, { fresh: true }),
        ).to.include({
            readAt: 5000,
        });
        expect(await getTagImage(host({ read }), MAC, {})).to.include({ readAt: 5000 });
    });

    it('does not read while a new image is on its way, and reports an unreadable AP', async () => {
        const read = { ok: true as const, upright: image(10, 5), at: 5000 };
        const waiting = host({ state: 'sent', last: { image: image(10, 5), at: 1 }, read });
        expect(await getTagImage(waiting, MAC, { fresh: true })).to.include({ readAt: 1, state: 'sent' });
        expect(waiting.reads).to.equal(0);
        expect(await getTagImage(host({ state: 'waiting', read }), MAC, {})).to.deep.equal({
            ok: false,
            error: 'no image of this tag yet',
        });
        expect(
            await getTagImage(host({ read: { ok: false, error: 'not readable (ap1: HTTP 404)' } }), MAC, {
                fresh: true,
            }),
        ).to.deep.equal({ ok: false, error: 'not readable (ap1: HTTP 404)' });
    });

    it('refuses an unknown tag and a bad scale', async () => {
        expect(await getTagImage(host({}), '0000021EAABBCC02', {})).to.deep.equal({
            ok: false,
            error: 'unknown tag 0000021EAABBCC02',
        });
        for (const scale of [0, 5, 1.5, true, 'x']) {
            expect((await getTagImage(host({ last: { image: image(4, 4), at: 1 } }), MAC, { scale })).ok).to.equal(
                false,
            );
        }
    });

    it('repeats each pixel scale times', () => {
        const one = { width: 2, height: 1, rgb: new Uint8Array([1, 2, 3, 4, 5, 6]) };
        expect([...scaleImage(one, 2).rgb]).to.deep.equal([
            1, 2, 3, 1, 2, 3, 4, 5, 6, 4, 5, 6, 1, 2, 3, 1, 2, 3, 4, 5, 6, 4, 5, 6,
        ]);
    });
});

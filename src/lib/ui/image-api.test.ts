import { expect } from 'chai';
import { deflateSync } from 'node:zlib';
import { ImageApi, imageExtension, safeImageStem, type ImageHost } from './image-api';

function crc32(data: Buffer): number {
    let crc = ~0;
    for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) {
            crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
        }
    }
    return ~crc >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, tail]);
}

function png(width: number, height: number): Buffer {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 2;
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 200)]);
    const raw = Buffer.concat(Array.from({ length: height }, () => row));
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

function host(): ImageHost & { files: Map<string, Buffer> } {
    const files = new Map<string, Buffer>();
    return {
        files,
        namespace: 'openepaperlink.0',
        readFileAsync: (adapter, path) => {
            const file = files.get(`${adapter}/${path}`);
            if (!file) {
                return Promise.reject(new Error('not found'));
            }
            return Promise.resolve({ file });
        },
        writeFileAsync: (adapter, path, data) => {
            files.set(`${adapter}/${path}`, data);
            return Promise.resolve();
        },
    };
}

describe('ImageApi', () => {
    it('cleans file names', () => {
        expect(safeImageStem('Hintergrund Größe 1.PNG')).to.equal('Hintergrund-Gro-e-1');
        expect(safeImageStem('../../x.png')).to.equal('x');
        expect(safeImageStem('....')).to.equal('image');
    });

    it('detects the format by content', () => {
        expect(imageExtension(png(2, 2))).to.equal('png');
        expect(imageExtension(Buffer.from([0xff, 0xd8, 0xff]))).to.equal('jpg');
        expect(imageExtension(Buffer.from('GIF89a'))).to.equal(undefined);
    });

    it('stores a picture below the images folder and never replaces one', async () => {
        const h = host();
        const api = new ImageApi(h);
        const data = png(4, 3).toString('base64');
        const first = await api.uploadImage('Bild.png', data);
        expect(first).to.include({ ok: true, adapter: 'openepaperlink.0.images', path: 'uploads/Bild.png', width: 4 });
        const second = await api.uploadImage('Bild.png', data);
        expect(second.path).to.equal('uploads/Bild-2.png');
        expect(h.files.size).to.equal(2);
    });

    it('refuses other formats, empty files and too large pictures', async () => {
        const api = new ImageApi(host());
        expect((await api.uploadImage('a.gif', Buffer.from('GIF89a....').toString('base64'))).ok).to.equal(false);
        expect((await api.uploadImage('a.png', '')).ok).to.equal(false);
        expect((await api.uploadImage('a.png', png(2049, 1).toString('base64'))).ok).to.equal(false);
        expect((await api.uploadImage('a.png', Buffer.alloc(3 * 1024 * 1024).toString('base64'))).ok).to.equal(false);
    });

    it('answers only its own command', async () => {
        const api = new ImageApi(host());
        expect(await api.handle('getFonts', {})).to.equal(undefined);
    });
});

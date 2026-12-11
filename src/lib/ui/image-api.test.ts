import { expect } from 'chai';
import { deflateSync } from 'node:zlib';
import { encode as encodeJpeg } from 'jpeg-js';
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
        writeFileAsync: async (adapter, path, data) => {
            await new Promise(resolve => setImmediate(resolve));
            files.set(`${adapter}/${path}`, data);
        },
        fileExistsAsync: (adapter, path) => Promise.resolve(files.has(`${adapter}/${path}`)),
    };
}

describe('ImageApi', () => {
    it('cleans file names', () => {
        expect(safeImageStem('Hintergrund Größe 1.PNG')).to.equal('Hintergrund-Groesse-1');
        expect(safeImageStem('Übersicht Äpfel.jpg')).to.equal('Uebersicht-Aepfel');
        expect(safeImageStem('../../x.png')).to.equal('x');
        expect(safeImageStem('....')).to.equal('image');
        expect(safeImageStem(`${'a'.repeat(59)}-b.png`)).to.equal('a'.repeat(59));
        expect(safeImageStem('nul.png')).to.equal('image-nul');
        expect(safeImageStem('COM1.jpg')).to.equal('image-COM1');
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

    it('gives two uploads of the same name at the same time two files', async () => {
        const h = host();
        const api = new ImageApi(h);
        const data = png(2, 2).toString('base64');
        const answers = await Promise.all([api.uploadImage('Bild.png', data), api.uploadImage('Bild.png', data)]);
        expect(answers.map(answer => answer.path).sort()).to.deep.equal(['uploads/Bild-2.png', 'uploads/Bild.png']);
        expect(h.files.size).to.equal(2);
    });

    it('takes a unique name when the numbered names of a picture are used up', async () => {
        const h = host();
        h.files.set('openepaperlink.0.images/uploads/image.png', Buffer.alloc(1));
        for (let variant = 2; variant <= 99; variant++) {
            h.files.set(`openepaperlink.0.images/uploads/image-${variant}.png`, Buffer.alloc(1));
        }
        const answer = await new ImageApi(h).uploadImage('image.png', png(2, 2).toString('base64'));
        expect(answer.ok, String(answer.error)).to.equal(true);
        expect(String(answer.path)).to.match(/^uploads\/image-[a-z0-9]+-[a-z0-9]+\.png$/);
        expect(h.files.size).to.equal(100);
    });

    it('refuses a JPEG wider than 2048 pixels', async () => {
        const wide = encodeJpeg({ width: 2100, height: 4, data: Buffer.alloc(2100 * 4 * 4, 200) }, 50).data;
        const answer = await new ImageApi(host()).uploadImage('wide.jpg', wide.toString('base64'));
        expect(answer.ok).to.equal(false);
        expect(answer.error).to.match(/2048/);
    });

    it('answers only its own command', async () => {
        const api = new ImageApi(host());
        expect(await api.handle('getFonts', {})).to.equal(undefined);
    });
});

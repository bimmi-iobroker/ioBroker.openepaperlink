import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export class MiniWsConnection {
    private buffer = Buffer.alloc(0);
    public closed = false;

    public constructor(
        private readonly socket: Duplex,
        private readonly onClose: (conn: MiniWsConnection) => void,
    ) {
        socket.on('data', (chunk: Buffer) => this.onData(chunk));
        socket.on('close', () => this.markClosed());
        socket.on('error', () => this.markClosed());
    }

    public send(text: string): void {
        if (this.closed) {
            return;
        }
        this.socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8')));
    }

    public terminate(): void {
        this.socket.destroy();
        this.markClosed();
    }

    private markClosed(): void {
        if (!this.closed) {
            this.closed = true;
            this.onClose(this);
        }
    }

    private onData(chunk: Buffer): void {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (;;) {
            if (this.buffer.length < 2) {
                return;
            }
            const opcode = this.buffer[0] & 0x0f;
            const masked = (this.buffer[1] & 0x80) !== 0;
            let length = this.buffer[1] & 0x7f;
            let offset = 2;
            if (length === 126) {
                if (this.buffer.length < 4) {
                    return;
                }
                length = this.buffer.readUInt16BE(2);
                offset = 4;
            } else if (length === 127) {
                if (this.buffer.length < 10) {
                    return;
                }
                length = Number(this.buffer.readBigUInt64BE(2));
                offset = 10;
            }
            const total = offset + (masked ? 4 : 0) + length;
            if (this.buffer.length < total) {
                return;
            }
            this.buffer = this.buffer.subarray(total);
            if (opcode === 0x8) {
                this.socket.end(encodeFrame(0x8, Buffer.alloc(0)));
                this.markClosed();
                return;
            }
            if (opcode === 0x9) {
                this.socket.write(encodeFrame(0xa, Buffer.alloc(0)));
            }
        }
    }
}

export function acceptUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    onClose: (conn: MiniWsConnection) => void,
): MiniWsConnection | undefined {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
        socket.destroy();
        return undefined;
    }
    const accept = createHash('sha1')
        .update(key + GUID)
        .digest('base64');
    socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    return new MiniWsConnection(socket, onClose);
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
    let header: Buffer;
    if (payload.length < 126) {
        header = Buffer.from([0x80 | opcode, payload.length]);
    } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | opcode;
        header[1] = 126;
        header.writeUInt16BE(payload.length, 2);
    } else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | opcode;
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    return Buffer.concat([header, payload]);
}

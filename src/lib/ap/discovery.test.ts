import { expect } from 'chai';
import * as dgram from 'node:dgram';
import { startMockPair, type MockAp } from '../../../test/mock-ap/mock-ap';
import {
    buildApListRequest,
    discoverByUdp,
    discoveryAnswer,
    fromApItem,
    mergeDiscovered,
    parseApListReply,
} from './discovery';

describe('AP discovery', () => {
    let ap1: MockAp;
    let ap2: MockAp;

    before(async () => {
        ({ ap1, ap2 } = await startMockPair());
    });

    after(async () => {
        await ap1.stop();
        await ap2.stop();
    });

    it('builds the list request like the firmware expects it', () => {
        const packet = buildApListRequest();
        expect(packet[0]).to.equal(0x80);
        expect(packet.length).to.equal(41);
    });

    it('parses a reply and ignores other packets', () => {
        const reply = Buffer.alloc(41);
        reply[0] = 0x81;
        [10, 0, 0, 7].forEach((octet, i) => (reply[1 + i] = octet));
        reply.write('Garage', 5);
        reply[37] = 25;
        reply[38] = 3;
        reply.writeUInt16LE(31, 39);
        expect(parseApListReply(reply)).to.deep.equal({
            ip: '10.0.0.7',
            alias: 'Garage',
            channel: 25,
            tagCount: 3,
            version: 31,
            source: 'udp',
        });
        expect(parseApListReply(Buffer.from([0x82, 1, 2]))).to.equal(undefined);
    });

    it('finds the mock APs by UDP', async () => {
        const found = await discoverByUdp({
            port: 0,
            bindAddress: '127.0.0.1',
            targets: [
                { address: '127.0.0.1', port: ap1.udpPort },
                { address: '127.0.0.1', port: ap2.udpPort },
            ],
            timeoutMs: 200,
        });
        expect(found.map(ap => ap.ip).sort()).to.deep.equal(['192.0.2.10', '192.0.2.11']);
        expect(found.find(ap => ap.ip === '192.0.2.10')?.alias).to.equal('Access point 1');
    });

    it('falls back to a random port when the discovery port is busy', async () => {
        const blocker = dgram.createSocket('udp4');
        await new Promise<void>(resolve => blocker.bind(0, '127.0.0.1', resolve));
        const busyPort = blocker.address().port;
        const warnings: string[] = [];
        const found = await discoverByUdp(
            {
                port: busyPort,
                bindAddress: '127.0.0.1',
                targets: [{ address: '127.0.0.1', port: ap1.udpPort }],
                timeoutMs: 200,
            },
            text => warnings.push(text),
        );
        blocker.close();
        expect(warnings[0]).to.match(/not available/);
        expect(found).to.have.length(1);
    });

    it('merges UDP answers and apitem messages without duplicates', () => {
        const merged = mergeDiscovered(
            [{ ip: '192.0.2.10', alias: '', source: 'udp' }],
            [fromApItem({ ip: '192.0.2.10', alias: 'AP 1', count: 4 }), fromApItem({ ip: '0.0.0.0', alias: 'x' })],
        );
        expect(merged).to.have.length(1);
        expect(merged[0].alias).to.equal('AP 1');
    });
});

describe('answer of the AP search', () => {
    const found = [
        { ip: '127.0.0.11', alias: 'AP One', source: 'udp' as const },
        { ip: '127.0.0.12', alias: 'AP Two', source: 'udp' as const },
    ];

    it('lists the found APs and marks those of a running client', () => {
        const answer = discoveryAnswer(found, new Set(['127.0.0.11']), []);
        expect(answer.aps.map(ap => ap.configured)).to.deep.equal([true, false]);
        expect(discoveryAnswer([], new Set(), []).args).to.deep.equal([0, 0]);
    });
});

describe('AP search fills the table of the settings (UA-14)', () => {
    const found = [
        { ip: '127.0.0.11', alias: 'AP One', source: 'udp' as const },
        { ip: '127.0.0.12', alias: 'AP Two', source: 'udp' as const },
        { ip: '127.0.0.13', alias: 'ap one', source: 'udp' as const },
    ];

    it('adds the new APs with valid unique keys and keeps the rows of the table', () => {
        const rows = [{ host: '127.0.0.11', key: 'lab' }];
        const answer = discoveryAnswer(found, new Set(), rows);
        expect(answer.native?.aps).to.deep.equal([
            { host: '127.0.0.11', key: 'lab' },
            { host: '127.0.0.12', key: 'ap_two' },
            { host: '127.0.0.13', key: 'ap_one' },
        ]);
        expect(answer.result).to.equal('found');
        expect(answer.args).to.deep.equal([3, 2]);
    });

    it('adds no row for an AP whose IP a running client of a host name or host:port has', () => {
        const rows = [
            { host: 'aphost', key: 'one' },
            { host: '127.0.0.12:80', key: 'two' },
        ];
        const answer = discoveryAnswer(found.slice(0, 2), new Set(['127.0.0.11']), rows);
        expect(answer.native?.aps).to.deep.equal(rows);
        expect(answer.args).to.deep.equal([2, 0]);
    });
});

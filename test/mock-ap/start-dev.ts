import * as fs from 'node:fs';
import * as path from 'node:path';
import { renderMockJson } from './json-renderer';
import { startMockPair } from './mock-ap';

const FAULTY = new Set(['0000AA000000000F', '0000AA0000000010']);
const TEST_TAG = '0000AA000000000E';

/**
 * Starts the two mock access points of the tests on fixed ports of 127.0.0.1 for a manual run in the dev-server
 * (anonymised fixtures only). The check-in times are moved to now, except the two faulty entries, so that the
 * list looks like a running installation. Ends on SIGINT or SIGTERM.
 */
async function main(): Promise<void> {
    const port1 = Number(process.argv[2] ?? 18081);
    const port2 = Number(process.argv[3] ?? port1 + 1);
    const { ap1, ap2, network } = await startMockPair(20, [port1, port2]);
    network.xferDelayMs = Number(process.env.MOCK_XFER_MS ?? 20000);
    network.jsonRenderer = (json, type, drawing) => renderMockJson(json, type, drawing.files);
    if (process.env.MOCK_FIRMWARE) {
        for (const ap of [ap1, ap2]) {
            ap.sysinfo.buildversion = process.env.MOCK_FIRMWARE;
        }
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const newest = Math.max(
        ...[...ap1.tags.values(), ...ap2.tags.values()].filter(t => !FAULTY.has(t.mac)).map(t => t.lastseen),
    );
    const shift = nowSec - newest - 30;
    for (const ap of [ap1, ap2]) {
        for (const tag of ap.tags.values()) {
            if (FAULTY.has(tag.mac)) {
                continue;
            }
            tag.lastseen += shift;
            if (tag.nextcheckin && tag.nextcheckin < 3216153600) {
                tag.nextcheckin += shift;
            }
        }
        ap.apConfig.stopsleep = 0;
        ap.apConfig.maxsleep = 10;
        const fonts: [string, string][] = [
            ['/fonts/Barlow-Regular.ttf', path.join(__dirname, '..', '..', 'fonts', 'barlow', 'Barlow-Regular.ttf')],
            ['/fonts/Signika-SB.ttf', path.join(__dirname, '..', 'fixtures', 'fonts', 'signika', 'Signika-SB.ttf')],
        ];
        for (const [name, file] of fonts) {
            if (fs.existsSync(file)) {
                ap.files.set(name, fs.readFileSync(file));
            }
        }
        const symbolFonts = ap === ap1 ? ['oepl-mdi.ttf', 'oepl-mdi-2.ttf'] : ['oepl-mdi.ttf'];
        for (const name of symbolFonts) {
            ap.files.set(`/fonts/${name}`, fs.readFileSync(path.join(__dirname, '..', '..', 'fonts', 'mdi', name)));
        }
        ap.previews.set(
            TEST_TAG,
            fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'preview', 'layout-bwr-384x168.raw')),
        );
    }
    const linked = [...ap1.tags.values(), ...ap2.tags.values()]
        .filter(tag => !FAULTY.has(tag.mac) && tag.isexternal === false && nowSec - tag.lastseen < 3 * 86400)
        .map(tag => ({ mac: tag.mac, link: ap1.tags.get(tag.mac)?.isexternal === false ? ap1 : ap2 }));
    setInterval(() => {
        for (const { mac, link } of linked) {
            network.checkIn(mac, link);
        }
    }, 60_000);
    console.log(`mock APs on ${ap1.address} and ${ap2.address}`);
    const stop = (): void => {
        void Promise.all([ap1.stop(), ap2.stop()]).then(() => process.exit(0));
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
}

void main();

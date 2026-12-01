import { expect } from 'chai';
import { StuckPendingWatcher, parseTransferError, parseTransferLog } from './stuck-pending';

const MAC = '0000AA000000000E';
const T0 = new Date(2026, 11, 1, 10, 0, 0).getTime();
const sec = (ms: number): number => Math.floor(ms / 1000);

describe('StuckPendingWatcher', () => {
    it('does nothing in the normal flow (fetched by the connecting AP)', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        watcher.onFetched(MAC, T0 + 200);
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(T0 + 600_000) }, T0 + 610_000)).to.equal(
            'none',
        );
        expect(watcher.inFlight(MAC)).to.equal(true);
        watcher.onTransferComplete(MAC, T0 + 600_000, true);
        expect(watcher.evaluate(MAC, { drawingPending: 0, lastseen: sec(T0 + 600_000) }, T0 + 700_000)).to.equal(
            'none',
        );
    });

    it('re-triggers after a check-in plus tolerance when the notification was lost', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        const checkIn = T0 + 300_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(T0 - 1000) }, T0 + 200_000)).to.equal('none');
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 59_000)).to.equal('none');
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 61_000)).to.equal(
            'retrigger',
        );
        expect(watcher.retriggersToday(MAC, checkIn + 61_000)).to.equal(1);
    });

    it('does not count a check-in that happened before the image', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(T0) - 5 }, T0 + 3_600_000)).to.equal('none');
    });

    it('treats a remaining pending found at start like a lost notification', () => {
        const watcher = new StuckPendingWatcher();
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(T0 - 100_000) }, T0)).to.equal('none');
        const checkIn = T0 + 500_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 60_500)).to.equal(
            'retrigger',
        );
    });

    it('only clears when the report of the connecting AP did not reach the drawing AP', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        watcher.onFetched(MAC, T0 + 200);
        const done = T0 + 300_000;
        watcher.onTransferComplete(MAC, done, true);
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(done) }, done + 30_000)).to.equal('none');
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(done) }, done + 61_000)).to.equal('clear');
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(done) }, done + 120_000)).to.equal('none');
    });

    it('treats a remainder after a report of the drawing AP like a lost notification', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onTransferComplete(MAC, T0, false);
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(T0) }, T0 + 61_000)).to.equal('none');
        const checkIn = T0 + 600_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 61_000)).to.equal(
            'retrigger',
        );
    });

    it('ends a fetch without "xfer complete" after a check-in plus tolerance', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        watcher.onFetched(MAC, T0 + 200);
        const checkIn = T0 + 600_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 30_000)).to.equal('none');
        expect(watcher.inFlight(MAC)).to.equal(true);
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 61_000)).to.equal(
            'retrigger',
        );
        expect(watcher.inFlight(MAC)).to.equal(false);
    });

    it('keeps a fetch message that arrived just before "new image" (two WebSockets)', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onFetched(MAC, T0);
        watcher.onNewImage(MAC, T0 + 150);
        expect(watcher.inFlight(MAC)).to.equal(true);
        watcher.onNewImage(MAC, T0 + 60_000);
        expect(watcher.inFlight(MAC)).to.equal(false);
    });

    it('starts again after "xfer timeout"', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        watcher.onFetched(MAC, T0 + 200);
        watcher.onTransferTimeout(MAC, T0 + 500_000);
        expect(watcher.inFlight(MAC)).to.equal(false);
        const checkIn = T0 + 600_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 61_000)).to.equal(
            'retrigger',
        );
    });

    it('allows at most one re-trigger per check-in', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        const checkIn = T0 + 300_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 61_000)).to.equal(
            'retrigger',
        );
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 400_000)).to.equal(
            'none',
        );
        const next = checkIn + 600_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(next) }, next + 61_000)).to.equal('retrigger');
    });

    it('stops after three re-triggers a day, reports the limit once and starts again the next day', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        let time = T0;
        for (let i = 0; i < 3; i++) {
            time += 600_000;
            expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(time) }, time + 61_000)).to.equal(
                'retrigger',
            );
        }
        time += 600_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(time) }, time + 61_000)).to.equal('limit');
        expect(watcher.limitReached(MAC, time + 61_000)).to.equal(true);
        time += 600_000;
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(time) }, time + 61_000)).to.equal('none');
        const nextDay = new Date(2026, 11, 2, 10, 0, 0).getTime();
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(nextDay) }, nextDay + 61_000)).to.equal(
            'retrigger',
        );
    });

    it('starts every watch again after a reconnect', () => {
        const watcher = new StuckPendingWatcher();
        watcher.onNewImage(MAC, T0);
        const checkIn = T0 + 300_000;
        watcher.onReconnect(checkIn + 30_000);
        expect(watcher.evaluate(MAC, { drawingPending: 1, lastseen: sec(checkIn) }, checkIn + 61_000)).to.equal('none');
    });
});

describe('transfer log parsing', () => {
    it('recognises the transfer messages of the AP', () => {
        expect(parseTransferLog(`new image: /current/${MAC}_986696.pending`)).to.deep.equal({
            kind: 'newImage',
            mac: MAC,
        });
        expect(
            parseTransferLog(`prepareExternalDataAvail GET http://192.0.2.10/getdata?mac=${MAC}&md5=9F6362DCE9314CDA`),
        ).to.deep.equal({ kind: 'fetched', mac: MAC });
        expect(parseTransferLog(`${MAC} reports xfer complete\r\n`)).to.deep.equal({ kind: 'complete', mac: MAC });
        expect(parseTransferLog(`Updating ${MAC}`)).to.deep.equal({ kind: 'updating', mac: MAC });
        expect(parseTransferLog('new image is the same as current image. not updating tag.')).to.deep.equal({
            kind: 'sameImage',
        });
        expect(parseTransferLog('get weather')).to.equal(undefined);
    });

    it('recognises missing uploads and memory warnings', () => {
        expect(parseTransferError(`Not found: /temp/${MAC}_123456.jpg`)).to.deep.equal({
            kind: 'notFound',
            mac: MAC,
            file: `/temp/${MAC}_123456.jpg`,
        });
        expect(parseTransferError('low on memory. Fallback to 1bpp')).to.deep.equal({ kind: 'lowMemory' });
        expect(parseTransferError('json error InvalidInput')).to.equal(undefined);
    });
});

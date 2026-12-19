import { expect } from 'chai';
import { ManualClock } from '../trigger/clock';
import { MAX_DAYS, MAX_FILE_BYTES, TagLog, tagFile, type TagReading } from './tag-log';

const MAC = '0000021EAABBCCDD';

class Disk {
    public readonly files = new Map<string, string>();
    public writes = 0;
    public readonly clock = new ManualClock(new Date(2026, 11, 19, 10, 0).getTime());

    public log(): TagLog {
        return new TagLog({
            clock: this.clock,
            read: path => Promise.resolve(this.files.get(path)),
            write: (path, text) => {
                this.writes++;
                this.files.set(path, text);
                return Promise.resolve();
            },
            remove: path => {
                this.files.delete(path);
                return Promise.resolve();
            },
            log: { debug: () => undefined },
        });
    }
}

let seen = 1_000;
function reading(mv: number, extra: Partial<TagReading> = {}): TagReading {
    seen += 60;
    return { lastseen: seen, batteryMv: mv, temperature: 18, rssi: -60, lqi: 80, wakeupReason: 0, ...extra };
}

describe('tag log', () => {
    it('keeps one record per day with the value at the end, min, max, temperatures and RSSI median', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        await log.note(MAC, reading(2600, { rssi: -70, temperature: 15 }));
        await log.note(MAC, reading(2550, { rssi: -60, temperature: 20 }));
        await log.note(MAC, reading(2550, { rssi: -50 }));
        const days = await log.days(MAC);
        expect(days).to.deep.equal([
            { d: '2026-12-19', mv: 2550, ch: true, mn: 2550, mx: 2600, tn: 15, tx: 20, n: 3, rm: -60, rn: -70, lm: 80 },
        ]);
    });

    it('ignores a record without a newer lastseen, RSSI 100 and voltage 0 or 1337', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        const first = reading(2600);
        await log.note(MAC, first);
        await log.note(MAC, { ...first, batteryMv: 2100 });
        await log.note(MAC, reading(1337, { rssi: 100 }));
        await log.note(MAC, reading(0, { rssi: 0 }));
        const [day] = await log.days(MAC);
        expect(day).to.include({ n: 3, mv: 2600, mn: 2600, rn: -60 });
    });

    it('writes the running days in one file and a finished day once after midnight', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        await log.note(MAC, reading(2600));
        await log.saveToday();
        await log.saveToday();
        expect(disk.writes).to.equal(1);
        await disk.clock.advanceTo(new Date(2026, 11, 20, 0, 5).getTime());
        await log.rollover();
        expect(JSON.parse(disk.files.get(tagFile(MAC))!).days).to.have.length(1);
        await log.note(MAC, reading(2550));
        const days = await log.days(MAC);
        expect(days.map(day => [day.d, day.mv])).to.deep.equal([
            ['2026-12-19', 2600],
            ['2026-12-20', 2550],
        ]);
    });

    it('keeps the running day over a restart in the middle of the day', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        await log.note(MAC, reading(2600));
        await log.saveToday();
        const again = disk.log();
        await again.load();
        await again.note(MAC, reading(2550));
        const [day] = await again.days(MAC);
        expect(day).to.include({ n: 2, mv: 2550, mx: 2600 });
    });

    it('detects a battery change only on a restart with a rise of at least 0.1 V', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        await log.note(MAC, reading(2350));
        expect(await log.note(MAC, reading(2600))).to.equal(undefined);
        expect(await log.possibleChangeAt(MAC)).to.equal(disk.clock.now());
        expect(await log.changedAt(MAC)).to.equal(undefined);
        expect(await log.note(MAC, reading(2350))).to.equal(undefined);
        expect(await log.note(MAC, reading(2600, { wakeupReason: 0xfc }))).to.equal(2600);
        expect(await log.changedAt(MAC)).to.equal(disk.clock.now());
        expect(await log.possibleChangeAt(MAC)).to.equal(undefined);
        expect(await log.note(MAC, reading(2600, { wakeupReason: 0xfc }))).to.equal(undefined);
    });

    it('keeps at most 400 days and 64 KiB per tag', async () => {
        const disk = new Disk();
        const big = Array.from({ length: 450 }, (_, i) => ({
            d: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
            mv: 2600,
            n: 300,
            rm: -60,
            rn: -70,
            lm: 80,
            tn: 10,
            tx: 20,
            mn: 2600,
            mx: 2600,
        }));
        disk.files.set(tagFile(MAC), JSON.stringify({ version: 1, days: big }));
        const log = disk.log();
        await log.load();
        await log.note(MAC, reading(2600));
        await disk.clock.advance(86_400_000);
        await log.rollover();
        const text = disk.files.get(tagFile(MAC))!;
        expect(Buffer.byteLength(text)).to.be.at.most(MAX_FILE_BYTES);
        expect(JSON.parse(text).days.length).to.be.at.most(MAX_DAYS);
        expect(JSON.parse(text).days.at(-1).d).to.equal('2026-12-19');
    });

    it('deletes the recording with the tag', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        await log.note(MAC, reading(2600));
        await disk.clock.advance(86_400_000);
        await log.rollover();
        await log.note(MAC, reading(2600));
        await log.forget(MAC);
        expect(disk.files.has(tagFile(MAC))).to.equal(false);
        expect(JSON.parse(disk.files.get('monitor/today.json')!).days).to.deep.equal({});
        expect(await log.days(MAC)).to.deep.equal([]);
    });

    it('needs about 24 small writes plus one per tag and day', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        disk.writes = 0;
        for (let hour = 0; hour < 24; hour++) {
            for (let i = 0; i < 10; i++) {
                await log.note(`0000AA00BB00CC${String(i).padStart(2, '0')}`, reading(2600));
            }
            await disk.clock.advance(3_600_000);
            await log.saveToday();
        }
        await log.rollover();
        expect(disk.writes).to.be.at.most(24 + 10 + 2);
    });

    it('does not count a repeated record as the first check-in of a new day', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        const last = reading(2600);
        await log.note(MAC, last);
        await disk.clock.advanceTo(new Date(2026, 11, 20, 0, 5).getTime());
        await log.note(MAC, { ...last });
        await log.note(MAC, reading(2590));
        const days = await log.days(MAC);
        expect(days.map(day => [day.d, day.n])).to.deep.equal([
            ['2026-12-19', 1],
            ['2026-12-20', 1],
        ]);
    });

    it('writes nothing for a MAC that is not a tag MAC', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        expect(await log.note('../x', reading(2600))).to.equal(undefined);
        await log.forget('a/b');
        await log.saveToday();
        expect([...disk.files.keys()].some(path => path.includes('..') || path.includes('a/b'))).to.equal(false);
    });

    it('writes the file of a tag for a possible change at most once a day', async () => {
        const disk = new Disk();
        const log = disk.log();
        await log.load();
        for (let i = 0; i < 5; i++) {
            await log.note(MAC, reading(2400));
            await log.note(MAC, reading(2600));
        }
        const writes = [...disk.files.keys()].filter(path => path === tagFile(MAC)).length;
        expect(writes).to.equal(1);
        expect(disk.writes).to.equal(1);
        expect(await log.possibleChangeAt(MAC)).to.be.a('number');
    });
});

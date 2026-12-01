import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { TagRecord } from '../ap/types';
import { TagRegistry, availability, batteryPercent } from './tag-registry';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'test', 'fixtures');
const load = (file: string): TagRecord[] =>
    JSON.parse(fs.readFileSync(path.join(FIXTURES, file), 'utf8')) as TagRecord[];

const TEST_TAG = '0000AA000000000E';
const LOCAL_TAG = '0000AA000000000B';
const UNDRAWN_TAG = '0000AA0000000004';
const FAULTY = ['0000AA000000000F', '0000AA0000000010'];

describe('TagRegistry', () => {
    let registry: TagRegistry;

    beforeEach(() => {
        registry = new TagRegistry(['ap1', 'ap2']);
        registry.replaceAll('ap1', load('ap1-tags.json'));
        registry.replaceAll('ap2', load('ap2-tags.json'));
    });

    it('lists every tag once and keeps the AP displays apart', () => {
        const all = new Set([...load('ap1-tags.json'), ...load('ap2-tags.json')].map(t => t.mac));
        expect(registry.tags()).to.have.length(all.size - 2);
        expect(
            registry
                .displays()
                .map(d => d.mac)
                .sort(),
        ).to.deep.equal(['0000AA0000000D01', '0000AA0000000D02']);
    });

    it('recognises a display that the other AP reports with content mode 12 and a real RSSI', () => {
        const display = registry.get('0000AA0000000D01')!;
        expect(display.entries.get('ap1')!.contentMode).to.equal(12);
        expect(display.entries.get('ap1')!.RSSI).to.be.lessThan(0);
        expect(display.isApDisplay).to.equal(true);
        expect(display.displayOf).to.equal('ap2');
        expect(registry.get('0000AA0000000D02')!.displayOf).to.equal('ap1');
    });

    it('takes the link AP from isexternal and the drawing AP from the content mode', () => {
        const test = registry.get(TEST_TAG)!;
        expect(test.linkAp).to.equal('ap2');
        expect(test.drawingAp).to.equal('ap1');
        expect(test.settings.rotate).to.equal(test.entries.get('ap1')!.rotate);
        expect(test.measurement).to.equal(test.entries.get('ap2'));
        const local = registry.get(LOCAL_TAG)!;
        expect(local.linkAp).to.equal('ap1');
        expect(local.drawingAp).to.equal('ap1');
    });

    it('has no drawing AP when no AP draws and falls back to the first non empty alias', () => {
        const tag = registry.get(UNDRAWN_TAG)!;
        expect(tag.drawingAp).to.equal(undefined);
        expect(tag.linkAp).to.equal('ap2');
        expect(tag.settings.alias).to.equal('');
        expect(tag.alias).to.equal('Tag 10');
    });

    it('marks faulty entries as not available', () => {
        const now = Math.max(
            ...load('ap1-tags.json')
                .map(t => t.lastseen)
                .filter(t => t < 3216153600),
        );
        for (const mac of FAULTY) {
            expect(availability(registry.get(mac)!, now, 600).available).to.equal(false);
        }
        expect(availability(registry.get(LOCAL_TAG)!, now, 600).available).to.equal(true);
    });

    it('drops MACs an AP no longer reports', () => {
        const affected = registry.replaceAll(
            'ap1',
            load('ap1-tags.json').filter(t => t.mac !== LOCAL_TAG),
        );
        expect(affected).to.include(LOCAL_TAG);
        expect(registry.get(LOCAL_TAG)!.entries.has('ap1')).to.equal(false);
    });

    it('follows a change of the drawing AP', () => {
        const ap2Record = { ...registry.get(TEST_TAG)!.entries.get('ap2')!, contentMode: 1 };
        const ap1Record = { ...registry.get(TEST_TAG)!.entries.get('ap1')!, contentMode: 12 };
        registry.update('ap2', ap2Record);
        registry.update('ap1', ap1Record);
        expect(registry.get(TEST_TAG)!.drawingAp).to.equal('ap2');
    });

    it('takes the link AP when two APs draw (lost "takes control" message), whichever reported last', () => {
        const merged = registry.get(TEST_TAG)!;
        const link = merged.linkAp!;
        const other = [...merged.entries.keys()].find(ap => ap !== link)!;
        registry.update(link, { ...merged.entries.get(link)!, contentMode: 1 });
        registry.update(other, { ...merged.entries.get(other)!, contentMode: 19 });
        expect(registry.get(TEST_TAG)!.drawingAp).to.equal(link);
        expect(registry.get(TEST_TAG)!.drawingAps).to.have.members([link, other]);
        registry.update(link, { ...merged.entries.get(link)!, contentMode: 1 });
        expect(registry.get(TEST_TAG)!.drawingAp).to.equal(link);
    });

    it('computes battery percent and ignores unknown values', () => {
        expect(batteryPercent(3000)).to.equal(100);
        expect(batteryPercent(2600)).to.equal(50);
        expect(batteryPercent(2000)).to.equal(0);
        expect(batteryPercent(0)).to.equal(undefined);
        expect(batteryPercent(1337)).to.equal(undefined);
    });
});

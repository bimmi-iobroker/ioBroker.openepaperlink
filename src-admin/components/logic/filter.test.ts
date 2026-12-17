import { expect } from 'chai';
import type { TagView } from '../../../src/lib/ui/ui-types';
import {
    DEFAULT_FILTER,
    NO_ROOM,
    filterTags,
    matchesFilter,
    roomOptions,
    sortTags,
    tagStatus,
    tagSubtitle,
} from './filter';

function makeTag(overrides: Partial<TagView>): TagView {
    return {
        mac: '0000AA0000000001',
        alias: 'Tag',
        room: null,
        batteryPercent: 80,
        batteryMv: 2900,
        lowBat: false,
        lastSeen: 1000,
        available: true,
        linkAp: 'ap1',
        drawingAp: 'ap1',
        knownAt: ['ap1'],
        contentMode: 0,
        contentModeName: '',
        source: 'ap',
        contentState: 'shown',
        sendsToday: 0,
        sendsTodayAuto: 0,
        sendsTodayPress: 0,
        baseMinIntervalMin: null,
        dailyLimit: 48,
        triggerMode: 'command',
        lastSent: null,
        lastShown: null,
        expectedAt: null,
        lastError: '',
        layoutMissing: null,
        contentWarning: '',
        pending: 0,
        adapterContent: true,
        previewUrl: null,
        previewKind: null,
        previewError: '',
        hwType: 0,
        model: '',
        width: 296,
        height: 128,
        ghost: false,
        ...overrides,
    };
}

const KITCHEN = { id: 'enum.rooms.kitchen', name: { en: 'Kitchen', de: 'Küche' } };
const OFFICE = { id: 'enum.rooms.office', name: 'Office' };

const TAGS: TagView[] = [
    makeTag({ mac: '0000AA000000000A', alias: 'Fridge', room: KITCHEN, batteryPercent: 20, lastSeen: 5000 }),
    makeTag({
        mac: '0000AA000000000B',
        alias: 'desk',
        room: OFFICE,
        linkAp: 'ap2',
        drawingAp: 'ap2',
        contentState: 'waiting',
        lastSeen: 9000,
    }),
    makeTag({
        mac: '0000AA000000000C',
        alias: 'Attic',
        room: null,
        available: false,
        lowBat: true,
        batteryPercent: 3,
        lastSeen: null,
        contentState: 'error',
        lastError: 'timeout',
    }),
    makeTag({
        mac: '0000AA000000000D',
        alias: 'Old',
        ghost: true,
        batteryPercent: null,
        linkAp: 'ap2',
        drawingAp: 'ap1',
    }),
];

const macs = (tags: TagView[]): string[] => tags.map(t => t.mac);

describe('filter', () => {
    describe('tagStatus', () => {
        it('derives a shown tag', () => {
            expect(tagStatus(makeTag({}))).to.deep.equal(['shown']);
        });

        it('marks pending commands as waiting', () => {
            expect(tagStatus(makeTag({ contentState: 'sent', pending: 2 }))).to.deep.equal(['waiting']);
        });

        it('combines several states in a fixed order', () => {
            expect(
                tagStatus(makeTag({ contentState: 'error', pending: 1, available: false, ghost: true })),
            ).to.deep.equal(['waiting', 'error', 'offline', 'ghost']);
        });

        it('returns nothing for an idle tag without content state', () => {
            expect(tagStatus(makeTag({ contentState: '' }))).to.deep.equal([]);
        });

        it('marks content the AP draws by itself instead of shown', () => {
            expect(tagStatus(makeTag({ adapterContent: false, contentState: '' }))).to.deep.equal(['apContent']);
        });

        it('keeps a waiting send next to the AP content', () => {
            expect(tagStatus(makeTag({ adapterContent: false, contentState: 'waiting' }))).to.deep.equal([
                'waiting',
                'apContent',
            ]);
        });

        it('shows no AP content for ghosts and tags no AP knows', () => {
            expect(tagStatus(makeTag({ adapterContent: false, contentState: '', ghost: true }))).to.deep.equal([
                'ghost',
            ]);
            expect(tagStatus(makeTag({ adapterContent: false, contentState: '', knownAt: [] }))).to.deep.equal([]);
        });
    });

    describe('matchesFilter', () => {
        it('searches alias, MAC and translated room name without case', () => {
            const search = (text: string): string[] =>
                macs(TAGS.filter(t => matchesFilter(t, { ...DEFAULT_FILTER, search: text }, 'de')));
            expect(search('FRIDGE')).to.deep.equal(['0000AA000000000A']);
            expect(search('00000c')).to.deep.equal(['0000AA000000000C']);
            expect(search('küche')).to.deep.equal(['0000AA000000000A']);
            expect(search('  ')).to.have.length(4);
        });

        it('filters by room, including tags without room', () => {
            const byRoom = (room: string): string[] =>
                macs(TAGS.filter(t => matchesFilter(t, { ...DEFAULT_FILTER, room }, 'en')));
            expect(byRoom('enum.rooms.office')).to.deep.equal(['0000AA000000000B']);
            expect(byRoom(NO_ROOM)).to.deep.equal(['0000AA000000000C', '0000AA000000000D']);
        });

        it('filters by linking or drawing AP', () => {
            const byAp = (ap: string): string[] =>
                macs(TAGS.filter(t => matchesFilter(t, { ...DEFAULT_FILTER, ap }, 'en')));
            expect(byAp('ap2')).to.deep.equal(['0000AA000000000B', '0000AA000000000D']);
            expect(byAp('ap1')).to.deep.equal(['0000AA000000000A', '0000AA000000000C', '0000AA000000000D']);
        });

        it('filters by state', () => {
            const byState = (state: (typeof DEFAULT_FILTER)['state']): string[] =>
                macs(TAGS.filter(t => matchesFilter(t, { ...DEFAULT_FILTER, state }, 'en')));
            expect(byState('all')).to.have.length(4);
            expect(byState('offline')).to.deep.equal(['0000AA000000000C']);
            expect(byState('lowBat')).to.deep.equal(['0000AA000000000C']);
            expect(byState('waiting')).to.deep.equal(['0000AA000000000B']);
            expect(byState('error')).to.deep.equal(['0000AA000000000C']);
            expect(byState('ghost')).to.deep.equal(['0000AA000000000D']);
        });
    });

    describe('sortTags', () => {
        it('sorts by alias ignoring case', () => {
            expect(sortTags(TAGS, 'alias', 'en').map(t => t.alias)).to.deep.equal(['Attic', 'desk', 'Fridge', 'Old']);
        });

        it('sorts by room name with tags without room last', () => {
            expect(sortTags(TAGS, 'room', 'de').map(t => t.alias)).to.deep.equal(['Fridge', 'desk', 'Attic', 'Old']);
        });

        it('sorts by last seen, newest first and unknown last', () => {
            expect(sortTags(TAGS, 'lastSeen', 'en').map(t => t.alias)).to.deep.equal([
                'desk',
                'Fridge',
                'Old',
                'Attic',
            ]);
        });

        it('sorts by battery, lowest first and unknown last', () => {
            expect(sortTags(TAGS, 'battery', 'en').map(t => t.alias)).to.deep.equal(['Attic', 'Fridge', 'desk', 'Old']);
        });

        it('does not change the input array', () => {
            const before = macs(TAGS);
            sortTags(TAGS, 'battery', 'en');
            expect(macs(TAGS)).to.deep.equal(before);
        });
    });

    it('filterTags filters and sorts in one step', () => {
        expect(macs(filterTags(TAGS, { ...DEFAULT_FILTER, ap: 'ap1' }, 'battery', 'en'))).to.deep.equal([
            '0000AA000000000C',
            '0000AA000000000A',
            '0000AA000000000D',
        ]);
    });

    it('roomOptions lists every room once, sorted by translated name', () => {
        const tags = [...TAGS, makeTag({ mac: '0000AA000000000F', room: KITCHEN })];
        expect(roomOptions(tags, 'de')).to.deep.equal([
            { id: 'enum.rooms.kitchen', name: 'Küche' },
            { id: 'enum.rooms.office', name: 'Office' },
        ]);
    });
});

describe('filter with a missing layout (UA-10)', () => {
    const tag = makeTag({ source: 'layout', contentState: '', layoutMissing: 'kitchen' });

    it('has the status layoutMissing and counts for the filter "error"', () => {
        expect(tagStatus(tag)).to.include('layoutMissing');
        expect(matchesFilter(tag, { ...DEFAULT_FILTER, state: 'error' }, 'en')).to.equal(true);
        expect(tagStatus(makeTag({}))).to.not.include('layoutMissing');
    });
});

describe('second line of the tag card (UA-31)', () => {
    it('shows the MAC only when the first line shows the alias', () => {
        expect(tagSubtitle(makeTag({ alias: '', mac: 'AABB' }), 'No room')).to.equal('No room');
        expect(tagSubtitle(makeTag({ alias: 'Kitchen', mac: 'AABB' }), 'Kitchen room')).to.equal('Kitchen room | AABB');
    });
});

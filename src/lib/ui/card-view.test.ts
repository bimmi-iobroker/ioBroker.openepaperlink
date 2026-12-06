import { expect } from 'chai';
import { CONTENT_MODE_EXTERNAL_IMAGE, CONTENT_MODE_JSON_TEMPLATE } from '../ap/types';
import { cardContent, type CardInput } from './card-view';

const AP_URL = '/files/openepaperlink.0.previews/TAG-ap.png';
const OWN_URL = '/files/openepaperlink.0.previews/TAG.png';

function input(overrides: Partial<CardInput>): CardInput {
    return {
        source: 'layout',
        layout: 'kitchen',
        contentMode: CONTENT_MODE_EXTERNAL_IMAGE,
        contentState: 'shown',
        apUrl: '',
        ownUrl: OWN_URL,
        ...overrides,
    };
}

describe('Tag card content', () => {
    it('prefers the AP preview', () => {
        const card = cardContent(input({ apUrl: AP_URL }));
        expect(card).to.deep.equal({
            adapterContent: true,
            contentState: 'shown',
            previewUrl: AP_URL,
            previewKind: 'ap',
        });
    });

    it('falls back to the own preview while the layout is the content of the tag', () => {
        for (const contentMode of [CONTENT_MODE_EXTERNAL_IMAGE, CONTENT_MODE_JSON_TEMPLATE]) {
            const card = cardContent(input({ contentMode }));
            expect(card.previewUrl).to.equal(OWN_URL);
            expect(card.previewKind).to.equal('adapter');
        }
    });

    it('shows no own preview when the AP draws something else', () => {
        for (const overrides of [
            { source: 'ap' },
            { source: '' },
            { layout: '' },
            { contentMode: 0 },
            { contentMode: 22 },
        ] as Partial<CardInput>[]) {
            const card = cardContent(input(overrides));
            expect(card.previewUrl, JSON.stringify(overrides)).to.equal(null);
            expect(card.previewKind).to.equal(null);
            expect(card.adapterContent).to.equal(false);
        }
    });

    it('drops shown, sent and error of an old send when the tag was re-paired or switched at the AP', () => {
        for (const contentState of ['shown', 'sent', 'error'] as const) {
            expect(cardContent(input({ contentMode: 0, contentState })).contentState).to.equal('');
        }
        expect(cardContent(input({ contentMode: 0, contentState: 'waiting' })).contentState).to.equal('waiting');
    });

    it('keeps the AP preview of content the AP draws by itself', () => {
        const card = cardContent(input({ source: 'ap', contentMode: 0, apUrl: AP_URL }));
        expect(card.previewKind).to.equal('ap');
        expect(card.contentState).to.equal('');
    });
});

describe('Tag card with a missing layout (UA-10)', () => {
    it('shows no send state while the assigned layout does not exist', () => {
        const card = cardContent(input({ contentState: 'error', layoutMissing: true }));
        expect(card.contentState).to.equal('');
        expect(cardContent(input({ contentState: 'error' })).contentState).to.equal('error');
    });
});

describe('Tag card picture after a new preview (UA-06)', () => {
    it('changes the picture URL with the time of the preview state', () => {
        const first = cardContent(input({ apUrl: AP_URL, apTs: 1000 }));
        const second = cardContent(input({ apUrl: AP_URL, apTs: 2000 }));
        expect(first.previewUrl).to.not.equal(second.previewUrl);
        expect(second.previewUrl).to.equal(`${AP_URL}?v=2000`);
        expect(cardContent(input({ ownTs: 1000 })).previewUrl).to.not.equal(
            cardContent(input({ ownTs: 2000 })).previewUrl,
        );
    });
});

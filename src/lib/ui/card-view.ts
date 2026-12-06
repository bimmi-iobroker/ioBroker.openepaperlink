import { CONTENT_MODE_EXTERNAL_IMAGE, CONTENT_MODE_JSON_TEMPLATE } from '../ap/types';
import type { ContentStateName } from './ui-types';

export type PreviewKind = 'ap' | 'adapter' | null;

export interface CardInput {
    source: string;
    layout: string;
    /** Content mode of the tag at its drawing AP. */
    contentMode: number;
    contentState: ContentStateName;
    apUrl: string;
    ownUrl: string;
    /** Time of the last write of `preview.apUrl` in ms; changes the URL so the browser loads a new picture. */
    apTs?: number;
    /** Time of the last write of `preview.url` in ms. */
    ownTs?: number;
    /** The assigned layout does not exist: the card shows that instead of the state of the last send. */
    layoutMissing?: boolean;
}

export interface CardContent {
    /** The content on the tag comes from the adapter (layout assigned and still set at the drawing AP). */
    adapterContent: boolean;
    contentState: ContentStateName;
    previewUrl: string | null;
    previewKind: PreviewKind;
}

function versioned(url: string, ts: number | undefined): string {
    return ts ? `${url}${url.includes('?') ? '&' : '?'}v=${ts}` : url;
}

const LAYOUT_CONTENT_MODES = new Set([CONTENT_MODE_EXTERNAL_IMAGE, CONTENT_MODE_JSON_TEMPLATE]);

/**
 * Decides what the tag card shows: the AP preview first, the own preview of the adapter only while the adapter's
 * layout is still the content of the tag, and the state of the last send only for content the adapter sent.
 *
 * @param input - states of the tag and its content mode at the drawing AP
 */
export function cardContent(input: CardInput): CardContent {
    const adapterContent =
        input.source === 'layout' && input.layout !== '' && LAYOUT_CONTENT_MODES.has(input.contentMode);
    const sendState =
        !input.layoutMissing && (adapterContent || input.contentState === 'waiting') ? input.contentState : '';
    if (input.apUrl) {
        return {
            adapterContent,
            contentState: sendState,
            previewUrl: versioned(input.apUrl, input.apTs),
            previewKind: 'ap',
        };
    }
    if (adapterContent && input.ownUrl) {
        return {
            adapterContent,
            contentState: sendState,
            previewUrl: versioned(input.ownUrl, input.ownTs),
            previewKind: 'adapter',
        };
    }
    return { adapterContent, contentState: sendState, previewUrl: null, previewKind: null };
}

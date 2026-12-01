import { useEffect, useState } from 'react';
import type { Layout, RenderFont, RenderResult } from '../../../packages/render/src/index';
import { useLatest } from '../hooks';
import type { UiContext } from '../types';
import { call, instanceKey, usedFonts, usedImages } from './editor-helpers';
import type { Size } from './logic/editor-state';
import { FontCache, fromBase64, renderEditorPreview, type PreviewSetupAnswer, type PreviewValue } from './preview';

/** Target of the preview: a tag (palette, size, APs) or only a size. */
export interface PreviewTarget {
    mac?: string;
    size: Size;
}

/** Result of the preview hook. */
export interface PreviewOutput {
    setup: PreviewSetupAnswer | null;
    setupError: string;
    fonts: Record<string, RenderFont>;
    result: RenderResult | null;
    renderError: string;
}

const SETUP_DELAY_MS = 250;

const fontCaches = new Map<string, { cache: FontCache; ctx: { current: UiContext } }>();

function fontCacheFor(ctx: UiContext): FontCache {
    const key = instanceKey(ctx);
    let entry = fontCaches.get(key);
    if (!entry) {
        const holder = { current: ctx };
        const cache = new FontCache(async (name, source) => {
            const message = source.startsWith('ap:') ? { name, ap: source.slice(3) } : { name };
            const answer = await call<{ data?: string }>(holder.current, 'getFont', message);
            return answer.ok && answer.data ? fromBase64(answer.data) : undefined;
        });
        entry = { cache, ctx: holder };
        fontCaches.set(key, entry);
    }
    entry.ctx.current = ctx;
    return entry.cache;
}

/**
 * Message of `previewSetup` and `renderPreview` for a target.
 *
 * @param target tag or size
 * @returns `mac` or `size`
 */
export function targetMessage(target: PreviewTarget): { mac: string } | { size: Size } {
    return target.mac ? { mac: target.mac } : { size: { w: target.size.w, h: target.size.h } };
}

/**
 * Editor preview: fetches the render setup of the adapter when target, fonts or images change, loads the fonts the
 * adapter uses and renders the layout in the browser at most once per animation frame.
 *
 * @param ctx UI context
 * @param layout layout to render
 * @param target tag or size
 * @param values test or live values
 * @returns setup, fonts, render result and errors
 */
export function usePreview(
    ctx: UiContext,
    layout: Layout,
    target: PreviewTarget,
    values: Record<string, PreviewValue | undefined>,
): PreviewOutput {
    const ctxRef = useLatest(ctx);
    const layoutRef = useLatest(layout);
    const targetRef = useLatest(target);
    const [setup, setSetup] = useState<PreviewSetupAnswer | null>(null);
    const [setupError, setSetupError] = useState('');
    const [fonts, setFonts] = useState<Record<string, RenderFont>>({});
    const [rendered, setRendered] = useState<{ result: RenderResult | null; error: string }>({
        result: null,
        error: '',
    });

    const setupKey = JSON.stringify({
        mac: target.mac ?? null,
        size: target.mac ? null : target.size,
        fonts: usedFonts(layout),
        images: usedImages(layout),
    });

    useEffect(() => {
        let cancelled = false;
        const timer = setTimeout(() => {
            void (async () => {
                const answer = await call<PreviewSetupAnswer>(ctxRef.current, 'previewSetup', {
                    layout: layoutRef.current,
                    ...targetMessage(targetRef.current),
                });
                if (cancelled) {
                    return;
                }
                if (!answer.ok || !answer.setup) {
                    setSetupError(answer.error ?? 'previewSetup failed');
                    return;
                }
                const loaded = await fontCacheFor(ctxRef.current).fontsFor(answer.fontSources ?? {});
                if (cancelled) {
                    return;
                }
                setSetupError('');
                setSetup(answer);
                setFonts(loaded);
            })();
        }, SETUP_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [setupKey, ctxRef, layoutRef, targetRef]);

    useEffect(() => {
        if (!setup?.setup) {
            return undefined;
        }
        const frame = window.requestAnimationFrame(() => {
            try {
                setRendered({ result: renderEditorPreview(layout, setup, fonts, values), error: '' });
            } catch (error) {
                setRendered({ result: null, error: error instanceof Error ? error.message : String(error) });
            }
        });
        return () => window.cancelAnimationFrame(frame);
    }, [layout, setup, fonts, values]);

    return { setup, setupError, fonts, result: rendered.result, renderError: rendered.error };
}

/**
 * Live values of the given state ids through `subscribeState`, cleaned up with `unsubscribeState`.
 *
 * @param ctx UI context
 * @param ids state ids
 * @param enabled subscribe only in live mode
 * @returns values by state id
 */
export function useLiveValues(
    ctx: UiContext,
    ids: readonly string[],
    enabled: boolean,
): Record<string, PreviewValue | undefined> {
    const ctxRef = useLatest(ctx);
    const [values, setValues] = useState<Record<string, PreviewValue | undefined>>({});
    const key = ids.filter(id => id !== '').join('\n');
    useEffect(() => {
        if (!enabled || key === '') {
            return undefined;
        }
        const list = key.split('\n');
        const socket = ctxRef.current.socket;
        const handler: ioBroker.StateChangeHandler = (id, state) => {
            setValues(prev => ({
                ...prev,
                [id]: state ? { val: state.val, ts: state.ts, lc: state.lc } : undefined,
            }));
        };
        for (const id of list) {
            Promise.resolve(socket.subscribeState(id, handler)).catch(() => undefined);
        }
        return () => {
            for (const id of list) {
                socket.unsubscribeState(id, handler);
            }
        };
    }, [key, enabled, ctxRef]);
    return values;
}

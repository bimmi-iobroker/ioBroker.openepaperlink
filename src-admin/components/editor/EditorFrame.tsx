import type React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box } from '@mui/material';

/** Stacking order of the full-screen editor: above app bar and drawer (1100/1200), below dialogs and menus (1300). */
export const FULLSCREEN_Z_INDEX = 1250;

/**
 * Frame of the editor. The editor is always rendered into one container, so its React tree (and the local state of
 * every field) stays when switching. Embedded, the container hangs inside a placeholder of the settings panel and
 * scrolls with it; in full screen it moves to `document.body` and covers the whole window, so no transformed
 * ancestor of the admin page can shrink it and dialogs (also attached to `document.body`) stay above it.
 *
 * @param props view mode and content
 * @param props.fullscreen true for the full-screen view
 * @param props.minHeight minimum height when embedded
 * @param props.background background colour in full screen
 * @param props.children editor
 * @returns the placeholder plus the portal
 */
export default function EditorFrame(props: {
    fullscreen: boolean;
    minHeight: number;
    background: string;
    children: React.ReactNode;
}): React.JSX.Element {
    const placeholder = useRef<HTMLDivElement | null>(null);
    const [container] = useState(() => {
        const element = document.createElement('div');
        element.dataset.testid = 'editor-frame';
        return element;
    });

    useLayoutEffect(() => {
        const style = container.style;
        if (props.fullscreen) {
            Object.assign(style, {
                position: 'fixed',
                left: '0',
                top: '0',
                width: '100vw',
                height: '100vh',
                overflow: 'auto',
                boxSizing: 'border-box',
                zIndex: String(FULLSCREEN_Z_INDEX),
                background: props.background,
            });
            document.body.appendChild(container);
        } else {
            Object.assign(style, {
                position: 'static',
                width: '100%',
                height: 'auto',
                overflow: 'visible',
                zIndex: 'auto',
                background: 'transparent',
            });
            placeholder.current?.appendChild(container);
        }
    }, [container, props.fullscreen, props.background]);

    useLayoutEffect(() => () => container.remove(), [container]);

    return (
        <>
            <Box
                ref={placeholder}
                sx={{ width: '100%', minHeight: props.minHeight }}
            />
            {createPortal(props.children, container)}
        </>
    );
}

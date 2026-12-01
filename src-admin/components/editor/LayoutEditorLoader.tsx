import type React from 'react';
import { lazy, Suspense } from 'react';
import { Alert, Box, LinearProgress, useMediaQuery } from '@mui/material';
import type { UiContext } from '../types';

const LayoutEditor = lazy(() => import('./LayoutEditor'));

/** Narrowest window width in pixels at which the editor is offered (3.6: built for the PC). */
export const EDITOR_MIN_WIDTH = 900;

/**
 * Entry of the layout editor in the instance settings: loads the editor (and with it the renderer) only on a wide
 * screen; on a phone it shows a hint and renders nothing else.
 *
 * @param props context from the shell
 * @param props.ctx UI context
 * @returns the editor or the hint
 */
export default function LayoutEditorLoader(props: { ctx: UiContext }): React.JSX.Element {
    const wide = useMediaQuery(`(min-width:${EDITOR_MIN_WIDTH}px)`, { noSsr: true });
    if (!wide) {
        return (
            <Alert
                severity="info"
                data-testid="editor-phone-hint"
            >
                {props.ctx.t(
                    'The layout editor is built for the PC. Please open the instance settings on a wider screen.',
                )}
            </Alert>
        );
    }
    return (
        <Suspense
            fallback={
                <Box sx={{ p: 2 }}>
                    <LinearProgress />
                </Box>
            }
        >
            <LayoutEditor ctx={props.ctx} />
        </Suspense>
    );
}

import type React from 'react';
import { Alert, Snackbar } from '@mui/material';

export interface FeedbackMessage {
    severity: 'success' | 'info' | 'warning' | 'error';
    text: string;
}

/**
 * Short message at the bottom of the screen.
 *
 * @param props message and close handler
 * @param props.message message or null
 * @param props.onClose called when the message disappears
 * @returns the snackbar
 */
export default function Feedback(props: { message: FeedbackMessage | null; onClose: () => void }): React.JSX.Element {
    return (
        <Snackbar
            open={!!props.message}
            autoHideDuration={props.message?.severity === 'error' ? 10_000 : 5_000}
            onClose={props.onClose}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        >
            <Alert
                severity={props.message?.severity ?? 'info'}
                onClose={props.onClose}
                variant="filled"
                sx={{ width: '100%' }}
            >
                {props.message?.text ?? ''}
            </Alert>
        </Snackbar>
    );
}

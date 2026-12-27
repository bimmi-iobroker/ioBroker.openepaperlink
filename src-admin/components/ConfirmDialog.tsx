import type React from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import type { UiContext } from './types';
import { useIsPhone } from './hooks';

export interface ConfirmDialogProps {
    ctx: UiContext;
    open: boolean;
    title: string;
    children: React.ReactNode;
    confirmLabel?: string;
    confirmDisabled?: boolean;
    maxWidth?: 'sm' | 'md';
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

/**
 * Yes/no question before an action.
 *
 * @param props dialog properties
 * @returns the dialog
 */
export default function ConfirmDialog(props: ConfirmDialogProps): React.JSX.Element {
    const { ctx } = props;
    const phone = useIsPhone();
    return (
        <Dialog
            open={props.open}
            onClose={props.onCancel}
            fullScreen={phone}
            maxWidth={props.maxWidth ?? 'sm'}
            fullWidth
        >
            <DialogTitle>{props.title}</DialogTitle>
            <DialogContent>{props.children}</DialogContent>
            <DialogActions>
                <Button
                    onClick={props.onCancel}
                    sx={{ minHeight: 44 }}
                >
                    {ctx.t('Cancel')}
                </Button>
                <Button
                    variant="contained"
                    color={props.danger ? 'error' : 'primary'}
                    disabled={props.confirmDisabled}
                    onClick={props.onConfirm}
                    sx={{ minHeight: 44 }}
                >
                    {props.confirmLabel ?? ctx.t('Yes')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

import type React from 'react';
import { useRef, useState } from 'react';
import { Alert, Box, Button } from '@mui/material';
import UploadIcon from '@mui/icons-material/Upload';
import type { UiAnswer } from '../../../src/lib/ui/ui-types';
import { request } from '../api';
import type { UiContext } from '../types';

const MAX_UPLOAD_MB = 2;
const IMAGE_TYPES = ['image/png', 'image/jpeg'];

interface UploadImageAnswer extends UiAnswer {
    adapter?: string;
    path?: string;
}

interface Props {
    ctx: UiContext;
    onUploaded: (adapter: string, path: string) => void;
}

function toBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

/**
 * Button that stores a picked PNG or JPEG in the file storage of the adapter and hands adapter and path to the element.
 *
 * @param props props of the button
 * @param props.ctx UI context
 * @param props.onUploaded called with adapter and path of the stored file
 */
export default function ImageUpload({ ctx, onUploaded }: Props): React.JSX.Element {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);

    const pick = async (file: File | undefined): Promise<void> => {
        if (!file) {
            return;
        }
        if (file.type && !IMAGE_TYPES.includes(file.type)) {
            setMessage({ severity: 'error', text: ctx.t('Only PNG and JPEG pictures are supported') });
            return;
        }
        if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
            setMessage({ severity: 'error', text: ctx.t('The picture is larger than %s MB', MAX_UPLOAD_MB) });
            return;
        }
        setBusy(true);
        setMessage(null);
        const answer = await request<UploadImageAnswer>(ctx, 'uploadImage', {
            name: file.name,
            data: toBase64(await file.arrayBuffer()),
        });
        setBusy(false);
        if (answer.ok && answer.adapter && answer.path) {
            onUploaded(answer.adapter, answer.path);
            setMessage({
                severity: 'success',
                text: ctx.t('Picture uploaded: %s', `${answer.adapter}/${answer.path}`),
            });
        } else {
            setMessage({ severity: 'error', text: answer.error ?? ctx.t('Unknown error') });
        }
    };

    return (
        <Box>
            <input
                ref={input}
                type="file"
                accept="image/png,image/jpeg"
                hidden
                onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    void pick(file);
                }}
            />
            <Button
                variant="outlined"
                size="small"
                startIcon={<UploadIcon />}
                disabled={busy}
                onClick={() => input.current?.click()}
            >
                {ctx.t('Upload picture')}
            </Button>
            {message ? (
                <Alert
                    severity={message.severity}
                    sx={{ mt: 1 }}
                >
                    {message.text}
                </Alert>
            ) : null}
        </Box>
    );
}

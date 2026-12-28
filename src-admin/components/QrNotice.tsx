import type React from 'react';
import { useEffect, useState } from 'react';
import { Alert } from '@mui/material';
import { request } from './api';
import { useLatest } from './hooks';
import { codeNotices, type CodeCheck } from './logic/code-check';
import type { UiContext } from './types';

const CHECK_DELAY_MS = 600;

/**
 * Tells how readable the QR codes of a layout are with the values of the tag (`checkQr`, answered without contents).
 *
 * @param props tag, layout and parameters
 * @param props.ctx UI context
 * @param props.mac tag MAC
 * @param props.layout layout id
 * @param props.params parameters as JSON text
 * @returns the notice, nothing without a code
 */
export default function QrNotice(props: {
    ctx: UiContext;
    mac: string;
    layout: string;
    params: string;
}): React.JSX.Element | null {
    const { ctx, mac, layout, params } = props;
    const ctxRef = useLatest(ctx);
    const [codes, setCodes] = useState<CodeCheck[]>([]);
    useEffect(() => {
        let cancelled = false;
        const timer = setTimeout(() => {
            void (async () => {
                let values: unknown;
                try {
                    values = JSON.parse(params || '{}');
                } catch {
                    return;
                }
                const answer = await request<{ ok: boolean; codes?: CodeCheck[] }>(ctxRef.current, 'checkQr', {
                    mac,
                    layout,
                    params: values,
                });
                if (!cancelled) {
                    setCodes(answer.ok ? (answer.codes ?? []) : []);
                }
            })();
        }, CHECK_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [mac, layout, params, ctxRef]);
    const notices = codeNotices(codes);
    if (notices.length === 0) {
        return null;
    }
    return (
        <Alert
            severity={notices.every(notice => notice.good) ? 'success' : 'warning'}
            data-testid="tag-qr-notice"
            sx={{ mt: 1 }}
        >
            {notices.map(notice => (
                <div key={notice.text}>{ctx.t(notice.text)}</div>
            ))}
        </Alert>
    );
}

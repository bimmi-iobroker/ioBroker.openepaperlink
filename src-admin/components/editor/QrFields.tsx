import type React from 'react';
import { Alert, Typography } from '@mui/material';
import type { ImageElement, Layout, QrOptions } from '../../../packages/render/src/model';
import type { UiContext } from '../types';
import type { EditorAction } from './logic/editor-state';
import { boundParamKey } from './logic/params';
import {
    passwordSource,
    qrFit,
    stateOfPassword,
    switchQrKind,
    visibleSides,
    withPasswordSource,
    type PasswordSource,
    type Sides,
} from './logic/qr';
import { BoolProp, SelectProp, StateField, TextProp, type ParamBinding } from './PropertyFields';

/**
 * Section "QR code" of an image element with a `qr` block: link or Wi-Fi access, contents, source of the password and
 * how readable the code is.
 *
 * @param props element, layout and handlers
 * @param props.ctx UI context
 * @param props.element element of the draft
 * @param props.layout draft
 * @param props.tagSize size of the tag
 * @param props.bind parameter binding of a text field
 * @param props.dispatch editor actions
 * @returns the section
 */
export default function QrFields(props: {
    ctx: UiContext;
    element: ImageElement & { qr: QrOptions };
    layout: Layout;
    /** Size of the tag, a code beyond its edge is cut. */
    tagSize: Sides;
    bind: (base: string) => ParamBinding;
    dispatch: (action: EditorAction) => void;
}): React.JSX.Element {
    const { ctx, element, layout, tagSize, dispatch } = props;
    const { qr } = element;
    const id = element.id ?? '';
    const update = (patch: Partial<QrOptions>): void =>
        dispatch({ type: 'update', ids: [id], patch: { qr: { ...qr, ...patch } } });
    const sides = visibleSides(layout, id, tagSize);
    const fit = qrFit(element, sides);
    const source = passwordSource(qr);
    const setSource = (next: PasswordSource): void =>
        dispatch({ type: 'updateLayout', patch: withPasswordSource(layout, id, next) });
    const text = (key: 'text' | 'ssid' | 'security', label: string, helperText?: string): React.JSX.Element => (
        <TextProp
            ctx={ctx}
            label={label}
            value={qr[key]}
            helperText={helperText}
            stateInsert
            binding={props.bind(key === 'text' ? 'link' : key)}
            testId={`editor-qr-${key}`}
            onChange={value => update({ [key]: value })}
        />
    );
    return (
        <>
            <SelectProp
                label={ctx.t('Content of the code')}
                value={qr.kind}
                options={[
                    { value: 'text', label: ctx.t('Link or text') },
                    { value: 'wifi', label: ctx.t('Wi-Fi access') },
                ]}
                onChange={kind =>
                    dispatch({
                        type: 'updateLayout',
                        patch: switchQrKind(layout, id, kind === 'wifi' ? 'wifi' : 'text'),
                    })
                }
            />
            {qr.kind === 'wifi' ? (
                <>
                    {text('ssid', ctx.t('Wi-Fi name (SSID)'))}
                    {text('security', ctx.t('Encryption'), ctx.t('For example WPA, WPA3, WEP or open'))}
                    <SelectProp
                        label={ctx.t('Password from')}
                        value={source}
                        options={[
                            { value: 'state', label: ctx.t('Data point') },
                            { value: 'param', label: ctx.t('Parameter of the tag') },
                            { value: 'none', label: ctx.t('No password (open network)') },
                        ]}
                        helperText={
                            source === 'param'
                                ? ctx.t('Bound to parameter %s', boundParamKey(qr.password) ?? '?')
                                : undefined
                        }
                        onChange={next => setSource(next as PasswordSource)}
                    />
                    {source === 'state' ? (
                        <StateField
                            ctx={ctx}
                            label={ctx.t('Data point with the password')}
                            value={stateOfPassword(qr)}
                            onChange={state => update({ password: `{{state:${state}}}` })}
                        />
                    ) : null}
                    <BoolProp
                        label={ctx.t('Hidden network (iPhones do not connect to it by code)')}
                        value={qr.hidden}
                        onChange={hidden => update({ hidden: hidden || undefined })}
                    />
                </>
            ) : (
                text('text', ctx.t('Link or text'))
            )}
            <Alert
                severity={fit.rating === 'good' ? 'success' : 'warning'}
                data-testid="editor-qr-fit"
            >
                {fit.rating === 'good'
                    ? ctx.t('%s modules plus margin, %s px per module: well readable', fit.size, fit.scale)
                    : ctx.t(
                          'Too small: this content needs at least %s x %s px, the element has %s x %s. Make it larger or shorten the content.',
                          fit.min,
                          fit.min,
                          sides.w,
                          sides.h,
                      )}
            </Alert>
            {qr.kind === 'wifi' ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {ctx.t(
                        'The preview shows an example password. The code with the real one is on the tag and on the access point, where everybody in the home network can read it: use a guest network.',
                    )}
                </Typography>
            ) : null}
        </>
    );
}

import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, IconButton, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { AI_MAX_RULES, AI_WEATHER_RULES } from '../../../packages/render/src/ai-prompt';
import type { Rgb } from '../../../packages/render/src/colors';
import type { AiImageOptions, ImageElement, Layout } from '../../../packages/render/src/model';
import ConfirmDialog from '../ConfirmDialog';
import type { UiContext } from '../types';
import { call } from './editor-helpers';
import {
    AI_CUSTOM_RULES,
    aiErrorText,
    aiGenerateLocked,
    aiUnlockDelay,
    aiPreviewPrompt,
    aiTemplateOf,
    hasNumericAiValue,
} from './logic/ai-image';
import { formatUsd } from '../logic/format';
import type { PreviewValue } from './preview';
import { BoolProp, SelectProp, StateField, TextProp, type ParamBinding } from './PropertyFields';

/** What the AI picture fields need from the editor: the draft as rendered, the preview tag and its values. */
export interface AiEditorContext {
    /** Draft with parameters filled in and AI paths set, as the preview renders it. */
    layout: Layout;
    mac?: string;
    palette?: Record<string, Rgb>;
    values: Record<string, PreviewValue | undefined>;
    plainValues: Record<string, PreviewValue['val']>;
    /** A new picture exists: reload the preview. */
    onPicture: () => void;
}

interface AiStatusAnswer {
    provider?: 'gemini' | 'openai';
    model?: string;
    hasKey?: { gemini: boolean; openai: boolean };
    requestsToday?: number;
    limit?: number;
    blockedUntil?: number;
    providerBlockedUntil?: number;
    lastError?: string;
    lastImage?: number;
    typicalCostUsd?: number;
}

interface GenerateAnswer {
    prompt?: string;
    cached?: boolean;
    requested?: boolean;
    costUsd?: number;
}

function findImage(layout: Layout, id: string): ImageElement | undefined {
    const stack = [...layout.elements];
    while (stack.length > 0) {
        const element = stack.shift()!;
        if (element.type === 'group') {
            stack.push(...element.elements);
        } else if (element.type === 'image' && element.id === id) {
            return element;
        }
    }
    return undefined;
}

/**
 * Section "AI picture" of an image element with an `ai` block: template, source, rules, reuse switch, finished prompt,
 * status of the AI service and the button "Generate picture now".
 *
 * @param props element, handlers and editor context
 * @param props.ctx UI context
 * @param props.element element of the draft
 * @param props.ai preview context of the editor
 * @param props.binding parameter binding of the source state
 * @param props.onChange writes the `ai` block
 * @returns the section
 */
export default function AiImageFields(props: {
    ctx: UiContext;
    element: ImageElement;
    ai?: AiEditorContext;
    binding: ParamBinding;
    onChange: (ai: AiImageOptions) => void;
}): React.JSX.Element {
    const { ctx, element } = props;
    const options = element.ai!;
    const id = element.id ?? '';
    const [status, setStatus] = useState<AiStatusAnswer | null>(null);
    const [question, setQuestion] = useState<{ prompt: string; cached: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ severity: 'success' | 'error' | 'info'; text: string } | null>(null);

    const loadStatus = useCallback(async (): Promise<void> => {
        const answer = await call<AiStatusAnswer>(ctx, 'aiStatus');
        setStatus(answer.ok ? answer : null);
    }, [ctx]);

    useEffect(() => {
        void loadStatus();
    }, [loadStatus]);

    useEffect(() => {
        const delay = aiUnlockDelay(status?.providerBlockedUntil, Date.now());
        if (delay === undefined) {
            return undefined;
        }
        const timer = setTimeout(() => void loadStatus(), Math.min(delay, 2_147_000_000));
        return () => clearTimeout(timer);
    }, [status?.providerBlockedUntil, loadStatus]);

    const rendered = props.ai ? (findImage(props.ai.layout, id) ?? element) : element;
    const values = props.ai?.values ?? {};
    const prompt = aiPreviewPrompt(rendered, props.ai?.palette, values);
    const hasKey = status?.provider ? status.hasKey?.[status.provider] === true : false;
    const rules = options.rules;
    const setRules = (next: typeof rules): void => props.onChange({ ...options, rules: next });

    const askServer = async (): Promise<{ prompt: string; cached: boolean } | null> => {
        if (!props.ai) {
            return null;
        }
        const answer = await call<{ prompt?: string; cached?: boolean }>(ctx, 'aiPrompt', {
            layout: props.ai.layout,
            element: id,
            mac: props.ai.mac,
            values: props.ai.plainValues,
        });
        if (!answer.ok || answer.prompt === undefined) {
            setMessage({ severity: 'error', text: answer.error ?? '?' });
            return null;
        }
        return { prompt: answer.prompt, cached: answer.cached === true };
    };

    const ask = async (): Promise<void> => {
        if (!props.ai || busy) {
            return;
        }
        setMessage(null);
        setBusy(true);
        const answer = await askServer();
        setBusy(false);
        setQuestion(answer);
    };

    const generate = async (asked: { prompt: string; cached: boolean }): Promise<void> => {
        if (!props.ai || busy) {
            return;
        }
        setQuestion(null);
        setBusy(true);
        const now = await askServer();
        if (!now || now.prompt !== asked.prompt || now.cached !== asked.cached) {
            setBusy(false);
            setQuestion(now);
            return;
        }
        const fresh = asked.cached;
        const answer = await call<GenerateAnswer>(ctx, 'aiGenerate', {
            layout: props.ai.layout,
            element: id,
            mac: props.ai.mac,
            values: props.ai.plainValues,
            fresh,
        });
        setBusy(false);
        if (!answer.ok) {
            setMessage({ severity: 'error', text: answer.error ?? '?' });
        } else if (answer.requested) {
            setMessage({
                severity: 'success',
                text: ctx.t(
                    'New picture created (about %s USD).',
                    formatUsd(answer.costUsd ?? status?.typicalCostUsd ?? 0, ctx.lang),
                ),
            });
        } else {
            setMessage({ severity: 'info', text: ctx.t('Picture taken from the store, no request.') });
        }
        props.ai.onPicture();
        await loadStatus();
    };

    const blocked = status?.providerBlockedUntil ?? status?.blockedUntil ?? 0;
    const locked = aiGenerateLocked(status?.providerBlockedUntil, Date.now());
    const cost = status?.typicalCostUsd !== undefined ? formatUsd(status.typicalCostUsd, ctx.lang) : '?';

    return (
        <Box
            data-testid="editor-ai"
            sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
        >
            <SelectProp
                label={ctx.t('Template')}
                value={aiTemplateOf(rules)}
                options={[
                    { value: 'weather', label: ctx.t('Weather picture') },
                    { value: 'custom', label: ctx.t('Own prompt') },
                ]}
                onChange={template =>
                    setRules((template === 'weather' ? AI_WEATHER_RULES : AI_CUSTOM_RULES).map(rule => ({ ...rule })))
                }
            />
            <BoolProp
                label={ctx.t('Source data point (its value is {{value}} and chooses the rule)')}
                value={options.source !== undefined}
                onChange={on => props.onChange({ ...options, source: on ? { state: '' } : undefined })}
            />
            {options.source ? (
                <StateField
                    ctx={ctx}
                    value={options.source.state}
                    binding={props.binding}
                    onChange={state => props.onChange({ ...options, source: { state } })}
                />
            ) : null}
            <Typography
                variant="body2"
                color="text.secondary"
            >
                {ctx.t(
                    'Rules: the first rule with a word contained in the value wins (words separated by |), a rule without words always matches. Placeholders: {{value}}, {{state:<id>}}, {{param.<key>}}, {{colors}}, {{colorsRgb}}.',
                )}
            </Typography>
            {rules.map((rule, index) => (
                <Box
                    key={index}
                    data-testid={`editor-ai-rule-${index}`}
                    sx={{ display: 'flex', gap: 0.5, alignItems: 'flex-start' }}
                >
                    <Box sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
                        <TextProp
                            label={ctx.t('Words')}
                            value={rule.words}
                            onChange={words =>
                                setRules(rules.map((r, i) => (i === index ? { ...r, words: words || undefined } : r)))
                            }
                        />
                        <TextProp
                            ctx={ctx}
                            label={ctx.t('Prompt')}
                            value={rule.prompt}
                            multiline
                            stateInsert
                            onChange={text => setRules(rules.map((r, i) => (i === index ? { ...r, prompt: text } : r)))}
                        />
                    </Box>
                    <IconButton
                        size="small"
                        aria-label={ctx.t('Delete')}
                        disabled={rules.length <= 1}
                        onClick={() => setRules(rules.filter((_r, i) => i !== index))}
                    >
                        <DeleteIcon fontSize="small" />
                    </IconButton>
                </Box>
            ))}
            <Button
                size="small"
                startIcon={<AddIcon />}
                disabled={rules.length >= AI_MAX_RULES}
                onClick={() => setRules([...rules, { prompt: '' }])}
                sx={{ alignSelf: 'flex-start' }}
            >
                {ctx.t('Add rule')}
            </Button>
            <BoolProp
                label={ctx.t('Reuse stored pictures')}
                value={options.reuse === true}
                onChange={reuse => props.onChange({ ...options, reuse: reuse || undefined })}
            />
            <Typography
                variant="body2"
                color="text.secondary"
            >
                {ctx.t(
                    'Off: every changed prompt costs one picture (about 0.03 USD with Gemini). On: a prompt seen before costs nothing, but the motifs repeat.',
                )}
            </Typography>
            {hasNumericAiValue(rendered, values) ? (
                <Alert severity="warning">
                    {ctx.t('Every change makes a new picture. Better show numbers in a value field.')}
                </Alert>
            ) : null}
            <TextProp
                label={ctx.t('Finished prompt')}
                value={prompt ?? ctx.t('No prompt: the source data point has no value or no rule matches.')}
                multiline
                disabled
                testId="editor-ai-prompt"
                onChange={() => undefined}
            />
            {status ? (
                <Typography
                    variant="body2"
                    color="text.secondary"
                    data-testid="editor-ai-status"
                >
                    {ctx.t(
                        'Provider %s, model %s, requests today %s of %s.',
                        status.provider ?? '?',
                        status.model ?? '?',
                        status.requestsToday ?? 0,
                        status.limit ?? 0,
                    )}
                    {status.lastImage
                        ? ` ${ctx.t('Last picture: %s.', new Date(status.lastImage).toLocaleString(ctx.lang))}`
                        : ''}
                    {status.lastError ? ` ${aiErrorText(ctx.t, status.lastError)}` : ''}
                    {blocked === -1
                        ? ` ${ctx.t('Blocked until the instance restarts: check key and model in the instance settings, tab "AI picture", and save.')}`
                        : blocked > 0
                          ? ` ${ctx.t('Blocked until %s.', new Date(blocked).toLocaleString(ctx.lang))}`
                          : ''}
                </Typography>
            ) : null}
            {status && !hasKey ? (
                <Alert severity="info">
                    {ctx.t('No key for the provider: enter it in the instance settings, tab "AI picture".')}
                </Alert>
            ) : null}
            <Button
                variant="outlined"
                size="small"
                data-testid="editor-ai-generate"
                disabled={!hasKey || busy || !props.ai || prompt === undefined || locked}
                onClick={() => void ask()}
                sx={{ alignSelf: 'flex-start', minHeight: 36 }}
            >
                {busy ? ctx.t('Waiting for the AI service...') : ctx.t('Generate picture now')}
            </Button>
            <Typography
                variant="body2"
                color="text.secondary"
                data-testid="editor-ai-next-send"
            >
                {ctx.t(
                    'The next send to a tag with these colours and the same values shows this picture without a new request. Until then the preview of another tag shows the picture of that tag.',
                )}
            </Typography>
            {message ? <Alert severity={message.severity}>{message.text}</Alert> : null}
            <ConfirmDialog
                ctx={ctx}
                open={question !== null}
                title={question?.cached ? ctx.t('Same prompt: create a new motif?') : ctx.t('Generate picture now')}
                confirmLabel={question?.cached ? ctx.t('New motif') : ctx.t('Generate')}
                onConfirm={() => (question ? void generate(question) : undefined)}
                onCancel={() => setQuestion(null)}
            >
                <Typography variant="body2">
                    {ctx.t(
                        'One request to %s costs about %s USD in your account with the provider and counts against the daily limit (%s of %s used).',
                        status?.model ?? '?',
                        cost,
                        status?.requestsToday ?? 0,
                        status?.limit ?? 0,
                    )}
                </Typography>
            </ConfirmDialog>
        </Box>
    );
}

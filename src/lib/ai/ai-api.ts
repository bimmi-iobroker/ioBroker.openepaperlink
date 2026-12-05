import type { Rgb } from '../../../packages/render/src/colors';
import type { ImageElement, StateSnapshot } from '../../../packages/render/src/model';
import type { AiImageAnswer, AiImageInput, AiStatus } from './ai-service';

/** Commands answered by {@link AiApi}. */
export const AI_COMMANDS = new Set(['aiStatus', 'aiPrompt', 'aiGenerate']);

/** What the commands need: the AI service and the way from a layout to element, palette and states. */
export interface AiApiHost {
    ai: {
        status(): AiStatus;
        known(input: {
            element: ImageElement;
            palette: Record<string, Rgb>;
            states: Record<string, StateSnapshot | undefined>;
            scope?: string;
        }): { prompt?: string; cached: boolean };
        imageFor(input: AiImageInput): Promise<AiImageAnswer>;
    };
    aiInput(input: {
        layout: unknown;
        element: unknown;
        mac?: string;
        values?: Record<string, ioBroker.StateValue>;
    }): Promise<{
        element: ImageElement;
        palette: Record<string, Rgb>;
        states: Record<string, StateSnapshot | undefined>;
    }>;
}

type Answer = Record<string, unknown> & { ok: boolean };

/**
 * `sendTo` commands of the AI picture: `aiStatus` (provider, model, key present, counters, never a key), `aiPrompt`
 * (finished prompt of an element) and `aiGenerate` (picture now, like the button of the editor).
 */
export class AiApi {
    /**
     * @param host - service and layout access
     */
    public constructor(private readonly host: AiApiHost) {}

    /**
     * Answers an AI command, or returns undefined for other commands.
     *
     * @param command - command name
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        if (!AI_COMMANDS.has(command)) {
            return undefined;
        }
        if (command === 'aiStatus') {
            return { ok: true, ...this.host.ai.status() };
        }
        const mac = typeof message.mac === 'string' && message.mac ? message.mac.toUpperCase() : undefined;
        let input: Awaited<ReturnType<AiApiHost['aiInput']>> & { scope?: string };
        try {
            input = {
                ...(await this.host.aiInput({
                    layout: message.layout,
                    element: message.element,
                    mac,
                    values:
                        message.values && typeof message.values === 'object' && !Array.isArray(message.values)
                            ? (message.values as Record<string, ioBroker.StateValue>)
                            : undefined,
                })),
                scope: mac,
            };
        } catch (error) {
            return { ok: false, error: (error as Error).message };
        }
        if (command === 'aiPrompt') {
            const known = this.host.ai.known(input);
            return known.prompt === undefined
                ? { ok: false, error: 'no prompt: the source has no value or no rule matches' }
                : { ok: true, prompt: known.prompt, cached: known.cached };
        }
        const answer = await this.host.ai.imageFor({
            ...input,
            mayGenerate: true,
            writeFile: true,
            fresh: message.fresh === true,
        });
        return {
            ok: answer.image !== undefined && answer.error === undefined,
            prompt: answer.prompt,
            cached: answer.cached,
            requested: answer.requested,
            ...(answer.costUsd !== undefined ? { costUsd: answer.costUsd } : {}),
            ...(answer.error !== undefined ? { error: answer.error, errorKind: answer.errorKind } : {}),
        };
    }
}

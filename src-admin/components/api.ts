import type { UiAnswer } from '../../src/lib/ui/ui-types';
import type { UiContext } from './types';

/**
 * Sends a command to the adapter instance and never rejects.
 *
 * @param ctx UI context
 * @param command sendTo command
 * @param message message object
 * @returns the answer, or `ok: false` with the error text
 */
export async function request<T extends UiAnswer>(ctx: UiContext, command: string, message: object = {}): Promise<T> {
    try {
        const answer = (await ctx.socket.sendTo(`openepaperlink.${ctx.instance}`, command, message)) as T | undefined;
        if (!answer || typeof answer !== 'object') {
            return { ok: false, error: 'No answer from the adapter' } as T;
        }
        return answer;
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) } as T;
    }
}

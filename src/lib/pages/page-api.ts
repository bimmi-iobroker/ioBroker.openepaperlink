import { parseTrigger, type TriggerConfig } from '../trigger/trigger-config';
import { planBudget, type PlanBudget } from './plan-budget';
import type { PageService } from './page-service';
import { pageCount, parsePages } from './pages-config';

/** What the page commands need from the adapter. */
export interface PageApiHost {
    pages: PageService;
    /** Value of an own state. */
    getState(id: string): Promise<ioBroker.StateValue | undefined>;
    /** Daily limit of a tag. */
    dailyLimit(mac: string): Promise<number>;
    /** Normalized tag MAC, undefined when the value is no MAC of a known tag. */
    tagMac(value: unknown): string | undefined;
}

/** Answer of `getPagePlan`. */
export interface PagePlanAnswer {
    ok: boolean;
    error?: string;
    pages?: string;
    pageCount?: number;
    budget?: PlanBudget;
    planPage?: number;
    nextChange?: number;
    visible?: number;
}

/**
 * Commands of the pages: `page` (go to a page), `setPages` (store `content.pages`) and `getPagePlan` (check a draft
 * and count its sends a day, for the dialog).
 */
export class PageApi {
    /**
     * @param host - adapter
     */
    public constructor(private readonly host: PageApiHost) {}

    /**
     * Answers a page command, `undefined` for other commands.
     *
     * @param command - command
     * @param message - message of the command
     */
    public async handle(
        command: string,
        message: Record<string, unknown>,
    ): Promise<Record<string, unknown> | undefined> {
        if (command !== 'page' && command !== 'setPages' && command !== 'getPagePlan') {
            return undefined;
        }
        const mac = this.host.tagMac(message.mac);
        if (!mac) {
            return { ok: false, error: 'unknown tag' };
        }
        if (command === 'page') {
            return { ...(await this.host.pages.command(mac, message.page)) };
        }
        if (command === 'setPages') {
            return { ...(await this.host.pages.write(mac, message.pages)) };
        }
        return { ...(await this.plan(mac, message.pages)) };
    }

    private async plan(mac: string, draft: unknown): Promise<PagePlanAnswer> {
        const parsed =
            draft === undefined
                ? parsePages(await this.host.getState(`tags.${mac}.content.pages`), false)
                : parsePages(draft, true);
        if (!parsed.ok) {
            return { ok: false, error: parsed.error };
        }
        const trigger = parseTrigger(await this.host.getState(`tags.${mac}.content.trigger`));
        const first: TriggerConfig = trigger.ok && trigger.trigger ? trigger.trigger : { mode: 'command' };
        const budget = planBudget(parsed.config, first, await this.host.dailyLimit(mac));
        const plan = await this.host.pages.planOf(mac);
        return {
            ok: true,
            pages: parsed.config ? JSON.stringify(parsed.config) : '',
            pageCount: pageCount(parsed.config),
            budget,
            ...plan,
        };
    }
}

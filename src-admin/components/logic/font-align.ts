import type {
    ApFontsView,
    ApView,
    FontOverviewRow,
    FontPlanAp,
    FontUploadResult,
    PlanFontUploadAnswer,
    UploadFontAnswer,
} from '../../../src/lib/ui/ui-types';

/** Why a font of the alignment cannot be uploaded. */
export type AlignRefusal = 'conflict' | 'noSpace' | 'unknownSpace' | 'blocked' | 'planFailed';

/** Font of the alignment with its real upload plan. */
export interface AlignItem {
    name: string;
    bytes: number;
    aps: FontPlanAp[];
    minFreeAfter: number;
    token: string;
    /** Set when an AP cannot take the font; the upload goes to all APs or to none. */
    refusal?: AlignRefusal;
    error?: string;
    /** Suggested: a stored layout uses the font or another AP already has it. */
    suggested: boolean;
}

/** Result of one font of the alignment. */
export interface AlignResult {
    name: string;
    result: 'done' | 'refused' | 'changed' | 'failed' | 'notTried';
    aps: { apKey: string; result: FontUploadResult; message?: string }[];
    error?: string;
}

/** Sends a font command to the adapter. */
export type FontRequest = <T extends { ok: boolean }>(command: string, message: object) => Promise<T>;

const REFUSALS: AlignRefusal[] = ['conflict', 'blocked', 'unknownSpace', 'noSpace'];

function writes(entry: FontPlanAp): boolean {
    return entry.state === 'upload' || entry.state === 'replace';
}

/**
 * APs that keep the alignment from running: every upload goes to all APs, so each must be online with a known list.
 *
 * @param fonts fonts per AP
 * @param aps access points of the list
 * @returns keys of the APs
 */
export function apsNotReady(fonts: ApFontsView[], aps: ApView[]): string[] {
    return fonts
        .filter(view => !view.known || aps.find(ap => ap.key === view.apKey)?.online === false)
        .map(view => view.apKey);
}

/**
 * Fonts the alignment can plan: files the adapter has and an AP lacks or has with another size.
 *
 * @param rows font overview
 */
export function alignRows(rows: FontOverviewRow[]): FontOverviewRow[] {
    return rows.filter(row => row.uploadable && row.differs);
}

/**
 * Font of the alignment from its plan.
 *
 * @param row row of the overview
 * @param plan answer of `planFontUpload`
 * @returns the item, undefined when every AP already has the file
 */
export function alignItem(
    row: FontOverviewRow,
    plan: PlanFontUploadAnswer | { ok: false; error?: string },
): AlignItem | undefined {
    const base = { name: row.name, bytes: row.bytes ?? 0, aps: [], minFreeAfter: 0, token: '', suggested: false };
    if (!plan.ok || !('aps' in plan)) {
        return { ...base, refusal: 'planFailed', error: plan.error };
    }
    if (plan.aps.every(entry => entry.state === 'present')) {
        return undefined;
    }
    const refusal = REFUSALS.find(state => plan.aps.some(entry => entry.state === state));
    return {
        ...base,
        bytes: plan.bytes,
        aps: plan.aps,
        minFreeAfter: plan.minFreeAfter,
        token: plan.token ?? '',
        ...(refusal ? { refusal } : {}),
        suggested: !refusal && (row.usedBy.length > 0 || plan.aps.some(entry => entry.existing !== null)),
    };
}

/**
 * Free space per AP after all chosen fonts.
 *
 * @param items fonts of the alignment
 * @param chosen names of the chosen fonts
 * @returns free bytes by AP key and the APs that get a font and keep too little free space
 */
export function spaceAfter(
    items: AlignItem[],
    chosen: ReadonlySet<string>,
): { free: Record<string, number | null>; tooLittle: string[] } {
    const free: Record<string, number | null> = {};
    const written = new Set<string>();
    let needed = 0;
    for (const item of items) {
        needed = Math.max(needed, item.minFreeAfter);
        for (const entry of item.aps) {
            free[entry.apKey] ??= entry.fsFree;
        }
    }
    for (const item of items.filter(entry => chosen.has(entry.name))) {
        for (const entry of item.aps.filter(writes)) {
            const before = free[entry.apKey];
            written.add(entry.apKey);
            const freed = entry.state === 'replace' ? (entry.existing?.filesize ?? 0) : 0;
            free[entry.apKey] = before === null ? null : before + freed - item.bytes;
        }
    }
    const tooLittle = Object.entries(free)
        .filter(([apKey, value]) => written.has(apKey) && value !== null && value < needed)
        .map(([apKey]) => apKey);
    return { free, tooLittle };
}

function samePlan(item: AlignItem, plan: PlanFontUploadAnswer): boolean {
    const key = (entry: FontPlanAp): string => `${entry.apKey}:${entry.state}:${entry.existing?.md5 ?? ''}`;
    return plan.bytes === item.bytes && plan.aps.map(key).join('|') === item.aps.map(key).join('|');
}

/**
 * Uploads the chosen fonts one after the other, each with the token of the plan the user has seen. An expired token
 * gets a new plan, but only the same one is used. A font an AP cannot take is skipped; a failed transfer or check ends
 * the run.
 *
 * @param items chosen fonts
 * @param request sends a command to the adapter
 * @param onProgress called before each font with its position
 * @returns result per font
 */
export async function runAlignment(
    items: AlignItem[],
    request: FontRequest,
    onProgress: (index: number) => void = () => undefined,
): Promise<AlignResult[]> {
    const results: AlignResult[] = [];
    let stopped = false;
    for (const [index, item] of items.entries()) {
        if (stopped) {
            results.push({ name: item.name, result: 'notTried', aps: [] });
            continue;
        }
        onProgress(index);
        const upload = (token: string): Promise<UploadFontAnswer> =>
            request<UploadFontAnswer>('uploadFont', { name: item.name, token, confirmed: true });
        let answer = await upload(item.token);
        if (!answer.ok && answer.code === 'confirm') {
            const plan = await request<PlanFontUploadAnswer>('planFontUpload', { name: item.name });
            if (plan.ok && !samePlan(item, plan)) {
                results.push({ name: item.name, result: 'changed', aps: [] });
                continue;
            }
            answer = plan.ok ? await upload(plan.token ?? '') : { ...answer, error: plan.error };
        }
        const aps = answer.results ?? [];
        if (answer.ok) {
            results.push({ name: item.name, result: 'done', aps });
        } else if (aps.length > 0 && aps.every(entry => entry.result !== 'error')) {
            results.push({ name: item.name, result: 'refused', aps, error: answer.error });
        } else {
            results.push({ name: item.name, result: 'failed', aps, error: answer.error });
            stopped = true;
        }
    }
    return results;
}

/**
 * Rows of the font table: fonts that differ first, then shipped, generated and other fonts.
 *
 * @param rows font overview
 */
export function sortedRows(rows: FontOverviewRow[]): FontOverviewRow[] {
    const kinds: FontOverviewRow['kind'][] = ['bundled', 'generated', 'foreign'];
    return [...rows].sort(
        (a, b) =>
            Number(b.differs) - Number(a.differs) ||
            kinds.indexOf(a.kind) - kinds.indexOf(b.kind) ||
            a.name.localeCompare(b.name),
    );
}

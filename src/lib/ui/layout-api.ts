import { withAiPaths } from '../../../packages/render/src/ai-prompt';
import type { Layout } from '../../../packages/render/src/model';
import { cleanSecrets } from '../../../packages/render/src/secrets';
import { validateLayout } from '../../../src-admin/components/editor/logic/layout-io';
import { parseJsonQuiet } from '../storage/quiet-json';

const ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
const HISTORY_INSTANCE = /^(history|influxdb|sql)\.\d+$/;
/** Largest layout or tag side in pixels the adapter renders. */
export const MAX_SIDE = 2048;
const MAX_COORDINATE = 4096;
/** Element fields measured in pixels; other numbers (symbol codes, bar and chart ranges) have no pixel limit. */
const GEOMETRY_KEYS = new Set([
    'x',
    'y',
    'w',
    'h',
    'x1',
    'y1',
    'x2',
    'y2',
    'r',
    'rx',
    'ry',
    'size',
    'maxWidth',
    'lineHeight',
    'width',
    'borderWidth',
    'radius',
]);
const MAX_ELEMENTS = 2000;
const ELEMENT_TYPES = new Set([
    'text',
    'value',
    'box',
    'line',
    'circle',
    'polygon',
    'symbol',
    'trend',
    'bar',
    'image',
    'chart',
    'group',
]);
const CHART_AGGREGATES = new Set(['average', 'minmax', 'last']);
const TREND_MODES = new Set(['bool', 'previous', 'history']);

function checkChart(element: Record<string, unknown>, where: string): string[] {
    const problems: string[] = [];
    for (const key of ['x', 'y', 'w', 'h', 'hours']) {
        if (typeof element[key] !== 'number') {
            problems.push(`${where}.${key} must be a number`);
        }
    }
    if ((element.w as number) < 1 || (element.h as number) < 1) {
        problems.push(`${where} must be at least 1 pixel wide and high`);
    }
    if (!((element.hours as number) > 0)) {
        problems.push(`${where}.hours must be above 0`);
    }
    if (typeof element.aggregate !== 'string' || !CHART_AGGREGATES.has(element.aggregate)) {
        problems.push(`${where}.aggregate must be average, minmax or last`);
    }
    const series = element.series;
    if (!Array.isArray(series) || series.length < 1 || series.length > 2) {
        problems.push(`${where}.series must have 1 or 2 entries`);
    } else {
        series.forEach((entry: unknown, index) => {
            const source = (entry as { source?: { state?: unknown } } | null)?.source;
            if (!source || typeof source.state !== 'string') {
                problems.push(`${where}.series[${index}].source needs a state`);
            }
        });
    }
    for (const key of ['min', 'max']) {
        if (element[key] !== undefined && typeof element[key] !== 'number') {
            problems.push(`${where}.${key} must be a number`);
        }
    }
    problems.push(...checkInstance(element, where));
    return problems;
}

function checkInstance(element: Record<string, unknown>, where: string): string[] {
    const instance = element.instance;
    if (instance === undefined || isHistoryInstance(instance)) {
        return [];
    }
    return [`${where}.instance must be history.N, influxdb.N or sql.N`];
}

/**
 * True for a valid layout id (file name in `<namespace>.layouts` without `.json`): 1 to 40 characters a-z, 0-9, _ or -.
 *
 * @param id - candidate
 */
export function isLayoutId(id: unknown): id is string {
    return typeof id === 'string' && ID_PATTERN.test(id);
}

/**
 * True for a history instance a chart or trend may read from (`history.N`, `influxdb.N`, `sql.N`).
 *
 * @param instance - candidate
 */
export function isHistoryInstance(instance: unknown): boolean {
    return typeof instance === 'string' && HISTORY_INSTANCE.test(instance);
}

function checkTrend(element: Record<string, unknown>, where: string): string[] {
    const problems: string[] = [];
    if (element.mode !== undefined && (typeof element.mode !== 'string' || !TREND_MODES.has(element.mode))) {
        problems.push(`${where}.mode must be bool, previous or history`);
    }
    if (element.windowMin !== undefined && !((element.windowMin as number) > 0)) {
        problems.push(`${where}.windowMin must be above 0`);
    }
    problems.push(...checkInstance(element, where));
    return problems;
}

type Answer = { ok: boolean; error?: string; code?: string } & Record<string, unknown>;

/** Adapter functions the layout commands use. */
export interface LayoutHost {
    readonly namespace: string;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    writeFileAsync(adapter: string, path: string, data: string | Buffer): Promise<void>;
    delFileAsync(adapter: string, path: string): Promise<void>;
    getStatesAsync(pattern: string): Promise<Record<string, ioBroker.State>>;
    /** Called after a layout was stored or deleted. */
    layoutsChanged?(): void;
}

/**
 * Checks a layout before it is stored: schema 1, valid id, known element types (also inside groups), finite numbers.
 *
 * @param layout - layout to check
 * @param drawnOnly - the layout is not stored: the password of a code may be in plain text, like the example password of
 * the editor
 * @returns list of problems, empty when the layout is valid
 */
export function checkLayout(layout: unknown, drawnOnly = false): string[] {
    const problems: string[] = [];
    const ignored = ['editor_error_bad_color', ...(drawnOnly ? ['editor_error_plain_password'] : [])];
    if (!layout || typeof layout !== 'object' || Array.isArray(layout)) {
        return ['layout must be an object'];
    }
    const candidate = layout as Partial<Layout>;
    if (candidate.schema !== 1) {
        problems.push('schema must be 1');
    }
    if (typeof candidate.id !== 'string' || !ID_PATTERN.test(candidate.id)) {
        problems.push('id must be 1 to 40 characters a-z, 0-9, _ or -');
    }
    if (!Array.isArray(candidate.elements)) {
        problems.push('elements must be a list');
        return problems;
    }
    const size = candidate.size;
    if (size !== undefined && size !== 'tag') {
        const sides = size as { w?: unknown; h?: unknown };
        for (const side of [sides.w, sides.h]) {
            if (typeof side !== 'number' || !Number.isInteger(side) || side < 1 || side > MAX_SIDE) {
                problems.push(`size must be 1 to ${MAX_SIDE} pixels per side`);
                break;
            }
        }
    }
    let count = 0;
    const walk = (elements: unknown[], path: string): void => {
        elements.forEach((element, index) => {
            const where = `${path}[${index}]`;
            if (!element || typeof element !== 'object') {
                problems.push(`${where} is not an object`);
                return;
            }
            const typed = element as { type?: unknown; elements?: unknown };
            if (typeof typed.type !== 'string' || !ELEMENT_TYPES.has(typed.type)) {
                problems.push(`${where} has an unknown type`);
                return;
            }
            count++;
            for (const [key, value] of Object.entries(element)) {
                if (typeof value === 'number' && !Number.isFinite(value)) {
                    problems.push(`${where}.${key} is not a finite number`);
                } else if (typeof value === 'number' && GEOMETRY_KEYS.has(key) && Math.abs(value) > MAX_COORDINATE) {
                    problems.push(`${where}.${key} is outside -${MAX_COORDINATE} to ${MAX_COORDINATE}`);
                }
            }
            if (typed.type === 'chart') {
                problems.push(...checkChart(element as Record<string, unknown>, where));
            } else if (typed.type === 'trend') {
                problems.push(...checkTrend(element as Record<string, unknown>, where));
            }
            if (typed.type === 'group') {
                if (!Array.isArray(typed.elements)) {
                    problems.push(`${where}.elements must be a list`);
                } else {
                    walk(typed.elements, `${where}.elements`);
                }
            }
        });
    };
    walk(candidate.elements, 'elements');
    if (count > MAX_ELEMENTS) {
        problems.push(`more than ${MAX_ELEMENTS} elements`);
    }
    if (problems.length === 0) {
        for (const issue of validateLayout(layout)) {
            if (!ignored.includes(issue.key)) {
                problems.push(
                    `${issue.path || 'layout'}: ${issue.key.replace(/^editor_error_/, '').replace(/_/g, ' ')}`,
                );
            }
        }
    }
    return problems;
}

/**
 * `sendTo` commands of the layout editor: read, store, copy and delete layout files in `<namespace>.layouts`.
 * Saving checks a version counter so that two editors cannot overwrite each other unnoticed.
 */
export class LayoutApi {
    private readonly saving = new Map<string, Promise<void>>();
    /**
     * @param host - the adapter
     */
    public constructor(private readonly host: LayoutHost) {}

    /**
     * Answers a layout command, or returns undefined when the command is not a layout command.
     *
     * @param command - command name
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        switch (command) {
            case 'getLayout':
                return this.getLayout(message.id);
            case 'saveLayout':
                return this.saveLayout(message.layout, message.expectedVersion, message.create === true);
            case 'copyLayout':
                return this.copyLayout(message.id, message.newId, message.name);
            case 'deleteLayout':
                return this.deleteLayout(message.id, message.confirmed === true);
            default:
                return undefined;
        }
    }

    /**
     * Reads a stored layout.
     *
     * @param id - layout id
     */
    public async read(id: string): Promise<Layout | undefined> {
        if (!ID_PATTERN.test(id)) {
            return undefined;
        }
        try {
            const file = await this.host.readFileAsync(this.dir, `${id}.json`);
            return JSON.parse(file.file.toString()) as Layout;
        } catch {
            return undefined;
        }
    }

    private get dir(): string {
        return `${this.host.namespace}.layouts`;
    }

    private async getLayout(id: unknown): Promise<Answer> {
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
            return { ok: false, code: 'invalid', error: 'invalid layout id' };
        }
        const layout = await this.read(id);
        if (!layout) {
            return { ok: false, code: 'notFound', error: `layout ${id} not found` };
        }
        return { ok: true, layout };
    }

    private saveLayout(input: unknown, expectedVersion: unknown, create: boolean): Promise<Answer> {
        const id = (input as { id?: unknown } | null)?.id;
        const key = typeof id === 'string' ? id : '';
        const previous = this.saving.get(key) ?? Promise.resolve();
        const next = previous.then(() => this.saveNow(input, expectedVersion, create));
        this.saving.set(
            key,
            next.then(
                () => undefined,
                () => undefined,
            ),
        );
        return next;
    }

    private async saveNow(input: unknown, expectedVersion: unknown, create: boolean): Promise<Answer> {
        const problems = checkLayout(input);
        if (problems.length > 0) {
            return { ok: false, code: 'invalid', error: problems.join('; '), problems };
        }
        const layout = input as Layout;
        if (!create && typeof expectedVersion !== 'number') {
            return {
                ok: false,
                code: 'invalid',
                error: 'expectedVersion is missing (or create: true for a new layout)',
            };
        }
        let stored: Layout | undefined;
        let exists = false;
        try {
            const file = await this.host.readFileAsync(this.dir, `${layout.id}.json`);
            exists = true;
            stored = parseJsonQuiet(file.file.toString()) as Layout;
        } catch (error) {
            if (exists) {
                return {
                    ok: false,
                    code: 'unreadable',
                    error: `stored layout ${layout.id} is not readable, not overwritten: ${(error as Error).message}`,
                };
            }
        }
        if (create && exists) {
            return { ok: false, code: 'exists', error: `layout ${layout.id} exists already` };
        }
        const storedVersion = stored?.version ?? 0;
        if (!create) {
            if (!exists && (expectedVersion as number) > 0) {
                return { ok: false, code: 'deleted', error: `layout ${layout.id} was deleted elsewhere`, version: 0 };
            }
            if (exists && storedVersion !== expectedVersion) {
                return {
                    ok: false,
                    code: 'conflict',
                    error: `layout ${layout.id} was changed elsewhere (version ${storedVersion}, expected ${String(expectedVersion)})`,
                    version: storedVersion,
                };
            }
        }
        const next: Layout = { ...cleanSecrets(withAiPaths(layout, this.host.namespace)), version: storedVersion + 1 };
        await this.host.writeFileAsync(this.dir, `${layout.id}.json`, `${JSON.stringify(next, null, 1)}\n`);
        this.host.layoutsChanged?.();
        return { ok: true, version: next.version, layout: next };
    }

    private async copyLayout(id: unknown, newId: unknown, name: unknown): Promise<Answer> {
        if (typeof id !== 'string' || !ID_PATTERN.test(id) || typeof newId !== 'string' || !ID_PATTERN.test(newId)) {
            return { ok: false, code: 'invalid', error: 'invalid layout id' };
        }
        const source = await this.read(id);
        if (!source) {
            return { ok: false, code: 'notFound', error: `layout ${id} not found` };
        }
        if (await this.read(newId)) {
            return { ok: false, code: 'exists', error: `layout ${newId} exists already` };
        }
        const copy: Layout = {
            ...source,
            id: newId,
            name: typeof name === 'string' && name ? name : newId,
            version: 0,
        };
        return this.saveLayout(copy, undefined, true);
    }

    private async deleteLayout(id: unknown, confirmed: boolean): Promise<Answer> {
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
            return { ok: false, code: 'invalid', error: 'invalid layout id' };
        }
        const users = await this.usedBy(id);
        if (users.length > 0 && !confirmed) {
            return { ok: false, code: 'inUse', error: `layout ${id} is assigned to ${users.join(', ')}`, users };
        }
        try {
            await this.host.delFileAsync(this.dir, `${id}.json`);
        } catch (error) {
            return { ok: false, code: 'notFound', error: (error as Error).message };
        }
        this.host.layoutsChanged?.();
        return { ok: true, users };
    }

    private async usedBy(id: string): Promise<string[]> {
        const states = await this.host.getStatesAsync('tags.*.content.layout');
        return Object.entries(states)
            .filter(([, state]) => state?.val === id)
            .map(([key]) => key.split('.').slice(-3, -2)[0] ?? key)
            .sort();
    }
}

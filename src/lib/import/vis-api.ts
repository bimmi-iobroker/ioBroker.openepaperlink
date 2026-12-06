import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ioBrokerLikeValue, Layout } from '../../../packages/render/src/model';
import { readFontMetrics, textWidth, type FontMetrics } from '../../../packages/render/src/ttf';
import { packageRoot } from '../content/render-input';
import { FALLBACK_FONT, PREFERRED_FONT } from '../ui/library-api';
import { LayoutApi } from '../ui/layout-api';
import { importVisView, parseVisCss, visLayoutId, type CssRules, type VisView } from './vis-import';
import { groupViews, mergeToTemplate } from './vis-template';
import { errors } from '../report/reporter';

/** Commands answered by {@link VisImportApi}. */
export const VIS_COMMANDS: ReadonlySet<string> = new Set(['getVisProjects', 'importVis']);

const BARLOW_REGULAR = 'Barlow-Regular.ttf';
const ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
const MAX_ID_LENGTH = 40;
const PROJECT_PATTERN = /^[^/\\]{1,100}$/;

type Answer = { ok: boolean; error?: string; code?: string } & Record<string, unknown>;

/** Adapter functions the VIS import uses. */
export interface VisImportHost {
    readonly namespace: string;
    readDirAsync(adapter: string, path: string): Promise<{ file: string; isDir: boolean }[]>;
    readFileAsync(adapter: string, path: string): Promise<{ file: string | Buffer; mimeType?: string }>;
    writeFileAsync(adapter: string, path: string, data: string | Buffer): Promise<void>;
    fontsOnAllAps(): Promise<string[]>;
    getForeignStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    /** Called after a layout was stored. */
    layoutsChanged?(): void;
}

/** One imported view as answered by `importVis`. */
export interface ImportedView {
    view: string;
    id: string;
    elements: number;
    notes: string[];
}

/** Template built from views of the same structure. */
export interface ImportedTemplate {
    id: string;
    views: string[];
    params: string[];
    paramSets: Record<string, Record<string, string>>;
    notes: string[];
}

function asText(data: string | Buffer): string {
    return typeof data === 'string' ? data : data.toString('utf8');
}

function withSuffix(id: string, n: number): string {
    if (n < 2) {
        return id;
    }
    const suffix = `-${n}`;
    return `${id.slice(0, MAX_ID_LENGTH - suffix.length)}${suffix}`;
}

/**
 * `sendTo` commands of the VIS import (3.16):
 * - `getVisProjects` {instance?: "vis.0"} gives `{ok, projects: [{name, views: [{name, w, h, widgets}]}]}`
 * - `importVis` {instance?, project, views?: string[], templates?: boolean, dryRun?: boolean} gives
 *   `{ok, views: [{view, id, elements, notes}], templates: [{id, views, params, paramSets, notes}], images}`.
 *   Layouts are stored as `vis-<project>-<view>` and never overwrite an existing layout (a suffix is added); images
 *   are copied to `<namespace>.images/vis-<project>/`. With `dryRun` nothing is stored.
 */
export class VisImportApi {
    private readonly layouts: LayoutApi;
    private metrics: Promise<Record<string, FontMetrics | undefined>> | undefined;

    public constructor(private readonly host: VisImportHost) {
        this.layouts = new LayoutApi({
            namespace: host.namespace,
            readFileAsync: (adapter, path) => host.readFileAsync(adapter, path),
            writeFileAsync: (adapter, path, data) => host.writeFileAsync(adapter, path, data),
            delFileAsync: () => Promise.reject(new Error('not supported')),
            getStatesAsync: () => Promise.resolve({}),
            layoutsChanged: () => host.layoutsChanged?.(),
        });
    }

    /**
     * Answers a VIS import command, or undefined for other commands.
     *
     * @param command - command name
     * @param message - message object
     */
    public async handle(command: string, message: Record<string, unknown>): Promise<Answer | undefined> {
        if (!VIS_COMMANDS.has(command)) {
            return undefined;
        }
        try {
            return command === 'getVisProjects'
                ? await this.projects(this.instanceOf(message))
                : await this.importViews(message);
        } catch (error) {
            errors.report('command', error);
            return { ok: false, error: (error as Error).message };
        }
    }

    private instanceOf(message: Record<string, unknown>): string {
        const instance = typeof message.instance === 'string' && message.instance ? message.instance : 'vis.0';
        if (!/^vis(-2)?\.\d+$/.test(instance)) {
            throw new Error('instance must be a VIS instance such as vis.0');
        }
        return instance;
    }

    private async readViews(instance: string, project: string): Promise<Record<string, VisView>> {
        const file = await this.host.readFileAsync(instance, `${project}/vis-views.json`);
        const parsed = JSON.parse(asText(file.file)) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(`${project}/vis-views.json is not a view list`);
        }
        return Object.fromEntries(
            Object.entries(parsed as Record<string, VisView>).filter(
                ([name, view]) => !name.startsWith('___') && view && typeof view === 'object',
            ),
        );
    }

    private async projects(instance: string): Promise<Answer> {
        const entries = await this.host.readDirAsync(instance, '');
        const projects: { name: string; views: { name: string; w: number; h: number; widgets: number }[] }[] = [];
        for (const entry of entries.filter(item => item.isDir)) {
            try {
                const views = await this.readViews(instance, entry.file);
                projects.push({
                    name: entry.file,
                    views: Object.entries(views).map(([name, view]) => ({
                        name,
                        w: Number(view.settings?.sizex) || 0,
                        h: Number(view.settings?.sizey) || 0,
                        widgets: Object.keys(view.widgets ?? {}).length,
                    })),
                });
            } catch {
                continue;
            }
        }
        return { ok: true, instance, projects };
    }

    private loadMetrics(): Promise<Record<string, FontMetrics | undefined>> {
        if (!this.metrics) {
            const load = async (name: string): Promise<FontMetrics | undefined> => {
                try {
                    return readFontMetrics(
                        new Uint8Array(await readFile(join(packageRoot(), 'fonts', 'barlow', name))),
                    );
                } catch (error) {
                    errors.report('package', error, 'all');
                    return undefined;
                }
            };
            this.metrics = Promise.all([load(BARLOW_REGULAR), load(PREFERRED_FONT)]).then(([regular, bold]) => ({
                [BARLOW_REGULAR]: regular,
                [PREFERRED_FONT]: bold,
            }));
        }
        return this.metrics;
    }

    private async exists(id: string): Promise<boolean> {
        try {
            await this.host.readFileAsync(`${this.host.namespace}.layouts`, `${id}.json`);
            return true;
        } catch {
            return false;
        }
    }

    private async freeId(base: string, reserved: Set<string>): Promise<string> {
        for (let n = 1; ; n++) {
            const candidate = withSuffix(base, n);
            if (!reserved.has(candidate) && !(await this.exists(candidate))) {
                reserved.add(candidate);
                return candidate;
            }
        }
    }

    private async importViews(message: Record<string, unknown>): Promise<Answer> {
        const instance = this.instanceOf(message);
        const project = typeof message.project === 'string' ? message.project : '';
        if (!PROJECT_PATTERN.test(project) || project === '.' || project === '..') {
            return { ok: false, code: 'invalid', error: 'project is missing or invalid' };
        }
        const all = await this.readViews(instance, project);
        const wanted = Array.isArray(message.views)
            ? message.views.filter((name): name is string => typeof name === 'string')
            : Object.keys(all);
        const missing = wanted.filter(name => !Object.hasOwn(all, name));
        if (missing.length > 0) {
            return { ok: false, code: 'notFound', error: `views not found: ${missing.join(', ')}` };
        }
        let css: CssRules = {};
        try {
            css = parseVisCss(asText((await this.host.readFileAsync(instance, `${project}/vis-user.css`)).file));
        } catch {
            css = {};
        }
        const fonts = await this.host.fontsOnAllAps();
        const barlow = fonts.includes(PREFERRED_FONT) && fonts.includes(BARLOW_REGULAR);
        const fontPair = barlow
            ? { regular: BARLOW_REGULAR, bold: PREFERRED_FONT }
            : { regular: FALLBACK_FONT, bold: FALLBACK_FONT };
        const metrics = await this.loadMetrics();
        const measure = (text: string, font: string, size: number): number => {
            const metric = metrics[font] ?? metrics[BARLOW_REGULAR];
            return metric ? textWidth(metric, text, size) : text.length * size * 0.55;
        };
        const values = new Map<string, ioBrokerLikeValue | undefined>();
        const text = JSON.stringify(wanted.map(name => all[name]));
        for (const match of text.matchAll(/\{([\w.-]+)[;}]/g)) {
            if (!values.has(match[1]) && values.size < 500) {
                const state = await this.host.getForeignStateAsync(match[1]).catch(() => undefined);
                values.set(match[1], state ? state.val : undefined);
            }
        }
        const dryRun = message.dryRun === true;
        const reserved = new Set<string>();
        const prefix = visLayoutId(project, '').replace(/-$/, '');
        const imported: { view: string; layout: Layout & { importNotes: string[] } }[] = [];
        const copies = new Map<string, { fromAdapter: string; fromPath: string; toAdapter: string; toPath: string }>();
        for (const name of wanted) {
            const base = visLayoutId(project, name);
            const id = dryRun ? base : await this.freeId(base, reserved);
            const result = importVisView(all[name], {
                id,
                name,
                fonts: fontPair,
                css,
                measure,
                sample: state => values.get(state),
                imageTarget: { adapter: `${this.host.namespace}.images`, prefix },
            });
            if (!barlow) {
                result.layout.importNotes.push(`Barlow is not on all APs, ${FALLBACK_FONT} used`);
            }
            imported.push({ view: name, layout: result.layout });
            for (const copy of result.images) {
                copies.set(copy.toPath, copy);
            }
        }
        const templates: {
            group: string[];
            layout: Layout;
            paramSets: Record<string, Record<string, string>>;
            notes: string[];
        }[] = [];
        if (message.templates !== false) {
            const groups = groupViews(imported.map(entry => entry.layout));
            for (const group of groups) {
                const names = group.map(layout => layout.name ?? layout.id ?? '');
                const base = `${prefix}-tpl-${visLayoutId('', names[0]).replace(/^vis--?/, '')}`.slice(0, 40);
                const id = ID_PATTERN.test(base) ? base : `${prefix}-tpl`;
                const merged = mergeToTemplate(group, {
                    id: dryRun ? id : await this.freeId(id, reserved),
                    name: `${names.join(', ')} (template)`,
                });
                templates.push({
                    group: names,
                    layout: merged.layout,
                    paramSets: merged.paramSets,
                    notes: merged.notes,
                });
            }
        }
        const images: string[] = [];
        if (!dryRun) {
            for (const copy of copies.values()) {
                try {
                    const data = await this.host.readFileAsync(copy.fromAdapter, copy.fromPath);
                    await this.host.writeFileAsync(copy.toAdapter, copy.toPath, data.file);
                    images.push(copy.toPath);
                } catch (error) {
                    for (const entry of imported) {
                        if (JSON.stringify(entry.layout.elements).includes(copy.toPath)) {
                            entry.layout.importNotes.push(
                                `image ${copy.fromAdapter}/${copy.fromPath} not copied: ${(error as Error).message}`,
                            );
                        }
                    }
                }
            }
            const stored: string[] = [];
            for (const entry of [...imported.map(item => item.layout), ...templates.map(item => item.layout)]) {
                const answer = await this.layouts.handle('saveLayout', { layout: entry, create: true });
                if (!answer?.ok) {
                    return {
                        ok: false,
                        code: 'invalid',
                        error: `${entry.id}: ${String(answer?.error ?? 'not stored')}`,
                        stored,
                        images,
                    };
                }
                stored.push(entry.id ?? '');
            }
        } else {
            images.push(...copies.keys());
        }
        return {
            ok: true,
            dryRun,
            fonts: fontPair,
            views: imported.map((entry): Record<string, unknown> => ({
                view: entry.view,
                id: entry.layout.id,
                elements: entry.layout.elements.length,
                notes: entry.layout.importNotes,
            })),
            templates: templates.map((entry): Record<string, unknown> => ({
                id: entry.layout.id,
                views: entry.group,
                params: (entry.layout.params ?? []).map(param => param.key),
                paramSets: entry.paramSets,
                notes: entry.notes,
            })),
            images,
        };
    }
}

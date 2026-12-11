/**
 * Whether an object carries a setting of another adapter in `common.custom` (for example recording with
 * InfluxDB or History). Entries with the value `null` are removed settings and do not count.
 *
 * @param object - ioBroker object
 */
export function hasCustomSetting(object: ioBroker.Object | null | undefined): boolean {
    const custom = (object?.common as { custom?: unknown } | undefined)?.custom;
    if (!custom || typeof custom !== 'object') {
        return false;
    }
    return Object.values(custom).some(value => value !== null && value !== undefined);
}

/** Objects of one tag to delete and to keep. */
export interface TagRemovalPlan {
    /** ids relative to the namespace, children before parents */
    remove: string[];
    /** ids relative to the namespace of the objects with own settings that stay */
    kept: string[];
}

/**
 * Plans the removal of the objects below `tags.<mac>`: with `deleteCustom` everything goes, otherwise objects with
 * settings of other adapters stay together with their parents.
 *
 * @param namespace - adapter namespace, e.g. `openepaperlink.0`
 * @param mac - tag MAC
 * @param objects - the objects of the tag, keyed by full id
 * @param deleteCustom - delete objects with own settings as well
 */
export function planTagRemoval(
    namespace: string,
    mac: string,
    objects: Record<string, ioBroker.Object>,
    deleteCustom: boolean,
): TagRemovalPlan {
    const prefix = `${namespace}.`;
    const root = `tags.${mac}`;
    const ids = Object.keys(objects)
        .filter(id => id.startsWith(prefix))
        .map(id => id.slice(prefix.length))
        .filter(id => id === root || id.startsWith(`${root}.`));
    const kept = deleteCustom ? [] : ids.filter(id => hasCustomSetting(objects[prefix + id])).sort();
    const keep = new Set<string>();
    for (const id of kept) {
        const parts = id.split('.');
        for (let length = 2; length <= parts.length; length++) {
            keep.add(parts.slice(0, length).join('.'));
        }
    }
    const remove = ids
        .filter(id => !keep.has(id))
        .sort((a, b) => b.split('.').length - a.split('.').length || a.localeCompare(b));
    return { remove, kept };
}

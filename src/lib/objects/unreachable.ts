/**
 * States with the role `indicator.reachable` and their partner with the role `indicator.maintenance.unreach`, which
 * always holds the opposite value.
 */
export const UNREACHABLE_OF = {
    'info.online': 'info.unreachable',
    'status.available': 'status.unreachable',
} as const;

export type ReachableId = keyof typeof UNREACHABLE_OF;

/** Access to the states of the instance, relative IDs. */
export interface ReachabilityHost {
    getState(id: string): Promise<ioBroker.State | null | undefined>;
    setStateChanged(id: string, value: boolean): Promise<unknown>;
}

/**
 * Writes a reachable state and its unreachable partner (acknowledged, only on change).
 *
 * @param host - state access
 * @param base - device ID, e.g. `aps.ap1` or `tags.<mac>`
 * @param reachableId - the reachable state below the device
 * @param reachable - the reachable value
 */
export async function writeReachable(
    host: ReachabilityHost,
    base: string,
    reachableId: ReachableId,
    reachable: boolean,
): Promise<void> {
    await host.setStateChanged(`${base}.${reachableId}`, reachable);
    await host.setStateChanged(`${base}.${UNREACHABLE_OF[reachableId]}`, !reachable);
}

/**
 * Sets the unreachable state to the opposite of the stored reachable state, for devices of an earlier version.
 * Returns false and writes nothing when the reachable state has no boolean value.
 *
 * @param host - state access
 * @param base - device ID
 * @param reachableId - the reachable state below the device
 */
export async function syncUnreachable(
    host: ReachabilityHost,
    base: string,
    reachableId: ReachableId,
): Promise<boolean> {
    const state = await host.getState(`${base}.${reachableId}`);
    if (typeof state?.val !== 'boolean') {
        return false;
    }
    await host.setStateChanged(`${base}.${UNREACHABLE_OF[reachableId]}`, !state.val);
    return true;
}

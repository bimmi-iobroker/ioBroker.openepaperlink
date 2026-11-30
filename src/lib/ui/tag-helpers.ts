import type { UiTagCommand } from './ui-types';

/**
 * Rotations the AP offers for a display: 0° and 180°, square displays also 90° and 270° (01 1.3).
 *
 * @param width - display width
 * @param height - display height
 */
export function rotationsFor(width: number, height: number): number[] {
    return width === height ? [0, 1, 2, 3] : [0, 2];
}

/**
 * Commands of the tag dialog like the AP web interface (01 1.3): reboot and scan only for locally connected tags,
 * LED only with an LED; `reset` and `del` need a confirmation; never `purge`.
 *
 * @param tag - whether a linked AP exists and the tag type has an LED
 * @param tag.linked - an AP reports the tag as locally connected
 * @param tag.hasLed - the tag type has the option `led`
 */
export function tagCommandsFor(tag: { linked: boolean; hasLed: boolean }): {
    commands: UiTagCommand[];
    confirm: UiTagCommand[];
} {
    const commands: UiTagCommand[] = ['refresh', 'clear'];
    if (tag.linked) {
        commands.push('reboot', 'scan');
    }
    commands.push('deepsleep');
    if (tag.hasLed) {
        commands.push('ledflash', 'ledflash_long', 'ledflash_stop');
    }
    commands.push('reset', 'del');
    return { commands, confirm: ['reset', 'del'] };
}

/**
 * Filters content cards like the AP web interface (`main.js` populateSelectTag): content ids of the tag type,
 * capabilities of the tag, `savespace` builds.
 *
 * @param cards - content cards of the AP
 * @param contentIds - `contentids` of the tag type (undefined: no filter)
 * @param capabilities - capability bits of the tag
 * @param savespace - AP built with `savespace`
 */
export function filterContentCards<T extends { id: number; capabilities?: unknown; properties?: unknown }>(
    cards: T[],
    contentIds: number[] | undefined,
    capabilities: number,
    savespace: boolean,
): T[] {
    return cards.filter(card => {
        if (contentIds && !contentIds.includes(card.id)) {
            return false;
        }
        const needed = Number(card.capabilities ?? 0);
        if (needed !== 0 && (capabilities & needed) === 0) {
            return false;
        }
        return !(savespace && Array.isArray(card.properties) && card.properties.includes('savespace'));
    });
}

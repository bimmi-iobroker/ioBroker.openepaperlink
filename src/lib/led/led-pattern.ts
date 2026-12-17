/** Flash pattern of a tag LED; times in ms. */
export interface LedPattern {
    /** One to three colours `#rrggbb`, flashed one after the other. */
    colors: string[];
    /** Flashes per colour, 1 to 15. */
    count: number;
    /** Time between two flashes, 100 to 1500 ms. */
    speed: number;
    /** Pause after all colours, 0 to 25500 ms. */
    pause: number;
    /** Rounds, 1 to 255. */
    repeats: number;
    /** Length of one flash, 1 to 10 ms. */
    flash: number;
}

/** Values of the fields that are not given. */
export const LED_DEFAULTS: Readonly<LedPattern> = {
    colors: ['#ff0000'],
    count: 2,
    speed: 300,
    pause: 3000,
    repeats: 10,
    flash: 2,
};

/** Limits of the number fields: lowest and highest value. */
export const LED_LIMITS = {
    count: [1, 15],
    speed: [100, 1500],
    pause: [0, 25_500],
    repeats: [1, 255],
    flash: [1, 10],
} as const;

/**
 * Pattern that stops the LED: mode 0. The second byte is not used in this mode; it is filled because the AP shows the
 * first eight bytes as hash of the tag, and a hash of zeros means a tag that was just started.
 */
export const LED_STOP = '000100000000000000000000';

/** Patterns of the LED buttons in the tag dialog: like those of the AP web interface, with short flashes. */
export const UI_LED_PATTERNS: Readonly<Record<string, LedPattern>> = {
    ledflash: { colors: ['#00ff00', '#ff0000', '#0000ff'], count: 3, speed: 300, pause: 1000, repeats: 3, flash: 2 },
    ledflash_long: { colors: ['#ff0000'], count: 3, speed: 300, pause: 5000, repeats: 61, flash: 2 },
};

const UNIT_MS = 100;
const MODE_FLASH = 1;
const MAX_COLORS = 3;
const COLOR = /^#[0-9a-f]{6}$/i;
const NUMBER_FIELDS = Object.keys(LED_LIMITS) as (keyof typeof LED_LIMITS)[];

function rgb332(color: string): number {
    const value = parseInt(color.slice(1), 16);
    const level = (shift: number, steps: number): number => Math.round((((value >> shift) & 0xff) * steps) / 255);
    return (level(16, 7) << 5) | (level(8, 7) << 2) | level(0, 3);
}

/**
 * Reads a pattern from a text (JSON) or an object; missing fields take {@link LED_DEFAULTS}.
 *
 * @param value - JSON text or object with `color` (text or list), `count`, `speed`, `pause`, `repeats`, `flash`
 */
export function parseLedPattern(value: unknown): { ok: true; pattern: LedPattern } | { ok: false; error: string } {
    let input: unknown = value;
    if (typeof value === 'string') {
        try {
            input = JSON.parse(value);
        } catch {
            return { ok: false, error: 'LED pattern is not valid JSON' };
        }
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        return { ok: false, error: 'LED pattern must be an object' };
    }
    const fields = input as Record<string, unknown>;
    const pattern: LedPattern = { ...LED_DEFAULTS, colors: [...LED_DEFAULTS.colors] };
    if (fields.color !== undefined) {
        const colors: unknown[] = Array.isArray(fields.color) ? fields.color : [fields.color];
        if (
            colors.length < 1 ||
            colors.length > MAX_COLORS ||
            !colors.every((color): color is string => typeof color === 'string' && COLOR.test(color))
        ) {
            return { ok: false, error: `color must be #rrggbb or a list of up to ${MAX_COLORS} such colours` };
        }
        if (colors.some(color => rgb332(color) === 0)) {
            return { ok: false, error: 'color is too dark for the LED' };
        }
        pattern.colors = colors.map(color => color.toLowerCase());
    }
    for (const field of NUMBER_FIELDS) {
        if (fields[field] === undefined) {
            continue;
        }
        const number = Number(fields[field]);
        const [min, max] = LED_LIMITS[field];
        if (typeof fields[field] === 'boolean' || !Number.isFinite(number) || number < min || number > max) {
            return { ok: false, error: `${field} must be a number from ${min} to ${max}` };
        }
        pattern[field] = Math.round(number);
    }
    return { ok: true, pattern };
}

/**
 * The twelve bytes of `/led_flash` as hex text: mode and flash length, three groups of colour, count with speed and
 * pause, repeats, one spare byte. The pause follows the last colour, unused groups have no flashes.
 *
 * @param pattern - pattern
 */
export function encodeLedPattern(pattern: LedPattern): string {
    const bytes = [(pattern.flash << 4) | MODE_FLASH];
    const step = (Math.round(pattern.speed / UNIT_MS) << 4) | pattern.count;
    for (let group = 0; group < MAX_COLORS; group++) {
        const color = pattern.colors[group];
        const last = group === pattern.colors.length - 1;
        bytes.push(
            color === undefined ? 0 : rgb332(color),
            color === undefined ? 0 : step,
            last ? Math.round(pattern.pause / UNIT_MS) : 0,
        );
    }
    bytes.push(pattern.repeats - 1, 0);
    return bytes.map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Length of one round: all flashes of all colours and the pause.
 *
 * @param pattern - pattern
 */
export function ledRoundMs(pattern: LedPattern): number {
    return (
        (pattern.colors.length * pattern.count * Math.round(pattern.speed / UNIT_MS) +
            Math.round(pattern.pause / UNIT_MS)) *
        UNIT_MS
    );
}

/**
 * First eight bytes of a pattern, which the AP shows as `hash` of the tag once the tag took the pattern.
 *
 * @param hex - pattern as hex text
 */
export function ledHash(hex: string): string {
    return hex.slice(0, 16).toLowerCase();
}

/**
 * True for a `hash` that is an LED pattern of this adapter and not the one of an image. The hash of an image is random,
 * so the zeros and equal bytes of the patterns above are practically never met by chance.
 *
 * @param hash - `hash` of a tag record
 */
export function isLedHash(hash: string | undefined): boolean {
    if (!hash || !/^[0-9a-f]{16}/i.test(hash)) {
        return false;
    }
    if (hash.toLowerCase().startsWith(ledHash(LED_STOP))) {
        return true;
    }
    const bytes = Array.from({ length: 8 }, (_unused, index) => parseInt(hash.slice(index * 2, index * 2 + 2), 16));
    const [mode, , step1, pause1, color2, step2, pause2, color3] = bytes;
    const flash = mode >> 4;
    if ((mode & 0x0f) !== MODE_FLASH || flash < LED_LIMITS.flash[0] || flash > LED_LIMITS.flash[1]) {
        return false;
    }
    if (step2 === 0) {
        return color2 === 0 && pause2 === 0 && color3 === 0;
    }
    return pause1 === 0 && step2 === step1 && (color3 === 0 || pause2 === 0);
}

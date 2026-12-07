export interface TimezoneOption {
    value: string;
    label: string;
}

export const AP_FIELD_LABELS: Record<string, string> = {
    alias: 'Name',
    channel: 'IEEE 802.15.4 channel',
    subghzchannel: 'Sub-GHz channel',
    ble: 'Bluetooth',
    led: 'LED brightness',
    tft: 'TFT brightness',
    language: 'Content language',
    maxsleep: 'Longest sleep between check-ins',
    stopsleep: 'Shorter wait during setup',
    preview: 'Preview images',
    nightlyreboot: 'Nightly reboot',
    lock: 'Lock tag list',
    wifipower: 'Wi-Fi transmit power',
    timezone: 'Time zone',
    sleeptime1: 'No updates between',
    sleeptime2: 'and',
    discovery: 'AP discovery',
    showtimestamp: 'Show time stamp',
};

const NO_YES: Record<number, string> = { 0: 'no', 1: 'yes' };
const OFF_ON: Record<number, string> = { 0: 'off', 1: 'on' };

export const AP_VALUE_LABELS: Record<string, Record<number, string>> = {
    channel: { 0: 'auto', 11: '11', 15: '15', 20: '20', 25: '25', 26: '26', 27: '27' },
    subghzchannel: {
        0: 'off',
        100: '864.000 MHz (Europe)',
        101: '865.006 MHz (Europe)',
        102: '866.014 MHz (Europe)',
        103: '867.020 MHz (Europe)',
        104: '868.027 MHz (Europe)',
        105: '869.034 MHz (Europe)',
        200: '903.000 MHz (USA)',
        201: '907.027 MHz (USA)',
        202: '911.054 MHz (USA)',
        203: '915.083 MHz (USA)',
        204: '919.110 MHz (USA)',
        205: '923.138 MHz (USA)',
    },
    ble: OFF_ON,
    led: { 0: 'off', 15: '10 %', 31: '25 %', 127: '50 %', 191: '75 %', 255: '100 %' },
    tft: { 0: 'off', 20: '10 %', 64: '25 %', 128: '50 %', 192: '75 %', 255: '100 %' },
    language: {
        0: 'English',
        1: 'Nederlands',
        2: 'Deutsch',
        3: 'Norsk',
        4: 'Français',
        5: 'Čeština',
        6: 'Slovenčina',
        7: 'Polski',
        8: 'Español',
        9: 'Svenska',
        10: 'Dansk',
        11: 'Eesti',
    },
    maxsleep: { 0: '40 s (shortest)', 5: '5 min', 10: '10 min', 30: '30 min', 60: '1 h' },
    stopsleep: NO_YES,
    preview: NO_YES,
    nightlyreboot: NO_YES,
    lock: { 0: 'no', 1: 'locked (no new tags)', 2: 'learning (only booting tags)' },
    wifipower: {
        78: '19.5 dBm',
        76: '19.0 dBm',
        74: '18.5 dBm',
        68: '17.0 dBm',
        60: '15.0 dBm',
        52: '13.0 dBm',
        44: '11.0 dBm',
        34: '8.5 dBm',
        28: '7.0 dBm',
        20: '5.0 dBm',
        8: '2.0 dBm',
    },
    discovery: { 0: 'Multicast', 1: 'Broadcast' },
    showtimestamp: NO_YES,
};

export const TIMEZONES: TimezoneOption[] = [
    { value: 'CET-1CEST-2,M3.5.0/02:00:00,M10.5.0/03:00:00', label: 'Central Europe' },
    { value: 'GMT+0BST-1,M3.5.0/01:00:00,M10.5.0/02:00:00', label: 'London' },
    { value: 'EET-2EEST-3,M3.5.0/03:00:00,M10.5.0/04:00:00', label: 'Helsinki/Athens' },
    { value: 'WET-0WEST-1,M3.5.0/01:00:00,M10.5.0/02:00:00', label: 'Lisbon' },
    { value: 'EST5EDT', label: 'Eastern Time' },
    { value: 'PST8PDT', label: 'Pacific Time' },
];

/**
 * Label of an AP configuration field.
 *
 * @param key field key of `/save_apcfg`
 * @returns English label key, the key itself for unknown fields
 */
export function apFieldLabel(key: string): string {
    return AP_FIELD_LABELS[key] ?? key;
}

/**
 * Label of an AP configuration value.
 *
 * @param field field key
 * @param value value as number or text
 * @returns English label key or the number as text
 */
export function apValueLabel(field: string, value: number | string): string {
    const labels = AP_VALUE_LABELS[field];
    const number = Number(value);
    if (labels && Number.isFinite(number) && labels[number] !== undefined) {
        return labels[number];
    }
    return String(value);
}

/**
 * Options of a select field in the order of the backend.
 *
 * @param field field key
 * @param values allowed values
 * @returns value and label per option
 */
export function apOptions(field: string, values: number[]): { value: number; label: string }[] {
    return values.map(value => ({ value, label: apValueLabel(field, value) }));
}

/**
 * Label of an hour value.
 *
 * @param hour 0 to 23
 * @returns time like "07:00"
 */
export function hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
}

/**
 * Label of a known POSIX time zone.
 *
 * @param value POSIX TZ string
 * @returns English label key or an empty string
 */
export function timezoneLabel(value: string): string {
    return TIMEZONES.find(zone => zone.value === value)?.label ?? '';
}

/**
 * Whether a label needs a translation (it contains letters).
 *
 * @param label the label
 * @returns true for labels with letters
 */
export function isTranslatableLabel(label: string): boolean {
    return /\p{L}/u.test(label);
}

/**
 * Whether the quiet hours of the AP are off: the firmware reads the same start and end hour as "no quiet hours".
 *
 * @param from value of `sleeptime1`
 * @param to value of `sleeptime2`
 * @returns true when off
 */
export function quietHoursOff(from: unknown, to: unknown): boolean {
    return from !== undefined && from !== null && from !== '' && Number(from) === Number(to);
}

/**
 * Band of a Sub-GHz channel: 0 off, 100 to 105 Europe (868 MHz), 200 to 205 USA (903 to 923 MHz).
 *
 * @param channel value of `subghzchannel`
 * @returns the band
 */
export function subGhzRegion(channel: unknown): 'off' | 'eu' | 'us' {
    const value = Number(channel);
    return value >= 200 ? 'us' : value >= 100 ? 'eu' : 'off';
}

import { NAME_TRANSLATIONS, type ExtraLanguages } from './name-translations';

export type Translated = { en: string; de: string } & Partial<ExtraLanguages>;

export interface StateDef {
    id: string;
    name: Translated;
    type: ioBroker.CommonType;
    role: string;
    write?: boolean;
    read?: boolean;
    unit?: string;
    states?: Record<string, string>;
    def?: ioBroker.StateValue;
}

const t = (en: string, de: string): Translated => ({ en, de, ...NAME_TRANSLATIONS[en] });

/** States of the battery forecast and the radio check per tag (added in 0.10.0). */
export const MONITOR_TAG_STATES: StateDef[] = [
    {
        id: 'status.batteryForecast',
        name: t('Battery lasts (months)', 'Batterie hält noch (Monate)'),
        type: 'number',
        role: 'value',
        unit: 'months',
    },
    {
        id: 'status.batteryForecastMin',
        name: t('Battery lasts at least (months)', 'Batterie hält mindestens (Monate)'),
        type: 'number',
        role: 'value',
        unit: 'months',
    },
    {
        id: 'status.batteryForecastMax',
        name: t('Battery lasts at most (months)', 'Batterie hält höchstens (Monate)'),
        type: 'number',
        role: 'value',
        unit: 'months',
    },
    {
        id: 'status.batteryForecastText',
        name: t('Battery forecast', 'Batterie-Prognose'),
        type: 'string',
        role: 'text',
    },
    { id: 'status.batteryChanged', name: t('Battery changed', 'Batterie gewechselt'), type: 'number', role: 'date' },
    {
        id: 'status.signalCheck',
        name: t('Radio check', 'Funk-Check'),
        type: 'string',
        role: 'text',
        states: { ok: 'ok', weak: 'weak', unknown: 'unknown' },
    },
    { id: 'status.weakSignal', name: t('Weak signal', 'Funk schwach'), type: 'boolean', role: 'indicator' },
    {
        id: 'status.rssiMedian',
        name: t('Signal median of 7 days', 'Signal-Median 7 Tage'),
        type: 'number',
        role: 'value',
        unit: 'dBm',
    },
];

/** Wake-up reasons of the tag firmware (`wakeupReason` of the AP, firmware 3.01). */
export const WAKEUP_REASONS: Record<string, string> = {
    0: 'timer',
    2: 'GPIO',
    3: 'NFC',
    4: 'button 1',
    5: 'button 2',
    6: 'button 3',
    7: 'button 4',
    8: 'button 5',
    9: 'button 6',
    10: 'button 7',
    11: 'button 8',
    12: 'button 9',
    13: 'button 10',
    15: 'radio',
    224: 'firmware update failed',
    252: 'first start',
    253: 'channel scan',
    254: 'watchdog restart',
};

export const AP_SETTING_STATES: Record<string, Record<string, string>> = {
    maxsleep: { 0: '40 s (shortest)', 5: '5 min', 10: '10 min', 30: '30 min', 60: '60 min' },
    lock: { 0: 'off', 1: 'locked', 2: 'learning' },
    language: {
        0: 'EN',
        1: 'NL',
        2: 'DE',
        3: 'NO',
        4: 'FR',
        5: 'CZ',
        6: 'SK',
        7: 'PL',
        8: 'ES',
        9: 'SV',
        10: 'DK',
        11: 'ET',
    },
};

export interface ApSettingDef {
    key: string;
    kind: 'number' | 'switch' | 'text';
    writable: boolean;
    name: Translated;
}

/** AP settings as offered by the AP web interface (`/save_apcfg`), with writability for states (D9). */
export const AP_SETTINGS: ApSettingDef[] = [
    { key: 'alias', kind: 'text', writable: true, name: t('Name', 'Name') },
    { key: 'channel', kind: 'number', writable: false, name: t('IEEE 802.15.4 channel', 'IEEE-802.15.4-Kanal') },
    { key: 'subghzchannel', kind: 'number', writable: false, name: t('Sub-GHz channel', 'Sub-GHz-Kanal') },
    { key: 'led', kind: 'number', writable: true, name: t('LED brightness', 'LED-Helligkeit') },
    { key: 'tft', kind: 'number', writable: true, name: t('TFT brightness', 'TFT-Helligkeit') },
    { key: 'language', kind: 'number', writable: true, name: t('Content language', 'Sprache der Inhalte') },
    { key: 'maxsleep', kind: 'number', writable: true, name: t('Maximum sleep (min)', 'Längste Schlafzeit (min)') },
    {
        key: 'stopsleep',
        kind: 'switch',
        writable: true,
        name: t('Shorten latency during config', 'Kurze Wartezeit bei offener Konfiguration'),
    },
    { key: 'preview', kind: 'switch', writable: true, name: t('Keep preview images', 'Vorschaubilder behalten') },
    { key: 'nightlyreboot', kind: 'switch', writable: true, name: t('Nightly reboot', 'Nächtlicher Neustart') },
    { key: 'lock', kind: 'number', writable: true, name: t('Lock tag inventory', 'Etikettenliste sperren') },
    { key: 'ble', kind: 'switch', writable: false, name: t('Bluetooth', 'Bluetooth') },
    {
        key: 'sleeptime1',
        kind: 'number',
        writable: true,
        name: t('No updates from (hour)', 'Keine Updates ab (Stunde)'),
    },
    {
        key: 'sleeptime2',
        kind: 'number',
        writable: true,
        name: t('No updates until (hour)', 'Keine Updates bis (Stunde)'),
    },
    { key: 'wifipower', kind: 'number', writable: false, name: t('Wi-Fi power', 'WLAN-Sendeleistung') },
    { key: 'timezone', kind: 'text', writable: true, name: t('Time zone', 'Zeitzone') },
    { key: 'discovery', kind: 'number', writable: false, name: t('AP discovery mode', 'AP-Erkennung') },
    { key: 'showtimestamp', kind: 'switch', writable: true, name: t('Show time stamp', 'Zeitstempel anzeigen') },
    { key: 'repo', kind: 'text', writable: false, name: t('Update repository', 'Update-Repository') },
    { key: 'env', kind: 'text', writable: false, name: t('Update environment', 'Update-Umgebung') },
];

function settingRole(setting: ApSettingDef): string {
    if (setting.kind === 'text') {
        return 'text';
    }
    if (setting.kind === 'switch') {
        return setting.writable ? 'switch' : 'indicator';
    }
    return setting.writable ? 'level' : 'value';
}

function healthStateDefs(): StateDef[] {
    return [
        { id: 'health.bootTime', name: t('Start of the AP', 'Start des AP'), type: 'number', role: 'date' },
        { id: 'health.lastRestart', name: t('Last restart', 'Letzter Neustart'), type: 'number', role: 'date' },
        {
            id: 'health.restartReason',
            name: t('Reason of the last restart', 'Grund des letzten Neustarts'),
            type: 'string',
            role: 'text',
            states: {
                nightly: 'nightly',
                user: 'user',
                update: 'update',
                ble: 'ble',
                power: 'power',
                external: 'external',
                crash: 'crash',
                watchdog: 'watchdog',
                brownout: 'brownout',
                unknown: 'unknown',
            },
        },
        { id: 'health.restartText', name: t('Restart (AP log)', 'Neustart (AP-Log)'), type: 'string', role: 'text' },
        {
            id: 'health.logMark',
            name: t('Last start line read', 'Zuletzt gelesene Startzeile'),
            type: 'string',
            role: 'text',
        },
        {
            id: 'health.crashed',
            name: t('Running after a crash', 'Läuft nach einem Absturz'),
            type: 'boolean',
            role: 'indicator.maintenance',
        },
        { id: 'health.lastCrash', name: t('Last crash', 'Letzter Absturz'), type: 'number', role: 'date' },
        {
            id: 'health.lastCrashText',
            name: t('Last crash (AP log)', 'Letzter Absturz (AP-Log)'),
            type: 'string',
            role: 'text',
        },
        { id: 'health.crashCount', name: t('Crashes', 'Abstürze'), type: 'number', role: 'value' },
        {
            id: 'health.radioDown',
            name: t('Radio not online', 'Funkmodul nicht online'),
            type: 'boolean',
            role: 'indicator.maintenance',
        },
        {
            id: 'health.lastCheckin',
            name: t('Last local check-in of a watched tag', 'Letzter lokaler Check-in eines beobachteten Etiketts'),
            type: 'number',
            role: 'date',
        },
        { id: 'health.watchedTags', name: t('Watched tags', 'Beobachtete Etiketten'), type: 'number', role: 'value' },
        {
            id: 'health.noCheckin',
            name: t('No tag checks in', 'Kein Etikett meldet sich'),
            type: 'boolean',
            role: 'indicator.alarm',
        },
    ];
}

function updateStateDefs(): StateDef[] {
    return [
        { id: 'update.firmware', name: t('Newest firmware', 'Neueste Firmware'), type: 'string', role: 'text' },
        {
            id: 'update.firmwareAvailable',
            name: t('Newer firmware available', 'Neuere Firmware verfügbar'),
            type: 'boolean',
            role: 'indicator',
        },
        {
            id: 'update.radioVersion',
            name: t('Radio firmware of the release', 'Funkmodul-Firmware der Release'),
            type: 'number',
            role: 'value',
        },
        {
            id: 'update.radioAvailable',
            name: t('Newer radio firmware available', 'Neuere Funkmodul-Firmware verfügbar'),
            type: 'boolean',
            role: 'indicator',
        },
        { id: 'update.url', name: t('Release page', 'Seite der Release'), type: 'string', role: 'url' },
        { id: 'update.checked', name: t('Last check', 'Letzte Prüfung'), type: 'number', role: 'date' },
    ];
}

/**
 * State definitions below `aps.<apKey>`.
 */
export function apStateDefs(): StateDef[] {
    const defs: StateDef[] = [
        { id: 'info.host', name: t('Address', 'Adresse'), type: 'string', role: 'info.ip' },
        { id: 'info.alias', name: t('Name', 'Name'), type: 'string', role: 'info.name' },
        { id: 'info.firmware', name: t('Firmware', 'Firmware'), type: 'string', role: 'info.firmware' },
        { id: 'info.sha', name: t('Firmware commit', 'Firmware-Commit'), type: 'string', role: 'text' },
        { id: 'info.env', name: t('Build environment', 'Build-Umgebung'), type: 'string', role: 'text' },
        { id: 'info.radioVersion', name: t('Radio firmware', 'Funkmodul-Firmware'), type: 'number', role: 'value' },
        {
            id: 'info.radioRead',
            name: t('Radio firmware last read', 'Funkmodul-Firmware zuletzt gelesen'),
            type: 'number',
            role: 'date',
        },
        ...healthStateDefs(),
        ...updateStateDefs(),
        { id: 'info.online', name: t('Reachable', 'Erreichbar'), type: 'boolean', role: 'indicator.reachable' },
        {
            id: 'info.unreachable',
            name: t('Unreachable', 'Nicht erreichbar'),
            type: 'boolean',
            role: 'indicator.maintenance.unreach',
        },
        { id: 'info.lastSeen', name: t('Last message', 'Letzte Meldung'), type: 'number', role: 'date' },
        { id: 'info.heap', name: t('Free heap', 'Freier Heap'), type: 'number', role: 'value', unit: 'B' },
        {
            id: 'info.fsFree',
            name: t('Free file system', 'Freier Dateispeicher'),
            type: 'number',
            role: 'value',
            unit: 'B',
        },
        { id: 'info.psFree', name: t('Free PSRAM', 'Freies PSRAM'), type: 'number', role: 'value', unit: 'B' },
        { id: 'info.uptime', name: t('Uptime', 'Laufzeit'), type: 'number', role: 'value', unit: 's' },
        {
            id: 'info.wifiRssi',
            name: t('Wi-Fi signal', 'WLAN-Signal'),
            type: 'number',
            role: 'value.rssi',
            unit: 'dBm',
        },
        {
            id: 'info.tagCount',
            name: t(
                'Entries in the AP database (all APs, AP displays included)',
                'Einträge in der AP-Datenbank (alle APs, mit AP-Displays)',
            ),
            type: 'number',
            role: 'value',
        },
        {
            id: 'info.lowBatteryCount',
            name: t('Tags with low battery', 'Etiketten mit schwacher Batterie'),
            type: 'number',
            role: 'value',
        },
        { id: 'info.timeoutCount', name: t('Tags timed out', 'Etiketten ohne Meldung'), type: 'number', role: 'value' },
        {
            id: 'info.apState',
            name: t('Radio state', 'Funkmodul-Zustand'),
            type: 'number',
            role: 'value',
            states: {
                0: 'offline',
                1: 'online',
                2: 'flashing',
                3: 'wait for reset',
                4: 'requires power cycle',
                5: 'failed',
                6: 'coming online',
                7: 'no radio',
            },
        },
        {
            id: 'info.runState',
            name: t('Run state', 'Betriebszustand'),
            type: 'number',
            role: 'value',
            states: { 0: 'stop', 1: 'pause', 2: 'run', 3: 'init' },
        },
        {
            id: 'info.sleepWarning',
            name: t('Tags kept awake (battery)', 'Etiketten werden wach gehalten (Batterie)'),
            type: 'boolean',
            role: 'indicator.maintenance',
        },
        { id: 'info.fonts', name: t('Fonts on the AP', 'Schriften auf dem AP'), type: 'string', role: 'json' },
        { id: 'display.mac', name: t('Display MAC', 'MAC des Displays'), type: 'string', role: 'info.mac' },
        { id: 'display.alias', name: t('Display name', 'Name des Displays'), type: 'string', role: 'info.name' },
        { id: 'display.contentMode', name: t('Display content', 'Inhalt des Displays'), type: 'number', role: 'value' },
        {
            id: 'display.lastSeen',
            name: t('Display last seen', 'Display zuletzt gesehen'),
            type: 'number',
            role: 'date',
        },
        {
            id: 'cmd.reboot',
            name: t('Reboot AP', 'AP neu starten'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.discover',
            name: t('Search APs', 'APs suchen'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
    ];
    for (const setting of AP_SETTINGS) {
        defs.push({
            id: `settings.${setting.key}`,
            name: setting.name,
            type: setting.kind === 'switch' ? 'boolean' : setting.kind === 'text' ? 'string' : 'number',
            role: settingRole(setting),
            write: setting.writable,
            states: AP_SETTING_STATES[setting.key],
        });
    }
    return defs;
}

export const CONTENT_STATES: Record<string, string> = {
    waiting: 'waiting',
    sent: 'sent',
    shown: 'shown',
    error: 'error',
};

/**
 * State definitions below `tags.<MAC>`.
 *
 * @param apKeys - configured AP keys (states of `settings.drawingAp`)
 * @param contentModes - content modes of the AP web interface (states of `settings.contentMode`)
 */
export function tagStateDefs(apKeys: string[], contentModes: Record<string, string>): StateDef[] {
    const aps = Object.fromEntries(apKeys.map(key => [key, key]));
    return [
        { id: 'info.mac', name: t('MAC', 'MAC'), type: 'string', role: 'info.mac' },
        { id: 'info.hwType', name: t('Hardware type', 'Hardware-Typ'), type: 'number', role: 'value' },
        { id: 'info.model', name: t('Model', 'Modell'), type: 'string', role: 'info.model' },
        { id: 'info.width', name: t('Width', 'Breite'), type: 'number', role: 'value', unit: 'px' },
        { id: 'info.height', name: t('Height', 'Höhe'), type: 'number', role: 'value', unit: 'px' },
        { id: 'info.palette', name: t('Colour palette', 'Farbpalette'), type: 'string', role: 'json' },
        { id: 'info.hasLed', name: t('Has LED', 'Hat LED'), type: 'boolean', role: 'indicator' },
        { id: 'info.hasButton', name: t('Has button', 'Hat Taste'), type: 'boolean', role: 'indicator' },
        { id: 'info.hasNfc', name: t('Has NFC', 'Hat NFC'), type: 'boolean', role: 'indicator' },
        { id: 'info.firmware', name: t('Tag firmware', 'Etikett-Firmware'), type: 'string', role: 'info.firmware' },
        {
            id: 'info.firmwareLatest',
            name: t('Offered tag firmware', 'Angebotene Etikett-Firmware'),
            type: 'number',
            role: 'value',
        },
        {
            id: 'info.firmwareUpdate',
            name: t('Newer tag firmware available', 'Neuere Etikett-Firmware verfügbar'),
            type: 'boolean',
            role: 'indicator',
        },
        { id: 'status.available', name: t('Reachable', 'Erreichbar'), type: 'boolean', role: 'indicator.reachable' },
        {
            id: 'status.unreachable',
            name: t('Unreachable', 'Nicht erreichbar'),
            type: 'boolean',
            role: 'indicator.maintenance.unreach',
        },
        { id: 'status.lastSeen', name: t('Last check-in', 'Letzter Check-in'), type: 'number', role: 'date' },
        {
            id: 'status.noCheckin',
            name: t('No check-in long after the expected one', 'Lange nach dem erwarteten Check-in keine Meldung'),
            type: 'boolean',
            role: 'indicator.alarm',
            def: false,
        },
        { id: 'status.nextCheckin', name: t('Next check-in', 'Nächster Check-in'), type: 'number', role: 'date' },
        { id: 'status.nextUpdate', name: t('Next update', 'Nächstes Update'), type: 'number', role: 'date' },
        { id: 'status.battery', name: t('Battery', 'Batterie'), type: 'number', role: 'value.battery', unit: '%' },
        {
            id: 'status.batteryVoltage',
            name: t('Battery voltage', 'Batteriespannung'),
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        { id: 'status.lowBat', name: t('Low battery', 'Batterie schwach'), type: 'boolean', role: 'indicator.lowbat' },
        ...MONITOR_TAG_STATES,
        { id: 'status.rssi', name: t('Signal', 'Signal'), type: 'number', role: 'value.rssi', unit: 'dBm' },
        { id: 'status.lqi', name: t('Link quality', 'Verbindungsqualität'), type: 'number', role: 'value' },
        {
            id: 'status.temperature',
            name: t('Temperature', 'Temperatur'),
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        { id: 'status.pending', name: t('Pending jobs', 'Ausstehende Aufträge'), type: 'number', role: 'value' },
        { id: 'status.updateCount', name: t('Transfers', 'Übertragungen'), type: 'number', role: 'value' },
        {
            id: 'status.wakeupReason',
            name: t('Wake-up reason', 'Weckgrund'),
            type: 'number',
            role: 'value',
            states: WAKEUP_REASONS,
        },
        { id: 'status.linkAp', name: t('Linked AP', 'Verbindender AP'), type: 'string', role: 'text' },
        {
            id: 'status.drawingAp',
            name: t('Drawing AP (reported)', 'Zeichnender AP (gemeldet)'),
            type: 'string',
            role: 'text',
        },
        { id: 'settings.alias', name: t('Name', 'Name'), type: 'string', role: 'text', write: true },
        {
            id: 'settings.contentMode',
            name: t('Content', 'Inhaltsart'),
            type: 'number',
            role: 'level',
            write: true,
            states: contentModes,
        },
        {
            id: 'settings.modeConfig',
            name: t('Content parameters', 'Inhaltsparameter'),
            type: 'string',
            role: 'json',
            write: true,
        },
        {
            id: 'settings.rotate',
            name: t('Rotation', 'Drehung'),
            type: 'number',
            role: 'level',
            write: true,
            states: { 0: '0°', 1: '90°', 2: '180°', 3: '270°' },
        },
        {
            id: 'settings.lut',
            name: t('Refresh mode', 'Aktualisierungsart'),
            type: 'number',
            role: 'level',
            write: true,
            states: { 0: 'auto', 1: 'always full', 2: 'fast', 3: 'fast (no reds)' },
        },
        {
            id: 'settings.invert',
            name: t('Invert colours', 'Farben umkehren'),
            type: 'boolean',
            role: 'switch',
            write: true,
        },
        {
            id: 'settings.drawingAp',
            name: t('Drawing AP (setting)', 'Zeichnender AP (Einstellung)'),
            type: 'string',
            role: 'text',
            write: true,
            states: aps,
        },
        {
            id: 'settings.drawingApWanted',
            name: t('Drawing AP wanted (with the next send)', 'Gewünschter zeichnender AP (mit der nächsten Sendung)'),
            type: 'string',
            role: 'text',
            write: true,
            states: { '': 'none', ...aps },
            def: '',
        },
        {
            id: 'status.suggestedDrawingAp',
            name: t('Suggested drawing AP (radio path changed)', 'Vorgeschlagener zeichnender AP (Funkweg geändert)'),
            type: 'string',
            role: 'text',
            def: '',
        },
        {
            id: 'content.source',
            name: t('Content source', 'Herkunft des Inhalts'),
            type: 'string',
            role: 'text',
            states: { ap: 'AP content', layout: 'Layout from ioBroker' },
            def: 'ap',
        },
        { id: 'content.layout', name: t('Layout', 'Layout'), type: 'string', role: 'text', write: true },
        {
            id: 'content.params',
            name: t('Layout parameters', 'Layout-Parameter'),
            type: 'string',
            role: 'json',
            write: true,
        },
        {
            id: 'content.trigger',
            name: t('Trigger', 'Auslöser'),
            type: 'string',
            role: 'json',
            write: true,
            def: '{"mode":"command"}',
        },
        {
            id: 'content.pages',
            name: t('Pages', 'Seiten'),
            type: 'string',
            role: 'json',
            write: true,
            def: '',
        },
        {
            id: 'content.page',
            name: t('Page shown', 'Gezeigte Seite'),
            type: 'number',
            role: 'value',
            write: true,
            def: 1,
        },
        {
            id: 'content.pageCount',
            name: t('Number of pages', 'Anzahl der Seiten'),
            type: 'number',
            role: 'value',
            def: 1,
        },
        {
            id: 'content.pageName',
            name: t('Name of the page shown', 'Name der gezeigten Seite'),
            type: 'string',
            role: 'text',
            def: '',
        },
        {
            id: 'content.state',
            name: t('Content state', 'Zustand des Inhalts'),
            type: 'string',
            role: 'text',
            states: CONTENT_STATES,
        },
        {
            id: 'content.path',
            name: t('Transfer path', 'Übertragungsweg'),
            type: 'string',
            role: 'text',
            states: { json: 'JSON', image: 'image' },
        },
        {
            id: 'content.turned',
            name: t('Image for a tag mounted turned by 90°', 'Bild für ein um 90° gedreht montiertes Etikett'),
            type: 'boolean',
            role: 'indicator',
        },
        { id: 'content.bytes', name: t('Content size', 'Größe des Inhalts'), type: 'number', role: 'value', unit: 'B' },
        { id: 'content.elements', name: t('Elements', 'Elemente'), type: 'number', role: 'value' },
        {
            id: 'content.renderEstimate',
            name: t('Estimated render time', 'Geschätzte Renderzeit'),
            type: 'number',
            role: 'value',
            unit: 's',
        },
        { id: 'content.sendsToday', name: t('Sends today', 'Sendungen heute'), type: 'number', role: 'value' },
        {
            id: 'content.sendsTodayAuto',
            name: t('Automatic sends today', 'Automatische Sendungen heute'),
            type: 'number',
            role: 'value',
        },
        { id: 'content.lastSent', name: t('Last sent', 'Zuletzt gesendet'), type: 'number', role: 'date' },
        { id: 'content.lastShown', name: t('Last shown', 'Zuletzt angezeigt'), type: 'number', role: 'date' },
        {
            id: 'content.expectedAt',
            name: t('Expected display time', 'Erwartete Anzeige'),
            type: 'number',
            role: 'date',
        },
        { id: 'content.lastError', name: t('Last error', 'Letzter Fehler'), type: 'string', role: 'text' },
        {
            id: 'content.warning',
            name: t('Content warning', 'Hinweis zum Inhalt'),
            type: 'string',
            role: 'text',
            def: '',
        },
        {
            id: 'content.notice',
            name: t('Notice on the tag', 'Hinweis auf dem Etikett'),
            type: 'string',
            role: 'json',
            def: '',
        },
        {
            id: 'content.noticesToday',
            name: t('Notices today', 'Hinweise heute'),
            type: 'number',
            role: 'value',
        },
        {
            id: 'cmd.notice',
            name: t('Show a notice', 'Hinweis zeigen'),
            type: 'string',
            role: 'text',
            write: true,
            def: '',
        },
        {
            id: 'cmd.send',
            name: t('Render and send now', 'Jetzt rendern und senden'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.pageNext',
            name: t('Next page', 'Nächste Seite'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.pagePrev',
            name: t('Previous page', 'Vorige Seite'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.pageHome',
            name: t('Page of the plan', 'Seite des Plans'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.refresh',
            name: t('Force refresh', 'Neu zeichnen'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.clear',
            name: t('Clear pending', 'Warteschlange leeren'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.reboot',
            name: t('Reboot tag', 'Etikett neu starten'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.scan',
            name: t('Scan channels', 'Kanäle suchen'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'cmd.deepSleep',
            name: t('Deep sleep', 'Tiefschlaf'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        { id: 'preview.url', name: t('Own preview image', 'Eigenes Vorschaubild'), type: 'string', role: 'text.url' },
        { id: 'preview.apUrl', name: t('AP preview image', 'Vorschaubild des AP'), type: 'string', role: 'text.url' },
        {
            id: 'preview.apError',
            name: t('Why the AP preview is missing', 'Grund für fehlende AP-Vorschau'),
            type: 'string',
            role: 'text',
        },
        {
            id: 'preview.pixelMatch',
            name: t('Own image equals AP preview', 'Eigenes Bild gleich AP-Vorschau'),
            type: 'boolean',
            role: 'indicator',
        },
    ];
}

/** Number of buttons the tag firmware can report (two on the board, up to eight added). */
export const MAX_BUTTONS = 10;

/** States every tag with a button gets; those of the other buttons and of NFC are created with the first event. */
export const BUTTON_STATES = [
    'events.button1',
    'events.button2',
    'events.lastButton',
    'events.buttonCount',
    'events.acknowledged',
    'events.imageDue',
    'events.lastError',
    'settings.buttons',
    'content.sendsTodayPress',
];

/** States every tag with an LED gets. */
export const LED_STATES = ['cmd.led', 'cmd.ledStop', 'settings.led', 'status.ledActive', 'status.ledMinutesToday'];

/** Definitions of the states only tags with a button have. */
export function buttonStateDefs(): StateDef[] {
    const date = { type: 'number', role: 'date' } as const;
    return [
        ...Array.from({ length: MAX_BUTTONS }, (_unused, index) => ({
            id: `events.button${index + 1}`,
            name: t(`Button ${index + 1} pressed`, `Taste ${index + 1} gedrückt`),
            ...date,
        })),
        { id: 'events.nfc', name: t('Phone held to the tag', 'Handy ans Etikett gehalten'), ...date },
        { id: 'events.lastButton', name: t('Last button', 'Zuletzt gedrückte Taste'), type: 'number', role: 'value' },
        { id: 'events.buttonCount', name: t('Button presses', 'Tastendrücke'), type: 'number', role: 'value' },
        { id: 'events.acknowledged', name: t('Last acknowledged', 'Zuletzt quittiert'), ...date, write: true },
        {
            id: 'events.imageDue',
            name: t('Image after a press still to come', 'Bild nach einem Druck steht noch aus'),
            type: 'boolean',
            role: 'indicator',
            def: false,
        },
        {
            id: 'events.lastError',
            name: t('Last error of a button action', 'Letzter Fehler einer Tastenaktion'),
            type: 'string',
            role: 'text',
            def: '',
        },
        {
            id: 'settings.buttons',
            name: t('Actions of the buttons', 'Aktionen der Tasten'),
            type: 'string',
            role: 'json',
            write: true,
            def: '{}',
        },
        {
            id: 'content.sendsTodayPress',
            name: t(
                'Sends today after a press, above the daily limit',
                'Sendungen heute nach einem Druck, über der Tagesgrenze',
            ),
            type: 'number',
            role: 'value',
        },
    ];
}

/** Definitions of the states only tags with an LED have. */
export function ledStateDefs(): StateDef[] {
    return [
        {
            id: 'cmd.led',
            name: t('Flash the LED', 'LED blinken lassen'),
            type: 'string',
            role: 'json',
            write: true,
            def: '',
        },
        {
            id: 'cmd.ledStop',
            name: t('Stop the LED', 'LED stoppen'),
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        },
        {
            id: 'settings.led',
            name: t('LED rule', 'Regel für die LED'),
            type: 'string',
            role: 'json',
            write: true,
            def: '{}',
        },
        { id: 'status.ledActive', name: t('LED rule active', 'LED-Regel aktiv'), type: 'boolean', role: 'indicator' },
        {
            id: 'status.ledMinutesToday',
            name: t('Flashing time of the LED rule today', 'Blinkdauer der LED-Regel heute'),
            type: 'number',
            role: 'value',
            unit: 'min',
        },
    ];
}

export const CHANNEL_NAMES: Record<string, Translated> = {
    info: t('Information', 'Information'),
    status: t('Status', 'Status'),
    settings: t('Settings', 'Einstellungen'),
    content: t('Content', 'Inhalt'),
    cmd: t('Commands', 'Befehle'),
    preview: t('Preview', 'Vorschau'),
    display: t('Own display', 'Eigenes Display'),
    health: t('Health', 'Zustand'),
    update: t('Firmware hints', 'Firmware-Hinweise'),
    events: t('Events', 'Ereignisse'),
};

/**
 * Makes an ioBroker id part from a free text (lower case, `a-z0-9_`).
 *
 * @param text - e.g. the AP alias
 */
export function toIdPart(text: string): string {
    const cleaned = text
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return cleaned || 'ap';
}

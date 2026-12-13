/**
 * oepl-battery-watch: devices with a low battery and devices that are offline on an OpenEPaperLink tag (library
 * template "Battery watch"). Reads the lists of the adapter device-watcher (devices.lowBatteryList and
 * devices.offlineList). Their keys depend on the language of the instance, so the script takes the first value as the
 * device name and the last value as the battery level. Writes the rows `item1` to `item12`, `count`, `lowCount` and
 * `offlineCount` into its own folder. Needs the javascript adapter 7 or newer.
 *
 * Settings in CONFIG:
 * - instance: instance of the device-watcher adapter
 * - labels: text of an offline device on the tag
 * - folder: folder for the states, below 0_userdata.0; the same as the parameter "folder" of the template
 * - rows: rows written (1 to 12), the template shows as many as fit the tag
 * - textLength: longest row in characters
 */
const CONFIG = {
    instance: 'device-watcher.0',
    labels: { offline: 'offline' },
    folder: '0_userdata.0.oepl.battery_watch',
    rows: 12,
    textLength: 60,
};

const FOLDER_PATTERN = /^0_userdata\.0(\.[A-Za-z0-9_-]+)+$/;
const INSTANCE_PATTERN = /^[a-z0-9-]+\.\d+$/;
const ROWS = 12;
const HOUR = 3600 * 1000;
let lastJsonWarning = 0;
let busy = Promise.resolve();

function cleanText(value, max) {
    if (typeof value !== 'string' && typeof value !== 'number') {
        return '';
    }
    return String(value)
        .normalize('NFC')
        .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
        .replace(/[\p{Cf}\p{Cs}]/gu, '')
        .replace(/[\u{10000}-\u{10FFFF}]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim()
        .slice(0, max)
        .trim();
}

function parseJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        if (Date.now() - lastJsonWarning > HOUR) {
            lastJsonWarning = Date.now();
            log(`oepl-battery-watch: invalid JSON in a device-watcher list, length ${text.length}`, 'warn');
        }
        return null;
    }
}

/** A JSON state as value: the javascript adapter hands states of type array or object over already parsed. */
function jsonOf(value) {
    if (typeof value === 'string') {
        return value === '' ? null : parseJson(value);
    }
    return value !== null && typeof value === 'object' ? value : null;
}

function rowCount() {
    const rows = Math.floor(Number(CONFIG.rows));
    return rows >= 1 && rows <= ROWS ? rows : ROWS;
}

/** Device name (first value, a text) and last value of one entry of a device-watcher list. */
function entryParts(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return null;
    }
    const values = Object.values(entry);
    const name = typeof values[0] === 'string' ? cleanText(values[0], CONFIG.textLength) : '';
    if (name === '') {
        return null;
    }
    return { name, last: values.length > 1 ? cleanText(values[values.length - 1], 20) : '' };
}

async function readList(name) {
    const state = await getStateAsync(`${CONFIG.instance}.devices.${name}`);
    const list = (state ? jsonOf(state.val) : null) ?? [];
    return (Array.isArray(list) ? list : []).map(entryParts).filter(Boolean);
}

async function writeChanged(id, value) {
    const state = await getStateAsync(id);
    if (!state || state.val !== value) {
        await setStateAsync(id, value, true);
    }
}

async function createStates() {
    const common = (name, type, role) => ({ name, type, role, read: true, write: false });
    for (let n = 1; n <= ROWS; n++) {
        await createStateAsync(`${CONFIG.folder}.item${n}`, '', common(`Row ${n}`, 'string', 'text'));
    }
    await createStateAsync(`${CONFIG.folder}.count`, 0, common('Number of devices', 'number', 'value'));
    await createStateAsync(`${CONFIG.folder}.lowCount`, 0, common('Devices with a low battery', 'number', 'value'));
    await createStateAsync(`${CONFIG.folder}.offlineCount`, 0, common('Devices offline', 'number', 'value'));
}

async function update() {
    const low = await readList('lowBatteryList');
    const offline = await readList('offlineList');
    const rows = [
        ...low.map(item => (item.last ? `${item.name} ${item.last}` : item.name)),
        ...offline.map(item => `${item.name}: ${CONFIG.labels.offline}`),
    ].map(text => cleanText(text, CONFIG.textLength));
    const shown = rowCount();
    for (let n = 1; n <= ROWS; n++) {
        await writeChanged(`${CONFIG.folder}.item${n}`, n <= shown ? (rows[n - 1] ?? '') : '');
    }
    await writeChanged(`${CONFIG.folder}.count`, rows.length);
    await writeChanged(`${CONFIG.folder}.lowCount`, low.length);
    await writeChanged(`${CONFIG.folder}.offlineCount`, offline.length);
}

function queue(task) {
    busy = busy.then(task, task);
    return busy;
}

async function start() {
    if (!FOLDER_PATTERN.test(CONFIG.folder)) {
        log('oepl-battery-watch: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    if (!INSTANCE_PATTERN.test(CONFIG.instance)) {
        log('oepl-battery-watch: CONFIG.instance must look like device-watcher.0, script stopped', 'warn');
        return;
    }
    await createStates();
    on(
        { id: [`${CONFIG.instance}.devices.lowBatteryList`, `${CONFIG.instance}.devices.offlineList`], change: 'ne' },
        () => queue(update),
    );
    await queue(update);
    log(`oepl-battery-watch: started, states in ${CONFIG.folder}`, 'info');
}

start();

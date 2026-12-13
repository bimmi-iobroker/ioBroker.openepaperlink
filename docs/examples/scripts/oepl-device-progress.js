/**
 * oepl-device-progress: progress and time left of a device watched by the adapter device-reminder (washing machine,
 * dryer, dishwasher) on an OpenEPaperLink tag (library template "Device status"). device-reminder gives neither, so
 * the script compares the current run with the last one: progress in steps of 25 %, time left rounded up to 10
 * minutes, so that the tag is not sent on every reading. After a run the tag shows "Done" until the next start or
 * until `doneHours` have passed. Writes `status`, `progress` and `remaining` into its own folder; bind the parameters
 * status, progress and remaining of the template to them. `doneAt` keeps the end of the last run for the script. Needs the javascript adapter 7 or newer.
 *
 * Settings in CONFIG:
 * - device: the device below device-reminder.<n>, as instance and name of the device
 * - labels: texts on the tag
 * - doneHours: how long "Done" stays after a run
 * - folder: folder for the states, below 0_userdata.0
 */
const CONFIG = {
    device: 'device-reminder.0.Washing machine',
    labels: { running: 'Running', done: 'Done', off: 'Off' },
    doneHours: 12,
    folder: '0_userdata.0.oepl.device_progress',
};

const FOLDER_PATTERN = /^0_userdata\.0(\.[A-Za-z0-9_-]+)+$/;
const DEVICE_PATTERN = /^[a-z0-9-]+\.\d+\.[^.*?\s][^.*?]*$/;
const STEP = 25;
const ROUND_MINUTES = 10;
const MINUTE = 60 * 1000;
let runningText = 'in action';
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

/** Milliseconds of a run time text 'hh:mm:ss' (also more than 24 hours); 0 if invalid. */
function durationOf(text) {
    const match = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(String(text ?? '').trim());
    return match ? ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 : 0;
}

async function readValue(id) {
    if (!(await existsStateAsync(id))) {
        return null;
    }
    const state = await getStateAsync(id);
    return state ? state.val : null;
}

async function writeChanged(id, value) {
    const state = await getStateAsync(id);
    if (!state || state.val !== value) {
        await setStateAsync(id, value, true);
    }
}

async function createStates() {
    const common = (name, type, role, unit) => ({ name, type, role, read: true, write: false, ...(unit ? { unit } : {}) });
    await createStateAsync(`${CONFIG.folder}.status`, '', common('Status', 'string', 'text'));
    await createStateAsync(`${CONFIG.folder}.progress`, 0, common('Progress', 'number', 'value', '%'));
    await createStateAsync(`${CONFIG.folder}.remaining`, null, common('Time left', 'number', 'value', 'min'));
    await createStateAsync(`${CONFIG.folder}.doneAt`, 0, common('End of the last run', 'number', 'date'));
}

async function update() {
    const status = await readValue(`${CONFIG.device}.Status`);
    const now = Date.now();
    if (status === runningText) {
        const last = durationOf(await readValue(`${CONFIG.device}.lastRuntime`));
        const current = Number(await readValue(`${CONFIG.device}.runtime in ms`)) || 0;
        await writeChanged(`${CONFIG.folder}.status`, cleanText(CONFIG.labels.running, 30));
        await writeChanged(`${CONFIG.folder}.doneAt`, 0);
        if (last <= 0) {
            await writeChanged(`${CONFIG.folder}.progress`, 0);
            await writeChanged(`${CONFIG.folder}.remaining`, null);
            return;
        }
        const share = Math.min(1, current / last);
        await writeChanged(`${CONFIG.folder}.progress`, Math.floor((share * 100) / STEP) * STEP);
        const left = Math.max(0, last - current) / MINUTE;
        await writeChanged(`${CONFIG.folder}.remaining`, Math.ceil(left / ROUND_MINUTES) * ROUND_MINUTES);
        return;
    }
    const state = await getStateAsync(`${CONFIG.folder}.status`);
    const wasRunning = state && state.val === cleanText(CONFIG.labels.running, 30);
    let doneAt = Number(await readValue(`${CONFIG.folder}.doneAt`)) || 0;
    if (wasRunning) {
        doneAt = now;
        await writeChanged(`${CONFIG.folder}.doneAt`, doneAt);
    }
    if (doneAt > 0 && now - doneAt < Number(CONFIG.doneHours) * 3600 * 1000) {
        await writeChanged(`${CONFIG.folder}.status`, cleanText(CONFIG.labels.done, 30));
        await writeChanged(`${CONFIG.folder}.progress`, 100);
        await writeChanged(`${CONFIG.folder}.remaining`, 0);
        return;
    }
    await writeChanged(`${CONFIG.folder}.doneAt`, 0);
    await writeChanged(`${CONFIG.folder}.status`, cleanText(CONFIG.labels.off, 30));
    await writeChanged(`${CONFIG.folder}.progress`, 0);
    await writeChanged(`${CONFIG.folder}.remaining`, null);
}

function queue(task) {
    busy = busy.then(task, task);
    return busy;
}

async function start() {
    if (!FOLDER_PATTERN.test(CONFIG.folder)) {
        log('oepl-device-progress: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    if (!DEVICE_PATTERN.test(CONFIG.device)) {
        log('oepl-device-progress: CONFIG.device must look like device-reminder.0.<device>, script stopped', 'warn');
        return;
    }
    const instance = CONFIG.device.split('.').slice(0, 2).join('.');
    const adapter = await getObjectAsync(`system.adapter.${instance}`);
    const native = adapter && adapter.native ? adapter.native : {};
    const ids = native.status && Array.isArray(native.status.ids) ? native.status.ids : [];
    const configured = ids[0] ? ids[0].stateAction : null;
    if (typeof configured === 'string' && configured !== '') {
        runningText = configured;
    }
    if (!(await existsStateAsync(`${CONFIG.device}.Status`))) {
        log('oepl-device-progress: CONFIG.device has no state Status, check the name of the device', 'warn');
    }
    await createStates();
    on({ id: [`${CONFIG.device}.Status`, `${CONFIG.device}.runtime in ms`], change: 'ne' }, () => queue(update));
    schedule('*/5 * * * *', () => queue(update));
    await queue(update);
    log(`oepl-device-progress: started, states in ${CONFIG.folder}`, 'info');
}

start();

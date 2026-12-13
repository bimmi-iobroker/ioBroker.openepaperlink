/**
 * oepl-waste-agenda: waste collection tomorrow, public and school holidays and today's and tomorrow's appointments on
 * an OpenEPaperLink tag (library template "Waste and appointments"). Reads the calendars of the ical adapter
 * (state data.table) and, if installed, the adapters feiertage and schoolfree. An appointment from one of the waste
 * calendars or whose title contains one of the waste words counts as waste collection. An appointment over several days
 * shows on each of its days. Writes `wasteTomorrow`, `dayInfo`, the rows `item1` to `item12`
 * and the number of appointments `count` into its own folder. Needs the javascript adapter 7 or newer.
 *
 * Settings in CONFIG:
 * - table: state data.table of the ical instance
 * - calendars: names of the calendars to show (as in the ical settings); empty: all
 * - excludeCalendars: calendars never shown, e.g. the meal plan
 * - wasteCalendars: calendars whose appointments all count as waste collection, e.g. the waste calendar of your town
 * - wasteWords: words of waste appointments; case is ignored and a part of a word counts too ('tonne' also finds
 *   'Biotonne'), so choose words that are in no other title
 * - holidays: instance of the feiertage adapter, '' without
 * - schoolHolidays: instance of the schoolfree adapter, '' without
 * - labels: texts on the tag
 * - folder: folder for the states, below 0_userdata.0; the same as the parameter "folder" of the template
 * - rows: rows written (1 to 12), the template shows as many as fit the tag
 * - textLength: longest row in characters
 */
const CONFIG = {
    table: 'ical.0.data.table',
    calendars: [],
    excludeCalendars: ['Meal plan'],
    wasteCalendars: [],
    wasteWords: ['waste', 'garbage', 'recycling', 'trash'],
    holidays: 'feiertage.0',
    schoolHolidays: 'schoolfree.0',
    labels: { tomorrow: 'Tomorrow', schoolHolidays: 'School holidays' },
    folder: '0_userdata.0.oepl.waste_agenda',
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
            log(`oepl-waste-agenda: invalid JSON, length ${text.length}`, 'warn');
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

function dayKey(date) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function clock(date) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function rowCount() {
    const rows = Math.floor(Number(CONFIG.rows));
    return rows >= 1 && rows <= ROWS ? rows : ROWS;
}

function isWaste(title, calendar) {
    if (CONFIG.wasteCalendars.includes(calendar)) {
        return true;
    }
    const text = title.toLowerCase();
    return CONFIG.wasteWords.some(word => String(word) !== '' && text.includes(String(word).toLowerCase()));
}

function shownCalendar(name) {
    if (CONFIG.excludeCalendars.includes(name)) {
        return false;
    }
    return CONFIG.calendars.length === 0 || CONFIG.calendars.includes(name);
}

async function writeChanged(id, value) {
    const state = await getStateAsync(id);
    if (!state || state.val !== value) {
        await setStateAsync(id, value, true);
    }
}

async function readValue(id) {
    if (!(await existsStateAsync(id))) {
        return null;
    }
    const state = await getStateAsync(id);
    return state ? state.val : null;
}

async function createStates() {
    const common = (name, type, role) => ({ name, type, role, read: true, write: false });
    await createStateAsync(`${CONFIG.folder}.wasteTomorrow`, '', common('Waste collection tomorrow', 'string', 'text'));
    await createStateAsync(`${CONFIG.folder}.dayInfo`, '', common('Public or school holiday', 'string', 'text'));
    for (let n = 1; n <= ROWS; n++) {
        await createStateAsync(`${CONFIG.folder}.item${n}`, '', common(`Row ${n}`, 'string', 'text'));
    }
    await createStateAsync(`${CONFIG.folder}.count`, 0, common('Number of appointments', 'number', 'value'));
}

async function dayInfo() {
    const parts = [];
    if (CONFIG.holidays !== '' && (await readValue(`${CONFIG.holidays}.today.boolean`)) === true) {
        const name = cleanText(await readValue(`${CONFIG.holidays}.today.name`), CONFIG.textLength);
        if (name) {
            parts.push(name);
        }
    }
    if (CONFIG.schoolHolidays !== '' && (await readValue(`${CONFIG.schoolHolidays}.info.today`)) === true) {
        const name = cleanText(await readValue(`${CONFIG.schoolHolidays}.info.current.name`), CONFIG.textLength);
        parts.push(name && name !== 'none' ? `${CONFIG.labels.schoolHolidays}: ${name}` : CONFIG.labels.schoolHolidays);
    }
    return cleanText(parts.join(', '), CONFIG.textLength);
}

async function update() {
    const state = await getStateAsync(CONFIG.table);
    const table = (state ? jsonOf(state.val) : null) ?? [];
    const now = new Date();
    const today = dayKey(now);
    const tomorrowDate = new Date(now);
    tomorrowDate.setHours(12, 0, 0, 0);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = dayKey(tomorrowDate);
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const waste = [];
    const appointments = [];
    for (const entry of Array.isArray(table) ? table : []) {
        if (!entry || typeof entry._date !== 'string' || !shownCalendar(entry._calName)) {
            continue;
        }
        const start = new Date(entry._date);
        const end = typeof entry._end === 'string' ? new Date(entry._end) : start;
        const title = cleanText(entry.event, CONFIG.textLength);
        if (isNaN(start.getTime()) || title === '') {
            continue;
        }
        const day = dayKey(start);
        if (isWaste(title, entry._calName)) {
            if (day === tomorrow && !waste.includes(title)) {
                waste.push(title);
            }
            continue;
        }
        const allDay = entry._allDay === true;
        if (start < startOfToday && end > now) {
            appointments.push({ start, text: title });
        } else if (day === today && (allDay || isNaN(end.getTime()) || end > now)) {
            appointments.push({ start, text: allDay ? title : `${clock(start)} ${title}` });
        } else if (day === tomorrow) {
            const label = CONFIG.labels.tomorrow;
            appointments.push({ start, text: allDay ? `${label}: ${title}` : `${label} ${clock(start)} ${title}` });
        }
    }
    appointments.sort((a, b) => a.start - b.start);
    const rows = appointments.map(item => cleanText(item.text, CONFIG.textLength));
    const shown = rowCount();
    await writeChanged(`${CONFIG.folder}.wasteTomorrow`, cleanText(waste.join(', '), CONFIG.textLength));
    await writeChanged(`${CONFIG.folder}.dayInfo`, await dayInfo());
    for (let n = 1; n <= ROWS; n++) {
        await writeChanged(`${CONFIG.folder}.item${n}`, n <= shown ? (rows[n - 1] ?? '') : '');
    }
    await writeChanged(`${CONFIG.folder}.count`, rows.length);
}

function queue(task) {
    busy = busy.then(task, task);
    return busy;
}

async function start() {
    if (!FOLDER_PATTERN.test(CONFIG.folder)) {
        log('oepl-waste-agenda: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    for (const instance of [CONFIG.holidays, CONFIG.schoolHolidays]) {
        if (instance !== '' && !INSTANCE_PATTERN.test(instance)) {
            log('oepl-waste-agenda: CONFIG.holidays and CONFIG.schoolHolidays must look like name.0 or be empty', 'warn');
            return;
        }
    }
    await createStates();
    const sources = [CONFIG.table];
    if (CONFIG.holidays !== '') {
        sources.push(`${CONFIG.holidays}.today.boolean`, `${CONFIG.holidays}.today.name`);
    }
    if (CONFIG.schoolHolidays !== '') {
        sources.push(`${CONFIG.schoolHolidays}.info.today`, `${CONFIG.schoolHolidays}.info.current.name`);
    }
    on({ id: sources, change: 'ne' }, () => queue(update));
    schedule('*/15 * * * *', () => queue(update));
    await queue(update);
    log(`oepl-waste-agenda: started, states in ${CONFIG.folder}`, 'info');
}

start();

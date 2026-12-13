/**
 * oepl-countdown: days until the next event on an OpenEPaperLink tag (library template "Countdown"). Takes the events
 * of CONFIG.events and, if installed, the start of the next school holidays from the adapter schoolfree. Writes the
 * days `days` (-1 without an event), the text `label` ("days until", "day until", "today"), the name `title` and the
 * day `date` (time stamp of midnight) into its own folder. Runs at start and every day at 00:01. Needs the javascript
 * adapter 7 or newer.
 *
 * Settings in CONFIG:
 * - events: list of { title, date }; date as 'YYYY-MM-DD' (once) or 'MM-DD' (every year, e.g. birthdays)
 * - schoolHolidays: instance of the schoolfree adapter, '' without
 * - labels: texts on the tag; schoolHolidays is put before the name of the holidays
 * - folder: folder for the states, below 0_userdata.0; the same as the parameter "folder" of the template
 * - textLength: longest name in characters
 */
const CONFIG = {
    events: [
        { title: 'Summer party', date: '2027-07-18' },
        { title: 'Birthday Alex', date: '03-21' },
    ],
    schoolHolidays: 'schoolfree.0',
    labels: { days: 'days until', day: 'day until', today: 'today', schoolHolidays: 'Holidays' },
    folder: '0_userdata.0.oepl.countdown',
    textLength: 40,
};

const FOLDER_PATTERN = /^0_userdata\.0(\.[A-Za-z0-9_-]+)+$/;
const INSTANCE_PATTERN = /^[a-z0-9-]+\.\d+$/;
const DAY = 24 * 3600 * 1000;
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

function validDay(year, month, day) {
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

/** Next day of a date text on or after `today`: 'YYYY-MM-DD', 'DD.MM.YYYY' or every year 'MM-DD'; null if invalid. */
function nextDay(text, today) {
    const value = String(text ?? '').trim();
    let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) {
        return validDay(Number(match[1]), Number(match[2]), Number(match[3]));
    }
    match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
    if (match) {
        return validDay(Number(match[3]), Number(match[2]), Number(match[1]));
    }
    match = /^(\d{2})-(\d{2})$/.exec(value);
    if (match) {
        const month = Number(match[1]);
        const day = Number(match[2]);
        let year = today.getFullYear();
        let date = validDay(year, month, day);
        if (!date && month === 2 && day === 29) {
            date = validDay(year, 3, 1);
        }
        while (date && date < today) {
            year += 1;
            date = validDay(year, month, day) ?? (month === 2 && day === 29 ? validDay(year, 3, 1) : null);
        }
        return date;
    }
    return null;
}

function daysBetween(from, to) {
    return Math.round((to.getTime() - from.getTime()) / DAY);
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
    await createStateAsync(`${CONFIG.folder}.days`, -1, common('Days until the event', 'number', 'value'));
    await createStateAsync(`${CONFIG.folder}.label`, '', common('Text under the days', 'string', 'text'));
    await createStateAsync(`${CONFIG.folder}.title`, '', common('Event', 'string', 'text'));
    await createStateAsync(`${CONFIG.folder}.date`, 0, common('Day of the event', 'number', 'date'));
}

async function candidates(today) {
    const found = [];
    for (const event of Array.isArray(CONFIG.events) ? CONFIG.events : []) {
        const title = cleanText(event && event.title, CONFIG.textLength);
        const date = event ? nextDay(event.date, today) : null;
        if (title !== '' && date && date >= today) {
            found.push({ title, date });
        }
    }
    if (CONFIG.schoolHolidays !== '') {
        const date = nextDay(await readValue(`${CONFIG.schoolHolidays}.info.next.start`), today);
        const name = cleanText(await readValue(`${CONFIG.schoolHolidays}.info.next.name`), CONFIG.textLength);
        if (date && date >= today) {
            const title = name && name !== 'none' ? `${CONFIG.labels.schoolHolidays}: ${name}` : CONFIG.labels.schoolHolidays;
            found.push({ title: cleanText(title, CONFIG.textLength), date });
        }
    }
    return found;
}

async function update() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let next = null;
    for (const item of await candidates(today)) {
        if (!next || item.date < next.date) {
            next = item;
        }
    }
    if (!next) {
        await writeChanged(`${CONFIG.folder}.days`, -1);
        await writeChanged(`${CONFIG.folder}.label`, '');
        await writeChanged(`${CONFIG.folder}.title`, '');
        await writeChanged(`${CONFIG.folder}.date`, 0);
        return;
    }
    const days = daysBetween(today, next.date);
    const label = days === 0 ? CONFIG.labels.today : days === 1 ? CONFIG.labels.day : CONFIG.labels.days;
    await writeChanged(`${CONFIG.folder}.days`, days);
    await writeChanged(`${CONFIG.folder}.label`, cleanText(label, CONFIG.textLength));
    await writeChanged(`${CONFIG.folder}.title`, next.title);
    await writeChanged(`${CONFIG.folder}.date`, next.date.getTime());
}

function queue(task) {
    busy = busy.then(task, task);
    return busy;
}

async function start() {
    if (!FOLDER_PATTERN.test(CONFIG.folder)) {
        log('oepl-countdown: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    if (CONFIG.schoolHolidays !== '' && !INSTANCE_PATTERN.test(CONFIG.schoolHolidays)) {
        log('oepl-countdown: CONFIG.schoolHolidays must look like schoolfree.0 or be empty, script stopped', 'warn');
        return;
    }
    const today = new Date();
    const invalid = (Array.isArray(CONFIG.events) ? CONFIG.events : [])
        .map((event, index) => (event && nextDay(event.date, today) ? -1 : index + 1))
        .filter(index => index > 0);
    if (invalid.length > 0) {
        log(`oepl-countdown: events ${invalid.join(', ')} have no valid date (YYYY-MM-DD or MM-DD)`, 'warn');
    }
    await createStates();
    if (CONFIG.schoolHolidays !== '') {
        on(
            { id: [`${CONFIG.schoolHolidays}.info.next.start`, `${CONFIG.schoolHolidays}.info.next.name`], change: 'ne' },
            () => queue(update),
        );
    }
    schedule('1 0 * * *', () => queue(update));
    await queue(update);
    log(`oepl-countdown: started, states in ${CONFIG.folder}`, 'info');
}

start();

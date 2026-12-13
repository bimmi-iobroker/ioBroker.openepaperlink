/**
 * oepl-meal-plan: today's and tomorrow's meal on an OpenEPaperLink tag (library template "Meal plan").
 * The meals come from a calendar of the ical adapter (one appointment per day, title = meal). Telegram messages add or
 * replace a meal and win over the calendar: "Meal today: Pizza", "Meal tomorrow: Soup", "Meal Fri: Fish" (a weekday
 * means the next such day from today on); "Meal Fri: -" takes the addition back. The script never writes into the
 * calendar. Writes `today`, `tomorrow`, `todayIcon`, `tomorrowIcon`, `todaySource`, `tomorrowSource` (calendar,
 * telegram or none) and `overrides` (the additions) into its own folder. Needs the javascript adapter 7 or newer.
 *
 * Who may write by Telegram: as in oepl-pinboard (only private messages to the bot, allowedUserIds, see there). Every Telegram message also goes to
 * text2command if the telegram adapter is set up so: choose a keyword that none of your text2command rules reacts to.
 *
 * Settings in CONFIG:
 * - table: state data.table of the ical instance
 * - calendarName: name of the meal calendar in the ical settings
 * - telegram: telegram instance, '' without Telegram
 * - keyword: start of a meal message (case is ignored)
 * - today, tomorrow, weekdays: day words of a message, weekdays from Sunday on
 * - allowedUserIds: Telegram user ids allowed to write, e.g. ['123456789']
 * - icons: symbol per meal, chosen when the meal contains one of the words (symbol names: food, pizza, fish, noodles,
 *   food-drumstick, bowl-mix; otherwise silverware-fork-knife)
 * - folder: folder for the states, below 0_userdata.0; the same as the parameter "folder" of the template
 * - textLength: longest meal in characters
 */
const CONFIG = {
    table: 'ical.0.data.table',
    calendarName: 'Meal plan',
    telegram: 'telegram.0',
    keyword: 'Meal',
    today: 'today',
    tomorrow: 'tomorrow',
    weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    allowedUserIds: [],
    icons: {
        pizza: ['pizza'],
        fish: ['fish', 'salmon', 'tuna', 'trout'],
        noodles: ['spaghetti', 'pasta', 'noodles', 'lasagne'],
        'food-drumstick': ['chicken', 'schnitzel', 'roast'],
        'bowl-mix': ['soup', 'salad', 'stew', 'curry'],
        food: ['burger', 'fries'],
    },
    folder: '0_userdata.0.oepl.meal_plan',
    textLength: 60,
};

const FOLDER_PATTERN = /^0_userdata\.0(\.[A-Za-z0-9_-]+)+$/;
const INSTANCE_PATTERN = /^telegram\.\d+$/;
const ICONS = ['silverware-fork-knife', 'food', 'pizza', 'fish', 'noodles', 'food-drumstick', 'bowl-mix'];
const MAX_OVERRIDES = 14;
const SENDER_WINDOW_MS = 2000;
const HOUR = 3600 * 1000;
let lastJsonWarning = 0;
let acceptsAnybody = false;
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
            log(`oepl-meal-plan: invalid JSON, length ${text.length}`, 'warn');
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

function addDays(days) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return date;
}

function iconOf(meal) {
    const text = meal.toLowerCase();
    for (const [icon, words] of Object.entries(CONFIG.icons)) {
        const hit = word => String(word) !== '' && text.includes(String(word).toLowerCase());
        if (ICONS.includes(icon) && Array.isArray(words) && words.some(hit)) {
            return icon;
        }
    }
    return ICONS[0];
}

async function writeChanged(id, value) {
    const state = await getStateAsync(id);
    if (!state || state.val !== value) {
        await setStateAsync(id, value, true);
    }
}

async function createStates() {
    const common = (name, type, role) => ({ name, type, role, read: true, write: false });
    for (const day of ['today', 'tomorrow']) {
        await createStateAsync(`${CONFIG.folder}.${day}`, '', common(`Meal ${day}`, 'string', 'text'));
        await createStateAsync(`${CONFIG.folder}.${day}Icon`, ICONS[0], common(`Symbol ${day}`, 'string', 'text'));
        await createStateAsync(`${CONFIG.folder}.${day}Source`, 'none', common(`Source ${day}`, 'string', 'text'));
    }
    await createStateAsync(`${CONFIG.folder}.overrides`, '{}', common('Meals from Telegram', 'string', 'json'));
}

async function readOverrides() {
    const state = await getStateAsync(`${CONFIG.folder}.overrides`);
    const value = state && typeof state.val === 'string' ? parseJson(state.val) : null;
    const result = {};
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, meal] of Object.entries(value)) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(key) && typeof meal === 'string') {
                result[key] = cleanText(meal, CONFIG.textLength);
            }
        }
    }
    return result;
}

async function writeOverrides(overrides) {
    const today = dayKey(addDays(0));
    const kept = Object.keys(overrides)
        .filter(key => key >= today)
        .sort()
        .slice(0, MAX_OVERRIDES);
    const result = {};
    for (const key of kept) {
        result[key] = overrides[key];
    }
    await writeChanged(`${CONFIG.folder}.overrides`, JSON.stringify(result));
}

async function calendarMeals() {
    const state = await getStateAsync(CONFIG.table);
    const table = (state ? jsonOf(state.val) : null) ?? [];
    const meals = {};
    for (const entry of Array.isArray(table) ? table : []) {
        if (!entry || entry._calName !== CONFIG.calendarName || typeof entry._date !== 'string') {
            continue;
        }
        const start = new Date(entry._date);
        if (isNaN(start.getTime())) {
            continue;
        }
        const meal = cleanText(entry.event, CONFIG.textLength);
        if (meal) {
            const key = dayKey(start);
            meals[key] = meals[key] ? cleanText(`${meals[key]}, ${meal}`, CONFIG.textLength) : meal;
        }
    }
    return meals;
}

async function update() {
    const overrides = await readOverrides();
    await writeOverrides(overrides);
    const calendar = await calendarMeals();
    for (const [day, offset] of [
        ['today', 0],
        ['tomorrow', 1],
    ]) {
        const key = dayKey(addDays(offset));
        const meal = overrides[key] || calendar[key] || '';
        const source = overrides[key] ? 'telegram' : calendar[key] ? 'calendar' : 'none';
        await writeChanged(`${CONFIG.folder}.${day}`, meal);
        await writeChanged(`${CONFIG.folder}.${day}Icon`, meal ? iconOf(meal) : ICONS[0]);
        await writeChanged(`${CONFIG.folder}.${day}Source`, source);
    }
}

function dayOffset(word) {
    const text = word.trim().toLowerCase();
    if (text === String(CONFIG.today).toLowerCase()) {
        return 0;
    }
    if (text === String(CONFIG.tomorrow).toLowerCase()) {
        return 1;
    }
    const weekday = CONFIG.weekdays.findIndex(name => String(name).toLowerCase() === text);
    if (weekday < 0) {
        return -1;
    }
    return (weekday - new Date().getDay() + 7) % 7;
}

async function senderOf(request) {
    const user = await getStateAsync(`${CONFIG.telegram}.communicate.requestUserId`);
    const chat = await getStateAsync(`${CONFIG.telegram}.communicate.requestChatId`);
    if (!user || !chat || user.val === null || user.val === undefined || chat.val === null || chat.val === undefined) {
        return null;
    }
    const fresh = state => request.ts - state.ts >= 0 && request.ts - state.ts <= SENDER_WINDOW_MS;
    return fresh(user) && fresh(chat) && String(chat.val) === String(user.val) ? String(user.val) : null;
}

function allowed(userId) {
    const list = Array.isArray(CONFIG.allowedUserIds) ? CONFIG.allowedUserIds.map(String) : [];
    if (list.length > 0) {
        return list.includes(userId);
    }
    return !acceptsAnybody;
}

async function onRequest(request) {
    if (typeof request.val !== 'string') {
        return;
    }
    const close = request.val.indexOf(']');
    if (!request.val.startsWith('[') || close < 0) {
        return;
    }
    const message = request.val.slice(close + 1).trim();
    const keyword = String(CONFIG.keyword);
    if (keyword === '' || message.slice(0, keyword.length).toLowerCase() !== keyword.toLowerCase()) {
        return;
    }
    const rest = message.slice(keyword.length);
    const colon = rest.indexOf(':');
    if (!/^\s/.test(rest) || colon < 0) {
        return;
    }
    const offset = dayOffset(rest.slice(0, colon));
    if (offset < 0) {
        log('oepl-meal-plan: message ignored, unknown day', 'info');
        return;
    }
    const userId = await senderOf(request);
    if (userId === null) {
        log('oepl-meal-plan: message ignored, sender unknown', 'info');
        return;
    }
    if (!allowed(userId)) {
        log('oepl-meal-plan: message ignored, sender not allowed', 'info');
        return;
    }
    const meal = cleanText(rest.slice(colon + 1), CONFIG.textLength);
    if (meal === '') {
        return;
    }
    const overrides = await readOverrides();
    const key = dayKey(addDays(offset));
    if (meal === '-') {
        delete overrides[key];
    } else {
        overrides[key] = meal;
    }
    await writeOverrides(overrides);
    await update();
    log(`oepl-meal-plan: meal of ${key} ${meal === '-' ? 'taken back' : 'set'}`, 'info');
}

function queue(task) {
    busy = busy.then(task, task);
    return busy;
}

async function readAdapterAccess() {
    const instance = await getObjectAsync(`system.adapter.${CONFIG.telegram}`);
    const native = (instance && instance.native) || {};
    acceptsAnybody = native.doNotAcceptNewUsers !== true;
}

async function start() {
    if (!FOLDER_PATTERN.test(CONFIG.folder)) {
        log('oepl-meal-plan: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    for (const icon of Object.keys(CONFIG.icons)) {
        if (!ICONS.includes(icon)) {
            log(`oepl-meal-plan: symbol ${icon} in CONFIG.icons is not in the template, ignored`, 'warn');
        }
    }
    if (CONFIG.telegram !== '' && !INSTANCE_PATTERN.test(CONFIG.telegram)) {
        log('oepl-meal-plan: CONFIG.telegram must look like telegram.0 or be empty, script stopped', 'warn');
        return;
    }
    if (!Array.isArray(CONFIG.allowedUserIds)) {
        log("oepl-meal-plan: CONFIG.allowedUserIds must be a list like ['123456789'], script stopped", 'warn');
        return;
    }
    await createStates();
    on({ id: CONFIG.table, change: 'ne' }, () => queue(update));
    schedule('1 0 * * *', () => queue(update));
    if (CONFIG.telegram !== '') {
        await readAdapterAccess();
        if (acceptsAnybody && CONFIG.allowedUserIds.length === 0) {
            log(
                `oepl-meal-plan: ${CONFIG.telegram} accepts new users and allowedUserIds is empty, no message is taken`,
                'warn',
            );
        }
        on({ id: `${CONFIG.telegram}.communicate.request`, change: 'any', ack: true }, event =>
            queue(() => onRequest(event.state)),
        );
    }
    await queue(update);
    log(`oepl-meal-plan: started, calendar "${CONFIG.calendarName}", states in ${CONFIG.folder}`, 'info');
}

start();

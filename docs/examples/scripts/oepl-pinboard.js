/**
 * oepl-pinboard: a pinboard on an OpenEPaperLink tag (library template "Pinboard"), written by Telegram.
 * A message that starts with the keyword (default "Board:") shows its text on the tag together with the sender name
 * and the time; "Board: -" clears the board. Other messages are ignored. Writes `text`, `sender` and `time` into its
 * own folder. Needs the javascript adapter 7 or newer and the telegram adapter.
 *
 * Who may write: the telegram adapter only passes messages of users it knows (password or "Do not accept new users").
 * allowedUserIds narrows this to Telegram user ids (state communicate.requestUserId shows the id of the last
 * message). With an empty list every user the adapter passes may write; if the adapter accepts anybody (no password
 * and new users accepted) the script then takes no message at all.
 *
 * Every Telegram message also goes to text2command if the telegram adapter is set up so: choose a keyword that none of
 * your text2command rules reacts to.
 *
 * Settings in CONFIG:
 * - telegram: telegram instance
 * - keyword: start of a pinboard message (case is ignored)
 * - allowedUserIds: Telegram user ids allowed to write, e.g. ['123456789']; empty: see above
 * - folder: folder for the states, below 0_userdata.0; the same as the parameter "folder" of the template
 * - textLength: longest message in characters
 */
const CONFIG = {
    telegram: 'telegram.0',
    keyword: 'Board:',
    allowedUserIds: [],
    folder: '0_userdata.0.oepl.pinboard',
    textLength: 200,
};

const FOLDER_PATTERN = /^0_userdata\.0(\.[A-Za-z0-9_-]+)+$/;
const INSTANCE_PATTERN = /^telegram\.\d+$/;
const NAME_LENGTH = 30;
const SENDER_WINDOW_MS = 2000;
let acceptsAnybody = false;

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

async function writeChanged(id, value) {
    const state = await getStateAsync(id);
    if (!state || state.val !== value) {
        await setStateAsync(id, value, true);
    }
}

async function createStates() {
    const common = (name, type, role) => ({ name, type, role, read: true, write: false });
    await createStateAsync(`${CONFIG.folder}.text`, '', common('Message', 'string', 'text'));
    await createStateAsync(`${CONFIG.folder}.sender`, '', common('Sender', 'string', 'text'));
    await createStateAsync(`${CONFIG.folder}.time`, null, common('Time of the message', 'number', 'date'));
}

async function readAdapterAccess() {
    const instance = await getObjectAsync(`system.adapter.${CONFIG.telegram}`);
    const native = (instance && instance.native) || {};
    const hasPassword = typeof native.password === 'string' && native.password !== '';
    acceptsAnybody = !hasPassword && native.doNotAcceptNewUsers !== true;
}

async function senderOf(request) {
    const user = await getStateAsync(`${CONFIG.telegram}.communicate.requestUserId`);
    if (!user || user.val === null || user.val === undefined) {
        return null;
    }
    const age = request.ts - user.ts;
    return age >= 0 && age <= SENDER_WINDOW_MS ? String(user.val) : null;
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
    const userId = await senderOf(request);
    if (userId === null) {
        log('oepl-pinboard: message ignored, sender unknown', 'info');
        return;
    }
    if (!allowed(userId)) {
        log('oepl-pinboard: message ignored, sender not allowed', 'info');
        return;
    }
    const body = message.slice(keyword.length).trim();
    if (body === '-') {
        await writeChanged(`${CONFIG.folder}.text`, '');
        await writeChanged(`${CONFIG.folder}.sender`, '');
        await writeChanged(`${CONFIG.folder}.time`, null);
        log('oepl-pinboard: board cleared', 'info');
        return;
    }
    const text = cleanText(body, CONFIG.textLength);
    if (text === '') {
        return;
    }
    await writeChanged(`${CONFIG.folder}.text`, text);
    await writeChanged(`${CONFIG.folder}.sender`, cleanText(request.val.slice(1, close), NAME_LENGTH));
    await writeChanged(`${CONFIG.folder}.time`, request.ts);
    log(`oepl-pinboard: new message, ${text.length} characters`, 'info');
}

async function start() {
    if (!FOLDER_PATTERN.test(CONFIG.folder)) {
        log('oepl-pinboard: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    if (!INSTANCE_PATTERN.test(CONFIG.telegram)) {
        log('oepl-pinboard: CONFIG.telegram must look like telegram.0, script stopped', 'warn');
        return;
    }
    await createStates();
    await readAdapterAccess();
    if (acceptsAnybody && CONFIG.allowedUserIds.length === 0) {
        log(
            `oepl-pinboard: ${CONFIG.telegram} accepts any user and allowedUserIds is empty, no message is taken`,
            'warn',
        );
    }
    on({ id: `${CONFIG.telegram}.communicate.request`, change: 'any', ack: true }, event => onRequest(event.state));
    log(`oepl-pinboard: started, keyword "${CONFIG.keyword}", states in ${CONFIG.folder}`, 'info');
}

start();

/**
 * oepl-telegram-image: answers a Telegram question with the picture an OpenEPaperLink tag shows. Questions:
 * "/image <name>", "/bild <name>", "What does <name> show?" or "Was zeigt <name>?", with the name (alias) or the MAC of
 * the tag. The adapter reads the picture from the access point (sendTo "getTagImage") and saves it as a PNG file; the
 * telegram adapter sends a file path as a photo. Needs the adapter openepaperlink 0.10.0 or newer.
 *
 * Who may ask: only private messages to the bot count, posts in groups and channels are ignored. allowedUserIds lists
 * the Telegram user ids allowed to ask (state communicate.requestUserId of the telegram adapter shows the id of the
 * last message). An empty list allows nobody. The picture leaves the house through the Telegram servers.
 *
 * Settings in CONFIG:
 * - instance: instance of the adapter openepaperlink
 * - telegram: instance of the telegram adapter
 * - allowedUserIds: Telegram user ids allowed to ask, e.g. ['123456789']
 * - scale: size of the picture, 1 to 4 times the pixels of the tag
 */
const CONFIG = {
    instance: 'openepaperlink.0',
    telegram: 'telegram.0',
    allowedUserIds: [],
    scale: 3,
};

const QUESTIONS = [/^\/(?:image|bild)\s+(.+)$/i, /^what does\s+(.+?)\s+show\??$/i, /^was zeigt\s+(.+?)\??$/i];
const SENDER_WINDOW_MS = 2000;

async function senderOf(request) {
    const user = await getStateAsync(`${CONFIG.telegram}.communicate.requestUserId`);
    const chat = await getStateAsync(`${CONFIG.telegram}.communicate.requestChatId`);
    if (!user || !chat || user.val === null || user.val === undefined || chat.val === null || chat.val === undefined) {
        return null;
    }
    const fresh = state => request.ts - state.ts >= 0 && request.ts - state.ts <= SENDER_WINDOW_MS;
    return fresh(user) && fresh(chat) && String(chat.val) === String(user.val) ? String(user.val) : null;
}

function reply(chatId, text, caption) {
    const message = { text, chatId };
    if (caption) {
        message.caption = caption;
    }
    sendTo(CONFIG.telegram, 'send', message);
}

function tagOf(text) {
    for (const question of QUESTIONS) {
        const match = question.exec(text);
        if (match) {
            return match[1].trim();
        }
    }
    return null;
}

function captionOf(tag, answer) {
    const time = new Date(answer.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const coming = answer.state === 'sent' || answer.state === 'waiting' ? ', a new picture is on the way' : '';
    return `${answer.name || tag}, ${time}${coming}`;
}

async function onRequest(request) {
    if (typeof request.val !== 'string') {
        return;
    }
    const close = request.val.indexOf(']');
    if (!request.val.startsWith('[') || close < 0) {
        return;
    }
    const tag = tagOf(request.val.slice(close + 1).trim());
    if (tag === null) {
        return;
    }
    const userId = await senderOf(request);
    if (userId === null || !CONFIG.allowedUserIds.map(String).includes(userId)) {
        log('oepl-telegram-image: message ignored, sender not allowed', 'info');
        return;
    }
    sendTo(CONFIG.instance, 'getTagImage', { tag, scale: CONFIG.scale }, answer => {
        if (answer && answer.ok) {
            reply(userId, answer.path, captionOf(tag, answer));
        } else {
            reply(userId, `${tag}: ${answer && answer.error ? answer.error : 'no answer'}`);
        }
    });
}

if (!Array.isArray(CONFIG.allowedUserIds) || CONFIG.allowedUserIds.length === 0) {
    log("oepl-telegram-image: CONFIG.allowedUserIds is empty, add your Telegram user id like ['123456789']", 'warn');
}
on({ id: `${CONFIG.telegram}.communicate.request`, change: 'any' }, obj => onRequest(obj.state));
log('oepl-telegram-image: started', 'info');

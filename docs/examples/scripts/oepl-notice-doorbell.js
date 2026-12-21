/**
 * oepl-notice-doorbell: shows a notice on an OpenEPaperLink tag when the doorbell rings and flashes the LED of the
 * tag. After the notice the tag returns to its page by itself. Needs the adapter openepaperlink 0.10.0 or newer.
 *
 * Settings in CONFIG:
 * - instance: instance of the adapter openepaperlink
 * - bell: state of the doorbell, true while it rings
 * - tag: name (alias) or MAC of the tag
 * - title, text, icon: title (empty = "Notice" in the language of the system), text and symbol of the notice
 * - seconds: how long the notice stays at least (0 = until a button press or noticeEnd)
 * - led: flash the LED in the accent colour of the tag
 * - pauseSeconds: a ring within this time after a notice shows no new one
 */
const CONFIG = {
    instance: 'openepaperlink.0',
    bell: '0_userdata.0.doorbell',
    tag: 'Hall',
    title: '',
    text: 'Someone is at the door',
    icon: 'doorbell',
    seconds: 120,
    led: true,
    pauseSeconds: 60,
};

let lastNotice = 0;

function showNotice() {
    if (Date.now() - lastNotice < CONFIG.pauseSeconds * 1000) {
        return;
    }
    lastNotice = Date.now();
    const message = { tag: CONFIG.tag, text: CONFIG.text, icon: CONFIG.icon, seconds: CONFIG.seconds, led: CONFIG.led };
    if (CONFIG.title) {
        message.title = CONFIG.title;
    }
    sendTo(CONFIG.instance, 'notice', message, answer => {
        if (!answer || !answer.ok) {
            log(`oepl-notice-doorbell: ${answer && answer.error ? answer.error : 'no answer'}`, 'warn');
        }
    });
}

on({ id: CONFIG.bell, val: true, change: 'any' }, showNotice);
log(`oepl-notice-doorbell: started, watching ${CONFIG.bell}`, 'info');

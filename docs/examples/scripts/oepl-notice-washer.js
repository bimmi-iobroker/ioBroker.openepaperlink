/**
 * oepl-notice-washer: shows a notice on an OpenEPaperLink tag when the washing machine is done. The script watches
 * the power of a smart plug: the machine runs above runWatts and counts as done when the power stays below idleWatts
 * for idleMinutes. The notice stays until a button press on the tag (or until noticeEnd), then the tag returns to its
 * page. Needs the adapter openepaperlink 0.10.0 or newer.
 *
 * Settings in CONFIG:
 * - instance: instance of the adapter openepaperlink
 * - power: state with the power of the plug in watts
 * - runWatts, idleWatts, idleMinutes: limits for "runs" and "done"
 * - tag: name (alias) or MAC of the tag
 * - text, icon: text and symbol of the notice
 * - seconds: how long the notice stays at least (0 = until a button press or noticeEnd)
 */
const CONFIG = {
    instance: 'openepaperlink.0',
    power: '0_userdata.0.washer_power',
    runWatts: 10,
    idleWatts: 3,
    idleMinutes: 3,
    tag: 'Kitchen',
    text: 'The washing machine is done',
    icon: 'washing-machine',
    seconds: 0,
};

let running = false;
let doneTimer = null;

function showNotice() {
    const message = { tag: CONFIG.tag, text: CONFIG.text, icon: CONFIG.icon, seconds: CONFIG.seconds, led: true };
    sendTo(CONFIG.instance, 'notice', message, answer => {
        if (!answer || !answer.ok) {
            log(`oepl-notice-washer: ${answer && answer.error ? answer.error : 'no answer'}`, 'warn');
        }
    });
}

function onPower(watts) {
    if (typeof watts !== 'number') {
        return;
    }
    if (watts > CONFIG.runWatts) {
        running = true;
    }
    if (watts >= CONFIG.idleWatts) {
        if (doneTimer) {
            clearTimeout(doneTimer);
            doneTimer = null;
        }
        return;
    }
    if (running && !doneTimer) {
        doneTimer = setTimeout(
            () => {
                doneTimer = null;
                running = false;
                showNotice();
            },
            CONFIG.idleMinutes * 60 * 1000,
        );
    }
}

on({ id: CONFIG.power, change: 'ne' }, obj => onPower(obj.state.val));
log(`oepl-notice-washer: started, watching ${CONFIG.power}`, 'info');

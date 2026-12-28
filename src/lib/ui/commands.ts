/** A `sendTo` command of the adapter as `help` lists it. */
export interface CommandInfo {
    command: string;
    /** The command changes something (states, files, tags or APs). */
    write: boolean;
    summary: string;
}

/**
 * All `sendTo` commands. `help` answers with this list; spec 3.15 and the manual (chapter 10) name the same commands,
 * a test compares them.
 */
export const COMMANDS: readonly CommandInfo[] = [
    { command: 'help', write: false, summary: 'list of all commands' },
    { command: 'render', write: true, summary: 'render a layout and send it to a tag' },
    { command: 'send', write: true, summary: 'send the assigned layout of a tag (like cmd.send)' },
    { command: 'notice', write: true, summary: 'show a notice on a tag for a while, then return to the page' },
    { command: 'noticeEnd', write: true, summary: 'end the notice of a tag now' },
    { command: 'getTagImage', write: false, summary: 'picture the tag shows, as PNG file' },
    { command: 'page', write: true, summary: 'go to a page of a tag' },
    { command: 'setPages', write: true, summary: 'check and write the pages of a tag' },
    { command: 'getPagePlan', write: false, summary: 'page plan and sends a day of a tag' },
    { command: 'setLayout', write: true, summary: 'assign a layout to a tag' },
    { command: 'setAssignment', write: true, summary: 'assignment of a tag (source, layout, parameters, trigger)' },
    { command: 'tagCmd', write: true, summary: 'tag command: refresh, clear, reboot, scan, deepsleep' },
    { command: 'tagCommand', write: true, summary: 'tag command of the dialog, with confirmation' },
    { command: 'led', write: true, summary: 'flash the LED of a tag' },
    { command: 'ledStop', write: true, summary: 'stop the LED of a tag' },
    { command: 'setTagConfig', write: true, summary: 'settings of a tag' },
    { command: 'setTagActions', write: true, summary: 'button actions of a tag' },
    { command: 'sendTestMessage', write: true, summary: 'test message of a button action' },
    { command: 'sendProbe', write: true, summary: 'probe send of the tag dialog' },
    { command: 'getTags', write: false, summary: 'list of tags and APs' },
    { command: 'getTag', write: false, summary: 'details of a tag' },
    { command: 'getContentCards', write: false, summary: 'content cards of a tag' },
    { command: 'getAps', write: false, summary: 'list of APs' },
    { command: 'getApConfig', write: false, summary: 'settings of an AP' },
    { command: 'setApConfig', write: true, summary: 'change settings of an AP, with confirmation' },
    { command: 'rebootAp', write: true, summary: 'restart an AP, with confirmation' },
    { command: 'discover', write: false, summary: 'search for APs' },
    { command: 'getLayouts', write: false, summary: 'list of layouts' },
    { command: 'listLayouts', write: false, summary: 'list of layouts (old name of getLayouts)' },
    { command: 'getLayout', write: false, summary: 'read a layout' },
    { command: 'saveLayout', write: true, summary: 'save a layout' },
    { command: 'copyLayout', write: true, summary: 'copy a layout' },
    { command: 'deleteLayout', write: true, summary: 'delete a layout, with confirmation' },
    { command: 'exportLayout', write: false, summary: 'export a layout as file' },
    { command: 'importLayout', write: true, summary: 'import a layout file' },
    { command: 'getLibrary', write: false, summary: 'templates of the library' },
    { command: 'copyFromLibrary', write: true, summary: 'copy a template of the library' },
    { command: 'getChartData', write: false, summary: 'history data for the editor preview' },
    { command: 'checkQr', write: false, summary: 'how readable the QR codes of a layout are on a tag' },
    { command: 'renderPreview', write: false, summary: 'preview of the editor' },
    { command: 'previewSetup', write: false, summary: 'render setup of the editor preview' },
    { command: 'getFonts', write: false, summary: 'fonts on the APs and bundled fonts' },
    { command: 'getFont', write: false, summary: 'read a font file' },
    { command: 'getSymbols', write: false, summary: 'list of symbols' },
    { command: 'planFontUpload', write: false, summary: 'plan a font upload to the APs' },
    { command: 'uploadFont', write: true, summary: 'upload a font to the APs, with confirmation' },
    { command: 'uploadImage', write: true, summary: 'store a picture in the adapter' },
    { command: 'getGhosts', write: false, summary: 'list of ghost entries' },
    { command: 'removeGhosts', write: true, summary: 'remove ghost entries, with confirmation' },
    { command: 'getVisProjects', write: false, summary: 'list of VIS projects' },
    { command: 'importVis', write: true, summary: 'import VIS views as layouts' },
    { command: 'getNotifyInstances', write: false, summary: 'messaging instances for button actions' },
    { command: 'getMonitorInstances', write: false, summary: 'messaging instances for monitoring messages' },
    { command: 'sendMonitorTest', write: true, summary: 'test message of the monitoring' },
    { command: 'monitorSummary', write: false, summary: 'text of the running incidents' },
    { command: 'monitorHint', write: false, summary: 'hint on notification-manager' },
    { command: 'aiStatus', write: false, summary: 'state of the AI picture' },
    { command: 'aiPrompt', write: false, summary: 'prompt of an AI picture' },
    { command: 'aiGenerate', write: true, summary: 'generate an AI picture' },
];

/** Answer of `help`. */
export function helpAnswer(): Record<string, unknown> {
    return {
        ok: true,
        help: 'OpenEPaperLink adapter commands',
        commands: COMMANDS.map(({ command, write, summary }) => ({ command, write, summary })),
    };
}

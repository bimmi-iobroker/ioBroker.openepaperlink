/**
 * oepl-shopping-bring: shows a Bring! shopping list on an OpenEPaperLink tag (library template "Shopping list Bring").
 * Reads the list of the bring adapter and writes the rows `item1` to `item12` and the number of entries `count` into
 * its own folder. Needs the javascript adapter 7 or newer.
 *
 * Settings in CONFIG:
 * - source: state `content` of your list in the bring adapter (object tree: bring.0, the list, then `content`)
 * - folder: folder for the rows, below 0_userdata.0; the same as the parameter "folder" of the template
 * - rows: rows written (1 to 12), the template shows as many as fit the tag
 * - textLength: longest row in characters
 */
const CONFIG = {
    source: 'bring.0.YOUR-LIST-ID.content',
    folder: '0_userdata.0.oepl.shopping_bring',
    rows: 12,
    textLength: 60,
};

const FOLDER_PATTERN = /^0_userdata\.0(\.[A-Za-z0-9_-]+)+$/;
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
            log(`oepl-shopping-bring: invalid JSON in the source, length ${text.length}`, 'warn');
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

function rowsOf(entries) {
    const rows = [];
    for (const entry of entries) {
        if (typeof entry !== 'object' || entry === null) {
            continue;
        }
        const name = cleanText(entry.name, CONFIG.textLength);
        const detail = cleanText(entry.specification, CONFIG.textLength);
        const row = cleanText(detail ? `${name} (${detail})` : name, CONFIG.textLength);
        if (row) {
            rows.push(row);
        }
    }
    return rows;
}

async function writeChanged(id, value) {
    const state = await getStateAsync(id);
    if (!state || state.val !== value) {
        await setStateAsync(id, value, true);
    }
}

async function createStates() {
    for (let n = 1; n <= ROWS; n++) {
        await createStateAsync(`${CONFIG.folder}.item${n}`, '', {
            name: `Row ${n}`,
            type: 'string',
            role: 'text',
            read: true,
            write: false,
        });
    }
    await createStateAsync(`${CONFIG.folder}.count`, 0, {
        name: 'Number of entries',
        type: 'number',
        role: 'value',
        read: true,
        write: false,
    });
}

async function update() {
    const state = await getStateAsync(CONFIG.source);
    const list = (state ? jsonOf(state.val) : null) ?? [];
    const rows = rowsOf(Array.isArray(list) ? list : []);
    const shown = rowCount();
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
        log('oepl-shopping-bring: CONFIG.folder must be a folder below 0_userdata.0, script stopped', 'warn');
        return;
    }
    if (!(await existsStateAsync(CONFIG.source))) {
        log(`oepl-shopping-bring: state ${CONFIG.source} not found, set CONFIG.source, script stopped`, 'warn');
        return;
    }
    await createStates();
    on({ id: CONFIG.source, change: 'ne' }, () => queue(update));
    await queue(update);
    log(`oepl-shopping-bring: started, rows in ${CONFIG.folder}`, 'info');
}

start();

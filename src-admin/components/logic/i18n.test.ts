import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AP_FORM_MESSAGES } from './ap-form';
import { AP_FIELD_LABELS, AP_VALUE_LABELS, TIMEZONES, isTranslatableLabel } from './ap-labels';
import { CONTENT_FORM_MESSAGES, LUT_OPTIONS, TAG_COMMAND_LABELS } from './content-form';
import { LIBRARY_LABELS, LIBRARY_MESSAGES } from '../editor/logic/library';
import { SORT_LABELS, STATE_FILTER_LABELS, STATUS_LABELS } from './filter';
import { PARAM_FORM_MESSAGES } from './param-form';
import { CRON_FIELD_LABELS, TRIGGER_FORM_MESSAGES } from './trigger-form';

const COMPONENTS = path.join(__dirname, '..');
const I18N = path.join(COMPONENTS, 'i18n');

const readJson = (file: string): Record<string, string> =>
    JSON.parse(fs.readFileSync(path.join(I18N, file), 'utf8')) as Record<string, string>;

function sourceFiles(dir: string): string[] {
    const result: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') {
                result.push(...sourceFiles(full));
            }
        } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
            result.push(full);
        }
    }
    return result;
}

function usedKeys(): Set<string> {
    const keys = new Set<string>();
    const pattern = /\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g;
    for (const file of sourceFiles(COMPONENTS)) {
        const text = fs.readFileSync(file, 'utf8');
        for (const match of text.matchAll(pattern)) {
            keys.add(match[2].replace(/\\(.)/g, '$1'));
        }
    }
    return keys;
}

function dynamicKeys(): string[] {
    const labels: string[] = [
        ...Object.values(AP_FIELD_LABELS),
        ...Object.values(AP_VALUE_LABELS).flatMap(map => Object.values(map)),
        ...TIMEZONES.map(z => z.label),
        ...AP_FORM_MESSAGES,
        ...CONTENT_FORM_MESSAGES,
        ...LUT_OPTIONS.map(o => o.label),
        ...Object.values(TAG_COMMAND_LABELS),
        ...Object.values(STATUS_LABELS),
        ...Object.values(STATE_FILTER_LABELS),
        ...Object.values(SORT_LABELS),
        ...TRIGGER_FORM_MESSAGES,
        ...CRON_FIELD_LABELS,
        ...PARAM_FORM_MESSAGES,
        ...Object.values(LIBRARY_LABELS),
        ...LIBRARY_MESSAGES,
    ];
    return labels.filter(isTranslatableLabel);
}

describe('i18n', () => {
    const en = readJson('en.json');
    const de = readJson('de.json');

    it('en.json and de.json have the same keys', () => {
        expect(Object.keys(de).sort()).to.deep.equal(Object.keys(en).sort());
    });

    it('en.json maps every key to itself', () => {
        for (const [key, value] of Object.entries(en)) {
            expect(value, key).to.equal(key);
        }
    });

    it('every key used in the components exists in both files', () => {
        const keys = usedKeys();
        expect(keys.size).to.be.greaterThan(50);
        const missing = [...keys].filter(key => !(key in en) || !(key in de));
        expect(missing).to.deep.equal([]);
    });

    it('every label from the logic tables exists in both files', () => {
        const missing = dynamicKeys().filter(key => !(key in en) || !(key in de));
        expect(missing).to.deep.equal([]);
    });

    it('placeholders match between the languages', () => {
        const count = (text: string): number => text.split('%s').length - 1;
        for (const key of Object.keys(en)) {
            expect(count(de[key] ?? ''), key).to.equal(count(key));
        }
    });

    it('uses no em or en dashes', () => {
        const dashes = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);
        for (const [key, value] of Object.entries(de)) {
            expect(dashes.test(key) || dashes.test(value), key).to.equal(false);
        }
    });
});

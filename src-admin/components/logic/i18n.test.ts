import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AP_FORM_MESSAGES } from './ap-form';
import { AP_FIELD_LABELS, AP_VALUE_LABELS, TIMEZONES, isTranslatableLabel } from './ap-labels';
import { CODE_CHECK_MESSAGES } from './code-check';
import { CONTENT_FORM_MESSAGES, LUT_OPTIONS, MOUNTING_LABELS, TAG_COMMAND_LABELS } from './content-form';
import { LIBRARY_LABELS, LIBRARY_MESSAGES } from '../editor/logic/library';
import { MESSAGE_KEYS } from '../editor/logic/messages';
import { COLOR_FIELD_TEXTS, TEST_VALUE_HELP_TEXTS } from '../editor/logic/params';
import { LAST_ERROR_TEXTS } from './drawing-ap';
import { SORT_LABELS, STATE_FILTER_LABELS, STATUS_LABELS } from './filter';
import { PAGES_FORM_MESSAGES, WEEKDAYS } from './pages-form';
import { PARAM_FORM_MESSAGES } from './param-form';
import { LED_COLORS, LED_SPEEDS, TAG_ACTION_MESSAGES } from './tag-actions';
import { GROUP_LABELS } from './symbol-search';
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
        ...Object.values(MOUNTING_LABELS),
        ...Object.values(TAG_COMMAND_LABELS),
        ...Object.values(STATUS_LABELS),
        ...Object.values(STATE_FILTER_LABELS),
        ...Object.values(SORT_LABELS),
        ...TRIGGER_FORM_MESSAGES,
        ...CRON_FIELD_LABELS,
        ...PARAM_FORM_MESSAGES,
        ...CODE_CHECK_MESSAGES,
        ...TEST_VALUE_HELP_TEXTS,
        ...COLOR_FIELD_TEXTS,
        ...Object.values(LIBRARY_LABELS),
        ...LIBRARY_MESSAGES,
        ...MESSAGE_KEYS,
        ...Object.values(LAST_ERROR_TEXTS),
        ...LED_COLORS.map(color => color.label),
        ...LED_SPEEDS.map(speed => speed.label),
        ...Object.values(TAG_ACTION_MESSAGES),
        ...PAGES_FORM_MESSAGES,
        ...WEEKDAYS.map(day => day.label),
        ...Object.values(GROUP_LABELS),
    ];
    return labels.filter(isTranslatableLabel);
}

/** Languages of the admin UI besides English, as required for ioBroker adapters. */
const LANGUAGES = ['de', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'];

describe('i18n', () => {
    const en = readJson('en.json');
    const de = readJson('de.json');
    const translations = LANGUAGES.map(lang => ({ lang, texts: readJson(`${lang}.json`) }));

    it('every language has the keys of en.json and only these', () => {
        for (const { lang, texts } of translations) {
            expect(Object.keys(texts).sort(), lang).to.deep.equal(Object.keys(en).sort());
        }
    });

    it('every translation is a non-empty text', () => {
        for (const { lang, texts } of translations) {
            for (const [key, value] of Object.entries(texts)) {
                expect(typeof value === 'string' && value.trim().length > 0, `${lang}: ${key}`).to.equal(true);
            }
        }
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
        const params = (text: string): string => (text.match(/\{\{[^}]*\}\}/g) ?? []).join(' ');
        for (const { lang, texts } of translations) {
            for (const key of Object.keys(en)) {
                expect(count(texts[key] ?? ''), `${lang}: ${key}`).to.equal(count(key));
                expect(params(texts[key] ?? ''), `${lang}: ${key}`).to.equal(params(key));
            }
        }
    });

    it('uses no em or en dashes', () => {
        const dashes = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);
        for (const { lang, texts } of translations) {
            for (const [key, value] of Object.entries(texts)) {
                expect(dashes.test(key) || dashes.test(value), `${lang}: ${key}`).to.equal(false);
            }
        }
    });
});

describe('glossary of the translations (UA-17)', () => {
    const probeKeys = (dict: Record<string, string>): string[] =>
        Object.keys(dict).filter(key => /\bprobe\b/i.test(key));

    it('keeps "Transfer" and "Path" apart in ru, uk and pl', () => {
        for (const lang of ['ru', 'uk', 'pl']) {
            const dict = readJson(`${lang}.json`);
            expect(dict.Transfer, lang).to.not.equal(dict.Path);
        }
    });

    it('calls the probe a test send in ru and uk, not a sample', () => {
        for (const lang of ['ru', 'uk']) {
            const dict = readJson(`${lang}.json`);
            for (const key of probeKeys(dict)) {
                expect(dict[key], `${lang}: ${key}`).to.not.match(/проб/i);
            }
        }
    });

    it('uses one word for "tag" in ru and uk', () => {
        expect(Object.values(readJson('ru.json')).join(' ')).to.not.match(/этикетк/i);
        expect(Object.values(readJson('uk.json')).join(' ')).to.not.match(/етикетк/i);
    });

    it('has a readable start of "Time alone triggers" in ru', () => {
        const key = Object.keys(readJson('en.json')).find(text => text.startsWith('Time alone triggers'));
        expect(key).to.be.a('string');
        expect(readJson('ru.json')[key ?? '']).to.not.match(/^Срабатывание и /);
    });
});

describe('glossary 0.1 of the translations (R1)', () => {
    const ADMIN = path.join(COMPONENTS, '..', '..', 'admin', 'i18n');
    const both = (lang: string): Record<string, string> => ({
        ...readJson(`${lang}.json`),
        ...(JSON.parse(fs.readFileSync(path.join(ADMIN, `${lang}.json`), 'utf8')) as Record<string, string>),
    });
    const values = (lang: string): string => Object.values(both(lang)).join('\n');

    it('says "layout" in es and nl', () => {
        expect(values('es')).to.not.match(/diseño/i);
        expect(values('nl')).to.not.match(/lay-out/i);
    });

    it('says "font" for a typeface in it and "weg" for the transfer in nl', () => {
        expect(values('it')).to.not.match(/\bcarattere\b/i);
        expect(values('nl')).to.not.match(/\broute\b/i);
    });

    it('names the US time zones in Dutch', () => {
        const nl = both('nl');
        const zones = Object.keys(nl).filter(key => /Eastern Time|Pacific Time/.test(key));
        expect(zones).to.not.deep.equal([]);
        for (const key of zones) {
            expect(nl[key], key).to.match(/Oostelijke tijd \(VS\)|Pacifische tijd \(VS\)/);
        }
    });

    it('writes "авто" in uk', () => {
        const uk = both('uk');
        const autos = Object.keys(uk).filter(key => /\bauto\b/i.test(key));
        for (const key of autos) {
            expect(uk[key], key).to.not.match(/\bauto\b/i);
        }
    });

    it('calls a check-in "signalement" in fr, not "contact"', () => {
        const fr = both('fr');
        for (const key of Object.keys(fr).filter(text => /check-in|checked in|checks in/i.test(text))) {
            expect(fr[key], key).to.not.match(/contact/i);
        }
    });

    it('uses Brazilian Portuguese', () => {
        expect(values('pt')).to.not.match(/\b(ficheiro|ficheiros|ecrã|guardar|registo)\b/i);
    });
});

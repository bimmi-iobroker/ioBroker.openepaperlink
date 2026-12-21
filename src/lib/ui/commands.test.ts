import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AI_COMMANDS } from '../ai/ai-api';
import { VIS_COMMANDS } from '../import/vis-api';
import { COMMANDS, helpAnswer } from './commands';
import { FONT_COMMANDS } from './font-api';
import { IMAGE_COMMANDS } from './image-api';
import { LIBRARY_COMMANDS } from './library-api';

const ROOT = path.join(__dirname, '..', '..', '..');
const HANDLERS = [
    'src/lib/ui/ui-api.ts',
    'src/lib/ui/layout-api.ts',
    'src/lib/ui/editor-api.ts',
    'src/lib/ui/font-api.ts',
    'src/lib/ui/image-api.ts',
    'src/lib/ui/library-api.ts',
    'src/lib/import/vis-api.ts',
    'src/lib/pages/page-api.ts',
    'src/lib/ai/ai-api.ts',
];
/** Labels in the handler files that are no commands (fields, modes, element types). */
const NOT_COMMANDS = new Set<string>();

function read(file: string): string {
    return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

function methodBody(text: string, head: string): string {
    const start = text.indexOf(head);
    expect(start, head).to.be.greaterThan(-1);
    const end = text.indexOf('\n    }\n', start);
    return text.slice(start, end);
}

function labels(text: string): string[] {
    const found = new Set<string>();
    for (const match of text.matchAll(/(?:case |command [!=]== )'([A-Za-z]+)'/g)) {
        found.add(match[1]);
    }
    return [...found];
}

function handled(): Set<string> {
    const main = read('src/main.ts');
    const all = new Set<string>([
        ...labels(methodBody(main, 'private async handleCommand(')),
        ...labels(methodBody(main, 'private async onMessage(')),
        ...[...AI_COMMANDS, ...VIS_COMMANDS, ...FONT_COMMANDS, ...IMAGE_COMMANDS, ...LIBRARY_COMMANDS],
    ]);
    for (const file of HANDLERS) {
        for (const label of labels(read(file))) {
            all.add(label);
        }
    }
    return new Set([...all].filter(label => !NOT_COMMANDS.has(label)));
}

/** Command names of a markdown table whose first column is the command in backticks. */
function tableCommands(text: string): string[] {
    return [...text.matchAll(/^\| `([A-Za-z]+)` \|/gm)].map(match => match[1]);
}

describe('sendTo commands and help', () => {
    it('lists every command once, help answers the list with command, write and summary', () => {
        const names = COMMANDS.map(entry => entry.command);
        expect(new Set(names).size).to.equal(names.length);
        const help = helpAnswer();
        expect(help.ok).to.equal(true);
        expect(help.commands).to.deep.equal(
            COMMANDS.map(({ command, write, summary }) => ({ command, write, summary })),
        );
        for (const entry of COMMANDS) {
            expect(entry.summary.trim(), entry.command).to.not.equal('');
            expect(entry.summary, entry.command).to.not.match(/[\u2013\u2014]/);
        }
    });

    it('lists exactly the commands the handlers answer', () => {
        const listed = new Set(COMMANDS.map(entry => entry.command));
        const found = handled();
        expect([...found].filter(name => !listed.has(name)).sort(), 'handled but not listed').to.deep.equal([]);
        expect([...listed].filter(name => !found.has(name)).sort(), 'listed but not handled').to.deep.equal([]);
    });

    it('names the same commands in spec 3.15 and in both manuals (chapter 10)', () => {
        const listed = COMMANDS.map(entry => entry.command).sort();
        const spec = read('docs/spec/03-spezifikation.md');
        const start = spec.indexOf('## 3.15 ');
        const section = spec.slice(start, spec.indexOf('\n## ', start + 1));
        expect(tableCommands(section).sort(), 'spec 3.15').to.deep.equal(listed);
        for (const [lang, heading] of [
            ['de', '## Alle Befehle'],
            ['en', '## All commands'],
        ]) {
            const file = fs.readdirSync(path.join(ROOT, 'docs', lang)).find(name => name.startsWith('10-'));
            expect(file, lang).to.be.a('string');
            const manual = read(`docs/${lang}/${file}`);
            const begin = manual.indexOf(`\n${heading}\n`);
            expect(begin, `${lang}: ${heading}`).to.be.greaterThan(0);
            const table = manual.slice(begin, manual.indexOf('\n## ', begin + 1));
            expect(tableCommands(table).sort(), `manual ${lang}`).to.deep.equal(listed);
        }
    });

    it('counter check: a missing command is found', () => {
        const listed = new Set(COMMANDS.map(entry => entry.command).filter(name => name !== 'notice'));
        expect([...handled()].filter(name => !listed.has(name))).to.deep.equal(['notice']);
    });
});

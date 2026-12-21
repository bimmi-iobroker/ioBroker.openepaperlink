import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vm from 'node:vm';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';

const ROOT = join(__dirname, '..');
const BUNDLE = readFileSync(join(ROOT, 'admin', 'blockly.js'), 'utf8');
const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];
const BLOCKS = [
    'oepl_notice',
    'oepl_notice_end',
    'oepl_page',
    'oepl_send',
    'oepl_assign',
    'oepl_led',
    'oepl_tag_cmd',
    'oepl_tag_image',
];

interface Env {
    Blocks: Record<string, unknown>;
    JavaScript: typeof javascriptGenerator;
    Sendto: { HUE: number; blocks: Record<string, string> };
    Words: Record<string, Record<string, string>>;
    Translate?: (word: string, lang?: string) => string;
    FieldDropdown: unknown;
    FieldCheckbox: unknown;
    FieldVariable: unknown;
}

interface Call {
    target: string;
    command: string;
    message: Record<string, unknown>;
    callback?: (answer: unknown) => void;
}

function loadBundle(instances: string[] = ['system.adapter.openepaperlink.0'], lang = 'en'): Env {
    const env: Env = {
        Blocks: Blockly.Blocks,
        JavaScript: javascriptGenerator,
        Sendto: { HUE: 310, blocks: {} },
        Words: {},
        FieldDropdown: Blockly.FieldDropdown,
        FieldCheckbox: Blockly.FieldCheckbox,
        FieldVariable: Blockly.FieldVariable,
    };
    vm.runInNewContext(BUNDLE, { window: { Blockly: env, main: { instances }, systemLang: lang } });
    return env;
}

function codeOf(xml: string): string {
    const workspace = new Blockly.Workspace();
    try {
        Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(`<xml>${xml}</xml>`), workspace);
        return javascriptGenerator.workspaceToCode(workspace);
    } finally {
        workspace.dispose();
    }
}

function run(
    code: string,
    answer: unknown = { ok: true },
): { calls: Call[]; logs: [string, string][]; scope: Record<string, unknown> } {
    const calls: Call[] = [];
    const logs: [string, string][] = [];
    const scope: Record<string, unknown> = {
        sendTo: (
            target: string,
            command: string,
            message: Record<string, unknown>,
            callback?: (a: unknown) => void,
        ) => {
            calls.push({ target, command, message, callback });
            callback?.(answer);
        },
        log: (text: string, level = 'info') => logs.push([text, level]),
    };
    vm.runInNewContext(code, scope);
    return { calls, logs, scope };
}

function text(name: string, value: string): string {
    return `<value name="${name}"><block type="text"><field name="TEXT">${value}</field></block></value>`;
}

function number(name: string, value: number): string {
    return `<value name="${name}"><block type="math_number"><field name="NUM">${value}</field></block></value>`;
}

describe('Blockly blocks (admin/blockly.js)', () => {
    let env: Env;

    before(() => {
        env = loadBundle(['system.adapter.openepaperlink.0', 'system.adapter.openepaperlink.1']);
    });

    it('registers all eight blocks with a toolbox entry, a generator and texts in all languages', () => {
        for (const type of BLOCKS) {
            expect(env.Blocks[type], type).to.be.an('object');
            expect(env.Sendto.blocks[type], type).to.contain(`type="${type}"`);
            expect(javascriptGenerator.forBlock[type], type).to.be.a('function');
        }
        expect(Object.keys(env.Sendto.blocks).sort()).to.deep.equal([...BLOCKS].sort());
        const keys = Object.keys(env.Words).filter(key => key !== 'oepl_help');
        expect(keys.length).to.be.at.least(40);
        for (const key of keys) {
            expect(key).to.match(/^oepl_/);
            for (const lang of LANGUAGES) {
                expect(env.Words[key][lang], `${key} ${lang}`).to.be.a('string').and.not.equal('');
            }
        }
        expect(env.Translate?.('oepl_notice', 'de')).to.equal('Hinweis zeigen');
    });

    it('generates working code from every toolbox entry', () => {
        const commands: Record<string, string> = {
            oepl_notice: 'notice',
            oepl_notice_end: 'noticeEnd',
            oepl_page: 'page',
            oepl_send: 'send',
            oepl_assign: 'setAssignment',
            oepl_led: 'led',
            oepl_tag_cmd: 'tagCmd',
            oepl_tag_image: 'getTagImage',
        };
        for (const type of BLOCKS) {
            const { calls, logs } = run(codeOf(env.Sendto.blocks[type]));
            expect(
                calls.map(call => [call.target, call.command]),
                type,
            ).to.deep.equal([['openepaperlink.0', commands[type]]]);
            expect(calls[0].message.tag, type).to.equal('');
            expect(logs, type).to.deep.equal([]);
        }
    });

    it('builds the notice message from the inputs and leaves out empty optional ones', () => {
        const code = codeOf(
            `<block type="oepl_notice"><field name="INSTANCE">.1</field><field name="LED">TRUE</field>${text('TAG', 'Kitchen')}${text('TEXT', 'Door open')}${text('ICON', 'door-open')}${number('SECONDS', 30)}</block>`,
        );
        const { calls } = run(code);
        expect(calls[0].target).to.equal('openepaperlink.1');
        expect(calls[0].message).to.deep.equal({
            tag: 'Kitchen',
            text: 'Door open',
            icon: 'door-open',
            seconds: 30,
            led: true,
        });
    });

    it('logs an error answer as a warning', () => {
        const code = codeOf(`<block type="oepl_notice_end">${text('TAG', 'Kitchen')}</block>`);
        const { logs } = run(code, { ok: false, error: 'unknown tag Kitchen' });
        expect(logs).to.deep.equal([['openepaperlink noticeEnd: unknown tag Kitchen', 'warn']]);
    });

    it('changes the page to a number or a direction', () => {
        const byNumber = run(
            codeOf(
                `<block type="oepl_page"><field name="TARGET">number</field>${text('TAG', 'A')}${number('PAGE', 3)}</block>`,
            ),
        );
        expect(byNumber.calls[0].message).to.deep.equal({ tag: 'A', page: 3 });
        const home = run(
            codeOf(`<block type="oepl_page"><field name="TARGET">home</field>${text('TAG', 'A')}</block>`),
        );
        expect(home.calls[0].message).to.deep.equal({ tag: 'A', page: 'home' });
    });

    it('sends the assignment without a layout and renders a layout with parameters', () => {
        const assigned = run(codeOf(`<block type="oepl_send">${text('TAG', 'A')}</block>`));
        expect(assigned.calls.map(call => call.command)).to.deep.equal(['send']);
        const rendered = run(
            codeOf(
                `<block type="oepl_send">${text('TAG', 'A')}${text('LAYOUT', 'room')}${text('PARAMS', '{"room":"Hall"}')}</block>`,
            ),
        );
        expect(rendered.calls[0].command).to.equal('render');
        expect(rendered.calls[0].message).to.deep.equal({ tag: 'A', layout: 'room', params: { room: 'Hall' } });
        const emptyLayout = run(codeOf(`<block type="oepl_send">${text('TAG', 'A')}${text('LAYOUT', '')}</block>`));
        expect(emptyLayout.calls.map(call => call.command)).to.deep.equal(['send']);
    });

    it('reads the layout input once, also when it calls a function', () => {
        const xml = `<variables><variable id="c">counter</variable></variables>
<block type="procedures_defreturn"><field name="NAME">nextLayout</field>
<statement name="STACK"><block type="math_change"><field name="VAR" id="c">counter</field>${number('DELTA', 1)}</block></statement>
<value name="RETURN"><block type="text"><field name="TEXT">room</field></block></value></block>
<block type="variables_set"><field name="VAR" id="c">counter</field>${number('VALUE', 0)}
<next><block type="oepl_send">${text('TAG', 'A')}<value name="LAYOUT"><block type="procedures_callreturn"><mutation name="nextLayout"></mutation></block></value></block></next></block>`;
        const { calls, scope } = run(codeOf(xml));
        expect(scope.counter).to.equal(1);
        expect(calls.map(call => call.message)).to.deep.equal([{ tag: 'A', layout: 'room', params: {} }]);
    });

    it('does not send when the parameters are no JSON', () => {
        const { calls, logs } = run(
            codeOf(
                `<block type="oepl_assign">${text('TAG', 'A')}${text('LAYOUT', 'room')}${text('PARAMS', '{room')}</block>`,
            ),
        );
        expect(calls).to.deep.equal([]);
        expect(logs).to.deep.equal([['openepaperlink: parameters are not valid JSON', 'warn']]);
    });

    it('assigns a layout with source "layout"', () => {
        const { calls } = run(
            codeOf(
                `<block type="oepl_assign">${text('TAG', 'A')}${text('LAYOUT', 'room')}${text('PARAMS', '{"n":1}')}</block>`,
            ),
        );
        expect(calls[0].message).to.deep.equal({ tag: 'A', source: 'layout', layout: 'room', params: { n: 1 } });
    });

    it('flashes the LED and sends a tag command', () => {
        const led = run(
            codeOf(
                `<block type="oepl_led">${text('TAG', 'A')}${text('COLOR', '#00ff00')}${number('COUNT', 2)}${number('REPEATS', 3)}</block>`,
            ),
        );
        expect(led.calls[0].message).to.deep.equal({ tag: 'A', color: '#00ff00', count: 2, repeats: 3 });
        const cmd = run(
            codeOf(`<block type="oepl_tag_cmd"><field name="CMD">deepsleep</field>${text('TAG', 'A')}</block>`),
        );
        expect(cmd.calls[0].message).to.deep.equal({ tag: 'A', cmd: 'deepsleep' });
    });

    it('stores the image path in the variable and runs the statements after the answer', () => {
        const xml = `<variables><variable id="v1">picture</variable></variables><block type="oepl_tag_image"><field name="VAR" id="v1">picture</field>${text('TAG', 'A')}${number('SCALE', 3)}<statement name="DO"><block type="text_print">${text('TEXT', 'done')}</block></statement></block>`;
        const code = codeOf(xml).replace(/window\.alert\(/g, 'log(');
        const ok = run(code, { ok: true, path: '/data/A-3.png' });
        expect(ok.calls[0].message).to.deep.equal({ tag: 'A', scale: 3 });
        expect(ok.scope.picture).to.equal('/data/A-3.png');
        expect(ok.logs).to.deep.equal([['done', 'info']]);
        const failed = run(code, { ok: false, error: 'no image of this tag yet' });
        expect(failed.scope.picture).to.equal('');
        expect(failed.logs).to.deep.equal([
            ['openepaperlink getTagImage: no image of this tag yet', 'warn'],
            ['done', 'info'],
        ]);
    });

    it('offers the instances the editor knows, else openepaperlink.0 to .9', () => {
        const known = loadBundle(['system.adapter.openepaperlink.2', 'system.adapter.telegram.0']);
        const workspace = new Blockly.Workspace();
        try {
            const block = workspace.newBlock('oepl_notice_end');
            const field = block.getField('INSTANCE') as Blockly.FieldDropdown;
            expect(field.getOptions().map(option => option[1])).to.deep.equal(['.2']);
            expect(known.Sendto.blocks.oepl_notice_end).to.contain('INSTANCE');
            loadBundle([]);
            const fallback = workspace.newBlock('oepl_notice_end').getField('INSTANCE') as Blockly.FieldDropdown;
            expect(fallback.getOptions()).to.have.length(10);
        } finally {
            workspace.dispose();
            env = loadBundle(['system.adapter.openepaperlink.0', 'system.adapter.openepaperlink.1']);
        }
    });

    it('fails for a wrong field name (counter check)', () => {
        const code = codeOf(
            `<block type="oepl_tag_cmd"><field name="COMMAND">reboot</field>${text('TAG', 'A')}</block>`,
        );
        expect(run(code).calls[0].message.cmd).to.not.equal('reboot');
    });
});

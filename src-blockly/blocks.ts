import { blockly, knownInstances, type Block, type BlocklyEnv } from './env';

const ADAPTER = 'openepaperlink';

function t(word: string): string {
    const env = blockly();
    return env.Translate ? env.Translate(word) : word;
}

function instanceOptions(): [string, string][] {
    const options: [string, string][] = [];
    for (const id of knownInstances()) {
        const match = /^system\.adapter\.openepaperlink\.(\d+)$/.exec(id);
        if (match) {
            options.push([`${ADAPTER}.${match[1]}`, `.${match[1]}`]);
        }
    }
    if (options.length === 0) {
        for (let n = 0; n <= 9; n++) {
            options.push([`${ADAPTER}.${n}`, `.${n}`]);
        }
    }
    return options;
}

function register(type: string, generator: (block: Block) => string): void {
    const js = blockly().JavaScript;
    if (js.forBlock) {
        js.forBlock[type] = generator;
    } else {
        (js as unknown as Record<string, unknown>)[type] = generator;
    }
}

function value(block: Block, name: string): string {
    const js = blockly().JavaScript;
    return js.valueToCode(block, name, js.ORDER_ATOMIC ?? 0);
}

function target(block: Block): string {
    return `'${ADAPTER}${(block.getFieldValue('INSTANCE') ?? '.0').replace(/[^.\d]/g, '')}'`;
}

function warnOnError(command: string): string {
    return `function (result) {\n    if (!result || !result.ok) {\n        log('${ADAPTER} ${command}: ' + (result && result.error ? result.error : 'no answer'), 'warn');\n    }\n}`;
}

function message(entries: [string, string][]): string {
    return `{ ${entries
        .filter(([, code]) => code !== '')
        .map(([key, code]) => `${key}: ${code}`)
        .join(', ')} }`;
}

function head(block: Block, word: string): void {
    const env = blockly();
    block
        .appendDummyInput('INSTANCE')
        .appendField(t(word))
        .appendField(new env.FieldDropdown(instanceOptions()), 'INSTANCE');
    block.appendValueInput('TAG').setCheck('String').appendField(t('oepl_tag'));
}

function finish(block: Block, tooltip: string): void {
    const env = blockly();
    block.setInputsInline(false);
    block.setPreviousStatement(true, null);
    block.setNextStatement(true, null);
    block.setColour(env.Sendto.HUE);
    block.setTooltip(t(tooltip));
    block.setHelpUrl(t('oepl_help'));
}

function shadowText(name: string, text = ''): string {
    return `<value name="${name}"><shadow type="text"><field name="TEXT">${text}</field></shadow></value>`;
}

function shadowNumber(name: string, number: number): string {
    return `<value name="${name}"><shadow type="math_number"><field name="NUM">${number}</field></shadow></value>`;
}

function toolbox(type: string, inner: string): string {
    return `<block type="${type}"><field name="INSTANCE">.0</field>${inner}</block>`;
}

function paramsCode(block: Block, send: (params: string) => string): string {
    const params = value(block, 'PARAMS');
    if (params === '') {
        return send('{}');
    }
    return `(async function () {\n    var params;\n    try {\n        params = JSON.parse(${params} || '{}');\n    } catch (e) {\n        log('${ADAPTER}: parameters are not valid JSON', 'warn');\n        return;\n    }\n    ${send('params')}\n})();\n`;
}

function installNotice(env: BlocklyEnv): void {
    env.Sendto.blocks.oepl_notice = toolbox(
        'oepl_notice',
        `${shadowText('TAG')}${shadowText('TEXT')}${shadowNumber('SECONDS', 120)}<field name="LED">FALSE</field>`,
    );
    env.Blocks.oepl_notice = {
        init(this: Block) {
            head(this, 'oepl_notice');
            this.appendValueInput('TEXT').setCheck('String').appendField(t('oepl_notice_text'));
            this.appendValueInput('TITLE').setCheck('String').appendField(t('oepl_notice_title'));
            this.appendValueInput('ICON').setCheck('String').appendField(t('oepl_notice_icon'));
            this.appendValueInput('SECONDS').setCheck('Number').appendField(t('oepl_notice_seconds'));
            this.appendDummyInput('LED')
                .appendField(t('oepl_notice_led'))
                .appendField(new env.FieldCheckbox('FALSE'), 'LED');
            finish(this, 'oepl_notice_tooltip');
        },
    };
    register('oepl_notice', block => {
        const fields = message([
            ['tag', value(block, 'TAG')],
            ['text', value(block, 'TEXT')],
            ['title', value(block, 'TITLE')],
            ['icon', value(block, 'ICON')],
            ['seconds', value(block, 'SECONDS')],
            ['led', block.getFieldValue('LED') === 'TRUE' ? 'true' : ''],
        ]);
        return `sendTo(${target(block)}, 'notice', ${fields}, ${warnOnError('notice')});\n`;
    });

    env.Sendto.blocks.oepl_notice_end = toolbox('oepl_notice_end', shadowText('TAG'));
    env.Blocks.oepl_notice_end = {
        init(this: Block) {
            head(this, 'oepl_notice_end');
            finish(this, 'oepl_notice_end_tooltip');
        },
    };
    register(
        'oepl_notice_end',
        block =>
            `sendTo(${target(block)}, 'noticeEnd', ${message([['tag', value(block, 'TAG')]])}, ${warnOnError('noticeEnd')});\n`,
    );
}

function installPage(env: BlocklyEnv): void {
    env.Sendto.blocks.oepl_page = toolbox(
        'oepl_page',
        `<field name="TARGET">next</field>${shadowText('TAG')}${shadowNumber('PAGE', 2)}`,
    );
    env.Blocks.oepl_page = {
        init(this: Block) {
            head(this, 'oepl_page');
            this.appendValueInput('PAGE')
                .setCheck('Number')
                .appendField(
                    new env.FieldDropdown([
                        [t('oepl_page_next'), 'next'],
                        [t('oepl_page_prev'), 'prev'],
                        [t('oepl_page_home'), 'home'],
                        [t('oepl_page_number'), 'number'],
                    ]),
                    'TARGET',
                );
            finish(this, 'oepl_page_tooltip');
        },
    };
    register('oepl_page', block => {
        const choice = block.getFieldValue('TARGET') ?? 'next';
        const page = choice === 'number' ? value(block, 'PAGE') || '1' : `'${choice.replace(/[^a-z]/g, '')}'`;
        return `sendTo(${target(block)}, 'page', ${message([
            ['tag', value(block, 'TAG')],
            ['page', page],
        ])}, ${warnOnError('page')});\n`;
    });
}

function installSend(env: BlocklyEnv): void {
    env.Sendto.blocks.oepl_send = toolbox('oepl_send', shadowText('TAG'));
    env.Blocks.oepl_send = {
        init(this: Block) {
            head(this, 'oepl_send');
            this.appendValueInput('LAYOUT').setCheck('String').appendField(t('oepl_layout'));
            this.appendValueInput('PARAMS').setCheck('String').appendField(t('oepl_params'));
            finish(this, 'oepl_send_tooltip');
        },
    };
    register('oepl_send', block => {
        const tag = value(block, 'TAG');
        const layout = value(block, 'LAYOUT');
        if (layout === '') {
            return `sendTo(${target(block)}, 'send', ${message([['tag', tag]])}, ${warnOnError('send')});\n`;
        }
        const inner = paramsCode(
            block,
            params =>
                `if (layout) {\n    sendTo(${target(block)}, 'render', ${message([
                    ['tag', tag],
                    ['layout', 'layout'],
                    ['params', params],
                ])}, ${warnOnError('render')});\n} else {\n    sendTo(${target(block)}, 'send', ${message([['tag', tag]])}, ${warnOnError('send')});\n}\n`,
        );
        return `(async function (layout) {\n${inner}})(${layout});\n`;
    });

    env.Sendto.blocks.oepl_assign = toolbox('oepl_assign', `${shadowText('TAG')}${shadowText('LAYOUT')}`);
    env.Blocks.oepl_assign = {
        init(this: Block) {
            head(this, 'oepl_assign');
            this.appendValueInput('LAYOUT').setCheck('String').appendField(t('oepl_layout_id'));
            this.appendValueInput('PARAMS').setCheck('String').appendField(t('oepl_params'));
            finish(this, 'oepl_assign_tooltip');
        },
    };
    register('oepl_assign', block =>
        paramsCode(
            block,
            params =>
                `sendTo(${target(block)}, 'setAssignment', ${message([
                    ['tag', value(block, 'TAG')],
                    ['source', `'layout'`],
                    ['layout', value(block, 'LAYOUT') || `''`],
                    ['params', params],
                ])}, ${warnOnError('setAssignment')});\n`,
        ),
    );
}

function installLed(env: BlocklyEnv): void {
    env.Sendto.blocks.oepl_led = toolbox(
        'oepl_led',
        `${shadowText('TAG')}${shadowText('COLOR', '#ff0000')}${shadowNumber('COUNT', 3)}${shadowNumber('REPEATS', 1)}`,
    );
    env.Blocks.oepl_led = {
        init(this: Block) {
            head(this, 'oepl_led');
            this.appendValueInput('COLOR').setCheck('String').appendField(t('oepl_led_color'));
            this.appendValueInput('COUNT').setCheck('Number').appendField(t('oepl_led_count'));
            this.appendValueInput('REPEATS').setCheck('Number').appendField(t('oepl_led_repeats'));
            finish(this, 'oepl_led_tooltip');
        },
    };
    register(
        'oepl_led',
        block =>
            `sendTo(${target(block)}, 'led', ${message([
                ['tag', value(block, 'TAG')],
                ['color', value(block, 'COLOR')],
                ['count', value(block, 'COUNT')],
                ['repeats', value(block, 'REPEATS')],
            ])}, ${warnOnError('led')});\n`,
    );

    env.Sendto.blocks.oepl_tag_cmd = toolbox('oepl_tag_cmd', `<field name="CMD">refresh</field>${shadowText('TAG')}`);
    env.Blocks.oepl_tag_cmd = {
        init(this: Block) {
            head(this, 'oepl_tag_cmd');
            this.appendDummyInput('CMD').appendField(
                new env.FieldDropdown([
                    [t('oepl_cmd_refresh'), 'refresh'],
                    [t('oepl_cmd_clear'), 'clear'],
                    [t('oepl_cmd_reboot'), 'reboot'],
                    [t('oepl_cmd_scan'), 'scan'],
                    [t('oepl_cmd_deepsleep'), 'deepsleep'],
                ]),
                'CMD',
            );
            finish(this, 'oepl_tag_cmd_tooltip');
        },
    };
    register(
        'oepl_tag_cmd',
        block =>
            `sendTo(${target(block)}, 'tagCmd', ${message([
                ['tag', value(block, 'TAG')],
                ['cmd', `'${(block.getFieldValue('CMD') ?? 'refresh').replace(/[^a-z]/g, '')}'`],
            ])}, ${warnOnError('tagCmd')});\n`,
    );
}

function variableName(id: string): string {
    const js = blockly().JavaScript;
    if (js.getVariableName) {
        return js.getVariableName(id);
    }
    return js.nameDB_ ? js.nameDB_.getName(id, 'VARIABLE') : id;
}

function installTagImage(env: BlocklyEnv): void {
    env.Sendto.blocks.oepl_tag_image = toolbox(
        'oepl_tag_image',
        `${shadowText('TAG')}${shadowNumber('SCALE', 2)}<field name="VAR">oeplImage</field>`,
    );
    env.Blocks.oepl_tag_image = {
        init(this: Block) {
            head(this, 'oepl_tag_image');
            this.appendValueInput('SCALE').setCheck('Number').appendField(t('oepl_scale'));
            this.appendDummyInput('VAR')
                .appendField(t('oepl_store_in'))
                .appendField(new env.FieldVariable('oeplImage'), 'VAR');
            this.appendStatementInput('DO').appendField(t('oepl_then'));
            finish(this, 'oepl_tag_image_tooltip');
        },
    };
    register('oepl_tag_image', block => {
        const variable = variableName(block.getFieldValue('VAR') ?? '');
        const then = blockly().JavaScript.statementToCode(block, 'DO');
        return `sendTo(${target(block)}, 'getTagImage', ${message([
            ['tag', value(block, 'TAG')],
            ['scale', value(block, 'SCALE')],
        ])}, async function (result) {\n    ${variable} = result && result.ok ? result.path : '';\n    if (!result || !result.ok) {\n        log('${ADAPTER} getTagImage: ' + (result && result.error ? result.error : 'no answer'), 'warn');\n    }\n${then}});\n`;
    });
}

/** Registers the blocks of the adapter in the category sendTo of the javascript adapter. */
export function installBlocks(): void {
    const env = blockly();
    installNotice(env);
    installPage(env);
    installSend(env);
    installLed(env);
    installTagImage(env);
}

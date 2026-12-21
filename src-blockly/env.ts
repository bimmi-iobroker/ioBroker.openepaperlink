/** A block of the workspace, as far as the blocks of this adapter use it. */
export interface Block {
    getFieldValue(name: string): string | null;
    appendDummyInput(name?: string): Input;
    appendValueInput(name: string): Input;
    appendStatementInput(name: string): Input;
    setInputsInline(inline: boolean): void;
    setPreviousStatement(on: boolean, check?: null): void;
    setNextStatement(on: boolean, check?: null): void;
    setColour(colour: number | string): void;
    setTooltip(text: string): void;
    setHelpUrl(url: string): void;
}

/** An input of a block. */
export interface Input {
    appendField(field: unknown, name?: string): Input;
    setCheck(check: string | string[] | null): Input;
}

/** The JavaScript generator the javascript adapter provides as `Blockly.JavaScript`. */
export interface Generator {
    valueToCode(block: Block, name: string, order: number): string;
    statementToCode(block: Block, name: string): string;
    ORDER_ATOMIC?: number;
    forBlock?: Record<string, (block: Block) => string>;
    getVariableName?(id: string): string;
    nameDB_?: { getName(id: string, type: string): string };
}

/** What the javascript adapter offers on `window.Blockly` to the blocks of other adapters. */
export interface BlocklyEnv {
    Blocks: Record<string, { init(this: Block): void }>;
    JavaScript: Generator;
    Sendto: { HUE: number; blocks: Record<string, string> };
    Words: Record<string, Record<string, string>>;
    Translate?: (word: string, lang?: string) => string;
    FieldDropdown: new (options: [string, string][]) => unknown;
    FieldCheckbox: new (value: string) => unknown;
    FieldVariable: new (name: string) => unknown;
}

interface BrowserWindow {
    Blockly: BlocklyEnv;
    main?: { instances?: string[] };
    systemLang?: string;
}

declare const window: BrowserWindow;

/** `window.Blockly` of the editor of the javascript adapter. */
export function blockly(): BlocklyEnv {
    return window.Blockly;
}

/** Instances of the adapter known to the editor. */
export function knownInstances(): string[] {
    return window.main?.instances ?? [];
}

/** Language of the system, as the editor knows it. */
export function systemLanguage(): string {
    return window.systemLang || 'en';
}

import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface ConfigItem {
    type?: string;
    attr?: string;
    items?: ConfigItem[] | Record<string, ConfigItem>;
    validator?: string;
    validatorErrorText?: string;
    validatorNoSaveOnError?: boolean;
}

function findTable(node: ConfigItem | Record<string, ConfigItem>, name: string): ConfigItem | undefined {
    for (const [key, value] of Object.entries(node)) {
        if (!value || typeof value !== 'object') {
            continue;
        }
        const item = value as ConfigItem;
        if (key === `${name}` && item.type === 'table') {
            return item;
        }
        const found = findTable(item, name);
        if (found) {
            return found;
        }
    }
    return undefined;
}

describe('instance settings form (UA-09)', () => {
    const config = JSON.parse(
        readFileSync(join(__dirname, '..', '..', '..', 'admin', 'jsonConfig.json'), 'utf8'),
    ) as ConfigItem;

    it('accepts only a-z, 0-9 and _ as AP key, an empty key too', () => {
        const table = findTable(config, 'aps');
        const column = (table?.items as ConfigItem[] | undefined)?.find(item => item.attr === 'key');
        expect(column?.validator, 'validator of the column key').to.be.a('string');
        expect(column?.validatorNoSaveOnError).to.equal(true);
        expect(column?.validatorErrorText).to.be.a('string');
        const check = new Function(
            'data',
            'originalData',
            'arrayIndex',
            'globalData',
            `return ${column?.validator};`,
        ) as (data: Record<string, unknown>) => boolean;
        for (const key of ['MyAp', 'my ap', 'ap-1']) {
            expect(check({ host: '127.0.0.1', key }), key).to.equal(false);
        }
        for (const key of ['lab', 'ap_1', '']) {
            expect(check({ host: '127.0.0.1', key }), key).to.equal(true);
        }
    });
});

import { textStateIds } from './format';
import type { Layout } from './model';
import { isStateId, PARAM_PLACEHOLDER } from './params';
import { passwordStateParam, qrPasswords, secretParamKeys, secretStateIds } from './qr';

/**
 * True when a secret parameter or the state of a password is used anywhere but as the password of a code. It has no
 * value there.
 *
 * @param layout - layout, instantiated or not
 * @param params - parameter values that may contain placeholders themselves
 */
export function secretOutsideCode(layout: Layout, params: Record<string, unknown> = {}): boolean {
    const keys = new Set(secretParamKeys(layout));
    const states = new Set(secretStateIds(layout.elements));
    const stateParams = new Set(
        qrPasswords(layout.elements).flatMap(text => {
            const key = passwordStateParam(text);
            return key === undefined ? [] : [key];
        }),
    );
    if (keys.size === 0 && states.size === 0 && stateParams.size === 0) {
        return false;
    }
    const found = (value: unknown, field?: string, parent?: string): boolean => {
        if (typeof value === 'string') {
            if (field === 'password' && parent === 'qr') {
                return false;
            }
            return (
                [...value.matchAll(PARAM_PLACEHOLDER)].some(match => keys.has(match[1]) || stateParams.has(match[1])) ||
                (field === 'param' && keys.has(value)) ||
                (field === 'state' && states.has(value)) ||
                textStateIds(value).some(id => states.has(id))
            );
        }
        if (Array.isArray(value)) {
            return value.some(item => found(item));
        }
        return (
            typeof value === 'object' &&
            value !== null &&
            Object.entries(value).some(([key, item]) => found(item, key, field))
        );
    };
    const { name, background, elements } = layout;
    const given = Object.entries(params).filter(([key]) => !keys.has(key));
    return found({ name, background, elements }) || given.some(([, value]) => found(value));
}

/**
 * Layout as it may be stored: secret parameters are marked and have neither a default nor test values, the states of
 * passwords no test values. Returns the same object when the layout has no secrets.
 *
 * @param layout - layout, not changed
 */
export function cleanSecrets(layout: Layout): Layout {
    const keys = secretParamKeys(layout);
    const drop = new Set([
        ...keys.flatMap(key => [`param.${key}`, `{{param.${key}}}`]),
        ...secretStateIds(layout.elements),
    ]);
    const own = layout.testValues ?? {};
    for (const text of qrPasswords(layout.elements)) {
        const key = passwordStateParam(text);
        if (key !== undefined) {
            drop.add(`{{param.${key}}}`);
            if (!isStateId(own[`param.${key}`])) {
                drop.add(`param.${key}`);
            }
        }
    }
    if (drop.size === 0) {
        return layout;
    }
    const result: Layout = { ...layout };
    if (layout.params) {
        result.params = layout.params.map(def => {
            if (!keys.includes(def.key)) {
                return def;
            }
            const { default: _dropped, ...rest } = def;
            return { ...rest, secret: true };
        });
    }
    if (layout.testValues) {
        result.testValues = Object.fromEntries(Object.entries(own).filter(([key]) => !drop.has(key)));
    }
    return result;
}

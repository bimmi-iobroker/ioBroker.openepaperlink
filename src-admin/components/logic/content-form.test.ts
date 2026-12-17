import { expect } from 'chai';
import type { ContentCardView, TagSettings } from '../../../src/lib/ui/ui-types';
import {
    LAYOUT_CHOICE,
    LUT_OPTIONS,
    contentChoices,
    TAG_COMMAND_LABELS,
    buildModeConfig,
    changedTagFields,
    initialValues,
    layoutReadError,
    normalizeCard,
    normalizeParam,
    paramKind,
    parseLayoutParams,
    rotationLabel,
    rotationOptions,
    validateParam,
    validateValues,
} from './content-form';

const CARD: ContentCardView = {
    id: 4,
    name: 'Current weather',
    param: [
        { key: 'location', name: 'Location', type: 'geoselect' },
        { key: 'interval', name: 'Interval', type: 'int' },
        { key: 'units', name: 'Units', type: 'select', options: { 0: '-metric', 1: 'imperial' } },
        { key: 'version', name: 'Version', type: 'ro' },
        { key: 'channel', name: 'Channel', type: 'chanselect' },
        { key: 'file', name: 'File', type: 'jpgfile' },
        { key: 'other', name: 'Other', type: 'colorpicker' },
    ],
};

const SETTINGS: TagSettings = {
    alias: 'Kitchen',
    contentMode: 4,
    modeConfig: { location: 'Town', interval: 30, units: '1' },
    rotate: 0,
    lut: 0,
    invert: 0,
};

describe('content-form', () => {
    describe('paramKind', () => {
        it('maps the AP parameter types to form kinds', () => {
            expect(paramKind('text')).to.equal('text');
            expect(paramKind('int')).to.equal('int');
            expect(paramKind('select')).to.equal('select');
            expect(paramKind('ro')).to.equal('ro');
            expect(paramKind('geoselect')).to.equal('text');
            expect(paramKind('jpgfile')).to.equal('text');
            expect(paramKind('jsonfile')).to.equal('text');
            expect(paramKind('binfile')).to.equal('text');
            expect(paramKind('chanselect')).to.equal('number');
            expect(paramKind('something-new')).to.equal('text');
        });
    });

    describe('normalizeParam', () => {
        it('takes the option with a leading "-" as default and strips the marker', () => {
            const param = normalizeParam(CARD.param[2]);
            expect(param.kind).to.equal('select');
            expect(param.defaultValue).to.equal('0');
            expect(param.options).to.deep.equal([
                { value: '0', label: 'metric' },
                { value: '1', label: 'imperial' },
            ]);
        });

        it('uses the first option as default when none is marked', () => {
            const param = normalizeParam({ key: 'k', name: 'K', type: 'select', options: { a: 'A', b: 'B' } });
            expect(param.defaultValue).to.equal('a');
        });

        it('uses an empty default for other kinds', () => {
            expect(normalizeParam(CARD.param[0])).to.include({ key: 'location', kind: 'text', defaultValue: '' });
        });

        it('normalizes a whole card', () => {
            const card = normalizeCard(CARD);
            expect(card.id).to.equal(4);
            expect(card.params.map(p => p.kind)).to.deep.equal([
                'text',
                'int',
                'select',
                'ro',
                'number',
                'text',
                'text',
            ]);
        });
    });

    describe('values', () => {
        const params = normalizeCard(CARD).params;

        it('fills the form from the stored config and defaults', () => {
            expect(initialValues(params, SETTINGS.modeConfig)).to.deep.equal({
                location: 'Town',
                interval: '30',
                units: '1',
                version: '',
                channel: '',
                file: '',
                other: '',
            });
            expect(initialValues(params, null).units).to.equal('0');
        });

        it('serializes nested values as JSON', () => {
            expect(initialValues(params, { location: { lat: 1 } }).location).to.equal('{"lat":1}');
        });

        it('validates whole numbers, numbers and select values', () => {
            const [, interval, units, , channel] = params;
            expect(validateParam(interval, '15')).to.equal(null);
            expect(validateParam(interval, '-3')).to.equal(null);
            expect(validateParam(interval, '1.5')).to.equal('Whole number required');
            expect(validateParam(interval, 'abc')).to.equal('Whole number required');
            expect(validateParam(interval, '')).to.equal(null);
            expect(validateParam(channel, '11')).to.equal(null);
            expect(validateParam(channel, 'x')).to.equal('Number required');
            expect(validateParam(units, '1')).to.equal(null);
            expect(validateParam(units, '7')).to.equal('Invalid choice');
            expect(validateParam(params[0], 'anything')).to.equal(null);
        });

        it('collects errors per key', () => {
            expect(validateValues(params, { interval: 'x', units: '0', channel: '' })).to.deep.equal({
                interval: 'Whole number required',
            });
        });

        it('builds the mode config with every parameter as string', () => {
            const values = initialValues(params, SETTINGS.modeConfig);
            values.interval = ' 45 ';
            expect(buildModeConfig(params, values)).to.deep.equal({
                location: 'Town',
                interval: '45',
                units: '1',
                version: '',
                channel: '',
                file: '',
                other: '',
            });
        });
    });

    describe('changedTagFields', () => {
        it('returns nothing when nothing changed', () => {
            expect(changedTagFields(SETTINGS, { ...SETTINGS, modeConfig: { ...SETTINGS.modeConfig } })).to.deep.equal(
                {},
            );
        });

        it('treats numbers and their string form as equal in the mode config', () => {
            expect(
                changedTagFields(SETTINGS, {
                    ...SETTINGS,
                    modeConfig: { location: 'Town', interval: '30', units: '1' },
                }),
            ).to.deep.equal({});
        });

        it('returns only the changed scalar fields', () => {
            expect(changedTagFields(SETTINGS, { ...SETTINGS, alias: 'Pantry', rotate: 2 })).to.deep.equal({
                alias: 'Pantry',
                rotate: 2,
            });
        });

        it('returns the mode config when a parameter changed', () => {
            const edited = { ...SETTINGS, modeConfig: { ...SETTINGS.modeConfig, interval: '60' } };
            expect(changedTagFields(SETTINGS, edited)).to.deep.equal({ modeConfig: edited.modeConfig });
        });

        it('always sends the mode config with a new content mode', () => {
            const edited = { ...SETTINGS, contentMode: 1, modeConfig: { ...SETTINGS.modeConfig } };
            expect(changedTagFields(SETTINGS, edited)).to.deep.equal({ contentMode: 1, modeConfig: edited.modeConfig });
        });
    });

    describe('rotation and LUT', () => {
        it('labels the rotations in degrees', () => {
            expect([0, 1, 2, 3].map(rotationLabel)).to.deep.equal(['0°', '90°', '180°', '270°']);
        });

        it('names the mounting directions of a turned layout in words, broken rotations stay in degrees', () => {
            expect(rotationOptions([1, 0, 2], true).map(option => option.label)).to.deep.equal([
                '90°',
                'Counterclockwise (right edge up)',
                'Clockwise (left edge up)',
            ]);
        });

        it('offers only the allowed rotations', () => {
            expect(rotationOptions([0, 2])).to.deep.equal([
                { value: 0, label: '0°' },
                { value: 2, label: '180°' },
            ]);
        });

        it('offers the four LUT values', () => {
            expect(LUT_OPTIONS.map(o => o.value)).to.deep.equal([0, 1, 2, 3]);
        });

        it('has a label for every tag command', () => {
            expect(Object.keys(TAG_COMMAND_LABELS)).to.have.length(10);
            expect(TAG_COMMAND_LABELS.refresh).to.equal('Redraw');
            expect(TAG_COMMAND_LABELS.del).to.equal('Delete');
        });
    });

    describe('parseLayoutParams', () => {
        it('accepts JSON objects and an empty text', () => {
            expect(parseLayoutParams('{"a": 1}')).to.deep.equal({ ok: true, value: { a: 1 } });
            expect(parseLayoutParams('   ')).to.deep.equal({ ok: true, value: {} });
        });

        it('rejects invalid JSON, arrays and scalars', () => {
            expect(parseLayoutParams('{a: 1}')).to.deep.equal({ ok: false, error: 'Invalid JSON' });
            expect(parseLayoutParams('[1]')).to.deep.equal({ ok: false, error: 'A JSON object is required' });
            expect(parseLayoutParams('null')).to.deep.equal({ ok: false, error: 'A JSON object is required' });
            expect(parseLayoutParams('5')).to.deep.equal({ ok: false, error: 'A JSON object is required' });
        });
    });
});

describe('layoutReadError', () => {
    const t = (key: string, ...args: (string | number)[]): string =>
        args.reduce<string>((text, arg) => text.replace('%s', String(arg)), `T:${key}`);

    it('is empty for a read layout and names the error of the answer otherwise', () => {
        expect(layoutReadError(t, { id: 'kitchen', answer: { ok: true } })).to.equal('');
        expect(layoutReadError(t, { id: 'kitchen', answer: { ok: false, error: 'invalid layout id' } })).to.equal(
            'T:Layout could not be read: invalid layout id',
        );
        expect(layoutReadError(t, { id: 'kitchen', answer: { ok: false } })).to.equal(
            'T:Layout could not be read: T:Unknown error',
        );
    });
});

describe('layoutReadError for a missing layout (UA-10)', () => {
    const t = (key: string, ...args: (string | number)[]): string =>
        args.reduce<string>((text, arg) => text.replace('%s', String(arg)), `T:${key}`);

    it('asks for another layout instead of the raw error', () => {
        expect(
            layoutReadError(t, {
                id: 'kitchen',
                answer: { ok: false, code: 'notFound', error: 'layout kitchen not found' },
            }),
        ).to.equal('T:The assigned layout "kitchen" does not exist any more. Please choose another one.');
    });
});

describe('content type menu', () => {
    const cards = [
        { id: 0, name: 'Image', desc: '', params: [] },
        { id: 4, name: 'Weather', desc: '', params: [] },
    ];

    it('lists the layout of the adapter first, then a heading and the content modes of the AP (UA-13)', () => {
        expect(contentChoices(cards, 4, '')).to.deep.equal([
            { kind: 'layout' },
            { kind: 'header' },
            { kind: 'card', value: '0', name: 'Image' },
            { kind: 'card', value: '4', name: 'Weather' },
        ]);
        expect(LAYOUT_CHOICE).to.equal('layout');
    });

    it('keeps a current content mode that is not among the cards', () => {
        expect(contentChoices(cards, 26, 'Remote')[2]).to.deep.equal({ kind: 'card', value: '26', name: 'Remote' });
    });
});

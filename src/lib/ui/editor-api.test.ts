import { expect } from 'chai';
import { ParamError } from '../../../packages/render/src/params';
import { QR_EXAMPLE_PASSWORD } from '../../../packages/render/src/qr';
import { EditorApi, loadSymbolCatalog, type EditorHost } from './editor-api';
import { checkLayout } from './layout-api';

describe('Editor API', () => {
    it('renderPreview answers parameter errors with code "params" and the problems', async () => {
        const host = {
            content: {
                preview: () => Promise.reject(new ParamError([{ key: 'value', reason: 'missing' }])),
            },
        } as unknown as EditorHost;
        const answer = await new EditorApi(host).handle('renderPreview', {
            layout: { elements: [] },
            size: { w: 296, h: 128 },
        });
        expect(answer).to.include({ ok: false, code: 'params' });
        expect(answer?.error).to.equal('parameters not usable: parameter value: value is missing');
        expect(answer?.problems).to.deep.equal([{ key: 'value', reason: 'missing' }]);
    });

    it('draws a layout with the example password of the editor, although no layout is stored with one', async () => {
        const drawn: unknown[] = [];
        const host = {
            content: {
                previewSetup: (input: unknown) => {
                    drawn.push(input);
                    return Promise.resolve({ setup: {}, fontSources: {}, images: {} });
                },
                preview: (input: unknown) => {
                    drawn.push(input);
                    return Promise.resolve({ fonts: {}, states: {}, missingFonts: [], result: {} });
                },
            },
        } as unknown as EditorHost;
        const qr = { kind: 'wifi', ssid: 'Beispiel-Gast', password: QR_EXAMPLE_PASSWORD };
        const layout = {
            schema: 1,
            id: 'guest',
            elements: [{ type: 'image', x: 0, y: 0, w: 120, h: 120, adapter: 'a', path: '', qr }],
        };
        for (const command of ['previewSetup', 'renderPreview']) {
            const answer = await new EditorApi(host).handle(command, { layout, size: { w: 296, h: 128 } });
            expect(answer?.error, command).to.equal(undefined);
            expect(answer?.ok, command).to.equal(true);
        }
        expect(drawn).to.have.length(2);
        expect(checkLayout(layout).join()).to.contain('plain password');
    });

    it('shares one symbol catalogue with getSymbols', async () => {
        const catalog = await loadSymbolCatalog();
        expect(Object.keys(catalog)).to.include.members(['oepl-mdi.ttf', 'weathericons.ttf']);
        const answer = await new EditorApi({} as EditorHost).handle('getSymbols', {});
        expect(answer?.symbols).to.equal(catalog);
    });

    it('keeps font, name and code in getSymbols and adds groups and search terms', async () => {
        const answer = (await new EditorApi({} as EditorHost).handle('getSymbols', {})) as unknown as {
            symbols: Record<string, Record<string, number>>;
            groups: { id: string; names: string[] }[];
            terms: { mdi: Record<string, string>; weather: Record<string, string> };
        };
        expect(answer.symbols['oepl-mdi.ttf'].home).to.equal(0xe000);
        expect(answer.symbols['oepl-mdi-3.ttf'].home).to.equal(0xe000);
        expect(answer.symbols['oepl-mdi-3.ttf'].cat).to.be.within(0xe001, 0xf8ff);
        expect(answer.symbols['oepl-mdi.ttf'].cat).to.equal(undefined);
        expect(answer.terms.mdi.cat).to.include('Katze');
        expect(answer.terms.weather['day-sunny']).to.be.a('string');
        expect(answer.groups.find(group => group.id === 'animals')?.names).to.include('cat');
    });
});

import { expect } from 'chai';
import { ParamError } from '../../../packages/render/src/params';
import { EditorApi, loadSymbolCatalog, type EditorHost } from './editor-api';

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

    it('shares one symbol catalogue with getSymbols', async () => {
        const catalog = await loadSymbolCatalog();
        expect(Object.keys(catalog)).to.include.members(['oepl-mdi.ttf', 'weathericons.ttf']);
        const answer = await new EditorApi({} as EditorHost).handle('getSymbols', {});
        expect(answer?.symbols).to.equal(catalog);
    });
});

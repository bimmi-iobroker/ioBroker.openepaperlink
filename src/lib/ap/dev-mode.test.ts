import { expect } from 'chai';
import { checkDevMode } from './dev-mode';

describe('development start mode', () => {
    it('is off without OEPL_DEV_MODE', () => {
        expect(checkDevMode({}, ['192.0.2.1'])).to.deep.equal({ mode: 'off' });
    });

    it('accepts mock mode only when every AP is on 127.0.0.1', () => {
        expect(checkDevMode({ OEPL_DEV_MODE: 'mock' }, ['127.0.0.1:18081', '127.0.0.1:18082'])).to.deep.equal({
            mode: 'mock',
        });
        const refused = checkDevMode({ OEPL_DEV_MODE: 'mock' }, ['127.0.0.1:18081', '192.0.2.71']);
        expect(refused.mode).to.equal('mock');
        expect(refused.error).to.include('192.0.2.71');
        expect(checkDevMode({ OEPL_DEV_MODE: 'mock' }, ['localhost:18081']).error).to.be.a('string');
        expect(checkDevMode({ OEPL_DEV_MODE: 'mock' }, []).error).to.be.a('string');
    });

    it('accepts real mode only with an active write guard that blocks every AP setting', () => {
        expect(
            checkDevMode({ OEPL_DEV_MODE: 'echt', OEPL_WRITE_ALLOWLIST: '0000AA000000000E', OEPL_APCFG_ALLOW: '' }, [
                '192.0.2.70',
            ]),
        ).to.deep.equal({ mode: 'echt' });
        expect(checkDevMode({ OEPL_DEV_MODE: 'echt', OEPL_APCFG_ALLOW: '' }, ['192.0.2.70']).error).to.be.a('string');
        expect(
            checkDevMode({ OEPL_DEV_MODE: 'echt', OEPL_WRITE_ALLOWLIST: '0000AA000000000E' }, ['192.0.2.70']).error,
        ).to.be.a('string');
        expect(
            checkDevMode({ OEPL_DEV_MODE: 'echt', OEPL_WRITE_ALLOWLIST: 'X', OEPL_APCFG_ALLOW: 'alias' }, []).error,
        ).to.be.a('string');
    });

    it('refuses unknown modes', () => {
        expect(checkDevMode({ OEPL_DEV_MODE: 'live' }, []).error).to.be.a('string');
    });

    it('switches the layout limits off only in real mode', () => {
        const real = {
            OEPL_DEV_MODE: 'echt',
            OEPL_WRITE_ALLOWLIST: '0000AA000000000E',
            OEPL_APCFG_ALLOW: '',
            OEPL_DEV_NO_LAYOUT_LIMITS: '1',
        };
        expect(checkDevMode(real, ['192.0.2.70'])).to.deep.equal({ mode: 'echt', noLayoutLimits: true });
        expect(checkDevMode({ ...real, OEPL_DEV_NO_LAYOUT_LIMITS: undefined }, ['192.0.2.70']).noLayoutLimits).to.equal(
            undefined,
        );
        expect(
            checkDevMode({ OEPL_DEV_MODE: 'mock', OEPL_DEV_NO_LAYOUT_LIMITS: '1' }, ['127.0.0.1:18081']).error,
        ).to.be.a('string');
        expect(checkDevMode({ OEPL_DEV_NO_LAYOUT_LIMITS: '1' }, ['192.0.2.70']).error).to.be.a('string');
    });
});

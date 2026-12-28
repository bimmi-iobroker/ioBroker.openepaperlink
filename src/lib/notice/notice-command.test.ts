import { expect } from 'chai';
import { acknowledgedNotice } from './notice-command';

const VALUE = 'Kanarienvogel-4711';
const secret = (): Promise<boolean> => Promise.resolve(true);
const open = (): Promise<boolean> => Promise.resolve(false);

describe('acknowledged value of cmd.notice', () => {
    const command = JSON.stringify({ title: 'Guests', layout: 'wifi', params: { password: VALUE } });

    it('leaves out the parameters of a layout with a secret', async () => {
        expect(await acknowledgedNotice(command, secret)).to.equal('{"title":"Guests","layout":"wifi"}');
    });

    it('confirms everything else as it came', async () => {
        expect(await acknowledgedNotice(command, open)).to.equal(command);
        const plain = '{"title":"a", "text":"b"}';
        expect(await acknowledgedNotice(plain, secret)).to.equal(plain);
        expect(await acknowledgedNotice('Dinner', secret)).to.equal('Dinner');
        expect(await acknowledgedNotice(5, secret)).to.equal(5);
        expect(await acknowledgedNotice(null, secret)).to.equal('');
    });

    it('leaves out a complete layout with a secret, a layout id stays', async () => {
        const layout = { schema: 1, elements: [{ type: 'image', qr: { kind: 'wifi', ssid: 'a', password: VALUE } }] };
        for (const given of [layout, JSON.stringify(layout)]) {
            const text = JSON.stringify({ title: 'Guests', layout: given });
            expect(await acknowledgedNotice(text, secret)).to.equal('{"title":"Guests"}');
            expect(await acknowledgedNotice(text, open)).to.equal(text);
        }
        expect(await acknowledgedNotice(JSON.stringify({ text: 'a', params: { password: VALUE } }), secret)).to.equal(
            '{"text":"a"}',
        );
        const byId = '{"title":"Guests","layout":"wifi"}';
        expect(await acknowledgedNotice(byId, secret)).to.equal(byId);
    });

    it('asks for the layout of the command', async () => {
        const asked: unknown[] = [];
        await acknowledgedNotice(command, layout => {
            asked.push(layout);
            return open();
        });
        expect(asked).to.deep.equal(['wifi']);
    });

    it('confirms unreadable JSON as empty, however it is written', async () => {
        for (const broken of [
            command.slice(0, -1),
            `{title: 'Guests', layout: 'wifi', params: {pw: '${VALUE}'}}`,
            `{"text":"${VALUE}"`,
        ]) {
            expect(await acknowledgedNotice(broken, open), broken).to.equal('');
        }
    });
});

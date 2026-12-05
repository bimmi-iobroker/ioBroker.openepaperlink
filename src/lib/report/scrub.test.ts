import { expect } from 'chai';
import { MAX_TEXT_LENGTH, isAdapterFrame, scrubFilename, scrubText, type KnownValues } from './scrub';

const known: KnownValues = {
    aps: ['ap-kitchen', 'ap-test.example'],
    macs: ['0000021C8E7A3B10'],
    names: ['Kühlschrank links'],
    ids: ['0_userdata.0.Haus.Küche.Temperatur'],
};

describe('scrubText', () => {
    const cases: Array<[string, string, string]> = [
        ['IPv4', 'connect ECONNREFUSED 10.1.2.3:80', 'connect ECONNREFUSED <ip>'],
        ['IPv4 in brackets', 'host [10.0.0.20] down', 'host <ip> down'],
        ['IPv6', 'connect to fe80::1c2:3dff:fe44:5566 failed', 'connect to <ip> failed'],
        ['IPv6 full', 'peer 2001:db8:85a3:0:0:8a2e:370:7334 gone', 'peer <ip> gone'],
        ['MAC with colons', 'tag aa:bb:cc:dd:ee:ff', 'tag <hex>'],
        ['MAC with dashes', 'tag AA-BB-CC-DD-EE-FF', 'tag <hex>'],
        ['16 hex MAC', 'tag 0000021C8E7A3B99 unknown', 'tag <hex> unknown'],
        ['URL', 'GET http://ap.example:8080/imgupload?mac=1 failed', 'GET <url> failed'],
        ['URL ending a sentence', 'see https://example.org/x.', 'see <url>.'],
        ['e-mail', 'mail to someone@example.org', 'mail to <email>'],
        ['ioBroker ID', 'state openepaperlink.0.tags.X.content.state missing', 'state <id> missing'],
        ['system ID', 'object system.adapter.history.0 missing', 'object <id> missing'],
        ['enum ID', 'room enum.rooms.küche_oben', 'room <id>'],
        ['script ID', 'script script.js.example.Weather failed', 'script <id> failed'],
        [
            'unix path',
            'ENOENT: no such file or directory, open /home/user/x/y.json',
            'ENOENT: no such file or directory, open <path>',
        ],
        ['windows path', 'open C:\\Users\\name\\iobroker\\x.json', 'open <path>'],
        ['getaddrinfo', 'getaddrinfo ENOTFOUND myhost', 'getaddrinfo ENOTFOUND <host>'],
        ['local host name', 'no answer from printer.fritz.box', 'no answer from <host>'],
        [
            'quoted text',
            'Unexpected value "Wohnzimmer 21 °C" in field \'title\'',
            'Unexpected value <value> in field <value>',
        ],
        [
            'property name kept',
            "Cannot read properties of undefined (reading 'width')",
            "Cannot read properties of undefined (reading 'width')",
        ],
        ['data URL', 'image data:image/png;base64,iVBORw0KGgo= broken', 'image <data> broken'],
        ['long base64', `blob ${'QUJD'.repeat(12)} end`, 'blob <data> end'],
        ['JSON with nested quotes', 'bad {"a":"b \\"c\\"", "d": {"e": 1}} rest', 'bad <json> rest'],
    ];
    for (const [title, input, output] of cases) {
        it(`scrubs ${title}`, () => {
            expect(scrubText(input)).to.equal(output);
        });
    }

    const kept = [
        'js-controller 7.2.5',
        'node v22.11.0',
        'in main.ts',
        'at 12:34:56',
        'width 296 height 128',
        'TypeError',
        'Maximum call stack size exceeded',
    ];
    for (const text of kept) {
        it(`keeps "${text}"`, () => {
            expect(scrubText(text)).to.equal(text);
        });
    }

    it('replaces known values first, without regard to case', () => {
        expect(scrubText('AP-KITCHEN: tag 0000021c8e7a3b10 (Kühlschrank links)', known)).to.equal(
            '<ap>: tag <mac> (<name>)',
        );
        expect(scrubText('tag 00:00:02:1c:8e:7a:3b:10 left', known)).to.equal('tag <mac> left');
        expect(scrubText('state 0_userdata.0.Haus.Küche.Temperatur gone', known)).to.equal('state <id> gone');
        expect(scrubText('ap ap-test.example offline', known)).to.equal('ap <ap> offline');
        expect(scrubText('via http://ap-kitchen/imgupload, retry', known)).to.equal('via <url>, retry');
    });

    it('replaces configured API keys and key-like texts', () => {
        const key = ['custom', 'secret', 'value', '42'].join('-');
        const google = ['AI', 'za', 'q'.repeat(35)].join('');
        const openai = ['sk', 'proj', 'r'.repeat(30)].join('-');
        expect(scrubText(`failed with ${key} and ${google} or ${openai}`, { ...known, secrets: [key] })).to.equal(
            'failed with <secret> and <secret> or <secret>',
        );
    });

    it('ignores known values that are too short', () => {
        expect(scrubText('a b c', { ...known, names: ['a', 'b'] })).to.equal('a b c');
    });

    it('cuts long texts', () => {
        const result = scrubText('word '.repeat(300));
        expect(result.length).to.equal(MAX_TEXT_LENGTH);
        expect(result.endsWith('…')).to.equal(true);
    });

    it('leaves no personal value in a realistic message', () => {
        const message =
            'Cannot read properties of undefined (reading \'width\') for tag 0000021C8E7A3B10 "Kühlschrank links" ' +
            '(00:00:02:1c:8e:7a:3b:10) via http://10.1.2.3/imgupload on office-host.lan, state ' +
            'openepaperlink.0.tags.0000021C8E7A3B10.content.state, ap 10.1.2.3:80, mail dev@example.org, ' +
            'file /home/dev/oepl/notes.txt';
        const result = scrubText(message, { ...known, aps: ['10.1.2.3'] });
        for (const value of [
            '0000021C8E7A3B10',
            'Kühlschrank',
            '10.1.2.3',
            'office-host',
            'openepaperlink.0',
            'dev@',
            '/home',
        ]) {
            expect(result).to.not.include(value);
        }
        expect(result).to.include("(reading 'width')");
    });
});

describe('scrubText after the code review', () => {
    it('protects only property names that look like code', () => {
        expect(scrubText("Cannot read properties of undefined (reading 'A4C1385F2E7B0011')")).to.equal(
            'Cannot read properties of undefined (reading <value>)',
        );
        expect(scrubText("Cannot read properties of undefined (reading 'a4c1385f2e7b0011')")).to.equal(
            'Cannot read properties of undefined (reading <value>)',
        );
        expect(scrubText("Cannot set properties of undefined (setting 'Max_Mustermann')")).to.equal(
            'Cannot set properties of undefined (setting <value>)',
        );
        expect(scrubText("Cannot read properties of null (reading 'width')")).to.equal(
            "Cannot read properties of null (reading 'width')",
        );
    });

    it('finds hex after an underscore, e-mail addresses with umlauts and keeps this-chains', () => {
        expect(scrubText('tag_00000A1B2C3D4E5F failed')).to.equal('tag_<hex> failed');
        expect(scrubText('mail to jörg@example.org')).to.equal('mail to <email>');
        expect(scrubText('this.host.setState is not a function')).to.equal('this.host.setState is not a function');
    });

    it('works on long input in short time', () => {
        const started = Date.now();
        const result = scrubText(`${'a_'.repeat(20000)} 10.1.2.3`);
        expect(Date.now() - started).to.be.lessThan(1000);
        expect(result.length).to.be.at.most(500);
        expect(scrubText(`${'word '.repeat(799)}10.1.2.345678`)).to.not.match(/10\.1/);
    });
});

describe('scrubFilename', () => {
    const rootOf = (path: string): string | undefined =>
        path.startsWith('/srv/repo/openepaperlink/') ? '/srv/repo/openepaperlink' : undefined;

    it('shortens installed package paths from the last node_modules on', () => {
        expect(scrubFilename('/opt/iobroker/node_modules/iobroker.openepaperlink/src/main.ts', rootOf)).to.equal(
            'iobroker.openepaperlink/src/main.ts',
        );
        expect(
            scrubFilename('/opt/iobroker/node_modules/iobroker.openepaperlink/node_modules/jpeg-js/lib/x.js', rootOf),
        ).to.equal('jpeg-js/lib/x.js');
    });

    it('names a development checkout like the package', () => {
        const name = scrubFilename('/srv/repo/openepaperlink/packages/render/src/text.ts', rootOf);
        expect(name).to.equal('iobroker.openepaperlink/packages/render/src/text.ts');
        expect(isAdapterFrame(name)).to.equal(true);
    });

    it('normalises Windows paths and file URLs', () => {
        expect(
            scrubFilename('C:\\ioBroker\\node_modules\\iobroker.openepaperlink\\build\\main.js', () => undefined),
        ).to.equal('iobroker.openepaperlink/build/main.js');
        expect(scrubFilename('file:///opt/iobroker/node_modules/x/index.js', () => undefined)).to.equal('x/index.js');
    });

    it('keeps Node.js internals and hides other paths', () => {
        expect(scrubFilename('node:internal/process/task_queues', rootOf)).to.equal(
            'node:internal/process/task_queues',
        );
        expect(scrubFilename('/home/someone/script.js', rootOf)).to.equal('<path>');
        expect(scrubFilename('events.js', rootOf)).to.equal('events.js');
        expect(isAdapterFrame('jpeg-js/lib/x.js')).to.equal(false);
    });
});

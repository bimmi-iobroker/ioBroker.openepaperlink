import { expect } from 'chai';
import {
    encodeLedPattern,
    isLedHash,
    LED_DEFAULTS,
    LED_STOP,
    ledHash,
    ledRoundMs,
    parseLedPattern,
    type LedPattern,
} from './led-pattern';

function encoded(value: unknown): string {
    const parsed = parseLedPattern(value);
    if (!parsed.ok) {
        throw new Error(parsed.error);
    }
    return encodeLedPattern(parsed.pattern);
}

describe('LED pattern', () => {
    it('writes the twelve bytes of the firmware', () => {
        expect(encoded('{}')).to.equal('21e0321e0000000000000900');
        expect(encoded({ color: '#00ff00', count: 1, speed: 100, pause: 0, repeats: 1, flash: 1 })).to.equal(
            '111c11000000000000000000',
        );
        expect(
            encoded({ color: ['#ff0000', '#00ff00', '#0000ff'], count: 3, speed: 1500, pause: 25500, repeats: 255 }),
        ).to.equal('21e0f3001cf30003f3fffe00');
        expect(encoded({ color: ['#ff0000', '#0000ff'] })).to.equal('21e0320003321e0000000900');
        expect(encodeLedPattern({ ...LED_DEFAULTS, colors: ['#ffffff'] })).to.match(/^21ff/);
    });

    it('never writes a pattern without end or a permanently lit LED', () => {
        const longest = encoded({ repeats: 255, flash: 10 });
        expect(parseInt(longest.slice(20, 22), 16)).to.equal(254);
        expect(longest[0]).to.equal('a');
    });

    it('rejects what the firmware cannot play', () => {
        for (const value of [
            '',
            'red',
            '[]',
            'null',
            { color: 'red' },
            { color: [] },
            { color: ['#ff0000', '#ff0000', '#ff0000', '#ff0000'] },
            { color: '#000000' },
            { count: 0 },
            { count: 16 },
            { speed: 99 },
            { speed: 1600 },
            { pause: -1 },
            { pause: 25_600 },
            { repeats: 0 },
            { repeats: 256 },
            { flash: 11 },
            { count: true },
            { count: 'two' },
        ]) {
            expect(parseLedPattern(value).ok, JSON.stringify(value)).to.equal(false);
        }
    });

    it('knows the length of a round', () => {
        expect(ledRoundMs(LED_DEFAULTS)).to.equal(3600);
        expect(ledRoundMs({ ...LED_DEFAULTS, colors: ['#ff0000', '#00ff00'], count: 3, speed: 240 })).to.equal(4200);
    });

    it('tells a pattern in `hash` from an image', () => {
        const patterns: unknown[] = [
            {},
            { color: ['#ff0000', '#0000ff'], count: 15, speed: 1500, pause: 25500, flash: 10 },
            { color: ['#ff0000', '#0000ff', '#00ff00'], pause: 100, flash: 1 },
            { color: '#0000ff', pause: 0 },
        ];
        for (const pattern of patterns) {
            expect(isLedHash(`${ledHash(encoded(pattern))}${'0'.repeat(16)}`), JSON.stringify(pattern)).to.equal(true);
        }
        expect(isLedHash(`${ledHash(LED_STOP)}${'0'.repeat(16)}`)).to.equal(true);
        expect(isLedHash('0'.repeat(32))).to.equal(false);
        expect(isLedHash(undefined)).to.equal(false);
        let seed = 1;
        let wrong = 0;
        for (let i = 0; i < 200_000; i++) {
            let hash = '';
            for (let n = 0; n < 4; n++) {
                seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
                hash += ((seed >>> 8) & 0xffff).toString(16).padStart(4, '0');
            }
            wrong += isLedHash(hash) ? 1 : 0;
        }
        expect(wrong).to.equal(0);
    });

    it('never fills the hash with zeros', () => {
        const pattern: LedPattern = { colors: ['#000040'], count: 1, speed: 100, pause: 0, repeats: 1, flash: 1 };
        expect(/[1-9a-f]/.test(ledHash(encodeLedPattern(pattern)))).to.equal(true);
        expect(/[1-9a-f]/.test(ledHash(LED_STOP))).to.equal(true);
    });
});

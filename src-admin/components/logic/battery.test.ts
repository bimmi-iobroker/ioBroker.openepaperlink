import { expect } from 'chai';
import { batteryInfo, formatVoltage } from './battery';

describe('battery', () => {
    it('formats the voltage with two decimals in the UI language', () => {
        expect(formatVoltage(2950, 'de')).to.equal('2,95 V');
        expect(formatVoltage(3000, 'en')).to.equal('3.00 V');
    });

    it('combines percent and voltage', () => {
        const info = batteryInfo({ batteryPercent: 85, batteryMv: 2950, lowBat: false }, 'de');
        expect(info).to.deep.equal({ text: '85 % (2,95 V)', level: 'ok' });
    });

    it('marks a low battery', () => {
        expect(batteryInfo({ batteryPercent: 5, batteryMv: 2300, lowBat: true }, 'en').level).to.equal('low');
    });

    it('handles missing values', () => {
        expect(batteryInfo({ batteryPercent: null, batteryMv: 2600, lowBat: false }, 'en')).to.deep.equal({
            text: '2.60 V',
            level: 'ok',
        });
        expect(batteryInfo({ batteryPercent: 40, batteryMv: null, lowBat: false }, 'en').text).to.equal('40 %');
        expect(batteryInfo({ batteryPercent: null, batteryMv: null, lowBat: false }, 'en')).to.deep.equal({
            text: '',
            level: 'unknown',
        });
    });
});

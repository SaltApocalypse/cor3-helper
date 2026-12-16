import { describe, expect, it } from 'vitest';
import { parseRepairSettings } from './DroneRepairFields.js';

describe('drone repair settings draft', () => {
    it('preserves zero as a valid explicit threshold', () => {
        expect(parseRepairSettings('0', '100')).toEqual({ value: { droneRepairThreshold: 0, droneRepairTarget: 100 } });
    });

    it.each([
        ['', '100', 'threshold'],
        [' ', '100', 'threshold'],
        ['20.5', '100', 'threshold'],
        ['60', '', 'target'],
        ['60', '110', 'target'],
        ['60', '60', 'both'],
        ['80', '70', 'both'],
    ])('rejects threshold %s and target %s', (threshold, target, field) => {
        expect(parseRepairSettings(threshold, target)).toMatchObject({ field });
    });
});

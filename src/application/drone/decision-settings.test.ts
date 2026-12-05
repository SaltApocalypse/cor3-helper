import { describe, expect, it } from 'vitest';
import { droneDecisionAutoActive } from './decision-settings.js';

const base = {
    droneDecisionAutoEnabled: true,
    droneDecisionMode: 'simple' as const,
    droneDecisionPolicy: 'off' as const,
};

describe('droneDecisionAutoActive', () => {
    it('requires the master switch', () => {
        expect(droneDecisionAutoActive({ ...base, droneDecisionPolicy: 'loot' })).toBe(true);
        expect(droneDecisionAutoActive({ ...base, droneDecisionAutoEnabled: false, droneDecisionPolicy: 'loot' })).toBe(false);
    });

    it('requires a rule when the mode is simple', () => {
        expect(droneDecisionAutoActive(base)).toBe(false);
        expect(droneDecisionAutoActive({ ...base, droneDecisionPolicy: 'risk' })).toBe(true);
    });

    it('treats score mode as a rule', () => {
        expect(droneDecisionAutoActive({ ...base, droneDecisionMode: 'score' })).toBe(true);
    });
});

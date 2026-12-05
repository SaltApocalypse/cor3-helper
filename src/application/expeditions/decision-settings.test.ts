import { describe, expect, it } from 'vitest';
import { mercDecisionAutoActive } from './decision-settings.js';

const base = {
    mercDecisionAutoEnabled: true,
    mercDecisionMode: 'simple' as const,
    mercDecisionPolicy: 'off' as const,
};

describe('mercDecisionAutoActive', () => {
    it('requires the master switch', () => {
        expect(mercDecisionAutoActive({ ...base, mercDecisionPolicy: 'loot' })).toBe(true);
        expect(mercDecisionAutoActive({ ...base, mercDecisionAutoEnabled: false, mercDecisionPolicy: 'loot' })).toBe(false);
    });

    it('requires a rule when the mode is simple', () => {
        expect(mercDecisionAutoActive(base)).toBe(false);
        expect(mercDecisionAutoActive({ ...base, mercDecisionPolicy: 'risk' })).toBe(true);
    });

    it('treats score mode as a rule', () => {
        expect(mercDecisionAutoActive({ ...base, mercDecisionMode: 'score' })).toBe(true);
    });
});

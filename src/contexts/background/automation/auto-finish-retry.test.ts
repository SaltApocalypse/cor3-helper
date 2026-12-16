import { describe, expect, it } from 'vitest';
import { nextRetryCheck } from './auto-finish-retry.js';

describe('Auto Finish retry scheduling', () => {
    it('uses the earliest durable check with the guard interval', () => {
        expect(nextRetryCheck([
            { until: 60_000, reason: 'maintenance', resetAt: null },
            { until: 10_000, reason: 'minigame lock', resetAt: null },
        ], 0)).toEqual({ at: 25_000, reason: 'minigame lock' });
    });

    it('pushes an unavailable page check out until the next probe', () => {
        expect(nextRetryCheck([{ until: 10_000, reason: 'minigame window', resetAt: null }], 45_000))
            .toEqual({ at: 45_000, reason: 'minigame window' });
    });

    it('has no scheduled retry without waiting tasks', () => {
        expect(nextRetryCheck([], 45_000)).toBeNull();
    });
});

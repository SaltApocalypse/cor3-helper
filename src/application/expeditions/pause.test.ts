import { describe, expect, it } from 'vitest';
import {
    EXPEDITION_PAUSE_DELAYS_MS,
    isTransientExpeditionFailure,
    nextPauseAttempt,
    pauseDelayMs,
} from './pause.js';

describe('expedition pause backoff', () => {
    it('uses 5, 10 and 20 minute backoff with a 20 minute cap', () => {
        expect(pauseDelayMs(1)).toBe(EXPEDITION_PAUSE_DELAYS_MS[0]);
        expect(pauseDelayMs(2)).toBe(EXPEDITION_PAUSE_DELAYS_MS[1]);
        expect(pauseDelayMs(3)).toBe(EXPEDITION_PAUSE_DELAYS_MS[2]);
        expect(pauseDelayMs(4)).toBe(20 * 60_000);
        expect(pauseDelayMs(99)).toBe(20 * 60_000);
    });

    it('increments attempts from zero safely', () => {
        expect(nextPauseAttempt(0)).toBe(1);
        expect(nextPauseAttempt(2)).toBe(3);
        expect(nextPauseAttempt(Number.NaN)).toBe(1);
    });

    it('classifies network failures as transient', () => {
        expect(isTransientExpeditionFailure('Timed out waiting for expeditions:configure')).toBe(true);
        expect(isTransientExpeditionFailure('No game WebSocket is available')).toBe(true);
        expect(isTransientExpeditionFailure('configured total cost exceeds max price')).toBe(false);
        expect(isTransientExpeditionFailure('insufficient credits')).toBe(false);
    });
});

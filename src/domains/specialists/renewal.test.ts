import { describe, expect, it } from 'vitest';
import type { StashExpansion, StashExpansionOffer } from './model.js';
import {
    currentExpansion,
    isRenewalDue,
    isSameLevelOffer,
    nextRenewalCheckAt,
    offerIsDisabled,
    renewalFailureDelayMs,
    renewalPhase,
    renewalPrice,
    STASH_RENEW_FAILURE_DELAYS_MS,
    STASH_RENEW_GRACE_DELAY_MS,
} from './renewal.js';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');

function expansion(overrides: Partial<StashExpansion> = {}): StashExpansion {
    return {
        specialistId: 's1',
        specialistType: 'ENGINEER',
        kind: 'TEMPORARY',
        level: 2,
        bonusSlots: 40,
        expiresAt: '2026-12-01T13:00:00.000Z',
        gracePeriodEndAt: '2026-12-01T15:00:00.000Z',
        status: 'ACTIVE',
        priceId: 'renew-40',
        credits: 5000,
        ...overrides,
    };
}

function offer(level: number): StashExpansionOffer {
    return {
        specialistId: 's1',
        specialistType: 'ENGINEER',
        kind: 'TEMPORARY',
        level,
        bonusSlots: level * 20,
        status: 'AVAILABLE',
        priceId: `buy-${level}`,
        credits: 2500,
    };
}

describe('stash renewal phase', () => {
    it('distinguishes active, grace and expired', () => {
        expect(renewalPhase(expansion(), NOW)).toBe('active');
        expect(renewalPhase(expansion(), Date.parse('2026-12-01T14:00:00.000Z'))).toBe('grace');
        expect(renewalPhase(expansion(), Date.parse('2026-12-01T16:00:00.000Z'))).toBe('expired');
        expect(renewalPhase(null, NOW)).toBe('none');
    });

    it('marks the grace window as renewal due', () => {
        expect(isRenewalDue(expansion(), NOW)).toBe(false);
        expect(isRenewalDue(expansion(), Date.parse('2026-12-01T14:00:00.000Z'))).toBe(true);
    });

    it('schedules the check shortly after expiry', () => {
        const expiresAt = Date.parse('2026-12-01T13:00:00.000Z');
        expect(nextRenewalCheckAt(expansion(), NOW)).toBe(expiresAt + STASH_RENEW_GRACE_DELAY_MS);
        expect(nextRenewalCheckAt(expansion(), Date.parse('2026-12-01T14:00:00.000Z'))).toBe(Date.parse('2026-12-01T14:00:00.000Z'));
        expect(nextRenewalCheckAt(expansion(), Date.parse('2026-12-01T16:00:00.000Z'))).toBeNull();
    });
});

describe('stash renewal tier rules', () => {
    it('disables lower and same levels while active', () => {
        const current = expansion();
        expect(offerIsDisabled(1, current, NOW)).toBe(true);
        expect(offerIsDisabled(2, current, NOW)).toBe(true);
        expect(offerIsDisabled(3, current, NOW)).toBe(false);
        expect(isSameLevelOffer(2, current, NOW)).toBe(true);
        expect(isSameLevelOffer(3, current, NOW)).toBe(false);
    });

    it('allows all levels after expiry', () => {
        const current = expansion();
        const after = Date.parse('2026-12-01T16:00:00.000Z');
        expect(offerIsDisabled(1, current, after)).toBe(false);
        expect(offerIsDisabled(2, current, after)).toBe(false);
    });

    it('picks the highest live expansion', () => {
        expect(currentExpansion([
            expansion({ level: 1 }),
            expansion({ level: 3 }),
            expansion({ level: 4, expiresAt: '2026-11-01T00:00:00.000Z', gracePeriodEndAt: '2026-11-02T00:00:00.000Z' }),
        ], NOW)?.level).toBe(3);
    });
});

describe('stash renewal price and backoff', () => {
    it('falls back to the same-level offer price', () => {
        expect(renewalPrice(expansion({ priceId: null, credits: null }), [offer(2), offer(3)]))
            .toEqual({ priceId: 'buy-2', credits: 2500 });
    });

    it('uses 5, 10 and 20 minute failure delays', () => {
        expect(renewalFailureDelayMs(1)).toBe(STASH_RENEW_FAILURE_DELAYS_MS[0]);
        expect(renewalFailureDelayMs(2)).toBe(STASH_RENEW_FAILURE_DELAYS_MS[1]);
        expect(renewalFailureDelayMs(3)).toBe(STASH_RENEW_FAILURE_DELAYS_MS[2]);
        expect(renewalFailureDelayMs(9)).toBe(20 * 60_000);
    });
});

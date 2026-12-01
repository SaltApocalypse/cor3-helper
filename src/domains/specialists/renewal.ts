import type { StashExpansion, StashExpansionOffer } from './model.js';

export type StashRenewalPhase = 'none' | 'active' | 'grace' | 'expired';

/** Quick retries after the paid term ends but the game has not exposed grace yet. */
export const STASH_RENEW_WINDOW_RETRY_MS = 60_000;
export const STASH_RENEW_WINDOW_RETRIES = 3;
/** Long retries after a failed renewal (5, 10, 20 minutes). */
export const STASH_RENEW_FAILURE_DELAYS_MS = [5 * 60_000, 10 * 60_000, 20 * 60_000] as const;
/** Low-frequency watch while enabled but no expansion is active. */
export const STASH_RENEW_WATCH_MS = 60 * 60_000;
/** Check slightly after the paid term ends so the game has switched to grace. */
export const STASH_RENEW_GRACE_DELAY_MS = 30_000;

export function parseRenewalTime(value: string | null | undefined): number | null {
    if (!value) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

export function renewalPhase(expansion: StashExpansion | null | undefined, now: number): StashRenewalPhase {
    if (!expansion) return 'none';
    const expiresAt = parseRenewalTime(expansion.expiresAt);
    if (expiresAt === null) return 'expired';
    if (now < expiresAt) return 'active';
    const graceEndsAt = parseRenewalTime(expansion.gracePeriodEndAt);
    return graceEndsAt !== null && now < graceEndsAt ? 'grace' : 'expired';
}

export function isRenewalDue(expansion: StashExpansion | null | undefined, now: number): boolean {
    return renewalPhase(expansion, now) === 'grace';
}

/** The active/grace expansion with the highest level, or null after it expires. */
export function currentExpansion(
    expansions: readonly StashExpansion[],
    now: number,
): StashExpansion | null {
    const live = expansions.filter((expansion) => {
        const phase = renewalPhase(expansion, now);
        return phase === 'active' || phase === 'grace';
    });
    return live.sort((left, right) => right.level - left.level)[0] ?? null;
}

export function nextRenewalCheckAt(
    expansion: StashExpansion | null | undefined,
    now: number,
): number | null {
    const phase = renewalPhase(expansion, now);
    if (phase === 'active') {
        const expiresAt = parseRenewalTime(expansion?.expiresAt);
        return expiresAt === null ? null : expiresAt + STASH_RENEW_GRACE_DELAY_MS;
    }
    if (phase === 'grace') return now;
    return null;
}

export function renewalFailureDelayMs(attempt: number): number {
    const index = Math.min(
        Math.max(0, Math.floor(attempt) - 1),
        STASH_RENEW_FAILURE_DELAYS_MS.length - 1,
    );
    return STASH_RENEW_FAILURE_DELAYS_MS[index] ?? STASH_RENEW_FAILURE_DELAYS_MS[STASH_RENEW_FAILURE_DELAYS_MS.length - 1]!;
}

/**
 * Tier rules while an active/grace expansion exists:
 * - lower levels cannot be bought;
 * - the current level is renewed from the active card, not bought again;
 * - higher levels are upgrades.
 * After the grace period the expansion is treated as gone and all levels are buyable.
 */
export function offerIsDisabled(
    offerLevel: number,
    expansion: StashExpansion | null,
    now: number,
): boolean {
    if (!expansion) return false;
    const phase = renewalPhase(expansion, now);
    if (phase === 'expired' || phase === 'none') return false;
    return offerLevel <= expansion.level;
}

export function isSameLevelOffer(
    offerLevel: number,
    expansion: StashExpansion | null,
    now: number,
): boolean {
    if (!expansion) return false;
    const phase = renewalPhase(expansion, now);
    if (phase === 'expired' || phase === 'none') return false;
    return offerLevel === expansion.level;
}

/**
 * The active card normally carries its renewal price. A same-level offer is a
 * fallback for builds that only expose the price on the offer row.
 */
export function renewalPrice(
    expansion: StashExpansion,
    offers: readonly StashExpansionOffer[],
): { readonly priceId: string; readonly credits: number | null } | null {
    if (expansion.priceId) return { priceId: expansion.priceId, credits: expansion.credits };
    const offer = offers.find((candidate) => candidate.level === expansion.level && candidate.priceId);
    return offer ? { priceId: offer.priceId, credits: offer.credits } : null;
}

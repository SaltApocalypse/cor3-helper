import type { ExpeditionMercenary } from './model.js';

export type MercMarketKey = 'core' | 'usol' | 'usol-elite';
export type MercSelectionMode = 'market' | 'market-highest' | 'global';

export interface MercenaryCandidate {
    readonly mercenary: ExpeditionMercenary;
    readonly marketKey: MercMarketKey;
    readonly totalCost: number;
    readonly riskScore: number;
    /** Insurance choice used when this candidate was configured and launched. */
    readonly insurance: boolean;
    /** Separate insurance premium when the game reports one. */
    readonly insuranceCost: number | null;
    /** True when totalCost fell back to the initial price and was not configured. */
    readonly costEstimated?: boolean;
}

export interface MercenarySelectionOptions {
    readonly mode: MercSelectionMode;
    readonly marketOrder: readonly MercMarketKey[];
    readonly maxPrice: number | null;
}

function sortByCost(left: MercenaryCandidate, right: MercenaryCandidate): number {
    return left.totalCost - right.totalCost
        || left.riskScore - right.riskScore
        || right.mercenary.level - left.mercenary.level
        || left.mercenary.name.localeCompare(right.mercenary.name);
}

function sortByCostDesc(left: MercenaryCandidate, right: MercenaryCandidate): number {
    return right.totalCost - left.totalCost
        || left.riskScore - right.riskScore
        || right.mercenary.level - left.mercenary.level
        || left.mercenary.name.localeCompare(right.mercenary.name);
}

/**
 * Markets that participate in the selected policy. The highest-price mode
 * excludes the elite bucket entirely; including `usol-elite` would make the
 * most expensive elite the default winner.
 */
export function visibleMarketOrder(
    mode: MercSelectionMode,
    order: readonly MercMarketKey[],
): readonly MercMarketKey[] {
    return mode === 'market-highest'
        ? order.filter((key) => key !== 'usol-elite')
        : order;
}

/**
 * Selects an available mercenary under the configured policy.
 * `market` walks the user's market order and picks the cheapest mercenary in
 * the first market that has one. `market-highest` does the same but picks the
 * most expensive and never selects elite candidates. `global` ignores the
 * market order and picks the cheapest overall.
 */
export function selectMercenary(
    candidates: readonly MercenaryCandidate[],
    options: MercenarySelectionOptions,
): MercenaryCandidate | null {
    const available = candidates.filter((candidate) => {
        if (options.mode === 'market-highest' && candidate.marketKey === 'usol-elite') return false;
        const status = candidate.mercenary.status.toUpperCase();
        if (status !== 'AVAILABLE' && status !== 'UNKNOWN') return false;
        if (options.maxPrice !== null && (candidate.costEstimated === true || candidate.totalCost > options.maxPrice)) return false;
        return true;
    });
    if (available.length === 0) return null;
    if (options.mode === 'global') return [...available].sort(sortByCost)[0] ?? null;

    const marketOrder = visibleMarketOrder(options.mode, options.marketOrder);
    const hasEliteBucket = marketOrder.includes('usol-elite');
    const sortCandidates = options.mode === 'market-highest' ? sortByCostDesc : sortByCost;
    for (const key of marketOrder) {
        const bucket = available.filter((candidate) => {
            if (key === 'core') return candidate.marketKey === 'core';
            if (key === 'usol-elite') return candidate.marketKey === 'usol-elite';
            // When the elite bucket is absent, USOL also includes elite slots.
            // The highest-price mode removes those candidates before bucketing.
            return candidate.marketKey === 'usol' || (!hasEliteBucket && candidate.marketKey === 'usol-elite');
        });
        if (bucket.length > 0) return [...bucket].sort(sortCandidates)[0] ?? null;
    }
    return null;
}

export interface ExpeditionGoal {
    readonly id: string;
    readonly name: string;
}

export interface ExpeditionZone {
    readonly id: string;
    readonly name: string;
    readonly goals: readonly ExpeditionGoal[];
}

export interface ExpeditionLocation {
    readonly id: string;
    readonly name: string;
    readonly zones: readonly ExpeditionZone[];
}

export type DecisionPolicy = 'off' | 'veterans' | 'loot' | 'risk';
export type DecisionMode = 'simple' | 'score';

export interface ExpeditionMercenary {
    readonly id: string;
    readonly name: string;
    readonly level: number;
    readonly rarity: string;
    readonly price: number;
    readonly totalCost: number | null;
    readonly riskScore: number | null;
    readonly status: string;
    readonly faction: string;
    readonly elite: boolean;
    readonly restUntil?: string | null;
}

export interface ExpeditionDecisionOption {
    readonly id: string;
    readonly label: string;
    readonly successChance: number | null;
    readonly risk: number | null;
    readonly loot: number | null;
    readonly lootModifier: number;
    readonly riskModifier: number;
    readonly requiredModuleId: string | null;
}

export interface ExpeditionDecision {
    readonly id: string;
    readonly expeditionId: string;
    readonly message: string;
    readonly riskScore: number | null;
    readonly lootScore: number | null;
    readonly deadline: string | null;
    readonly options: readonly ExpeditionDecisionOption[];
}

export interface ExpeditionLootItem {
    readonly name: string;
    readonly quantity: number;
    readonly tier: string | null;
    readonly imageUrl: string | null;
    readonly isCollected: boolean | null;
    readonly isDeleted: boolean | null;
}

export interface ActiveExpedition {
    readonly id: string;
    readonly status: string;
    readonly outcome: string | null;
    readonly locationName: string;
    readonly mercenaryName: string | null;
    readonly totalCost: number | null;
    readonly riskScore: number | null;
    readonly lootScore: number | null;
    readonly hasInsurance: boolean | null;
    readonly endsAt: string | null;
    readonly containerOpenedAt: string | null;
    readonly completedAt: string | null;
    readonly loot: readonly ExpeditionLootItem[];
}

export interface ExpeditionOverview {
    readonly active: readonly ActiveExpedition[];
    readonly archived: readonly ActiveExpedition[];
    readonly mercenaries: readonly ExpeditionMercenary[];
    readonly locations: readonly ExpeditionLocation[];
    readonly decisions: readonly ExpeditionDecision[];
}

export function chooseDecisionOption(
    options: readonly ExpeditionDecisionOption[],
    policy: DecisionPolicy = 'loot',
): ExpeditionDecisionOption | null {
    if (policy === 'off') return null;
    const usable = options.filter((option) => option.requiredModuleId === null);
    const pool = usable.length > 0 ? usable : [...options];
    pool.sort((left, right) => {
        if (policy === 'veterans') {
            return right.riskModifier - left.riskModifier
                || right.lootModifier - left.lootModifier
                || (right.successChance ?? 0) - (left.successChance ?? 0);
        }
        if (policy === 'risk') {
            return left.riskModifier - right.riskModifier
                || right.lootModifier - left.lootModifier
                || (right.successChance ?? 0) - (left.successChance ?? 0);
        }
        // 'loot' and the legacy default
        return right.lootModifier - left.lootModifier
            || left.riskModifier - right.riskModifier
            || (right.successChance ?? 0) - (left.successChance ?? 0);
    });
    return pool[0] ?? null;
}

export interface DecisionScoreWeights {
    readonly loot: number;
    readonly risk: number;
}

/** v1 ratio score: loot modifier weight plus risk modifier scaled by expedition risk. */
export function decisionScore(
    option: Pick<ExpeditionDecisionOption, 'lootModifier' | 'riskModifier'>,
    expeditionRiskScore: number | null,
    weights: DecisionScoreWeights,
): number {
    const riskScore = expeditionRiskScore ?? 0;
    return Math.round(
        (option.lootModifier * weights.loot)
        + (option.riskModifier * weights.risk * (((riskScore + Math.abs(option.riskModifier)) / 10) || 1)),
    );
}

/**
 * Score mode: highest score wins; on a tie the first option wins because only
 * a strictly higher score replaces the incumbent. Unusable module-locked
 * options stay behind usable ones.
 */
export function chooseScoredDecisionOption(
    options: readonly ExpeditionDecisionOption[],
    expeditionRiskScore: number | null,
    weights: DecisionScoreWeights,
): ExpeditionDecisionOption | null {
    const usable = options.filter((option) => option.requiredModuleId === null);
    const pool = usable.length > 0 ? usable : options;
    let best: ExpeditionDecisionOption | null = null;
    let bestScore = -Infinity;
    for (const option of pool) {
        const score = decisionScore(option, expeditionRiskScore, weights);
        if (score > bestScore) {
            best = option;
            bestScore = score;
        }
    }
    return best;
}


export function chooseExpeditionMercenary(mercenaries: readonly ExpeditionMercenary[]): ExpeditionMercenary | null {
    const sorted = [...mercenaries].sort((left, right) =>
        right.level - left.level
        || left.price - right.price
        || left.name.localeCompare(right.name),
    );
    return sorted[0] ?? null;
}


export function isExpeditionReady(expedition: ActiveExpedition): boolean {
    const status = expedition.status.toUpperCase();
    return status.includes('COMPLETE')
        || status.includes('READY')
        || status.includes('CLAIM')
        || status.includes('SUCCESS');
}

const FAILED_OR_ENDED_HINTS = [
    'FAIL',
    'DEATH',
    'EXPIRED',
    'LOST',
    'ABANDON',
    'CANCEL',
    'IDLE',
    'UNKNOWN',
] as const;

/** A status that never represents a live expedition. */
export function isExpeditionFailedOrExpired(expedition: ActiveExpedition): boolean {
    const status = expedition.status.toUpperCase();
    return FAILED_OR_ENDED_HINTS.some((hint) => status.includes(hint));
}

/**
 * Explicitly live statuses. `EVENT` is an in-mission event waiting on the
 * player: the expedition is still running and keeps the slot. Missing/unknown
 * statuses and historical rows must not be promoted to the active slot.
 */
export function isExpeditionLive(expedition: ActiveExpedition): boolean {
    const status = expedition.status.toUpperCase();
    return status.includes('RUNNING')
        || status.includes('IN_PROGRESS')
        || status.includes('EVENT')
        || status.includes('DECISION_PENDING');
}

/**
 * Why a row does or does not keep the game's single expedition slot.
 *
 * The names are intentionally about evidence, not about "is historical": the
 * only statuses that count as live are the explicit whitelist above, and
 * `ARCHIVED` is not one of them.
 */
export type ExpeditionSlotReason =
    | 'ready-unclaimed'
    | 'live'
    | 'opened'
    | 'failed-or-expired'
    | 'not-live';

export function expeditionSlotReason(expedition: ActiveExpedition): ExpeditionSlotReason {
    if (isExpeditionFailedOrExpired(expedition)) return 'failed-or-expired';
    if (expedition.containerOpenedAt !== null) return 'opened';
    if (isExpeditionReady(expedition)) return 'ready-unclaimed';
    if (isExpeditionLive(expedition)) return 'live';
    return 'not-live';
}

/**
 * The game allows a single expedition at a time. A completed row keeps that
 * slot until its container is collected, so an unopened expedition occupies
 * the slot even when it is already "ready". Opened rows, failed/expired rows
 * and archived history do not.
 */
export function occupiesExpeditionSlot(expedition: ActiveExpedition): boolean {
    const reason = expeditionSlotReason(expedition);
    return reason === 'ready-unclaimed' || reason === 'live';
}

/**
 * Rows that currently keep the game's single slot.
 *
 * Only `active` is scanned. The overview mapper already promotes a genuinely
 * live row from `archived` into `active` (`mapExpeditionOverview`), using the
 * same live whitelist. Scanning `archived` again here would re-admit terminal
 * rows such as `ARCHIVED`, which do not hold the slot and would block every
 * launch.
 */
export function occupyingExpeditions(
    overview: Pick<ExpeditionOverview, 'active' | 'archived'>,
): ActiveExpedition[] {
    return overview.active.filter((entry) => occupiesExpeditionSlot(entry));
}

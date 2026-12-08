import { jobMarketByKey, type JobMarketDefinition } from '../../../domains/jobs/markets.js';
import { selectMercenary } from '../../../domains/expeditions/selection.js';
import { MERC_EXPEDITION_PROFILES, mercProfileKeyForMarket, mercProfileMatchesLocations } from '../../../domains/expeditions/profiles.js';
import {
    chooseDecisionOption,
    chooseScoredDecisionOption,
    occupiesExpeditionSlot,
    type ExpeditionDecision,
    type DecisionPolicy,
} from '../../../domains/expeditions/model.js';
import type { SettingsV1 } from '../../../contracts/storage.js';
import { isMysteryEggPayout } from '../../../application/expeditions/mystery-egg.js';
import { mercDecisionAutoActive } from '../../../application/expeditions/decision-settings.js';
import { isTransientGameFailure } from '../../../application/automation/failure.js';
import { acquireAutomationLease } from './run-guard.js';
import { autoExpeditionPayloadSchema } from '../../../contracts/automation-state.js';
import {
    EXPEDITION_NETWORK_RETRY_DELAYS_MS,
    isTransientExpeditionFailure,
    nextPauseAttempt,
    pauseDelayMs,
    type ExpeditionPauseNotice,
} from '../../../application/expeditions/pause.js';
import { AUTO_EXPEDITION_ALARM, AUTO_EXPEDITION_RETRY_ALARM } from './alarm-ids.js';
import { readWithRetry } from './delay.js';
import { launchExpedition } from './expedition-launch.js';
import {
    AUTO_EXPEDITION_DISABLE_NOTICE_KEY,
    EXPEDITION_OPENED_STATE_KEY,
    EXPEDITION_OPENED_TTL_MS,
    EXPEDITION_PAYOUT_STATE_KEY,
    MYSTERY_EGG_STATE_KEY,
} from './expedition-types.js';
import type { AutoExpeditionDeps, ExpeditionDecisionState, ExpeditionRunState } from './expedition-types.js';

const AUTO_EXPEDITION_CONNECTION_RETRY_MS = 30_000;
const AUTO_EXPEDITION_ACTIVE_RETRY_MS = 60_000;
/** A stalled worker can hold the lease for ten minutes; retry sooner than the period. */
const AUTO_EXPEDITION_LEASE_RETRY_MS = 60_000;

export function expeditionConnectionError(message: string | null | undefined): boolean {
    return !!message && /Could not establish connection|Receiving end does not exist|NO_COR3_TAB|No game WebSocket|GAME_NO_SOCKET|AUTH_REQUIRED|AUTH_EXPIRED/i.test(message);
}

/** One Auto Expedition cycle. State is owned by the coordinator and mutated here. */
export class ExpeditionCycle {
    /**
     * Consecutive decision-only read failures, used to back off when the game
     * tab is closed instead of retrying every 30 seconds forever.
     */
    private decisionReadFailures = 0;

    constructor(
        private readonly deps: AutoExpeditionDeps,
        private readonly state: ExpeditionRunState,
    ) {}

    async run(options: { readonly force?: boolean } = {}): Promise<void> {
        if (this.state.running) return;
        const initial = await this.deps.settings.get();
        if (!initial.autoExpeditionEnabled) {
            await this.runDecisionsOnly();
            return;
        }
        this.state.running = true;
        const lease = await acquireAutomationLease(this.deps.state, 'auto-expedition');
        if (!lease) {
            this.state.running = false;
            const now = this.deps.clock.now();
            const stored = await this.deps.state.get('auto-expedition');
            const leaseUntil = stored.leaseExpiresAt !== null && stored.leaseExpiresAt > now
                ? stored.leaseExpiresAt + 1_000
                : null;
            const retryAt = leaseUntil === null
                ? now + AUTO_EXPEDITION_LEASE_RETRY_MS
                : Math.min(leaseUntil, now + AUTO_EXPEDITION_LEASE_RETRY_MS);
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: retryAt });
            this.deps.logger.info('auto-expedition', 'Auto Expedition skipped: lease held by another worker; retrying shortly', {
                retryAt,
                leaseUntil: stored.leaseExpiresAt,
            });
            return;
        }
        try {
            const current = await this.deps.settings.get();
            if (!current.autoExpeditionEnabled || current.helperMode) return;
            const storedExpedition = await this.deps.state.get('auto-expedition');
            const cycleNow = this.deps.clock.now();
            if (!options.force
                && storedExpedition.nextActionAt !== null
                && storedExpedition.nextActionAt > cycleNow
                && (storedExpedition.phase === 'waiting' || storedExpedition.phase === 'running')) {
                this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: storedExpedition.nextActionAt });
                this.deps.logger.debug('auto-expedition', 'Auto Expedition waiting for the scheduled action', {
                    phase: storedExpedition.phase,
                    nextActionAt: storedExpedition.nextActionAt,
                });
                return;
            }
            if (storedExpedition.phase === 'preparing' && storedExpedition.nextActionAt !== null) {
                if (storedExpedition.nextActionAt > this.deps.clock.now()) {
                    this.deps.logger.info('auto-expedition', 'Resuming persisted preparation countdown', {
                        until: storedExpedition.nextActionAt,
                    });
                    this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: storedExpedition.nextActionAt });
                    return;
                }
                this.deps.logger.info('auto-expedition', 'Persisted preparation countdown expired; reconciling active expeditions');
                this.state.preparation = null;
                await this.deps.state.set('auto-expedition', {
                    phase: 'idle',
                    runId: null,
                    nextActionAt: null,
                    lastError: null,
                });
                this.deps.events.publish('expeditions.auto.preparing', null);
            }
            this.deps.logger.info('auto-expedition', 'Auto Expedition run started', {
                autoSelect: true,
                mode: current.mercSelectionMode,
                maxPrice: current.mercMaxPriceEnabled ? current.mercMaxPrice : null,
                insurance: current.mercInsuranceEnabled,
                decisionPolicy: current.mercDecisionPolicy,
            });
            const home = jobMarketByKey('home');
            const usol = jobMarketByKey('usol');
            if (!home) {
                this.state.last = { at: this.deps.clock.now(), decisions: 0, launched: false, error: 'Home market is not configured' };
                return;
            }

            let decisions = 0;

            // Check the credit floor before payout/active gates. Otherwise a
            // stuck "already collected" payout or a long-running expedition can
            // keep Auto Expedition enabled well below the configured threshold.
            if (current.mercMinCreditsEnabled) {
                const credits = await this.readHomeCredits(home.marketId);
                if (credits !== null) {
                    this.deps.logger.info('auto-expedition', 'Credits checked at cycle start', {
                        credits,
                        threshold: current.mercMinCredits,
                        enabled: true,
                    });
                    if (credits < current.mercMinCredits) {
                        this.state.last = {
                            at: this.deps.clock.now(),
                            decisions,
                            launched: false,
                            error: `Credits ${credits.toLocaleString()} below threshold ${current.mercMinCredits.toLocaleString()}`,
                            paid: 0,
                            message: 'Auto Expedition disabled: credits below threshold',
                        };
                        await this.disable('credits below threshold');
                        this.deps.events.publish('expeditions.auto.done', this.state.last);
                        return;
                    }
                }
            }

            let paid = 0;
            if (current.mercAutoPayEnabled) {
                const routed = await this.deps.routing.routeToServer(home.routeServerId, 'auto-expedition', 'merc:pay');
                if (!routed.ok) {
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: routed.error.message,
                        paid,
                        message: 'Could not reach the home market to pay completed expeditions',
                    };
                    await this.deps.state.set('auto-expedition', {
                        phase: 'waiting',
                        nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS,
                        lastError: routed.error.message,
                        payload: { last: this.state.last },
                    });
                    this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS });
                    return;
                }
                const payout = await this.deps.service.payout(home.marketId, {
                    skipIds: await this.openedExpeditionSkipIds(),
                });
                if (!payout.ok) {
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: payout.error.message,
                        paid,
                        message: 'Could not verify completed expeditions; waiting before launching',
                    };
                    this.deps.logger.warn('auto-expedition', 'Expedition payout check failed', {
                        code: payout.error.code,
                        message: payout.error.message,
                    });
                    await this.deps.state.set('auto-expedition', {
                        phase: 'waiting',
                        nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS,
                        lastError: payout.error.message,
                        payload: { last: this.state.last },
                    });
                    this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS });
                    return;
                }
                paid = payout.value.opened;
                await this.recordOpenedExpeditions(payout.value.payouts);
                if (payout.value.ready > 0) void this.deps.runAutoMail();
                this.deps.logger.info('auto-expedition', 'Completed expedition payout checked', {
                    ready: payout.value.ready,
                    opened: payout.value.opened,
                    terminal: payout.value.terminal,
                    failed: payout.value.failed.length,
                });
                for (const failure of payout.value.failed) {
                    this.deps.logger.warn('auto-expedition', 'Expedition payout failed', { expeditionId: failure.expeditionId, message: failure.message });
                }
                // Payment details are recorded for diagnostics and the hidden
                // easter egg, but never rendered as a loot list.
                const payoutSummary = payout.value.payouts.map((entry) => ({
                    expeditionId: entry.expeditionId,
                    opened: entry.opened,
                    terminal: entry.terminal === true,
                    riskScore: entry.riskScore,
                    outcome: entry.outcome,
                    completedAt: entry.completedAt,
                    items: entry.items.map((item) => ({ name: item.name, quantity: item.quantity })),
                    error: entry.error,
                }));
                if (payoutSummary.length > 0) {
                    await this.deps.state.set(EXPEDITION_PAYOUT_STATE_KEY, {
                        phase: 'done',
                        payload: { at: this.deps.clock.now(), payouts: payoutSummary },
                    });
                    this.deps.logger.debug('auto-expedition', 'Expedition payout recorded', { payouts: payoutSummary });
                }
                if (current.mysteryEggEnabled) {
                    const eggPayout = payout.value.payouts.find(isMysteryEggPayout);
                    if (eggPayout) {
                        this.state.last = {
                            at: this.deps.clock.now(),
                            decisions,
                            launched: false,
                            error: null,
                            paid,
                            message: 'Mystery egg triggered',
                        };
                        await this.deps.state.set(MYSTERY_EGG_STATE_KEY, {
                            phase: 'done',
                            payload: {
                                egg: {
                                    expeditionId: eggPayout.expeditionId,
                                    triggeredAt: this.deps.clock.now(),
                                    riskScore: eggPayout.riskScore,
                                },
                            },
                        });
                        await this.deps.state.set('auto-expedition', {
                            phase: 'idle',
                            runId: null,
                            nextActionAt: null,
                            lastError: null,
                            payload: { last: this.state.last },
                        });
                        this.deps.logger.info('auto-expedition', 'Mystery egg triggered', {
                            expeditionId: eggPayout.expeditionId,
                            riskScore: eggPayout.riskScore,
                            outcome: eggPayout.outcome,
                            items: eggPayout.items.map((item) => item.name),
                        });
                        await this.disable('mystery egg triggered');
                        this.deps.events.publish('expeditions.auto.done', this.state.last);
                        return;
                    }
                }
                const creditFailure = payout.value.failed.find((entry) => /insufficient|credit|not-enough/i.test(entry.message));
                if (creditFailure) {
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: creditFailure.message,
                        paid,
                        message: 'Payment failed: insufficient credits',
                    };
                    await this.disable('reward payment failed with insufficient credits');
                    return;
                }
                // Expired/consumed rows can never pay out; counting them as
                // blocked made Auto Expedition retry for hours without launching.
                if (payout.value.ready > payout.value.opened + payout.value.terminal) {
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: payout.value.failed[0]?.message ?? 'Completed expedition could not be paid',
                        paid,
                        message: 'Completed expedition is still waiting for payment; launch postponed',
                    };
                    await this.deps.state.set('auto-expedition', {
                        phase: 'waiting',
                        nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_ACTIVE_RETRY_MS,
                        lastError: this.state.last.error,
                        payload: { last: this.state.last },
                    });
                    this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_ACTIVE_RETRY_MS });
                    return;
                }
            }

            const overview = await readWithRetry(() => this.deps.service.overview(home.marketId, { includeMercenaries: false, includeConfig: false }), 3);
            if (!overview.ok) {
                this.state.last = {
                    at: this.deps.clock.now(),
                    decisions,
                    launched: false,
                    error: overview.error.message,
                    paid,
                    message: 'Could not verify active expeditions; waiting before launching',
                };
                await this.deps.state.set('auto-expedition', {
                    phase: 'waiting',
                    nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS,
                    lastError: overview.error.message,
                });
                this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS });
                return;
            }
            this.state.lastViewAt = this.deps.clock.now();
            const decisionHandling = await this.handleDecisionState(home.marketId, overview.value.decisions, current);
            if (decisionHandling.waiting) return;
            decisions = decisionHandling.responded;
            // A completed-but-unclaimed expedition still occupies the game's
            // single slot. Archived rows are only promoted by the mapper when
            // they are explicitly live and not finished; do not re-add every
            // non-ready archive row here (UNKNOWN/FAILURE rows used to block
            // launches forever).
            let active = overview.value.active.filter((entry) => occupiesExpeditionSlot(entry));
            // A pending decision always belongs to an in-progress expedition. If the
            // active list is temporarily empty or an entry was dropped by schema
            // validation, this still prevents a duplicate launch.
            const decisionActiveIds = overview.value.decisions
                .map((decision) => decision.expeditionId)
                .filter((id): id is string => id.length > 0);
            if (active.length === 0 && decisionActiveIds.length === 0) {
                // An empty list is the answer that authorises an irreversible
                // launch, and the game's `get.active` reply is occasionally empty
                // while an expedition exists (room snapshot racing the explicit
                // request). One empty read used to start a 30 s preparation that
                // the launch recheck then cancelled silently, every ~90 s. Confirm
                // the empty answer once before spending that window.
                const confirm = await readWithRetry(
                    () => this.deps.service.overview(home.marketId, { includeMercenaries: false, includeConfig: false }),
                    1,
                );
                if (!confirm.ok) {
                    // A failed confirmation is not an empty list: it cannot
                    // authorise the launch. Treat it as a connection problem.
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: confirm.error.message,
                        paid,
                        message: 'Could not confirm the empty active expedition list; launch postponed',
                    };
                    this.deps.logger.warn('auto-expedition', 'Could not confirm the empty active expedition list; launch postponed', {
                        code: confirm.error.code,
                        message: confirm.error.message,
                    });
                    await this.deps.state.set('auto-expedition', {
                        phase: 'waiting',
                        nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS,
                        lastError: confirm.error.message,
                        payload: { last: this.state.last },
                    });
                    this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS });
                    return;
                }
                const confirmed = confirm.value.active.filter((entry) => occupiesExpeditionSlot(entry));
                if (confirmed.length > 0) {
                    this.deps.logger.warn('auto-expedition', 'Active expedition list was empty on the first read; launch postponed', {
                        confirmed: confirmed.map((entry) => `${entry.id}:${entry.status}`),
                    });
                    active = confirmed;
                }
            }
            if (active.length === 0 && decisionActiveIds.length === 0) this.state.lastDecision = null;
            if (active.length > 0 || decisionActiveIds.length > 0) {
                this.state.last = {
                    at: this.deps.clock.now(),
                    decisions,
                    launched: false,
                    error: null,
                    paid,
                    message: active.length > 0
                        ? `${active.length} expedition(s) still active`
                        : 'An expedition is waiting for a decision',
                };
                await this.deps.state.set('auto-expedition', {
                    phase: 'running',
                    nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_ACTIVE_RETRY_MS,
                    payload: {
                        activeIds: [...new Set([...active.map((entry) => entry.id), ...decisionActiveIds])],
                        last: this.state.last,
                        ...(this.state.lastDecision ? { decision: this.state.lastDecision } : {}),
                    },
                });
                this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_ACTIVE_RETRY_MS });
                return;
            }

            if (current.mercMinCreditsEnabled) {
                const credits = await this.readHomeCredits(home.marketId);
                if (credits === null) {
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: 'Could not read current credits',
                        paid,
                        message: 'Could not read credits; launch postponed',
                    };
                    await this.deps.state.set('auto-expedition', {
                        phase: 'waiting',
                        nextActionAt: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS,
                        lastError: this.state.last.error,
                        payload: { last: this.state.last },
                    });
                    this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS });
                    return;
                }
                this.deps.logger.info('auto-expedition', 'Credits checked before launch', {
                    credits,
                    threshold: current.mercMinCredits,
                    enabled: true,
                });
                if (credits < current.mercMinCredits) {
                    this.state.last = {
                        at: this.deps.clock.now(),
                        decisions,
                        launched: false,
                        error: `Credits ${credits.toLocaleString()} below threshold ${current.mercMinCredits.toLocaleString()}`,
                        paid,
                        message: 'Auto Expedition disabled: credits below threshold',
                    };
                    await this.disable('credits below threshold');
                    this.deps.events.publish('expeditions.auto.done', this.state.last);
                    return;
                }
            }

            const candidates = [];
            const candidateMarkets = [home, usol].filter((market): market is JobMarketDefinition => Boolean(market));
            for (const market of candidateMarkets) {
                const profile = MERC_EXPEDITION_PROFILES[mercProfileKeyForMarket(market.key)];
                const routed = await this.deps.routing.routeToServer(market.routeServerId, 'auto-expedition', `merc:candidates:${market.key}`);
                if (!routed.ok) {
                    this.deps.logger.warn('auto-expedition', `Could not route to ${market.label} for mercenaries`, { message: routed.error.message });
                    continue;
                }
                const locationsResult = await this.deps.service.locations(market.marketId);
                let marketLocations = locationsResult.ok ? locationsResult.value : [];
                if (marketLocations.length === 0) marketLocations = await this.deps.configCache.get(market.key) ?? [];
                if (!mercProfileMatchesLocations(profile, marketLocations)) {
                    this.deps.logger.warn('auto-expedition', `Static expedition profile does not match ${market.label} config; skipping market`, {
                        profile: profile.key,
                        locationConfigId: profile.locationConfigId,
                        zoneConfigId: profile.zoneConfigId,
                        goalId: profile.goalId,
                    });
                    continue;
                }
                try { await this.deps.configCache.set(market.key, marketLocations); } catch { /* cache is best effort */ }
                const result = await this.deps.service.candidates({
                    marketId: market.marketId,
                    marketKey: market.key === 'usol' ? 'usol' : 'core',
                    hasInsurance: current.mercInsuranceEnabled,
                    locations: marketLocations,
                    locationConfigId: profile.locationConfigId,
                    zoneConfigId: profile.zoneConfigId,
                    goalId: profile.goalId,
                });
                if (result.ok) candidates.push(...result.value);
                else this.deps.logger.warn('auto-expedition', `Mercenary fetch failed for ${market.label}`, { message: result.error.message });
            }

            const selected = selectMercenary(candidates, {
                mode: current.mercSelectionMode,
                marketOrder: current.mercMarketOrder,
                maxPrice: current.mercMaxPriceEnabled ? current.mercMaxPrice : null,
            });
            if (!selected) {
                this.state.last = {
                    at: this.deps.clock.now(),
                    decisions,
                    launched: false,
                    error: 'No available mercenary matches the selection rules',
                    paid,
                    message: 'No available mercenary matches the selection rules',
                };
                this.deps.logger.warn('auto-expedition', 'No available mercenary matches the selection rules', {
                    candidates: candidates.length,
                    maxPrice: current.mercMaxPriceEnabled ? current.mercMaxPrice : null,
                    mode: current.mercSelectionMode,
                    marketOrder: current.mercMarketOrder,
                    rejected: candidates.slice(0, 20).map((candidate) => ({
                        name: candidate.mercenary.name,
                        marketKey: candidate.marketKey,
                        status: candidate.mercenary.status,
                        totalCost: candidate.totalCost,
                        costEstimated: candidate.costEstimated === true,
                        riskScore: candidate.riskScore,
                        insurance: candidate.insurance,
                    })),
                });
                const now = this.deps.clock.now();
                const last = this.state.last!;
                const restReadyAt = candidates
                    .map((candidate) => candidate.mercenary.restUntil)
                    .filter((value): value is string => typeof value === 'string')
                    .map((value) => Date.parse(value))
                    .filter((value) => Number.isFinite(value) && value > now)
                    .sort((left, right) => left - right)[0];
                if (restReadyAt !== undefined) {
                    const retryAt = Math.max(now + 5_000, restReadyAt + 5_000);
                    this.state.last = {
                        ...last,
                        at: now,
                        error: 'Mercenary is resting',
                        message: 'Auto Expedition paused: waiting for a resting mercenary',
                    };
                    await this.pause('waiting for a resting mercenary', retryAt, 0);
                    this.deps.events.publish('expeditions.auto.done', this.state.last);
                    return;
                }
                const hasAvailableCandidate = candidates.some((candidate) => {
                    const status = candidate.mercenary.status.toUpperCase();
                    return status === 'AVAILABLE' || status === 'UNKNOWN';
                });
                const reason = hasAvailableCandidate
                    ? 'no mercenary within the price cap'
                    : 'no available mercenary';
                const previous = this.pauseOf(await this.deps.state.get('auto-expedition'));
                const attempt = nextPauseAttempt(previous?.attempt ?? 0);
                const nextAt = now + pauseDelayMs(attempt);
                this.state.last = {
                    ...last,
                    at: now,
                    error: reason,
                    message: `Auto Expedition paused: ${reason}`,
                };
                await this.pause(reason, nextAt, attempt);
                this.deps.events.publish('expeditions.auto.done', this.state.last);
                return;
            }

            await launchExpedition({
                deps: this.deps,
                state: this.state,
                home,
                usol,
                current,
                decisions,
                paid,
                selected,
                scheduleMaintenanceRetry: (alarm) => this.scheduleMaintenanceRetry(alarm),
                disable: (reason) => this.disable(reason),
                transientFailure: (reason, message) => this.transientFailure(reason, message),
                readCredits: (marketId) => this.readHomeCredits(marketId),
            });
        } finally {
            this.state.running = false;
            await lease.release();
            if (expeditionConnectionError(this.state.last?.error)) {
                this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_CONNECTION_RETRY_MS });
            }
        }
    }

    /**
     * Decision-only cycle used when Auto Expedition is off but the independent
     * in-mission decision switch is on. It never launches, pays or claims.
     */
    async runDecisionsOnly(): Promise<void> {
        if (this.state.running) return;
        const initial = await this.deps.settings.get();
        if (initial.helperMode || initial.autoExpeditionEnabled || !mercDecisionAutoActive(initial)) return;
        this.state.running = true;
        const lease = await acquireAutomationLease(this.deps.state, 'auto-expedition');
        if (!lease) {
            this.state.running = false;
            const now = this.deps.clock.now();
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: now + AUTO_EXPEDITION_LEASE_RETRY_MS });
            this.deps.logger.info('auto-expedition', 'Decision check skipped: lease held by another worker; retrying shortly');
            return;
        }
        try {
            const current = await this.deps.settings.get();
            if (current.helperMode || current.autoExpeditionEnabled || !mercDecisionAutoActive(current)) return;
            const home = jobMarketByKey('home');
            if (!home) return;
            const overview = await readWithRetry(
                () => this.deps.service.overview(home.marketId, { includeMercenaries: false, includeConfig: false }),
                3,
            );
            if (!overview.ok) {
                const now = this.deps.clock.now();
                // A closed game tab or a sleeping socket is not actionable; back
                // off and report it as "waiting" instead of a warning every cycle.
                const transient = isTransientGameFailure(overview.error.code, overview.error.message);
                this.decisionReadFailures = transient ? this.decisionReadFailures + 1 : 0;
                const wait = transient
                    ? Math.min(AUTO_EXPEDITION_CONNECTION_RETRY_MS * (2 ** Math.min(this.decisionReadFailures - 1, 3)), 5 * 60_000)
                    : AUTO_EXPEDITION_CONNECTION_RETRY_MS;
                this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: now + wait });
                this.deps.logger[transient ? 'info' : 'warn'](
                    'auto-expedition',
                    transient ? 'Decision check waiting for the game connection' : 'Decision check could not read expeditions',
                    { code: overview.error.code, message: overview.error.message, retryInMs: wait },
                );
                return;
            }
            this.decisionReadFailures = 0;
            this.state.lastViewAt = this.deps.clock.now();
            const handling = await this.handleDecisionState(home.marketId, overview.value.decisions, current);
            if (handling.waiting) return;
            if (overview.value.decisions.length === 0) this.state.lastDecision = null;
            this.state.last = {
                at: this.deps.clock.now(),
                decisions: overview.value.decisions.length,
                launched: false,
                error: null,
                message: handling.responded > 0
                    ? 'Auto-responded to in-mission decision'
                    : 'No pending in-mission decisions',
            };
            const latest = await this.deps.settings.get();
            if (latest.helperMode || latest.autoExpeditionEnabled || !mercDecisionAutoActive(latest)) return;
            const nextAt = this.deps.clock.now() + AUTO_EXPEDITION_ACTIVE_RETRY_MS;
            await this.deps.state.set('auto-expedition', {
                phase: 'idle',
                runId: null,
                nextActionAt: nextAt,
                lastError: null,
                payload: {
                    last: this.state.last,
                    ...(this.state.lastDecision ? { decision: this.state.lastDecision } : {}),
                },
            });
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: nextAt });
        } finally {
            this.state.running = false;
            await lease.release();
        }
    }

    private async handleDecisionState(
        _marketId: string,
        decisions: readonly ExpeditionDecision[],
        current: SettingsV1,
    ): Promise<{ readonly waiting: boolean; readonly responded: number }> {
        const decision = decisions[0];
        if (!decision) return { waiting: false, responded: 0 };
        const now = this.deps.clock.now();
        const existing = this.state.lastDecision;
        const sameDecision = existing?.id === decision.id && existing.expeditionId === decision.expeditionId;
        const firstSeenAt = sameDecision ? existing!.firstSeenAt : now;
        const deadlineMs = decision.deadline ? Date.parse(decision.deadline) : Number.NaN;
        const autoEnabled = mercDecisionAutoActive(current);
        const autoRespondAt = autoEnabled
            ? Math.max(now, Number.isFinite(deadlineMs) ? Math.min(deadlineMs - 30_000, firstSeenAt + 30_000) : firstSeenAt + 30_000)
            : null;
        const next: ExpeditionDecisionState = {
            id: decision.id,
            expeditionId: decision.expeditionId,
            message: decision.message,
            riskScore: decision.riskScore,
            lootScore: decision.lootScore,
            deadline: decision.deadline,
            firstSeenAt,
            autoRespondAt,
            options: decision.options,
            mode: current.mercDecisionMode,
            policy: current.mercDecisionPolicy,
            lootWeight: current.mercDecisionScoreLoot,
            riskWeight: current.mercDecisionScoreRisk,
            chosenOptionId: sameDecision ? existing!.chosenOptionId : null,
            resolvedAt: sameDecision ? existing!.resolvedAt : null,
            resolvedBy: sameDecision ? existing!.resolvedBy : null,
        };
        this.state.lastDecision = next;
        if (!autoEnabled || next.chosenOptionId !== null) return { waiting: false, responded: 0 };
        if (now < (autoRespondAt ?? now)) {
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: autoRespondAt ?? now });
            await this.deps.state.set('auto-expedition', {
                phase: 'running',
                nextActionAt: autoRespondAt ?? now,
                payload: { last: this.state.last, decision: next },
            });
            this.deps.logger.info('auto-expedition', 'Decision waiting for manual window', {
                decisionId: decision.id,
                autoRespondAt,
                remainingMs: (autoRespondAt ?? now) - now,
            });
            return { waiting: true, responded: 0 };
        }
        const option = next.mode === 'score'
            ? chooseScoredDecisionOption(decision.options, decision.riskScore, { loot: next.lootWeight, risk: next.riskWeight })
            : chooseDecisionOption(decision.options, next.policy as DecisionPolicy);
        if (!option) return { waiting: false, responded: 0 };
        const result = await this.deps.service.respond(decision.expeditionId, decision.id, option.id);
        if (!result.ok) {
            this.deps.logger.warn('auto-expedition', 'Automatic decision response failed', {
                decisionId: decision.id,
                optionId: option.id,
                message: result.error.message,
            });
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: now + 30_000 });
            return { waiting: true, responded: 0 };
        }
        this.state.lastDecision = {
            ...next,
            chosenOptionId: option.id,
            resolvedAt: now,
            resolvedBy: 'auto',
            autoRespondAt: null,
        };
        await this.deps.state.set('auto-expedition', {
            phase: 'running',
            nextActionAt: null,
            payload: { last: this.state.last, decision: this.state.lastDecision },
        });
        this.deps.logger.info('auto-expedition', 'Expedition decision auto-resolved', {
            decisionId: decision.id,
            optionId: option.id,
            mode: next.mode,
        });
        return { waiting: false, responded: 1 };
    }

    /** Collected row ids that should not be probed again for a while. */
    private async openedExpeditionSkipIds(): Promise<ReadonlySet<string>> {
        const stored = await this.deps.state.get(EXPEDITION_OPENED_STATE_KEY);
        return new Set(Object.keys(this.recentlyOpened(stored.payload)));
    }

    private recentlyOpened(payload: Readonly<Record<string, unknown>>): Record<string, number> {
        const parsed = autoExpeditionPayloadSchema.safeParse(payload);
        const opened = parsed.success ? parsed.data.opened : {};
        const now = this.deps.clock.now();
        const result: Record<string, number> = {};
        for (const [id, at] of Object.entries(opened)) {
            if (now - at < EXPEDITION_OPENED_TTL_MS) result[id] = at;
        }
        return result;
    }

    private async recordOpenedExpeditions(
        payouts: readonly { readonly expeditionId: string; readonly opened: boolean; readonly terminal?: boolean }[],
    ): Promise<void> {
        const stored = await this.deps.state.get(EXPEDITION_OPENED_STATE_KEY);
        const opened = this.recentlyOpened(stored.payload);
        const now = this.deps.clock.now();
        let changed = false;
        for (const payout of payouts) {
            if (!payout.opened || payout.terminal === true) continue;
            if (opened[payout.expeditionId] !== undefined) continue;
            opened[payout.expeditionId] = now;
            changed = true;
        }
        if (!changed) return;
        await this.deps.state.set(EXPEDITION_OPENED_STATE_KEY, { phase: 'done', payload: { opened } });
    }

    private async readHomeCredits(marketId: string): Promise<number | null> {
        const cached = await this.deps.marketCache.get(marketId);
        if (cached) return cached.view.credits;
        const fresh = await this.deps.marketSync.fetchOptionsView(marketId);
        return fresh.ok ? fresh.value.credits : null;
    }

    private async scheduleMaintenanceRetry(alarmName: string): Promise<void> {
        const current = await this.deps.settings.get();
        if (!current.autoFinishEnabled) return;
        const snapshot = await this.deps.snapshots.get();
        if (!snapshot.ok) return;
        let earliest: number | null = null;
        for (const server of snapshot.value.servers.values()) {
            if (!server.maintenance.active || !server.maintenance.endsAt) continue;
            const endsAt = new Date(server.maintenance.endsAt).getTime();
            if (Number.isFinite(endsAt) && endsAt > this.deps.clock.now() && (earliest === null || endsAt < earliest)) earliest = endsAt;
        }
        if (earliest !== null) this.deps.scheduler.create(alarmName, { when: earliest + 30_000 });
    }

    private pauseOf(stored: { readonly payload: Readonly<Record<string, unknown>> }): ExpeditionPauseNotice | null {
        const pause = stored.payload.pause;
        if (!pause || typeof pause !== 'object') return null;
        const entry = pause as { at?: unknown; reason?: unknown; nextAt?: unknown; attempt?: unknown };
        return typeof entry.at === 'number'
            && typeof entry.reason === 'string'
            && typeof entry.nextAt === 'number'
            && typeof entry.attempt === 'number'
            ? { at: entry.at, reason: entry.reason, nextAt: entry.nextAt, attempt: entry.attempt }
            : null;
    }

    private async pause(reason: string, nextAt: number, attempt: number): Promise<void> {
        await this.deps.state.set('auto-expedition', {
            phase: 'waiting',
            nextActionAt: nextAt,
            lastError: this.state.last?.error ?? null,
            payload: {
                last: this.state.last,
                pause: { at: this.deps.clock.now(), reason, nextAt, attempt },
            },
        });
        this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: nextAt });
        this.deps.logger.warn('auto-expedition', `Auto Expedition paused: ${reason}`, { nextAt, attempt });
    }

    /**
     * Network failures get three short retries, then become a long pause.
     * The switch stays on; only a business/config rejection disables Auto
     * Expedition.
     */
    async transientFailure(reason: string, message: string): Promise<boolean> {
        if (!isTransientExpeditionFailure(message)) return false;
        const stored = await this.deps.state.get('auto-expedition');
        const attempts = typeof stored.payload.networkAttempt === 'number' ? stored.payload.networkAttempt : 0;
        const now = this.deps.clock.now();
        const last = this.state.last ?? { at: now, decisions: 0, launched: false, error: null };
        if (attempts < EXPEDITION_NETWORK_RETRY_DELAYS_MS.length) {
            const delay = EXPEDITION_NETWORK_RETRY_DELAYS_MS[attempts]!;
            const nextAt = now + delay;
            this.state.last = {
                ...last,
                at: now,
                error: message,
                message: `Auto Expedition network retry ${attempts + 1}/${EXPEDITION_NETWORK_RETRY_DELAYS_MS.length}`,
            };
            await this.deps.state.set('auto-expedition', {
                phase: 'waiting',
                nextActionAt: nextAt,
                lastError: message,
                payload: { last: this.state.last, networkAttempt: attempts + 1 },
            });
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: nextAt });
            this.deps.logger.warn('auto-expedition', `Auto Expedition network retry ${attempts + 1}/${EXPEDITION_NETWORK_RETRY_DELAYS_MS.length}: ${reason}`, {
                message,
                nextAt,
            });
            this.deps.events.publish('expeditions.auto.done', this.state.last);
            return true;
        }
        const previous = this.pauseOf(stored);
        const attempt = nextPauseAttempt(previous?.attempt ?? 0);
        const nextAt = now + pauseDelayMs(attempt);
        this.state.last = {
            ...last,
            at: now,
            error: message,
            message: `Auto Expedition paused after network failure`,
        };
        await this.pause(reason, nextAt, attempt);
        this.deps.events.publish('expeditions.auto.done', this.state.last);
        return true;
    }

    private async disable(reason: string): Promise<void> {
        await this.deps.settings.update({ autoExpeditionEnabled: false });
        await this.deps.scheduler.clear(AUTO_EXPEDITION_ALARM);
        await this.deps.scheduler.clear(AUTO_EXPEDITION_RETRY_ALARM);
        // Keep the reason visible in the UI until the user re-enables the
        // automation or dismisses the notice. The cycle itself is reset so an
        // old pause/retry cannot resume after a later enable.
        await this.deps.state.set(AUTO_EXPEDITION_DISABLE_NOTICE_KEY, {
            phase: 'blocked',
            payload: { notice: { at: this.deps.clock.now(), reason } },
        });
        await this.deps.state.set('auto-expedition', {
            phase: 'idle',
            runId: null,
            nextActionAt: null,
            lastError: null,
            payload: { last: this.state.last },
        });
        this.deps.logger.warn('auto-expedition', `Auto Expedition disabled: ${reason}`);
        const current = await this.deps.settings.get();
        if (!current.helperMode && mercDecisionAutoActive(current)) {
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_EXPEDITION_ACTIVE_RETRY_MS });
        }
    }
}

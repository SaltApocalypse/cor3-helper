import type { AutoFinishFailure, AutoFinishJobResult, AutoFinishLastRun, AutoFinishMarketResult, AutoFinishRunResult, AutoFinishStopReason } from '../../../contracts/auto-finish.js';
import type { AutoJobsSnapshot } from '../../../contracts/auto-jobs.js';
import type { SettingsV1 } from '../../../contracts/storage.js';
import { isServerlessJob, type JobOffer } from '../../../domains/jobs/model.js';
import { jobIdentityKey } from '../../../contracts/jobs.js';
import { JOB_MARKETS } from '../../../domains/jobs/markets.js';
import { classifyJobFailure, type JobOutcome } from '../../../application/auto-job/outcome.js';
import type { AutoJobProgress } from '../../../application/auto-job/queue.js';
import { AUTO_FINISH_RETRY_ALARM } from './alarm-ids.js';
import { nextRetryCheck, retryCheckAt } from './auto-finish-retry.js';
import type { JobRetryCheck } from './job-locks.js';
import { buildFinalMarkets, buildLiveMarkets, mergeFinalWithLive, recalcLiveMarkets } from './auto-finish-view.js';
import { runDeferredRetryPass } from './auto-finish-deferred.js';
import { logAutoFinishJobs } from './auto-finish-log.js';
import { finalizeAutoFinish } from './auto-finish-finalize.js';
import { projectUnknownJobs } from './unknown-jobs.js';
import { humanDelay as defaultHumanDelay } from './delay.js';
import { failureOf, jobLocation, outcomeInputOf, countsAgainstRetryBudget } from './job-outcome.js';
import { resolveAutoFinishRunState, shouldUsePrefetched, type AutoFinishRunOptions } from './auto-finish-options.js';
import { isCompletedForMarketReset } from '../../../application/auto-job/market-completion.js';
import { isCompletionUncertainRecord, jobActiveKey, jobStateKeyId, JOB_STATE_UNKNOWN_RESET, normalizeJobStateResetAt, type JobStateRecord } from '../../../contracts/job-state.js';
import { CompletionRecordWriter } from '../../../application/auto-job/completion-record.js';
import { EMPTY_MARKET_COMPLETED_JOBS, type MarketCompletedJobsState } from '../../../contracts/market-completed-jobs.js';
import type { JobMarketSyncEntry } from './job-market-sync.js';
import { buildServerPriority } from './server-priority.js';
import type { AutoFinishDeps, AutoFinishLiveRun, AutoFinishStatus, AutoJobsSink } from './auto-finish-types.js';

export type { AutoFinishDeps, AutoFinishLiveRun, AutoFinishStatus, AutoJobsSink } from './auto-finish-types.js';

/** Claim-only jobs may use a short-lived snapshot when their market failed. */
const CLAIM_ONLY_CACHE_MAX_AGE_MS = 5 * 60_000;
const RECHECK_DELAY_MS = 30_000;

export class AutoFinishCoordinator {
    private running = false;
    private completionsStatus: 'not-loaded' | 'loaded' | 'unavailable' = 'not-loaded';
    private completionsRevision = 0;
    private last: AutoFinishLastRun | null = null;
    private nextRetryAt: number | null = null;
    private retryReason: string | null = null;
    private retrySchedule = Promise.resolve();
    private dueRunPending = false;
    private firstRunTimer: ReturnType<typeof setTimeout> | null = null;
    private recheckAt = 0;
    private live: AutoFinishLiveRun | null = null;
    private progress: AutoJobProgress | null = null;
    private completedResets: Readonly<Record<string, string>> = {};
    private legacyCompletedJobs: Readonly<Record<string, string>> = {};
    private completedJobsByMarket: MarketCompletedJobsState = EMPTY_MARKET_COMPLETED_JOBS;
    private cancelRequested = false;
    private cancelReason: Exclude<AutoFinishStopReason, 'minigame'> | null = null;
    /** Stop the rest of this run once the game locks a minigame. */
    private minigameHalt = false;
    private autoJobs: AutoJobsSink | null = null;
    private readonly humanDelay: (minMs?: number, maxMs?: number) => Promise<void>;

    constructor(private readonly deps: AutoFinishDeps) {
        this.humanDelay = deps.humanDelay ?? defaultHumanDelay;
    }

    attachAutoJobs(sink: AutoJobsSink): void {
        this.autoJobs = sink;
    }

    isRunning(): boolean {
        return this.running;
    }

    isCancelRequested(): boolean {
        return this.cancelRequested;
    }

    lastRun(): AutoFinishLastRun | null {
        return this.last;
    }

    completedResetsSnapshot(): Readonly<Record<string, string>> {
        return this.completedResets;
    }

    completedJobsByMarketSnapshot(): MarketCompletedJobsState {
        return this.completedJobsByMarket;
    }

    legacyCompletedJobsSnapshot(): Readonly<Record<string, string>> {
        return this.legacyCompletedJobs;
    }

    completionStateStatus(): 'not-loaded' | 'loaded' | 'unavailable' {
        return this.completionsStatus;
    }

    completionsAvailable(): boolean {
        return this.completionsStatus === 'loaded';
    }

    /** Accept a state produced by a successful store cleanup/finalize. */
    applyCompletedByMarket(state: MarketCompletedJobsState): void {
        this.completionsRevision += 1;
        this.completionsStatus = 'loaded';
        this.completedJobsByMarket = state;
    }

    progressValue(): AutoJobProgress | null {
        return this.progress;
    }

    requestCancel(reason: Exclude<AutoFinishStopReason, 'minigame'> = 'user'): void {
        if (!this.running) return;
        this.cancelRequested = true;
        this.cancelReason ??= reason;
    }

    async restore(): Promise<void> {
        const state = await this.deps.store.get();
        this.last = state.last;
        this.completedResets = state.completedResets;
        this.legacyCompletedJobs = state.completedJobs;
        const revision = this.completionsRevision;
        try {
            const read = await this.readCompletedByMarket();
            if (revision === this.completionsRevision) {
                if (read.status === 'ok') this.applyCompletedByMarket(read.value);
                else if (read.status === 'missing') this.applyCompletedByMarket(EMPTY_MARKET_COMPLETED_JOBS);
                else {
                    this.completionsStatus = 'unavailable';
                    this.deps.logger.warn('auto-jobs', 'Market-scoped completion store is not trustworthy', {
                        status: read.status,
                    });
                }
            }
        } catch (error) {
            this.completionsStatus = 'unavailable';
            this.deps.logger.warn('auto-jobs', 'Failed to load market-scoped completions', {
                message: error instanceof Error ? error.message : String(error),
            });
        }
        await this.scheduleNextRefresh();
        await this.refreshRetrySchedule();
    }

    async status(): Promise<AutoFinishStatus> {
        const current = await this.deps.settings.get();
        const unknown = await projectUnknownJobs({
            jobStates: this.deps.jobStates,
            completions: this.deps.completions,
            logger: this.deps.logger,
        });
        return {
            enabled: current.autoFinishEnabled,
            running: this.running,
            currentRunId: this.live?.runId ?? null,
            live: this.live,
            last: this.last,
            progress: this.progress,
            nextRetryAt: this.nextRetryAt,
            nextStartAt: current.autoFinishEnabled && !current.helperMode && this.deps.locks.finishStartAt !== null
                ? Math.max(this.deps.locks.finishStartAt, this.recheckAt) : null,
            retryReason: this.retryReason,
            completedJobsByMarket: this.completedJobsByMarket,
            legacyCompletedJobs: this.legacyCompletedJobs,
            completionStateStatus: this.completionsStatus,
            unknownJobs: unknown.jobs,
            unknownStateStatus: unknown.status,
        };
    }

    async enable(): Promise<SettingsV1> {
        const current = await this.deps.settings.get();
        if (current.autoFinishEnabled) return current;
        const next = await this.deps.settings.update({ autoFinishEnabled: true });
        await this.onSettingsChanged(current, next);
        return next;
    }

    async disable(): Promise<SettingsV1> {
        const current = await this.deps.settings.get();
        const next = await this.deps.settings.update({ autoFinishEnabled: false });
        await this.onSettingsChanged(current, next);
        void this.scheduleNextRefresh();
        return next;
    }

    async cancel(reason: 'user' | 'page-recovery' = 'user'): Promise<void> {
        this.requestCancel(reason);
    }

    async onSettingsChanged(previous: SettingsV1, current: SettingsV1): Promise<void> {
        if (!current.autoFinishEnabled || current.helperMode) {
            this.requestCancel('disabled');
            this.deps.locks.finishStartAt = null;
        } else if (!previous.autoFinishEnabled || previous.helperMode) {
            this.deps.locks.finishStartAt = this.now() + 5000;
            this.recheckAt = 0;
        }
        await this.saveRetrySchedule();
    }

    dueMarketKeys(): ReadonlySet<string> {
        return new Set(this.deps.locks.pendingChecks()
            .filter(({ check }) => retryCheckAt(check) <= this.now())
            .map(({ marketKey }) => marketKey));
    }

    async refreshRetrySchedule(): Promise<void> {
        this.retrySchedule = this.retrySchedule.catch(() => undefined).then(async () => {
            const current = await this.deps.settings.get();
            const enabled = current.autoFinishEnabled && !current.helperMode;
            const first = enabled ? this.deps.locks.finishStartAt : null;
            if (this.firstRunTimer !== null) {
                clearTimeout(this.firstRunTimer);
                this.firstRunTimer = null;
            }
            if (first !== null && this.recheckAt <= first && first > this.now()) {
                // The alarm is durable; this timer keeps the initial countdown
                // responsive on Chrome versions that delay short alarms.
                this.firstRunTimer = setTimeout(() => {
                    this.firstRunTimer = null;
                    void this.runDue().catch((error: unknown) => this.deps.logger.warn('auto-finish', 'Initial market check failed', {
                        message: error instanceof Error ? error.message : String(error),
                    }));
                }, first - this.now());
            }
            const retry = enabled ? nextRetryCheck(this.deps.locks.pendingChecks().map(({ check }) => check), this.recheckAt) : null;
            this.nextRetryAt = retry?.at ?? null;
            this.retryReason = retry?.reason ?? null;
            const when = Math.min(first === null ? Infinity : Math.max(first, this.recheckAt), this.nextRetryAt ?? Infinity);
            this.deps.events.publish('auto.finish.schedule');
            if (!Number.isFinite(when)) {
                await this.deps.scheduler.clear(AUTO_FINISH_RETRY_ALARM);
                return;
            }
            const existing = await this.deps.scheduler.get(AUTO_FINISH_RETRY_ALARM).catch(() => null);
            if (existing?.scheduledTime === when && when > this.now()) return;
            this.deps.scheduler.create(AUTO_FINISH_RETRY_ALARM, { when: Math.max(when, this.now() + 1000) });
            this.deps.logger.debug('auto-finish', 'Scheduled automatic market check', { when, retryReason: this.retryReason });
        });
        await this.retrySchedule;
    }

    private async saveRetrySchedule(): Promise<void> {
        try {
            await this.deps.locks.persist('idle');
        } catch (error) {
            this.deps.logger.warn('auto-finish', 'Could not save the market retry plan', {
                message: error instanceof Error ? error.message : String(error),
            });
        }
        await this.refreshRetrySchedule();
    }

    async runDue(): Promise<void> {
        if (this.dueRunPending) return;
        this.dueRunPending = true;
        try {
            const result = await this.runExclusive('auto-finish-due', { trigger: 'due' });
            if (!result.ok && result.error.code !== 'AUTO_FINISH_DISABLED') {
                this.deps.logger.warn('auto-finish', 'Automatic market check deferred', { code: result.error.code });
            }
        } finally {
            this.dueRunPending = false;
            // Unavailable pages and partial reads must leave a future alarm.
            const first = this.deps.locks.finishStartAt;
            this.recheckAt = (first !== null && first <= this.now()) || this.dueMarketKeys().size > 0
                ? this.now() + RECHECK_DELAY_MS : 0;
            await this.refreshRetrySchedule();
        }
    }

    async pageReady(): Promise<void> {
        this.recheckAt = 0;
        await this.refreshRetrySchedule();
    }

    private async maintenanceUntil(serverId: string | null): Promise<number | null> {
        if (serverId === null) return null;
        const snapshot = await this.deps.snapshots.get();
        if (!snapshot.ok) return null;
        const endsAt = [...snapshot.value.servers.values()].find((server) => server.id === serverId)?.maintenance.endsAt;
        const until = endsAt ? Date.parse(endsAt) : NaN;
        return Number.isFinite(until) && until > this.now() ? until : null;
    }

    /**
     * Durable barrier: a Complete with an unconfirmed result must not be
     * re-executed merely because a fresh market row still contains the job.
     */
    /**
     * Direct bridge completion has no execution session. Prefer an active
     * Job State identity for the job over the current snapshot reset so a
     * reset advance cannot relabel an older task.
     */
    async resolveDirectReset(
        marketKey: string,
        jobId: string,
        fallback: string | null,
    ): Promise<
        | { readonly ok: true; readonly resetAt: string | null }
        | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
    > {
        if (!this.deps.jobStates) return { ok: true, resetAt: fallback };
        let records;
        try {
            records = await this.readJobStateBarrierRecords();
        } catch (error) {
            return {
                ok: false,
                error: {
                    code: 'COMPLETE_BARRIER_UNAVAILABLE',
                    message: `Job state barrier unavailable: ${error instanceof Error ? error.message : String(error)}`,
                },
            };
        }
        const terminal = new Set(['completed', 'failed', 'expired', 'blocked']);
        const active = records.filter((record) =>
            record.marketKey === marketKey && record.jobId === jobId && !terminal.has(record.status));
        if (active.length === 0) {
            if (fallback === null || !Number.isFinite(Date.parse(fallback))) {
                return {
                    ok: false,
                    error: {
                        code: 'COMPLETE_RESET_UNKNOWN',
                        message: 'No trustworthy reset is available for direct completion',
                    },
                };
            }
            return { ok: true, resetAt: fallback };
        }
        if (active.some((record) => record.resetAt === null || !Number.isFinite(Date.parse(record.resetAt)))) {
            return {
                ok: false,
                error: {
                    code: 'COMPLETE_IDENTITY_AMBIGUOUS',
                    message: 'Active Job State records do not provide a trustworthy reset identity',
                },
            };
        }
        const resets = new Set(active.map((record) => record.resetAt!));
        if (resets.size !== 1) {
            return {
                ok: false,
                error: {
                    code: 'COMPLETE_IDENTITY_AMBIGUOUS',
                    message: 'Active Job State records span multiple resets',
                },
            };
        }
        return { ok: true, resetAt: active[0]!.resetAt };
    }

    /** Direct bridge completion must use the same authoritative sidecar. */
    async recordDirectCompletion(
        marketKey: string,
        jobId: string,
        resetAt: string | null,
    ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }> {
        if (!resetAt || resetAt === JOB_STATE_UNKNOWN_RESET || !Number.isFinite(Date.parse(resetAt))) {
            return { ok: false, error: { code: 'COMPLETION_RESET_UNKNOWN', message: 'A known reset is required to record a completion' } };
        }
        const writer = new CompletionRecordWriter(this.deps.completions);
        const result = await writer.record({ marketKey, jobId, resetAt });
        return result.ok
            ? { ok: true }
            : { ok: false, error: { code: result.error.code, message: result.error.message } };
    }

    /** Persist a durable barrier for an ambiguous direct Complete result. */
    async markDirectUnconfirmed(marketKey: string, jobId: string, resetAt: string | null): Promise<void> {
        const mark = this.deps.completions.markUnconfirmed;
        if (!mark) throw new Error('completion barrier store is not configured');
        await mark.call(this.deps.completions, { marketKey, jobId, resetAt });
    }

    /** Used by direct bridge entries (manual job.complete) before any command. */
    async isCompletionBlocked(marketKey: string, jobId: string, resetAt: string | null): Promise<boolean> {
        const barrier = await this.loadCompletionBarrier();
        if (resetAt !== null && await this.deps.completions.getCompletion(marketKey, jobId) === resetAt) return true;
        return this.matchesCompletionBarrier(barrier, { marketKey, id: jobId } as JobOffer, resetAt);
    }

    /**
     * Job State is authoritative for an unresolved Complete Unknown. A partial
     * or unreadable shard set cannot prove that no such record exists, so the
     * barrier must fail closed instead of treating failed shards as empty.
     */
    private async readJobStateBarrierRecords(): Promise<readonly JobStateRecord[]> {
        const jobStates = this.deps.jobStates;
        if (!jobStates) return [];
        if (jobStates.listWithHealth) {
            let result;
            try {
                result = await jobStates.listWithHealth.call(jobStates);
            } catch (error) {
                throw new Error(error instanceof Error ? error.message : String(error));
            }
            if (result.status !== 'loaded') {
                throw new Error(`Job state read is ${result.status}`);
            }
            return result.records;
        }
        return jobStates.list();
    }

    private async readUnconfirmedBarrier(): Promise<Readonly<Record<string, Readonly<Record<string, string>>>>> {
        const completions = this.deps.completions;
        if (completions.getStateWithHealth) {
            let result;
            try {
                result = await completions.getStateWithHealth.call(completions);
            } catch (error) {
                throw new Error(error instanceof Error ? error.message : String(error));
            }
            if (result.status === 'corrupt' || result.status === 'unavailable') {
                throw new Error(`Completion store read is ${result.status}`);
            }
            return result.status === 'ok' ? (result.value.unconfirmedByMarket ?? {}) : {};
        }
        const readUnconfirmed = completions.getUnconfirmedState;
        if (!readUnconfirmed) return {};
        return readUnconfirmed.call(completions);
    }

    private async loadCompletionBarrier(): Promise<{
        readonly exact: ReadonlySet<string>;
        readonly unknown: ReadonlySet<string>;
        readonly all: ReadonlySet<string>;
    }> {
        const exact = new Set<string>();
        const unknown = new Set<string>();
        const all = new Set<string>();

        if (this.deps.jobStates) {
            let records;
            try {
                records = await this.readJobStateBarrierRecords();
            } catch (error) {
                throw new Error(`Job state barrier unavailable: ${error instanceof Error ? error.message : String(error)}`);
            }
            for (const record of records) {
                if (record.status === 'completed' || !isCompletionUncertainRecord(record)) continue;
                all.add(jobActiveKey(record.marketKey, record.jobId));
                if (record.resetAt === null) unknown.add(jobActiveKey(record.marketKey, record.jobId));
                else exact.add(jobStateKeyId(record));
            }
        }

        if (this.deps.completions.getStateWithHealth || this.deps.completions.getUnconfirmedState) {
            let barriers;
            try {
                barriers = await this.readUnconfirmedBarrier();
            } catch (error) {
                throw new Error(`Completion barrier unavailable: ${error instanceof Error ? error.message : String(error)}`);
            }
            for (const [marketKey, jobs] of Object.entries(barriers)) {
                for (const [jobId, resetAt] of Object.entries(jobs)) {
                    all.add(jobActiveKey(marketKey, jobId));
                    if (resetAt === 'unknown') unknown.add(jobActiveKey(marketKey, jobId));
                    else exact.add(jobStateKeyId({ marketKey, jobId, resetAt }));
                }
            }
        }

        return { exact, unknown, all };
    }

    /**
     * A fresh remote claimable row proves the reward is still unclaimed.
     * Release stale Complete-Unknown barriers for those identities only, then
     * let the normal claim-only path run. Non-claimable/ambiguous jobs stay
     * blocked, and a failed retry recreates the barrier through the normal path.
     *
     * This runs on every Auto Finish pass (not only an explicit force retry):
     * a timed-out Complete is exactly the case that leaves a claimable row
     * behind, and without this the job would stay "unknown" until the reset.
     */
    private async releaseClaimableCompletionBarriers(
        jobs: readonly JobOffer[],
        resetByMarket: ReadonlyMap<string, string>,
    ): Promise<number> {
        const claimable = jobs.filter((job) => job.alreadyTaken && job.canComplete);
        if (claimable.length === 0) return 0;

        let records: readonly JobStateRecord[] = [];
        const jobStates = this.deps.jobStates;
        if (jobStates) {
            try {
                if (jobStates.listWithHealth) {
                    const result = await jobStates.listWithHealth.call(jobStates);
                    if (result.status !== 'loaded') return 0;
                    records = result.records;
                } else {
                    records = await jobStates.list();
                }
            } catch (error) {
                this.deps.logger.warn('auto-jobs', 'Unable to read job state for force retry recovery', {
                    message: error instanceof Error ? error.message : String(error),
                });
                return 0;
            }
        }

        const at = new Date(this.deps.clock.now()).toISOString();
        let released = 0;
        for (const job of claimable) {
            const resetAt = resetByMarket.get(job.marketKey) ?? null;
            const normalizedReset = normalizeJobStateResetAt(resetAt);
            const matchingRecords = records.filter((entry) =>
                entry.marketKey === job.marketKey
                && entry.jobId === job.id
                && normalizeJobStateResetAt(entry.resetAt) === normalizedReset);
            // Only records created by this extension's explicit "unconfirmed"
            // path may be released. Legacy unknown records stay blocked (the
            // reconciler owns them) and are never rewritten here.
            const record = matchingRecords.find((entry) => entry.unconfirmed === true);
            if (matchingRecords.length > 0 && !record) continue;
            if (record && jobStates) {
                try {
                    await jobStates.upsert({
                        marketKey: record.marketKey,
                        jobId: record.jobId,
                        resetAt: record.resetAt,
                        status: 'ready-to-claim',
                        createdAt: record.createdAt,
                        updatedAt: at,
                        lastTransitionAt: at,
                        ...(record.errorCode ? { errorCode: record.errorCode } : {}),
                        ...(record.lastError ? { lastError: record.lastError } : {}),
                        ...(record.stage ? { stage: record.stage } : {}),
                    });
                    released += 1;
                } catch (error) {
                    this.deps.logger.warn('auto-jobs', 'Failed to release claimable completion barrier', {
                        jobId: job.id,
                        marketKey: job.marketKey,
                        message: error instanceof Error ? error.message : String(error),
                    });
                    continue;
                }
            }
            const clear = this.deps.completions.clearUnconfirmed;
            if (clear) {
                try {
                    await clear.call(this.deps.completions, { marketKey: job.marketKey, jobId: job.id, resetAt });
                } catch (error) {
                    this.deps.logger.warn('auto-jobs', 'Failed to clear completion fallback barrier', {
                        jobId: job.id,
                        marketKey: job.marketKey,
                        message: error instanceof Error ? error.message : String(error),
                    });
                }
            }
        }
        if (released > 0) {
            this.deps.logger.info('auto-jobs', `Released ${released} claimable completion barrier(s)`, { released });
        }
        return released;
    }

    private matchesCompletionBarrier(
        barrier: { readonly exact: ReadonlySet<string>; readonly unknown: ReadonlySet<string>; readonly all: ReadonlySet<string> },
        job: JobOffer,
        resetAt: string | null,
    ): boolean {
        const jobKey = jobActiveKey(job.marketKey, job.id);
        if (resetAt === null) return barrier.all.has(jobKey);
        if (barrier.unknown.has(jobKey)) return true;
        return barrier.exact.has(jobStateKeyId({ marketKey: job.marketKey, jobId: job.id, resetAt }));
    }

    async runExclusive(owner: string, options: AutoFinishRunOptions = {}): Promise<{ readonly ok: true; readonly value: AutoFinishRunResult } | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }> {
        const trigger = options.trigger ?? 'manual';
        if ((await this.deps.settings.get()).helperMode) {
            return { ok: false, error: { code: 'HELPER_MODE', message: 'Disable Helper Mode in Settings before starting automation' } };
        }
        const result = await this.deps.networkOps.enqueue<AutoFinishRunResult, { code: string; message: string }>({ owner, reason: 'auto-jobs', priority: options.forceRefresh ? 80 : 50 }, async () => {
            const settings = await this.deps.settings.get();
            if (settings.helperMode) return { ok: false as const, error: { code: 'HELPER_MODE', message: 'Disable Helper Mode in Settings before starting automation' } };
            if (trigger !== 'manual' && !settings.autoFinishEnabled) {
                return { ok: false as const, error: { code: 'AUTO_FINISH_DISABLED', message: 'Auto Finish is disabled' } };
            }
            let markets = options.markets;
            if (trigger === 'due') {
                const first = this.deps.locks.finishStartAt;
                if (first === null || first > this.now()) {
                    const due = this.dueMarketKeys();
                    if (due.size === 0) return { ok: true as const, value: { jobs: 0, done: 0, failed: 0, stopped: false, markets: [], failures: [] } };
                    markets = JOB_MARKETS.filter((market) => due.has(market.key));
                }
            }
            if (this.deps.canUseGamePage && !await this.deps.canUseGamePage()) {
                return { ok: false as const, error: { code: 'GAME_PAGE_WAITING', message: 'Waiting for an available game page or for the minigame to close' } };
            }
            const latest = await this.deps.settings.get();
            if (latest.helperMode || (trigger !== 'manual' && !latest.autoFinishEnabled)) {
                return { ok: false as const, error: { code: 'AUTO_FINISH_DISABLED', message: 'Auto Finish is disabled' } };
            }
            const finished = await this.run(owner, { ...options, trigger, ...(markets ? { markets } : {}) });
            if ('busy' in finished) {
                return { ok: false as const, error: { code: 'AUTO_FINISH_BUSY', message: 'Auto Finish is already running' } };
            }
            return { ok: true as const, value: finished };
        });
        if (!result.ok) return { ok: false, error: { code: result.error?.code ?? 'AUTO_FINISH_FAILED', message: result.error?.message ?? 'Auto Finish failed' } };
        // `networkOps.enqueue` already returns the callback's Result. Do not
        // unwrap `result.value` again: doing so made every successful run look
        // like "Auto Finish returned no result".
        return result;
    }

    async run(
        owner: string,
        options: AutoFinishRunOptions = {},
        prefetched?: { readonly jobs: readonly JobOffer[]; readonly markets: readonly JobMarketSyncEntry[] },
    ): Promise<AutoFinishRunResult | { readonly busy: true }> {
        if (this.running) return { busy: true };
        this.running = true;
        this.cancelRequested = false;
        this.cancelReason = null;
        this.minigameHalt = false;
        const runId = `auto-finish-${this.now()}`;
        this.live = { runId, startedAt: this.now(), markets: [] };
        this.broadcastLive();
        this.deps.runLogs.add(runId, 'info', 'auto-jobs', `Run started (owner: ${owner}, forceRefresh: ${options.forceRefresh === true}, retryFailed: ${options.retryFailed === true})`, { runId, owner, options });
        try {
            const synced = prefetched && shouldUsePrefetched(options, prefetched)
                ? prefetched
                : await this.deps.markets.syncAll(
                    owner,
                    'auto-finish',
                    options.markets,
                    undefined,
                    () => this.cancelRequested,
                );
            if (synced.markets.length > 0 && synced.markets.every((market) => market.ok && !market.stale)
                && this.deps.locks.finishStartAt !== null
                && (this.deps.locks.finishStartAt <= this.now() || options.forceRefresh === true)) {
                this.deps.locks.finishStartAt = null;
            }
            const runJobs = this.withCachedClaimOnly(synced).jobs;
            this.publishSnapshot({ at: this.now(), jobs: synced.jobs, markets: synced.markets });
            this.deps.runLogs.add(runId, 'info', 'auto-jobs', `Synced ${synced.jobs.length} job(s) from ${synced.markets.filter((market) => market.ok).length} market(s)`, {
                jobs: synced.jobs.length,
                markets: synced.markets.filter((market) => market.ok).map((market) => market.marketKey),
            });
            const currentSettings = await this.deps.settings.get();
            if (currentSettings.helperMode || (options.trigger && options.trigger !== 'manual' && !currentSettings.autoFinishEnabled)) {
                this.requestCancel('disabled');
            }
            const allowedTypes = new Set(currentSettings.autoCompleteJobTypes);
            const stored = await this.deps.store.get();
            const state = resolveAutoFinishRunState(options, stored);
            const completedResets = state.completedResets;
            const legacyCompletedJobs = state.completedJobs;
            if (options.clearLocalState === true) await this.clearCompletedByMarket();
            const loaded = await this.loadCompletedByMarket('run');
            if (!loaded.ok) throw new Error('Market-scoped completion state is unavailable');
            const completedByMarket = loaded.state;
            const resetByMarket = new Map<string, string>();
            for (const market of synced.markets) {
                if (market.ok && typeof market.resetAt === 'string' && market.resetAt.length > 0) {
                    resetByMarket.set(market.marketKey, market.resetAt);
                }
            }
            // See the prefetched path: claimable evidence must be able to
            // release a timed-out Complete barrier on every run.
            await this.releaseClaimableCompletionBarriers(synced.jobs, resetByMarket);
            const unconfirmed = await this.loadCompletionBarrier();
            if (state.clearAttempts) this.deps.locks.clearAttempts();
            if (state.clearLocks) this.deps.locks.clearLocks();
            this.deps.locks.reconcileResets(resetByMarket);
            const observedMarkets = new Set(synced.markets.filter((market) => market.ok && !market.stale).map((market) => market.marketKey));
            const observedJobs = new Map(synced.jobs.map((job) => [jobIdentityKey(job.marketKey, job.id), job]));
            for (const { marketKey, jobId, check } of this.deps.locks.pendingChecks()) {
                if (!observedMarkets.has(marketKey) || check.until > this.now()) continue;
                const job = observedJobs.get(jobIdentityKey(marketKey, jobId));
                if (!job || (!job.canComplete && !allowedTypes.has(job.type))
                    || this.matchesCompletionBarrier(unconfirmed, job, resetByMarket.get(marketKey) ?? null)
                    || isCompletedForMarketReset(completedByMarket, marketKey, jobId, resetByMarket.get(marketKey) ?? null)) {
                    this.deps.locks.deleteCheck(marketKey, jobId);
                }
            }
            const runnable = runJobs.filter((job) => {
                const resetAt = resetByMarket.get(job.marketKey) ?? null;
                if (this.matchesCompletionBarrier(unconfirmed, job, resetAt)) return false;
                // The completion sidecar is authoritative even for a stale
                // claim-only row. Never re-complete a job already recorded for
                // this market reset.
                if (isCompletedForMarketReset(completedByMarket, job.marketKey, job.id, resetAt)) return false;
                // Claim-only jobs bypass locks, server/type checks and the
                // retry/completion budgets: the decryption/minigame is already
                // finished, only completion remains.
                const pending = this.deps.locks.checkFor(job.marketKey, job.id);
                const waiting = pending !== undefined && pending.until > this.now();
                if (job.alreadyTaken && job.canComplete) return !(waiting && pending.claimOnly);
                if (job.serverId === null && !isServerlessJob(job.type)) return false;
                if (!allowedTypes.has(job.type)) return false;
                if (this.deps.locks.isRetryExhausted(job.marketKey, job.id)) return false;
                if (this.deps.locks.isLocked(job.marketKey, job.id)) return false;
                if (waiting) return false;
                return true;
            });
            const runnableIds = new Set(runnable.map((job) => jobIdentityKey(job.marketKey, job.id)));
            const skipped = { noServer: 0, typeDisabled: 0, locked: 0, retryExhausted: 0, completed: 0, completionUnknown: 0 };
            for (const job of runJobs) {
                if (runnableIds.has(jobIdentityKey(job.marketKey, job.id))) continue;
                const resetAt = resetByMarket.get(job.marketKey) ?? null;
                if (this.matchesCompletionBarrier(unconfirmed, job, resetAt)) skipped.completionUnknown += 1;
                else if (!job.serverId && !isServerlessJob(job.type)) skipped.noServer += 1;
                else if (!allowedTypes.has(job.type)) skipped.typeDisabled += 1;
                else if (this.deps.locks.isLocked(job.marketKey, job.id) || (this.deps.locks.checkFor(job.marketKey, job.id)?.until ?? 0) > this.now()) skipped.locked += 1;
                else if (this.deps.locks.isRetryExhausted(job.marketKey, job.id)) skipped.retryExhausted += 1;
                else skipped.completed += 1;
            }
            if (runnable.length < runJobs.length) {
                const blocked = runJobs
                    .filter((job) => !runnableIds.has(jobIdentityKey(job.marketKey, job.id)))
                    .slice(0, 10)
                    .map((job) => {
                        const resetAt = resetByMarket.get(job.marketKey) ?? null;
                        if (this.matchesCompletionBarrier(unconfirmed, job, resetAt)) {
                            return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: 'completion-unknown', ...(resetAt ? { resetAt } : {}) };
                        }
                        const lockUntil = this.deps.locks.lockUntil(job.marketKey, job.id);
                        if (lockUntil !== undefined && lockUntil > this.now()) {
                            return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: 'minigame-lock', lockExpiresAt: lockUntil };
                        }
                        const pending = this.deps.locks.checkFor(job.marketKey, job.id);
                        if (pending && pending.until > this.now()) {
                            return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: pending.reason, retryAt: pending.until };
                        }
                        if (this.deps.locks.isRetryExhausted(job.marketKey, job.id)) {
                            return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: 'retry-exhausted' };
                        }
                        if (job.serverId === null && !isServerlessJob(job.type)) {
                            return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: 'no-server' };
                        }
                        if (!allowedTypes.has(job.type)) {
                            return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: 'type-disabled' };
                        }
                        return { jobId: job.id, name: job.name, marketKey: job.marketKey, reason: 'completed' };
                    });
                this.deps.runLogs.add(runId, 'info', 'auto-jobs', `Selection: ${runnable.length}/${runJobs.length} runnable; skipped ${runJobs.length - runnable.length}`, {
                    ...skipped,
                    allowedTypes: [...allowedTypes],
                    blocked,
                });
            }
            this.live = {
                ...(this.live ?? { runId, startedAt: this.now() }),
                markets: this.mergePreviousMarkets(buildLiveMarkets(synced, runnable, allowedTypes, this.deps.locks, this.now(), {
                    completedJobsByMarket: completedByMarket,
                    resetByMarket,
                })),
            };
            this.broadcastLive();
            const priority = runnable.length > 0 ? await buildServerPriority(this.deps.snapshots) : () => 0;
            this.progress = null;
            const completedMarketIds = new Set<string>();
            const shouldStop = () => this.cancelRequested || this.minigameHalt || this.deps.gamePageUnavailable?.() === true;
            const runQueue = (jobs: readonly JobOffer[]) => this.deps.queue.run(jobs, {
                owner,
                serverPriority: priority,
                shouldStop,
                betweenJobs: () => this.humanDelay(2000, 3500),
                onProgress: (progress) => {
                    this.progress = progress;
                    this.updateLiveJob(progress.marketKey, progress.jobId, { status: 'running' });
                    this.deps.runLogs.add(runId, 'info', 'auto-jobs', `Running ${jobLocation(progress.jobName, progress.serverName)} (${progress.index}/${progress.total})`, {
                        jobId: progress.jobId,
                        index: progress.index,
                        total: progress.total,
                    });
                    this.deps.events.publish('auto.jobs.progress', progress);
                },
                onJobResult: (job, jobResult) => {
                    if (jobResult.ok) {
                        this.deps.locks.deleteLock(job.marketKey, job.id);
                        this.deps.locks.deleteCheck(job.marketKey, job.id);
                        void this.deps.locks.persist('running');
                        this.updateLiveJob(job.marketKey, job.id, { status: 'done' });
                        this.deps.runLogs.add(runId, 'info', 'auto-jobs', `Completed ${jobLocation(job.name, job.serverName)}`, { jobId: job.id, marketKey: job.marketKey });
                        completedMarketIds.add(job.marketId);
                    } else {
                        const jobError = jobResult.error ?? {
                            code: 'JOB_FAILED' as const,
                            message: 'Job failed without error details',
                        };
                        if (jobError.lockExpiresAt !== undefined && jobError.lockExpiresAt > this.now()) {
                            this.deps.locks.setLock(
                                job.marketKey,
                                job.id,
                                jobError.lockExpiresAt,
                                resetByMarket.get(job.marketKey) ?? null,
                                !this.cancelRequested,
                            );
                            void this.deps.locks.persist('running');
                            // The lock is minigame-wide, not file-specific.
                            // Stop the queue instead of opening another file and
                            // abandoning the room a second time.
                            if (jobError.stage === 'minigame') this.minigameHalt = true;
                        }
                        if (jobError.detailCode === 'MINIGAME_WINDOW_PENDING') this.minigameHalt = true;
                        const outcome = classifyJobFailure({
                            code: jobError.code,
                            ...(jobError.detailCode !== undefined ? { detailCode: jobError.detailCode } : {}),
                            message: jobError.message,
                            ...(jobError.stage !== undefined ? { stage: jobError.stage } : {}),
                            ...(jobError.retryable !== undefined ? { retryable: jobError.retryable } : {}),
                            ...(jobError.retryAt !== undefined ? { retryAt: jobError.retryAt } : {}),
                            ...(jobError.lockExpiresAt !== undefined ? { lockExpiresAt: jobError.lockExpiresAt } : {}),
                        });
                        this.updateLiveJob(job.marketKey, job.id, {
                            status: outcome.status === 'expired' ? 'expired' : outcome.status,
                            error: jobError.message,
                            code: jobError.detailCode ?? jobError.code,
                            ...(jobError.retryable !== undefined ? { retryable: jobError.retryable } : {}),
                            ...(jobError.retryAt !== undefined ? { retryAt: jobError.retryAt } : {}),
                            ...(jobError.lockExpiresAt !== undefined ? { lockExpiresAt: jobError.lockExpiresAt } : {}),
                            ...(jobError.stage !== undefined ? { stage: jobError.stage } : {}),
                        });
                    }
                },
            });
            const result = runnable.length > 0 ? await runQueue(runnable) : { done: [], failed: [], stopped: this.cancelRequested };
            const deferredOutcome = await runDeferredRetryPass({
                owner,
                runId,
                done: result.done,
                failed: result.failed,
                cancelRequested: () => result.stopped || shouldStop(),
                markets: this.deps.markets,
                publishSnapshot: (update) => this.publishSnapshot(update),
                runQueue,
                runLogs: this.deps.runLogs,
                now: () => this.now(),
                humanDelay: this.humanDelay,
            });
            const runDone = [...deferredOutcome.runDone];
            const failedById = deferredOutcome.failedById;
            const deferredExpiredIds = deferredOutcome.deferredExpiredIds;

            const doneIds = new Set(runDone.map((job) => jobIdentityKey(job.marketKey, job.id)));
            const effectiveFailed = [...failedById.values()].filter((entry) => !doneIds.has(jobIdentityKey(entry.job.marketKey, entry.job.id)));
            const outcomes = new Map<string, JobOutcome>();
            for (const entry of effectiveFailed) outcomes.set(jobIdentityKey(entry.job.marketKey, entry.job.id), classifyJobFailure(outcomeInputOf(entry)));
            for (const id of deferredExpiredIds) outcomes.set(id, { status: 'expired', reason: 'expired' });

            const terminalEntries = effectiveFailed.filter((entry) => outcomes.get(jobIdentityKey(entry.job.marketKey, entry.job.id))?.status === 'failed');
            const retryEntries = effectiveFailed.filter((entry) => outcomes.get(jobIdentityKey(entry.job.marketKey, entry.job.id))?.status === 'retry');
            for (const entry of retryEntries) {
                const outcome = outcomes.get(jobIdentityKey(entry.job.marketKey, entry.job.id));
                // Network, maintenance and game-lock failures are time based:
                // they retry on the next scheduled pass instead of consuming the
                // per-job budget. Otherwise one bad network batch hid jobs until
                // the next market reset.
                if (outcome && !countsAgainstRetryBudget(outcome)) continue;
                const resetAt = resetByMarket.get(entry.job.marketKey) ?? null;
                this.deps.locks.recordRetry(entry.job.marketKey, entry.job.id, resetAt);
            }
            for (const entry of effectiveFailed) {
                const { marketKey, id } = entry.job;
                const outcome = outcomes.get(jobIdentityKey(marketKey, id));
                if (this.cancelRequested) continue;
                if (outcome?.status !== 'retry') {
                    this.deps.locks.deleteCheck(marketKey, id);
                    continue;
                }
                if ((entry.error.lockExpiresAt ?? 0) > this.now()) continue;
                const maintenance = outcome.reason === 'maintenance' ? await this.maintenanceUntil(entry.job.serverId) : null;
                let reason: JobRetryCheck['reason'] = 'job retry';
                if (outcome.reason === 'maintenance') reason = 'maintenance';
                if (outcome.reason === 'minigame-window') reason = 'minigame window';
                this.deps.locks.setCheck(marketKey, id, {
                    until: entry.error.retryAt ?? maintenance ?? this.now() + 10 * 60_000,
                    resetAt: resetByMarket.get(marketKey) ?? null,
                    reason,
                    ...(entry.error.stage === 'complete' || (entry.job.alreadyTaken && entry.job.canComplete) ? { claimOnly: true } : {}),
                });
            }
            if (this.minigameHalt && !this.cancelRequested) {
                const halted = effectiveFailed.find(({ error }) => error.detailCode === 'MINIGAME_WINDOW_PENDING'
                    || (error.stage === 'minigame' && error.lockExpiresAt !== undefined));
                const resumeAt = halted?.error.retryAt ?? this.now() + RECHECK_DELAY_MS;
                const failedIds = new Set(effectiveFailed.map(({ job }) => jobIdentityKey(job.marketKey, job.id)));
                for (const job of runnable) {
                    const key = jobIdentityKey(job.marketKey, job.id);
                    if (failedIds.has(key) || doneIds.has(key)) continue;
                    this.deps.locks.setCheck(job.marketKey, job.id, {
                        until: resumeAt,
                        resetAt: resetByMarket.get(job.marketKey) ?? null,
                        reason: halted?.error.lockExpiresAt !== undefined ? 'job retry' : 'minigame window',
                    });
                }
            }
            for (const job of runDone) {
                this.deps.locks.deleteLock(job.marketKey, job.id);
                this.deps.locks.deleteCheck(job.marketKey, job.id);
            }
            if (runnable.length > 0) await this.deps.history.record(runDone, terminalEntries, retryEntries);
            this.deps.locks.pruneExpiredLocks();
            for (const [index, marketId] of [...completedMarketIds].entries()) {
                if (this.deps.gamePageUnavailable?.()) break;
                await this.deps.markets.refreshCachedOptions(marketId);
                if (index < completedMarketIds.size - 1) await this.humanDelay(350, 700);
            }

            let markets = buildFinalMarkets({
                synced,
                allowedTypes,
                doneIds,
                completedJobsByMarket: completedByMarket,
                resetByMarket,
                locks: this.deps.locks,
                outcomes,
                failedById,
                stopped: result.stopped,
                now: this.now(),
                previousMarkets: this.last?.markets ?? [],
                doneJobs: runDone,
            });

            const failures: AutoFinishFailure[] = terminalEntries.map(failureOf);
            if (this.live) markets = mergeFinalWithLive(markets, this.live.markets);
            logAutoFinishJobs({
                runId,
                failures,
                retryEntries,
                effectiveFailed,
                outcomes,
                locks: this.deps.locks,
                runLogs: this.deps.runLogs,
                logger: this.deps.logger,
            });
            const totalRetry = markets.reduce((sum, market) => sum + (market.retry ?? 0), 0);
            const totalSkipped = markets.reduce((sum, market) => sum + (market.skipped ?? 0), 0);
            const totalExpired = markets.reduce((sum, market) => sum + (market.expired ?? 0), 0);
            this.deps.runLogs.add(runId, 'info', 'auto-jobs', `Run finished: ${runDone.length} done, ${totalRetry} retrying, ${totalSkipped} skipped, ${totalExpired} expired, ${failures.length} failed, ${runnable.length} total${result.stopped ? ' (stopped)' : ''}`, {
                done: runDone.length,
                retry: totalRetry,
                skipped: totalSkipped,
                expired: totalExpired,
                failed: failures.length,
                total: runnable.length,
                stopped: result.stopped,
            });
            this.live = null;
            const stopReason = this.cancelReason ?? (this.deps.gamePageUnavailable?.() ? 'page-recovery' : this.minigameHalt ? 'minigame' : undefined);
            const finalized = await finalizeAutoFinish(this.finalizeDeps(), {
                runId,
                owner,
                syncedJobs: runJobs.length,
                markets,
                failures,
                completedResets,
                completedJobs: legacyCompletedJobs,
                runDoneCount: runDone.length,
                runnableCount: runnable.length,
                totalRetry,
                totalSkipped,
                totalExpired,
                stopped: result.stopped || stopReason !== undefined,
                ...(stopReason ? { stopReason } : {}),
                dismiss: runnable.length > 0,
                currentSettings,
                cancelRequested: () => this.cancelRequested,
            });
            this.last = finalized.last;
            this.completedResets = finalized.completedResets;
            this.legacyCompletedJobs = finalized.completedJobs;
            if (finalized.completionStateAvailable) this.applyCompletedByMarket(finalized.completedJobsByMarket);
            else this.completionsStatus = 'unavailable';
            return finalized.result;
        } finally {
            this.progress = null;
            this.live = null;
            this.cancelRequested = false;
            this.cancelReason = null;
            this.minigameHalt = false;
            this.running = false;
            await this.saveRetrySchedule();
        }
    }

    private now(): number {
        return this.deps.clock.now();
    }

    /**
     * When a market fetch fails, keep only claim-only jobs from the short-lived
     * Auto Jobs snapshot. Completing an already-finished job is safe; no other
     * cached action is ever used for execution.
     */
    private withCachedClaimOnly(synced: {
        readonly jobs: readonly JobOffer[];
        readonly markets: readonly JobMarketSyncEntry[];
    }): { readonly jobs: readonly JobOffer[]; readonly markets: readonly JobMarketSyncEntry[] } {
        const failedKeys = new Set(synced.markets.filter((market) => !market.ok).map((market) => market.marketKey));
        if (failedKeys.size === 0) return synced;
        const snapshot = this.autoJobs?.snapshotView();
        if (!snapshot) return synced;
        const seen = new Set(synced.jobs.map((job) => jobIdentityKey(job.marketKey, job.id)));
        const cached = snapshot.jobs.filter((job) => {
            if (!failedKeys.has(job.marketKey) || !job.alreadyTaken || !job.canComplete || seen.has(jobIdentityKey(job.marketKey, job.id))) return false;
            const cachedMarket = snapshot.markets.find((market) => market.marketKey === job.marketKey);
            const updatedAt = cachedMarket?.updatedAt ?? snapshot.at;
            return this.now() - updatedAt <= CLAIM_ONLY_CACHE_MAX_AGE_MS;
        });
        if (cached.length === 0) return synced;
        return { jobs: [...synced.jobs, ...cached], markets: synced.markets };
    }

    /**
     * A per-market refresh only contains the markets that were stale. Keep the
     * previous rows of markets that were not refreshed.
     */
    private mergePreviousMarkets(markets: readonly AutoFinishMarketResult[]): AutoFinishMarketResult[] {
        const previous = this.last?.markets ?? [];
        if (previous.length === 0) return [...markets];
        const seen = new Set(markets.map((market) => market.marketKey));
        return [...markets, ...previous.filter((market) => !seen.has(market.marketKey))];
    }

    private async readCompletedByMarket(): Promise<
        | { readonly status: 'ok'; readonly value: MarketCompletedJobsState }
        | { readonly status: 'missing' }
        | { readonly status: 'corrupt'; readonly error?: string }
        | { readonly status: 'unavailable'; readonly error?: string }
    > {
        const getStateWithHealth = this.deps.completions.getStateWithHealth;
        if (getStateWithHealth) return getStateWithHealth.call(this.deps.completions);
        try {
            return { status: 'ok', value: await this.deps.completions.getState() };
        } catch (error) {
            return { status: 'unavailable', error: error instanceof Error ? error.message : String(error) };
        }
    }

    private async loadCompletedByMarket(context: string): Promise<{ readonly ok: true; readonly state: MarketCompletedJobsState } | { readonly ok: false }> {
        const revision = this.completionsRevision;
        try {
            const read = await this.readCompletedByMarket();
            if (revision !== this.completionsRevision) {
                // A cleanup/finalize updated the cache while this read was in
                // flight; never overwrite it with an older observation.
                return { ok: true, state: this.completedJobsByMarket };
            }
            if (read.status === 'ok') {
                this.applyCompletedByMarket(read.value);
                return { ok: true, state: read.value };
            }
            if (read.status === 'missing') {
                this.applyCompletedByMarket(EMPTY_MARKET_COMPLETED_JOBS);
                return { ok: true, state: EMPTY_MARKET_COMPLETED_JOBS };
            }
            this.completionsStatus = 'unavailable';
            this.deps.logger.warn('auto-jobs', `Market-scoped completion store is not trustworthy (${context})`, {
                status: read.status,
                ...(read.error !== undefined ? { message: read.error } : {}),
            });
            return { ok: false };
        } catch (error) {
            this.completionsStatus = 'unavailable';
            this.deps.logger.warn('auto-jobs', `Failed to load market-scoped completions (${context})`, {
                message: error instanceof Error ? error.message : String(error),
            });
            return { ok: false };
        }
    }

    private async clearCompletedByMarket(): Promise<void> {
        await this.deps.completions.clear();
        this.applyCompletedByMarket(EMPTY_MARKET_COMPLETED_JOBS);
    }

    private finalizeDeps() {
        return {
            store: this.deps.store,
            completions: this.deps.completions,
            events: this.deps.events,
            runLogs: this.deps.runLogs,
            autoJobs: this.autoJobs!,
            now: () => this.now(),
            onPersisted: (
                last: import('../../../contracts/auto-finish.js').AutoFinishLastRun,
                completedResets: Readonly<Record<string, string>>,
                legacyCompletedJobs: Readonly<Record<string, string>>,
                completedJobsByMarket: MarketCompletedJobsState,
                completionStateAvailable: boolean,
            ) => {
                this.last = last;
                this.completedResets = completedResets;
                this.legacyCompletedJobs = legacyCompletedJobs;
                if (completionStateAvailable) this.applyCompletedByMarket(completedJobsByMarket);
                else this.completionsStatus = 'unavailable';
                void this.scheduleNextRefresh();
            },
        };
    }

    private publishSnapshot(update: AutoJobsSnapshot): void {
        this.autoJobs?.publishSnapshot(update);
    }

    private async scheduleNextRefresh(): Promise<void> {
        await this.autoJobs?.scheduleNextRefresh();
    }

    private broadcastLive(): void {
        if (this.live) this.deps.events.publish('auto.jobs.live', this.live);
    }

    private updateLiveJob(marketKey: string, jobId: string, patch: Partial<AutoFinishJobResult>): void {
        if (!this.live) return;
        this.live = {
            ...this.live,
            markets: recalcLiveMarkets(this.live.markets.map((market) => ({
                ...market,
                jobs: market.marketKey === marketKey
                    ? (market.jobs ?? []).map((job) => job.jobId === jobId ? { ...job, ...patch } : job)
                    : market.jobs,
            }))),
        };
        this.broadcastLive();
    }
}

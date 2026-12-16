import { describe, expect, it, vi } from 'vitest';
import { AutoFinishCoordinator } from './auto-finish.js';
import type { AutoFinishDeps } from './auto-finish-types.js';
import type { JobOffer } from '../../../domains/jobs/model.js';
import type { JobStateRecord } from '../../../contracts/job-state.js';
import type { AutoJobQueueOptions } from '../../../application/auto-job/queue.js';
import { AutoJobQueueService } from '../../../application/auto-job/queue.js';
import { AUTO_FINISH_RETRY_ALARM } from './alarm-ids.js';
import { settingsV1Schema } from '../../../contracts/storage.js';
import { MarketCompletedJobsStore } from '../../../infrastructure/storage/market-completed-jobs-store.js';
import type { MarketCompletionStateReadResult, MarketCompletionStorePort } from '../../../application/auto-job/market-completion.js';
import { JobLockRegistry } from './job-locks.js';
import { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import { MemoryStorageArea } from '../../../infrastructure/storage/storage-area.js';

const resetAt = '2026-11-20T11:00:00.000Z';

function makeCoordinator(options: { readonly failingCompletionRead?: boolean; readonly failingClear?: boolean } = {}) {
    let settings = settingsV1Schema.parse({ helperMode: false, autoFinishEnabled: true });
    const now = { value: 1 };
    const lockStore = new AutomationStateStore(new MemoryStorageArea(), () => now.value);
    const legacy = {
        get: vi.fn(async () => ({ last: null, completedResets: { home: resetAt }, completedJobs: { legacy: resetAt } })),
        set: vi.fn(async () => undefined),
    };
    const completions = new MarketCompletedJobsStore(new MemoryStorageArea(), { now: () => 1 });
    const deps = {
        settings: { get: vi.fn(async () => settings), update: vi.fn(async (patch) => settings = { ...settings, ...patch }) },
        scheduler: { create: vi.fn(), clear: vi.fn(async () => undefined), get: vi.fn(async () => null) },
        events: { publish: vi.fn() },
        logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        runLogs: { add: vi.fn() },
        clock: { now: () => now.value },
        store: legacy,
        completions: options.failingCompletionRead
            ? {
                getState: async () => { throw new Error('sidecar unavailable'); },
                getCompletion: async () => null,
                clear: async () => undefined,
                pruneMarketBeforeReset: async () => ({ status: 'pruned' as const, removed: 0, state: { byMarket: {} } }),
                recordCompletion: async () => ({ status: 'written' as const }),
            }
            : options.failingClear
                ? {
                    getState: async () => ({ byMarket: { home: { shared: resetAt } } }),
                    getCompletion: async () => resetAt,
                    clear: async () => { throw new Error('clear failed'); },
                    pruneMarketBeforeReset: async () => ({ status: 'pruned' as const, removed: 0, state: { byMarket: {} } }),
                    recordCompletion: async () => ({ status: 'written' as const }),
                }
                : completions,
        locks: new JobLockRegistry(lockStore, () => now.value),
        history: { record: vi.fn(async () => undefined) },
        queue: { run: vi.fn() },
        markets: { syncAll: vi.fn(), syncOne: vi.fn(), refreshCachedOptions: vi.fn(async () => undefined) },
        snapshots: { get: vi.fn(async () => ({ ok: false as const, error: { code: 'NONE', message: 'none' } })) },
        networkOps: { enqueue: vi.fn() },
        humanDelay: async () => undefined,
    } as unknown as AutoFinishDeps;
    const coordinator = new AutoFinishCoordinator(deps);
    const sink = {
        publishSnapshot: vi.fn(),
        scheduleNextRefresh: vi.fn(async () => undefined),
        snapshotView: () => null,
        dismissFailedJobs: vi.fn(async () => ({ dismissed: 0, failed: 0, markets: [], errors: [] })),
    };
    coordinator.attachAutoJobs(sink);
    return { coordinator, deps, legacy, completions, sink, now, lockStore };
}

function prefetched() {
    return { jobs: [], markets: [] };
}

function decryptJob(id: string, marketKey = 'home'): JobOffer {
    return {
        id, name: id, type: 'File Decryption', marketId: marketKey, marketKey, serverId: null, serverName: null,
        rewardCredits: 0, rewardReputation: 0, deposit: 0, alreadyTaken: true, canComplete: false,
    };
}

function market(marketKey: string, reset = resetAt) {
    return { marketKey, label: marketKey, ok: true as const, skipped: 0, resetAt: reset };
}

describe('Auto Finish trigger lifecycle', () => {
    it.each([
        { code: 'MINIGAME_FAILED', deadline: { lockExpiresAt: 25_000 }, reason: 'minigame lock', recheck: 40_000 },
        { code: 'MINIGAME_WINDOW_PENDING', deadline: { retryAt: 50_000 }, reason: 'minigame window', recheck: 65_000 },
    ])('reschedules a protected stop for $reason and keeps it through a partial refresh', async ({ code, deadline, reason, recheck }) => {
        const made = makeCoordinator();
        const first = decryptJob('first');
        const second = decryptJob('second', 'dark');
        const runner = { run: vi.fn(async () => ({
            ok: false as const,
            error: { code: 'JOB_FAILED' as const, detailCode: code, message: 'Waiting for minigame', stage: 'minigame', ...deadline },
        })) };
        const coordinator = new AutoFinishCoordinator({ ...made.deps, queue: new AutoJobQueueService(runner) });
        coordinator.attachAutoJobs(made.sink);

        expect(await coordinator.run('test', {}, { jobs: [first, second], markets: [market('home'), market('dark')] }))
            .toMatchObject({ stopped: true, stopReason: 'minigame' });
        expect(runner.run).toHaveBeenCalledTimes(1);
        expect(made.deps.locks.lockUntil(first.marketKey, first.id)).toBe(deadline.lockExpiresAt);
        expect(made.deps.scheduler.create).toHaveBeenCalledWith(AUTO_FINISH_RETRY_ALARM, { when: recheck });
        expect(await coordinator.status()).toMatchObject({ nextRetryAt: recheck, retryReason: reason });

        await coordinator.run('partial', {}, { jobs: [], markets: [market('soyuz')] });
        expect(await coordinator.status()).toMatchObject({ nextRetryAt: recheck });
        const restoredLocks = new JobLockRegistry(made.lockStore, () => made.now.value);
        restoredLocks.restore((await made.lockStore.get('auto-jobs')).payload);
        const restored = new AutoFinishCoordinator({ ...made.deps, locks: restoredLocks });
        restored.attachAutoJobs(made.sink);
        await restored.restore();
        expect(await restored.status()).toMatchObject({ nextRetryAt: recheck });
        expect(restoredLocks.pendingChecks()).toHaveLength(2);
    });

    it('retains a due check while the game page is unavailable, then reads only the affected market', async () => {
        const made = makeCoordinator();
        const canUseGamePage = vi.fn(async () => false);
        const coordinator = new AutoFinishCoordinator({ ...made.deps, canUseGamePage });
        coordinator.attachAutoJobs(made.sink);
        (made.deps.networkOps.enqueue as unknown as ReturnType<typeof vi.fn>).mockImplementation((_request, run) => run());
        const syncAll = made.deps.markets.syncAll as unknown as ReturnType<typeof vi.fn>;
        syncAll.mockResolvedValue({ jobs: [], markets: [market('home')] });
        made.deps.locks.setLock('home', 'gone', 1000, resetAt);
        made.now.value = 16_000;

        await coordinator.runDue();
        expect(syncAll).not.toHaveBeenCalled();
        expect(await coordinator.status()).toMatchObject({ nextRetryAt: 46_000 });
        canUseGamePage.mockResolvedValue(true);
        await coordinator.pageReady();
        await coordinator.runDue();
        expect(syncAll.mock.calls[0]?.[2]).toEqual([expect.objectContaining({ key: 'home' })]);
        expect(made.deps.locks.pendingChecks()).toEqual([]);
        expect(await coordinator.status()).toMatchObject({ nextRetryAt: null });
    });

    it('does not reschedule the current task when the user cancels the run', async () => {
        const made = makeCoordinator();
        const first = decryptJob('first');
        const runner = { run: vi.fn(async () => {
            await coordinator.cancel();
            return { ok: false as const, error: {
                code: 'JOB_FAILED' as const, detailCode: 'MINIGAME_WINDOW_PENDING',
                message: 'Waiting for minigame', stage: 'minigame', retryAt: 50_000,
            } };
        }) };
        const coordinator = new AutoFinishCoordinator({ ...made.deps, queue: new AutoJobQueueService(runner) });
        coordinator.attachAutoJobs(made.sink);
        expect(await coordinator.run('test', {}, { jobs: [first], markets: [market('home')] }))
            .toMatchObject({ stopped: true, stopReason: 'user' });
        expect(await coordinator.status()).toMatchObject({ nextRetryAt: null });
    });

    it('reconciles an old reset lock before selecting the new task', async () => {
        const made = makeCoordinator();
        const first = decryptJob('first');
        made.deps.locks.setLock('home', first.id, 50_000, resetAt);
        const queue = made.deps.queue.run as unknown as ReturnType<typeof vi.fn>;
        queue.mockResolvedValue({ done: [], failed: [], stopped: false });
        await made.coordinator.run('test', {}, { jobs: [first], markets: [market('home', '2026-11-21T11:00:00.000Z')] });
        expect(queue).toHaveBeenCalledWith([first], expect.anything());
        expect(made.deps.locks.pendingChecks()).toEqual([]);
    });

    it('stores the first start in the background and rejects a due request received after disabling', async () => {
        const made = makeCoordinator();
        (made.deps.networkOps.enqueue as unknown as ReturnType<typeof vi.fn>).mockImplementation((_request, run) => run());
        await made.coordinator.disable();
        await made.coordinator.enable();
        expect((await made.lockStore.get('auto-jobs')).payload.finishStartAt).toBe(5001);
        expect(made.deps.scheduler.create).toHaveBeenCalledWith(AUTO_FINISH_RETRY_ALARM, { when: 5001 });
        await made.coordinator.disable();
        made.now.value = 6000;
        await made.coordinator.runDue();
        expect(made.deps.markets.syncAll).not.toHaveBeenCalled();
        expect(await made.coordinator.status()).toMatchObject({ enabled: false, nextStartAt: null });
    });

    it('runs a restored initial start once without an open popup', async () => {
        const made = makeCoordinator();
        await made.lockStore.set('auto-jobs', { payload: { finishStartAt: 5001 } });
        made.now.value = 8000;
        made.deps.locks.restore((await made.lockStore.get('auto-jobs')).payload);
        (made.deps.networkOps.enqueue as unknown as ReturnType<typeof vi.fn>).mockImplementation((_request, run) => run());
        const syncAll = made.deps.markets.syncAll as unknown as ReturnType<typeof vi.fn>;
        syncAll.mockResolvedValue({ jobs: [], markets: [market('home')] });
        await made.coordinator.restore();
        await Promise.all([made.coordinator.runDue(), made.coordinator.runDue()]);
        await made.coordinator.runDue();
        expect(syncAll).toHaveBeenCalledOnce();
        expect(await made.coordinator.status()).toMatchObject({ nextStartAt: null });
        expect((await made.lockStore.get('auto-jobs')).payload.finishStartAt).toBeNull();
    });
});

describe('AutoFinish completion lifecycle', () => {
    it('clears sidecar persistence and coordinator memory together', async () => {
        const made = makeCoordinator();
        await made.completions.recordCompletion({ marketKey: 'home', jobId: 'shared', resetAt });
        await made.coordinator.restore();
        expect(made.coordinator.completedJobsByMarketSnapshot().byMarket.home?.shared).toBe(resetAt);

        await made.coordinator.run('owner', { clearLocalState: true }, prefetched());

        expect(await made.completions.getState()).toEqual({ byMarket: {} });
        expect(made.coordinator.completedJobsByMarketSnapshot()).toEqual({ byMarket: {} });
        expect(made.legacy.set).toHaveBeenCalledWith(expect.objectContaining({
            completedResets: {},
            completedJobs: {},
        }));
        expect(await made.coordinator.status()).toMatchObject({
            completedJobsByMarket: { byMarket: {} },
            completionStateStatus: 'loaded',
        });
    });

    it('projects durable Unknown jobs in status without changing existing fields', async () => {
        const made = makeCoordinator();
        const record: JobStateRecord = {
            marketKey: 'home',
            jobId: 'shared',
            resetAt,
            status: 'unknown',
            createdAt: resetAt,
            updatedAt: resetAt,
            lastTransitionAt: resetAt,
            errorCode: 'COMPLETE_FAILED',
            unconfirmed: true,
        };
        (made.deps as unknown as { jobStates: { listWithHealth: () => Promise<unknown> } }).jobStates = {
            listWithHealth: async () => ({
                records: [record],
                status: 'loaded',
                shardResults: [],
            }),
        };

        const status = await made.coordinator.status();
        expect(status.unknownJobs).toEqual([{ marketKey: 'home', jobId: 'shared', resetAt }]);
        expect(status.unknownStateStatus).toBe('loaded');
        expect(status.enabled).toBe(true);
        expect(status.running).toBe(false);
        expect(status.completionStateStatus).toBe('not-loaded');
    });

    it('reports a clear failure and does not pretend the cache was emptied', async () => {
        const made = makeCoordinator({ failingClear: true });
        await made.coordinator.restore();
        expect(made.coordinator.completedJobsByMarketSnapshot().byMarket.home?.shared).toBe(resetAt);

        await expect(made.coordinator.run('owner', { clearLocalState: true }, prefetched())).rejects.toThrow('clear failed');
        expect(made.coordinator.completedJobsByMarketSnapshot().byMarket.home?.shared).toBe(resetAt);
    });

    it('does not treat an unreadable sidecar as empty and blocks the run', async () => {
        const made = makeCoordinator({ failingCompletionRead: true });

        await expect(made.coordinator.run('owner', {}, prefetched())).rejects.toThrow('unavailable');
        expect(made.coordinator.completionStateStatus()).toBe('unavailable');
        expect(made.coordinator.completionsAvailable()).toBe(false);
    });

    it('applies a pruned sidecar state to the coordinator cache', () => {
        const made = makeCoordinator();
        made.coordinator.applyCompletedByMarket({ byMarket: { dark: { job: '2026-11-20T12:00:00.000Z' } } });
        expect(made.coordinator.completedJobsByMarketSnapshot()).toEqual({
            byMarket: { dark: { job: '2026-11-20T12:00:00.000Z' } },
        });
    });

    it('keeps a claim-only completion from a failed market in the final report', async () => {
        const made = makeCoordinator();
        const claimOnly: JobOffer = {
            id: 'claimed',
            name: 'Claimed job',
            type: 'Data Upload',
            marketId: 'usol-market',
            marketKey: 'usol',
            serverId: 'server-1',
            serverName: 'Server 1',
            rewardCredits: 0,
            rewardReputation: 0,
            deposit: 0,
            alreadyTaken: true,
            canComplete: true,
        };
        const failedMarket = {
            marketKey: 'usol',
            label: 'USOL',
            ok: false as const,
            skipped: 0,
            error: 'market-not-reachable',
        };
        const queueRun = made.deps.queue.run as unknown as ReturnType<typeof vi.fn>;
        queueRun.mockImplementation(async (jobs: readonly JobOffer[], options: AutoJobQueueOptions) => {
            options.onJobResult?.(jobs[0]!, {
                ok: true,
                value: { route: [], reward: { credits: 1, reputation: 1, renown: 0 } },
            });
            return { stopped: false, done: [...jobs], failed: [] };
        });

        await made.coordinator.run('owner', {}, { jobs: [claimOnly], markets: [failedMarket] });

        const last = made.coordinator.lastRun();
        expect(last?.markets.find((market) => market.marketKey === 'usol')?.jobs)
            .toEqual([expect.objectContaining({ jobId: 'claimed', status: 'done' })]);
    });

    it('updates the live report only for the completed market when job ids match', async () => {
        const made = makeCoordinator();
        const home: JobOffer = {
            id: 'shared', name: 'Shared', type: 'Data Upload', marketId: 'home-market', marketKey: 'home',
            serverId: 'server-1', serverName: 'Server 1', rewardCredits: 0, rewardReputation: 0, deposit: 0,
            alreadyTaken: false, canComplete: false,
        };
        const dark: JobOffer = { ...home, marketId: 'dark-market', marketKey: 'dark' };
        const markets = [
            { marketKey: 'home', label: 'HOME', ok: true, skipped: 0, resetAt },
            { marketKey: 'dark', label: 'DARK', ok: true, skipped: 0, resetAt },
        ];
        const queueRun = made.deps.queue.run as unknown as ReturnType<typeof vi.fn>;
        queueRun.mockImplementation(async (jobs: readonly JobOffer[], options: AutoJobQueueOptions) => {
            options.onJobResult?.(jobs[0]!, {
                ok: true,
                value: { route: [], reward: { credits: 1, reputation: 1, renown: 0 } },
            });
            return { stopped: false, done: jobs.slice(0, 1), failed: [] };
        });

        await made.coordinator.run('owner', {}, { jobs: [home, dark], markets });

        const last = made.coordinator.lastRun();
        expect(last?.markets.find((market) => market.marketKey === 'home')?.jobs?.[0]?.status).toBe('done');
        expect(last?.markets.find((market) => market.marketKey === 'dark')?.jobs?.[0]?.status).toBe('pending');
    });
});

describe('AutoFinish status storage health', () => {
    function completionWithHealth(
        status: 'ok' | 'missing' | 'corrupt' | 'unavailable',
        barriers: Record<string, Record<string, string>> = {},
    ): MarketCompletionStorePort {
        return {
            getState: async () => ({ byMarket: {} }),
            getStateWithHealth: async (): Promise<MarketCompletionStateReadResult> => {
                if (status === 'ok') return { status: 'ok', value: { byMarket: {}, unconfirmedByMarket: barriers } };
                return { status } as MarketCompletionStateReadResult;
            },
            getCompletion: async () => null,
            clear: async () => undefined,
            pruneMarketBeforeReset: async () => ({ status: 'pruned', removed: 0, state: { byMarket: {} } }),
            recordCompletion: async () => ({ status: 'written' }),
            getUnconfirmedState: async () => barriers,
        };
    }

    it('T27 exposes unknownStateStatus partial while keeping successful Unknown data', async () => {
        const made = makeCoordinator();
        (made.deps as unknown as { jobStates: { listWithHealth: () => Promise<unknown> } }).jobStates = {
            listWithHealth: async () => ({
                status: 'partial',
                records: [{
                    marketKey: 'home', jobId: 'shared', resetAt, status: 'unknown', unconfirmed: true,
                    createdAt: resetAt, updatedAt: resetAt, lastTransitionAt: resetAt,
                }],
                shardResults: [],
            }),
        };

        const status = await made.coordinator.status();
        expect(status.unknownStateStatus).toBe('partial');
        expect(status.unknownJobs).toEqual([{ marketKey: 'home', jobId: 'shared', resetAt }]);
    });

    it('T28 exposes unknownStateStatus unavailable when both sources are unreadable', async () => {
        const made = makeCoordinator();
        (made.deps as unknown as { jobStates: { listWithHealth: () => Promise<unknown> } }).jobStates = {
            listWithHealth: async () => ({ status: 'unavailable', records: [], shardResults: [] }),
        };
        (made.deps as unknown as { completions: MarketCompletionStorePort }).completions = completionWithHealth('unavailable');

        const status = await made.coordinator.status();
        expect(status.unknownStateStatus).toBe('unavailable');
        expect(status.unknownJobs).toEqual([]);
    });

    it('T29 never reports completionStateStatus loaded for corrupt or unavailable stores', async () => {
        for (const health of ['corrupt', 'unavailable'] as const) {
            const made = makeCoordinator();
            (made.deps as unknown as { completions: MarketCompletionStorePort }).completions = completionWithHealth(health);

            await made.coordinator.restore();

            expect(made.coordinator.completionStateStatus()).toBe('unavailable');
            expect((await made.coordinator.status()).completionStateStatus).toBe('unavailable');
        }
    });

    it('T30 reports loaded empty for a genuinely missing completion store', async () => {
        const made = makeCoordinator();

        await made.coordinator.restore();

        expect(made.coordinator.completionStateStatus()).toBe('loaded');
        expect(made.coordinator.completedJobsByMarketSnapshot()).toEqual({ byMarket: {} });
        expect((await made.coordinator.status()).completionStateStatus).toBe('loaded');
    });
});

describe('AutoFinish runExclusive result contract', () => {
    it('returns the successful run result instead of a no-result error', async () => {
        const { coordinator, deps } = makeCoordinator();
        const finished = {
            jobs: 1,
            done: 1,
            retry: 0,
            skipped: 0,
            expired: 0,
            failed: 0,
            stopped: false,
            markets: [],
            failures: [],
        };
        vi.spyOn(coordinator, 'run').mockResolvedValue(finished);
        (deps.networkOps.enqueue as unknown as {
            mockImplementation: (implementation: (request: unknown, run: () => Promise<unknown>) => Promise<unknown>) => void;
        }).mockImplementation(async (_request, run) => run());
        const result = await coordinator.runExclusive('test');
        expect(result).toEqual({ ok: true, value: finished });
    });
});

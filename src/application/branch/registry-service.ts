import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';
import type { StorageReadResult } from '../../contracts/storage-health.js';
import type { BranchProject, BranchRegistryCache, BranchRegistryView } from '../../contracts/branch-registry.js';

export interface BranchRegistrySource {
    readonly projects: readonly BranchProject[];
    readonly sourceUrl: string;
    readonly fetchedAt: number;
}

export interface BranchRegistrySourceError {
    readonly code: string;
    readonly message: string;
    readonly httpStatus?: number;
    readonly details?: readonly string[];
}

/** Infrastructure port: fetch and validate one remote registry. */
export interface BranchRegistryFetcherPort {
    fetch(): Promise<Result<BranchRegistrySource, BranchRegistrySourceError>>;
}

/** Infrastructure port: persist only validated registry data. */
export interface BranchRegistryCachePort {
    read(): Promise<StorageReadResult<BranchRegistryCache>>;
    save(cache: BranchRegistryCache): Promise<void>;
}

export interface BranchRegistryLoadError {
    readonly code: 'BRANCH_UNAVAILABLE';
    readonly message: string;
    readonly details?: readonly string[];
}

export interface BranchRegistryServiceDeps {
    readonly fetcher: BranchRegistryFetcherPort;
    readonly store: BranchRegistryCachePort;
    readonly now?: () => number;
}

/**
 * One cache-aware registry load.
 *
 * A successful, validated fetch replaces the cache. Any failure falls back to
 * the last validated cache; an invalid response never overwrites good data.
 * Concurrent callers share one in-flight request.
 */
export class BranchRegistryService {
    private inFlight: Promise<Result<BranchRegistryView, BranchRegistryLoadError>> | null = null;
    private readonly now: () => number;

    constructor(private readonly deps: BranchRegistryServiceDeps) {
        this.now = deps.now ?? (() => Date.now());
    }

    load(): Promise<Result<BranchRegistryView, BranchRegistryLoadError>> {
        if (this.inFlight) return this.inFlight;
        const run = this.run();
        this.inFlight = run;
        void run.then(
            () => {
                if (this.inFlight === run) this.inFlight = null;
            },
            () => {
                if (this.inFlight === run) this.inFlight = null;
            },
        );
        return run;
    }

    private async run(): Promise<Result<BranchRegistryView, BranchRegistryLoadError>> {
        const fetched = await this.deps.fetcher.fetch();
        const checkedAt = this.now();

        if (fetched.ok) {
            const cache: BranchRegistryCache = {
                projects: [...fetched.value.projects],
                fetchedAt: fetched.value.fetchedAt,
            };
            // The cache is best effort: a storage failure must not hide fresh data.
            try {
                await this.deps.store.save(cache);
            } catch {
                // Keep the validated network result.
            }
            return ok({
                projects: [...fetched.value.projects],
                source: 'network',
                fetchedAt: fetched.value.fetchedAt,
                checkedAt,
                stale: false,
                warning: null,
            });
        }

        const cached = await this.deps.store.read();
        if (cached.status === 'ok') {
            return ok({
                projects: [...cached.value.projects],
                source: 'cache',
                fetchedAt: cached.value.fetchedAt,
                checkedAt,
                stale: true,
                warning: {
                    code: fetched.error.code,
                    message: fetched.error.message,
                },
            });
        }

        return err({
            code: 'BRANCH_UNAVAILABLE',
            message: `Could not load branch projects (${fetched.error.code})`,
            ...(fetched.error.details ? { details: fetched.error.details } : {}),
        });
    }
}

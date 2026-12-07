import { branchRegistrySchema, type BranchProject } from '../../contracts/branch-registry.js';
import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';

/**
 * Read-only sources for the Branch Fork Directory. Both hosts are already
 * covered by manifest.json host_permissions; this module never accepts a URL
 * from the UI.
 */
export const BRANCH_REGISTRY_URLS = [
    'https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/v2/branch/registry.json',
    'https://cdn.jsdelivr.net/gh/SaltApocalypse/cor3-helper@v2/branch/registry.json',
] as const;

export const DEFAULT_BRANCH_REGISTRY_TIMEOUT_MS = 6_000;
export const MAX_BRANCH_REGISTRY_BYTES = 512_000;

export type BranchRegistryFetchErrorCode =
    'NETWORK_ERROR' | 'HTTP_ERROR' | 'TIMEOUT' | 'JSON_ERROR' | 'INVALID_RESPONSE' | 'TOO_LARGE' | 'NO_SOURCE';

export interface BranchRegistryFetchSuccess {
    readonly projects: readonly BranchProject[];
    readonly sourceUrl: string;
    readonly fetchedAt: number;
}

export interface BranchRegistryFetchError {
    readonly code: BranchRegistryFetchErrorCode;
    readonly message: string;
    readonly httpStatus?: number;
    readonly details?: readonly string[];
}

export interface BranchRegistryFetcherOptions {
    readonly urls?: readonly string[];
    readonly now?: () => number;
    readonly fetchImpl?: typeof fetch;
    readonly timeoutMs?: number;
    readonly maxBytes?: number;
}

export class BranchRegistryFetcher {
    private readonly urls: readonly string[];
    private readonly now: () => number;
    private readonly fetchImpl: typeof fetch;
    private readonly timeoutMs: number;
    private readonly maxBytes: number;

    constructor(options: BranchRegistryFetcherOptions = {}) {
        this.urls = options.urls ?? BRANCH_REGISTRY_URLS;
        this.now = options.now ?? (() => Date.now());
        // Chrome's fetch requires the global receiver; see UpdateChecker.
        const fetchImpl = options.fetchImpl ?? globalThis.fetch;
        this.fetchImpl = (input, init) => fetchImpl.call(globalThis, input, init);
        this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_BRANCH_REGISTRY_TIMEOUT_MS);
        this.maxBytes = Math.max(1, options.maxBytes ?? MAX_BRANCH_REGISTRY_BYTES);
    }

    async fetch(): Promise<Result<BranchRegistryFetchSuccess, BranchRegistryFetchError>> {
        const details: string[] = [];
        let lastError: BranchRegistryFetchError | null = null;

        for (const url of this.urls) {
            const result = await this.fetchOnce(url);
            if (result.ok) return result;
            lastError = result.error;
            details.push(`${url}: ${result.error.code} ${result.error.message}`);
        }

        const error = lastError ?? {
            code: 'NO_SOURCE' as const,
            message: 'No branch registry source is configured',
        };
        return err({
            code: error.code,
            message: `${error.message} (all branch registry sources failed)`,
            ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
            details: [...(error.details ?? []), ...details],
        });
    }

    private async fetchOnce(url: string): Promise<Result<BranchRegistryFetchSuccess, BranchRegistryFetchError>> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        try {
            const response = await this.fetchImpl(url, {
                cache: 'no-store',
                headers: { Accept: 'application/json' },
                signal: controller.signal,
            });
            if (!response.ok) {
                return err({
                    code: 'HTTP_ERROR',
                    message: `Branch registry returned HTTP ${response.status}`,
                    httpStatus: response.status,
                });
            }

            const text = await response.text();
            if (text.length > this.maxBytes) {
                return err({
                    code: 'TOO_LARGE',
                    message: `Branch registry is larger than ${this.maxBytes} characters`,
                });
            }

            let raw: unknown;
            try {
                raw = JSON.parse(text) as unknown;
            } catch {
                return err({ code: 'JSON_ERROR', message: 'Branch registry is not valid JSON' });
            }

            const parsed = branchRegistrySchema.safeParse(raw);
            if (!parsed.success) {
                return err({
                    code: 'INVALID_RESPONSE',
                    message: 'Branch registry does not match the expected schema',
                    details: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`),
                });
            }

            return ok({
                projects: parsed.data.projects,
                sourceUrl: url,
                fetchedAt: this.now(),
            });
        } catch (error) {
            const aborted = controller.signal.aborted;
            return err({
                code: aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
                message: aborted
                    ? `Branch registry request timed out after ${this.timeoutMs}ms`
                    : error instanceof Error
                      ? error.message
                      : String(error),
            });
        } finally {
            clearTimeout(timer);
        }
    }
}

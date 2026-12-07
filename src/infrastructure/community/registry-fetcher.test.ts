import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommunityRegistryFetcher } from './registry-fetcher.js';

const primary = 'https://example.test/primary.json';
const fallback = 'https://example.test/fallback.json';

const project = {
    id: 'salta-fork',
    branch: 'v2',
    maintainer: 'SaltApocalypse',
    repository: 'https://github.com/SaltApocalypse/cor3-helper',
    releases: 'https://github.com/SaltApocalypse/cor3-helper/releases',
    features: ['Feature one.', 'Feature two.'],
    lastUpdated: '2026-12-06',
};

const registry = (overrides: Record<string, unknown> = {}) => ({ projects: [{ ...project, ...overrides }] });

function fetcher(
    options: {
        readonly urls?: readonly string[];
        readonly fetchImpl?: typeof fetch;
        readonly timeoutMs?: number;
        readonly maxBytes?: number;
    } = {},
) {
    return new CommunityRegistryFetcher({
        urls: options.urls ?? [primary],
        now: () => 123,
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
        fetchImpl:
            options.fetchImpl ??
            ((async () => new Response(JSON.stringify(registry()), { status: 200 })) as typeof fetch),
    });
}

describe('CommunityRegistryFetcher', () => {
    it('loads the primary source and returns validated projects', async () => {
        const result = await fetcher().fetch();
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.sourceUrl).toBe(primary);
        expect(result.value.fetchedAt).toBe(123);
        expect(result.value.projects).toHaveLength(1);
        expect(result.value.projects[0]?.id).toBe('salta-fork');
    });

    it('falls back to the second source when the primary fails', async () => {
        const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
            if (String(input) === primary) return new Response('', { status: 500 });
            return new Response(JSON.stringify(registry()), { status: 200 });
        }) as unknown as typeof fetch;
        const result = await fetcher({ urls: [primary, fallback], fetchImpl }).fetch();
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.sourceUrl).toBe(fallback);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('reports the last error with both source details when all sources fail', async () => {
        const fetchImpl = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch;
        const result = await fetcher({ urls: [primary, fallback], fetchImpl }).fetch();
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.code).toBe('HTTP_ERROR');
        expect(result.error.details).toHaveLength(2);
    });

    it('surfaces an HTTP failure', async () => {
        const result = await fetcher({
            fetchImpl: (async () => new Response('', { status: 404 })) as typeof fetch,
        }).fetch();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toMatchObject({ code: 'HTTP_ERROR', httpStatus: 404 });
    });

    it('rejects invalid JSON', async () => {
        const result = await fetcher({
            fetchImpl: (async () => new Response('not json', { status: 200 })) as typeof fetch,
        }).fetch();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('JSON_ERROR');
    });

    it('rejects a schema-invalid registry', async () => {
        const result = await fetcher({
            fetchImpl: (async () =>
                new Response(JSON.stringify({ projects: [{ id: 'bad' }] }), { status: 200 })) as typeof fetch,
        }).fetch();
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.code).toBe('INVALID_RESPONSE');
            expect(result.error.details?.join('\n')).toContain('projects.0');
        }
    });

    it('rejects an oversized registry', async () => {
        const result = await fetcher({
            maxBytes: 10,
            fetchImpl: (async () => new Response(JSON.stringify(registry()), { status: 200 })) as typeof fetch,
        }).fetch();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('TOO_LARGE');
    });

    it('classifies a network exception', async () => {
        const result = await fetcher({
            fetchImpl: (async () => {
                throw new Error('offline');
            }) as typeof fetch,
        }).fetch();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('NETWORK_ERROR');
    });

    it('aborts a hanging request and reports TIMEOUT', async () => {
        const hanging = (async (_input: RequestInfo | URL, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            })) as unknown as typeof fetch;
        const result = await fetcher({ timeoutMs: 5, fetchImpl: hanging }).fetch();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('TIMEOUT');
    });
});

describe('CommunityRegistryFetcher fetch receiver', () => {
    afterEach(() => vi.unstubAllGlobals());

    function receiverSensitiveFetch(record: { receiver?: unknown }) {
        return function (this: unknown) {
            record.receiver = this;
            if (this !== globalThis) {
                throw new TypeError("Failed to execute 'fetch' on 'WorkerGlobalScope': Illegal invocation");
            }
            return Promise.resolve(new Response(JSON.stringify(registry()), { status: 200 }));
        } as unknown as typeof fetch;
    }

    it('calls the global fetch with the global receiver', async () => {
        const record: { receiver?: unknown } = {};
        vi.stubGlobal('fetch', receiverSensitiveFetch(record));
        const result = await new CommunityRegistryFetcher({
            urls: [primary],
            now: () => 123,
        }).fetch();
        expect(result.ok).toBe(true);
        expect(record.receiver).toBe(globalThis);
    });

    it('calls an injected fetch with the global receiver', async () => {
        const record: { receiver?: unknown } = {};
        const result = await new CommunityRegistryFetcher({
            urls: [primary],
            now: () => 123,
            fetchImpl: receiverSensitiveFetch(record),
        }).fetch();
        expect(result.ok).toBe(true);
        expect(record.receiver).toBe(globalThis);
    });
});

import { describe, expect, it, vi } from 'vitest';
import {
    CommunityRegistryService,
    type CommunityRegistryCachePort,
    type CommunityRegistryFetcherPort,
} from './registry-service.js';
import type { CommunityProject } from '../../contracts/community-registry.js';

const project: CommunityProject = {
    id: 'salta-fork',
    branch: 'v2',
    maintainer: 'SaltApocalypse',
    repository: 'https://github.com/SaltApocalypse/cor3-helper',
    releases: 'https://github.com/SaltApocalypse/cor3-helper/releases',
    features: ['Feature one.', 'Feature two.'],
    lastUpdated: '2026-12-06',
};

function fetchOk(overrides: { readonly fetchedAt?: number; readonly projects?: readonly CommunityProject[] } = {}) {
    return {
        fetch: vi.fn().mockResolvedValue({
            ok: true as const,
            value: {
                projects: overrides.projects ?? [project],
                sourceUrl: 'https://example.test/registry.json',
                fetchedAt: overrides.fetchedAt ?? 100,
            },
        }),
    };
}

function fetchError(code = 'HTTP_ERROR', message = 'HTTP 500') {
    return {
        fetch: vi.fn().mockResolvedValue({
            ok: false as const,
            error: { code, message },
        }),
    };
}

function storeWith(
    readResult: unknown,
    save = vi.fn().mockResolvedValue(undefined),
): CommunityRegistryCachePort & {
    readonly save: ReturnType<typeof vi.fn>;
} {
    return {
        read: vi.fn().mockResolvedValue(readResult),
        save,
    } as unknown as CommunityRegistryCachePort & { readonly save: ReturnType<typeof vi.fn> };
}

function service(fetcher: CommunityRegistryFetcherPort, store: CommunityRegistryCachePort) {
    return new CommunityRegistryService({ fetcher, store, now: () => 999 });
}

describe('CommunityRegistryService', () => {
    it('returns a network view and writes the validated cache', async () => {
        const fetcher = fetchOk();
        const store = storeWith({ status: 'missing' });
        const result = await service(fetcher, store).load();

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value).toMatchObject({
            source: 'network',
            fetchedAt: 100,
            checkedAt: 999,
            stale: false,
            warning: null,
        });
        expect(result.value.projects).toEqual([project]);
        expect(store.save).toHaveBeenCalledWith({ projects: [project], fetchedAt: 100 });
        expect(store.read).not.toHaveBeenCalled();
    });

    it('returns cached data with a warning when the network fails', async () => {
        const fetcher = fetchError();
        const store = storeWith({
            status: 'ok',
            value: { projects: [project], fetchedAt: 50 },
        });
        const result = await service(fetcher, store).load();

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value).toMatchObject({
            source: 'cache',
            fetchedAt: 50,
            checkedAt: 999,
            stale: true,
            warning: { code: 'HTTP_ERROR', message: 'HTTP 500' },
        });
        expect(store.save).not.toHaveBeenCalled();
    });

    it('does not overwrite a valid cache after an invalid response', async () => {
        const fetcher = fetchError('INVALID_RESPONSE', 'bad schema');
        const store = storeWith({
            status: 'ok',
            value: { projects: [project], fetchedAt: 50 },
        });
        const result = await service(fetcher, store).load();

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.value.warning?.code).toBe('INVALID_RESPONSE');
        expect(store.save).not.toHaveBeenCalled();
    });

    it('returns a structured error when the network fails and no cache exists', async () => {
        const result = await service(fetchError(), storeWith({ status: 'missing' })).load();
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.code).toBe('COMMUNITY_UNAVAILABLE');
            expect(result.error.message).toContain('HTTP_ERROR');
        }
    });

    it('treats a corrupt cache as unavailable', async () => {
        const result = await service(fetchError(), storeWith({ status: 'corrupt' })).load();
        expect(result.ok).toBe(false);
    });

    it('treats an unreadable cache as unavailable', async () => {
        const result = await service(fetchError(), storeWith({ status: 'unavailable' })).load();
        expect(result.ok).toBe(false);
    });

    it('keeps fresh data when the cache write fails', async () => {
        const store = storeWith({ status: 'missing' }, vi.fn().mockRejectedValue(new Error('quota')));
        const result = await service(fetchOk(), store).load();
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.value.source).toBe('network');
    });

    it('returns an empty network view for an empty registry', async () => {
        const store = storeWith({ status: 'missing' });
        const result = await service(fetchOk({ projects: [] }), store).load();
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.value.projects).toEqual([]);
            expect(result.value.source).toBe('network');
        }
        expect(store.save).toHaveBeenCalledWith({ projects: [], fetchedAt: 100 });
    });

    it('deduplicates concurrent loads', async () => {
        let resolveFetch!: (value: unknown) => void;
        const pending = new Promise((resolve) => {
            resolveFetch = resolve;
        });
        const fetcher: CommunityRegistryFetcherPort = {
            fetch: vi.fn().mockReturnValue(pending),
        };
        const store = storeWith({ status: 'missing' });
        const registry = service(fetcher, store);

        const first = registry.load();
        const second = registry.load();
        expect(fetcher.fetch).toHaveBeenCalledTimes(1);

        resolveFetch({
            ok: true,
            value: { projects: [project], sourceUrl: 'test', fetchedAt: 100 },
        });
        const [a, b] = await Promise.all([first, second]);
        expect(a).toEqual(b);
    });
});

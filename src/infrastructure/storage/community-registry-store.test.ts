import { describe, expect, it, vi } from 'vitest';
import { MemoryStorageArea, type StorageArea } from './storage-area.js';
import { CommunityRegistryStore } from './community-registry-store.js';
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

describe('CommunityRegistryStore', () => {
    it('round-trips validated projects in its own versioned key', async () => {
        const area = new MemoryStorageArea();
        const store = new CommunityRegistryStore(area, { now: () => 42 });
        await store.save({ projects: [project], fetchedAt: 100 });

        expect((await area.get('v2.communityRegistry'))['v2.communityRegistry']).toMatchObject({
            schemaVersion: 1,
            writtenAt: 42,
            data: { fetchedAt: 100 },
        });

        const read = await store.read();
        expect(read.status).toBe('ok');
        if (read.status === 'ok') {
            expect(read.value.projects).toEqual([project]);
            expect(read.value.fetchedAt).toBe(100);
        }
    });

    it('reports a missing cache', async () => {
        const read = await new CommunityRegistryStore(new MemoryStorageArea()).read();
        expect(read.status).toBe('missing');
    });

    it('reports a corrupt cache', async () => {
        const area = new MemoryStorageArea();
        await area.set({
            'v2.communityRegistry': {
                schemaVersion: 1,
                writtenAt: 1,
                data: { projects: [{ id: 'bad' }], fetchedAt: 1 },
            },
        });
        const read = await new CommunityRegistryStore(area).read();
        expect(read.status).toBe('corrupt');
    });

    it('reports an unreadable cache', async () => {
        const area: StorageArea = {
            get: vi.fn().mockRejectedValue(new Error('storage failed')),
            set: vi.fn(),
            remove: vi.fn(),
        };
        const read = await new CommunityRegistryStore(area).read();
        expect(read.status).toBe('unavailable');
    });

    it('rejects invalid projects on save', async () => {
        const store = new CommunityRegistryStore(new MemoryStorageArea());
        await expect(
            store.save({
                projects: [{ ...project, repository: 'javascript:alert(1)' }],
                fetchedAt: 1,
            }),
        ).rejects.toThrow();
    });
});

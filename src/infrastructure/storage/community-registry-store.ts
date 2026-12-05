import type { StorageReadResult } from '../../contracts/storage-health.js';
import { communityRegistryCacheSchema, type CommunityRegistryCache } from '../../contracts/community-registry.js';
import type { StorageArea } from './storage-area.js';
import { VersionedRepository } from './versioned-repository.js';

const KEY = 'v2.communityRegistry';
const SCHEMA_VERSION = 1;

/**
 * Last successfully validated Community Fork Directory data. It lives outside
 * SettingsV1 so settings import/export/reset cannot clear the directory cache.
 */
export class CommunityRegistryStore {
    private readonly repository: VersionedRepository<CommunityRegistryCache>;

    constructor(area: StorageArea, clock?: { now(): number }) {
        this.repository = new VersionedRepository({
            area,
            key: KEY,
            schema: communityRegistryCacheSchema,
            schemaVersion: SCHEMA_VERSION,
            ...(clock ? { clock } : {}),
        });
    }

    async read(): Promise<StorageReadResult<CommunityRegistryCache>> {
        return this.repository.read();
    }

    async save(cache: CommunityRegistryCache): Promise<void> {
        await this.repository.set(cache);
    }

    async clear(): Promise<void> {
        await this.repository.clear();
    }
}

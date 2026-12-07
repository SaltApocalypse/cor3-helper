import type { StorageReadResult } from '../../contracts/storage-health.js';
import { branchRegistryCacheSchema, type BranchRegistryCache } from '../../contracts/branch-registry.js';
import type { StorageArea } from './storage-area.js';
import { VersionedRepository } from './versioned-repository.js';

const KEY = 'v2.branchRegistry';
const SCHEMA_VERSION = 1;

/**
 * Last successfully validated Branch Fork Directory data. It lives outside
 * SettingsV1 so settings import/export/reset cannot clear the directory cache.
 */
export class BranchRegistryStore {
    private readonly repository: VersionedRepository<BranchRegistryCache>;

    constructor(area: StorageArea, clock?: { now(): number }) {
        this.repository = new VersionedRepository({
            area,
            key: KEY,
            schema: branchRegistryCacheSchema,
            schemaVersion: SCHEMA_VERSION,
            ...(clock ? { clock } : {}),
        });
    }

    async read(): Promise<StorageReadResult<BranchRegistryCache>> {
        return this.repository.read();
    }

    async save(cache: BranchRegistryCache): Promise<void> {
        await this.repository.set(cache);
    }

    async clear(): Promise<void> {
        await this.repository.clear();
    }
}

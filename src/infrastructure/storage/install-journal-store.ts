import type { InstallJournal } from '../../contracts/update-install.js';
import { installJournalSchema } from '../../contracts/update-install.js';
import type { JournalPort } from '../../application/update/ports.js';
import type { StorageArea } from '../storage/storage-area.js';
import { VersionedRepository } from '../storage/versioned-repository.js';

const KEY = 'v2.installJournal';
const SCHEMA_VERSION = 1;

/**
 * Install journal, kept in extension storage rather than in the install folder:
 * it must survive the extension reload that ends every install, and writing it
 * next to the files being replaced would add another thing that can go wrong
 * mid-commit.
 */
export class InstallJournalStore implements JournalPort {
    private readonly repository: VersionedRepository<InstallJournal>;

    constructor(area: StorageArea) {
        this.repository = new VersionedRepository({
            area,
            key: KEY,
            schema: installJournalSchema,
            schemaVersion: SCHEMA_VERSION,
        });
    }

    async read(): Promise<InstallJournal | null> {
        return this.repository.get();
    }

    async write(journal: InstallJournal): Promise<void> {
        await this.repository.set(journal);
    }

    async clear(): Promise<void> {
        await this.repository.clear();
    }
}

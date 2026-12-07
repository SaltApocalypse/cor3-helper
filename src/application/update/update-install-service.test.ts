import { describe, expect, it } from 'vitest';
import type {
    BundleFileEntry,
    InstallError,
    InstallJournal,
    InstallPhase,
    ReleaseChecksums,
} from '../../contracts/update-install.js';
import { err, ok, type Result } from '../../kernel/result.js';
import type {
    BundleCodecPort,
    DecodedBundle,
    InstallTargetPort,
    JournalPort,
    ReleasePayload,
    ReleasePort,
    RollbackCachePort,
    RollbackSnapshot,
    StageRequest,
    TargetInspection,
} from './ports.js';
import { UpdateInstallService } from './update-install-service.js';

const SHA = 'b'.repeat(64);
const FROM = '2.1.1-salta';
const TO = '2.1.2-salta';

function files(): BundleFileEntry[] {
    return [
        { path: 'manifest.json', sha256: SHA, size: 4 },
        { path: 'background.js', sha256: SHA, size: 4 },
    ];
}

function decoded(version = TO): DecodedBundle {
    const checksums: ReleaseChecksums = {
        schema: 1,
        version,
        archiveSha256: SHA,
        archiveSize: 10,
        files: files(),
    };
    return {
        checksums,
        contents: new Map([
            ['manifest.json', new Uint8Array([1])],
            ['background.js', new Uint8Array([2])],
        ]),
    };
}

const inspection: TargetInspection = {
    sentinel: 'ok',
    sentinelDetail: null,
    permission: 'granted',
    writable: true,
    atomicMove: true,
    currentFiles: ['manifest.json', 'background.js', 'old.js'],
    currentVersion: FROM,
};

class FakeTarget implements InstallTargetPort {
    staged: string[] = [];
    committed: string[] = [];
    discarded: string[] = [];
    deleted: string[] = [];
    /** How many upcoming `commit()` calls should fail before one succeeds. */
    commitFailures = 0;

    constructor(
        private readonly info: TargetInspection = inspection,
        private readonly failAt: 'stage' | 'commit' | null = null,
    ) {}

    async inspect(): Promise<Result<TargetInspection, InstallError>> {
        return ok(this.info);
    }

    async stage(list: readonly StageRequest[]): Promise<Result<readonly string[], InstallError>> {
        if (this.failAt === 'stage') return err({ code: 'STAGE_FAILED', message: 'nope' });
        this.staged = list.map((file) => file.path);
        return ok(this.staged);
    }

    async commit(paths: readonly string[]): Promise<Result<void, InstallError>> {
        if (this.failAt === 'commit') return err({ code: 'COMMIT_FAILED', message: 'nope' });
        if (this.commitFailures > 0) {
            this.commitFailures -= 1;
            return err({ code: 'COMMIT_FAILED', message: 'nope' });
        }
        this.committed = [...paths];
        return ok(undefined);
    }

    async discard(paths: readonly string[]): Promise<void> {
        this.discarded.push(...paths);
    }

    async deleteFiles(paths: readonly string[]): Promise<Result<void, InstallError>> {
        this.deleted.push(...paths);
        return ok(undefined);
    }

    async readFiles(paths: readonly string[]): Promise<Result<ReadonlyMap<string, Uint8Array>, InstallError>> {
        const present = new Set([...this.info.currentFiles]);
        const files = new Map<string, Uint8Array>();
        for (const path of paths) {
            if (present.has(path)) files.set(path, new Uint8Array([path.length]));
        }
        return ok(files);
    }
}

class FakeRollback implements RollbackCachePort {
    snapshot: RollbackSnapshot | null = null;
    saves = 0;
    clears = 0;
    failSave = false;

    async save(snapshot: RollbackSnapshot): Promise<void> {
        if (this.failSave) throw new Error('quota exceeded');
        this.saves += 1;
        this.snapshot = snapshot;
    }

    async load(): Promise<RollbackSnapshot | null> {
        return this.snapshot;
    }

    async clear(): Promise<void> {
        this.clears += 1;
        this.snapshot = null;
    }

    async size(): Promise<{ files: number; bytes: number } | null> {
        if (!this.snapshot) return null;
        let bytes = 0;
        for (const content of this.snapshot.files.values()) bytes += content.byteLength;
        return { files: this.snapshot.files.size, bytes };
    }
}

class FakeJournal implements JournalPort {
    journal: InstallJournal | null = null;
    readonly writes: InstallJournal[] = [];
    clears = 0;

    async read(): Promise<InstallJournal | null> {
        return this.journal;
    }

    async write(journal: InstallJournal): Promise<void> {
        this.writes.push(journal);
        this.journal = journal;
    }

    async clear(): Promise<void> {
        this.clears += 1;
        this.journal = null;
    }
}

function service(options: {
    target?: FakeTarget;
    journal?: FakeJournal;
    rollback?: FakeRollback;
    version?: string;
    checksumsVersion?: string;
    reloads?: { count: number };
    phases?: InstallPhase[];
}) {
    const target = options.target ?? new FakeTarget();
    const journal = options.journal ?? new FakeJournal();
    const reloads = options.reloads ?? { count: 0 };
    const releases: ReleasePort = {
        async fetch(): Promise<Result<ReleasePayload, InstallError>> {
            return ok({
                version: options.checksumsVersion ?? TO,
                archiveBytes: new Uint8Array(),
                checksumsBytes: new Uint8Array(),
                signatureBytes: new Uint8Array(),
            });
        },
    };
    const codec: BundleCodecPort = {
        async verifyAndDecode(): Promise<Result<DecodedBundle, InstallError>> {
            return ok(decoded(options.checksumsVersion ?? TO));
        },
    };
    const instance = new UpdateInstallService({
        releases,
        codec,
        target,
        journal,
        reload: {
            reload: () => {
                reloads.count += 1;
            },
        },
        currentVersion: () => options.version ?? FROM,
        now: () => 1_700_000_000_000,
        ...(options.rollback ? { rollback: options.rollback } : {}),
        ...(options.phases ? { onPhase: (phase: InstallPhase) => options.phases?.push(phase) } : {}),
    });
    return { instance, target, journal, reloads, rollback: options.rollback };
}

describe('UpdateInstallService.install', () => {
    it('stages, commits manifest last, deletes stale files and reloads', async () => {
        const phases: InstallPhase[] = [];
        const { instance, target, journal, reloads } = service({ phases });

        const result = await instance.install(TO);

        expect(result.ok).toBe(true);
        expect(target.staged).toEqual(['manifest.json', 'background.js']);
        expect(target.committed).toEqual(['background.js', 'manifest.json']);
        expect(target.deleted).toEqual(['old.js']);
        expect(reloads.count).toBe(1);
        expect(journal.writes.map((entry) => entry.phase)).toEqual(['staging', 'committed']);
        expect(phases).toEqual(['checking', 'downloading', 'verifying', 'staging', 'committing', 'reloading']);
    });

    it('reinstalls the version that is already running', async () => {
        // Same version is a repair, not an upgrade: it is how a half-broken or
        // locally modified install gets the published bytes back.
        const { instance, target, journal, reloads } = service({ checksumsVersion: FROM });
        const result = await instance.install(FROM);

        expect(result.ok).toBe(true);
        expect(target.committed).toEqual(['background.js', 'manifest.json']);
        expect(reloads.count).toBe(1);
        expect(journal.writes.map((entry) => entry.phase)).toEqual(['staging', 'committed']);
        expect(journal.writes[0]?.fromVersion).toBe(FROM);
        expect(journal.writes[0]?.toVersion).toBe(FROM);
    });

    it('installs an older version when asked, because there is no version gate', async () => {
        // Only reachable on a development machine whose build number is ahead of
        // the release channel; refusing it would make the updater untestable.
        const older = '2.1.0-salta';
        const { instance, target, journal, reloads } = service({ checksumsVersion: older });
        const result = await instance.install(older);

        expect(result.ok).toBe(true);
        expect(target.committed).toEqual(['background.js', 'manifest.json']);
        expect(reloads.count).toBe(1);
        expect(journal.writes[0]?.fromVersion).toBe(FROM);
        expect(journal.writes[0]?.toVersion).toBe(older);
    });

    it('refuses a folder without a sentinel', async () => {
        const { instance, target } = service({
            target: new FakeTarget({ ...inspection, sentinel: 'missing', sentinelDetail: 'no sentinel' }),
        });
        const result = await instance.install(TO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('NO_SENTINEL');
        expect(target.staged).toEqual([]);
    });

    it('refuses when write permission was not granted', async () => {
        const { instance } = service({ target: new FakeTarget({ ...inspection, permission: 'prompt' }) });
        const result = await instance.install(TO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('PERMISSION_DENIED');
    });

    it('refuses when the browser cannot move files atomically', async () => {
        const { instance } = service({ target: new FakeTarget({ ...inspection, atomicMove: false }) });
        const result = await instance.install(TO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('ATOMIC_MOVE_UNSUPPORTED');
    });

    it('refuses when the signed checksums describe another version', async () => {
        const { instance, target } = service({ checksumsVersion: '9.9.9' });
        const result = await instance.install(TO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('BUNDLE_INVALID');
        expect(target.staged).toEqual([]);
    });

    it('leaves the installed version untouched when staging fails', async () => {
        const { instance, target, journal, reloads } = service({ target: new FakeTarget(inspection, 'stage') });
        const result = await instance.install(TO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('STAGE_FAILED');
        expect(target.committed).toEqual([]);
        expect(reloads.count).toBe(0);
        expect(journal.clears).toBe(1);
    });

    it('discards staged files when the commit fails', async () => {
        const { instance, target, reloads } = service({ target: new FakeTarget(inspection, 'commit') });
        const result = await instance.install(TO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('COMMIT_FAILED');
        expect(target.discarded).toEqual(['manifest.json', 'background.js']);
        expect(reloads.count).toBe(0);
    });
});

describe('UpdateInstallService.resumeAfterReload', () => {
    const journalOf = (phase: 'staging' | 'committed', toVersion = TO): InstallJournal => ({
        schema: 1,
        fromVersion: FROM,
        toVersion,
        phase,
        files: ['manifest.json'],
        deleteFiles: [],
        startedAt: 1,
    });

    it('reports nothing pending when there is no journal', async () => {
        const { instance } = service({});
        const result = await instance.resumeAfterReload();
        expect(result.ok && result.value).toBe('no-pending');
    });

    it('confirms the update and clears the journal', async () => {
        const journal = new FakeJournal();
        journal.journal = journalOf('committed');
        const { instance } = service({ journal, version: TO });
        const result = await instance.resumeAfterReload();
        expect(result.ok && result.value).toBe('updated');
        expect(journal.journal).toBeNull();
    });

    it('reports a handshake mismatch when the running version disagrees', async () => {
        const journal = new FakeJournal();
        journal.journal = journalOf('committed');
        const { instance } = service({ journal, version: FROM });
        const result = await instance.resumeAfterReload();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('HANDSHAKE_MISMATCH');
    });

    it('treats an uncommitted journal as nothing pending', async () => {
        const journal = new FakeJournal();
        journal.journal = journalOf('staging');
        const { instance } = service({ journal, version: FROM });
        const result = await instance.resumeAfterReload();
        expect(result.ok && result.value).toBe('no-pending');
        expect(journal.journal).toBeNull();
    });
});

describe('UpdateInstallService rollback', () => {
    const committedJournal = (): InstallJournal => ({
        schema: 1,
        fromVersion: FROM,
        toVersion: TO,
        phase: 'committed',
        files: ['manifest.json'],
        deleteFiles: [],
        startedAt: 1,
    });

    it('snapshots every file the commit will overwrite or delete', async () => {
        const rollback = new FakeRollback();
        const { instance } = service({ rollback });

        await instance.install(TO);

        expect(rollback.saves).toBe(1);
        expect(rollback.snapshot?.version).toBe(FROM);
        // The bundle's two files plus the stale one that is about to be deleted.
        expect([...(rollback.snapshot?.files.keys() ?? [])].sort()).toEqual([
            'background.js',
            'manifest.json',
            'old.js',
        ]);
    });

    it('restores the previous files when the commit fails halfway', async () => {
        const rollback = new FakeRollback();
        const target = new FakeTarget();
        target.commitFailures = 1;
        const { instance, journal } = service({ target, rollback });

        const result = await instance.install(TO);

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.code).toBe('COMMIT_FAILED');
            expect(result.error.message).toContain('restored');
        }
        // The restore is itself a stage+commit of the snapshot, so `committed`
        // ends up holding the restored order — manifest still last.
        expect(target.committed).toEqual(['background.js', 'old.js', 'manifest.json']);
        expect(journal.journal).toBeNull();
    });

    it('reports ROLLBACK_FAILED when the restore cannot be written back', async () => {
        const rollback = new FakeRollback();
        const target = new FakeTarget();
        // Both the install commit and the restore commit fail.
        target.commitFailures = 2;
        const { instance } = service({ target, rollback });

        const result = await instance.install(TO);

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('ROLLBACK_FAILED');
    });

    it('still installs when the snapshot cannot be saved', async () => {
        const rollback = new FakeRollback();
        rollback.failSave = true;
        const { instance, reloads } = service({ rollback });

        const result = await instance.install(TO);

        expect(result.ok).toBe(true);
        expect(reloads.count).toBe(1);
    });

    it('skips the snapshot when no rollback cache is configured', async () => {
        const { instance, reloads } = service({});
        const result = await instance.install(TO);
        expect(result.ok).toBe(true);
        expect(reloads.count).toBe(1);
    });

    it('clears the snapshot once the new version confirms itself', async () => {
        const rollback = new FakeRollback();
        rollback.snapshot = { version: FROM, savedAt: 1, files: new Map([['manifest.json', new Uint8Array([1])]]) };
        const journal = new FakeJournal();
        journal.journal = committedJournal();
        const { instance } = service({ journal, rollback, version: TO });

        const result = await instance.resumeAfterReload();

        expect(result.ok && result.value).toBe('updated');
        expect(rollback.clears).toBe(1);
    });

    it('keeps the snapshot when the handshake mismatches, so it can be restored', async () => {
        const rollback = new FakeRollback();
        rollback.snapshot = { version: FROM, savedAt: 1, files: new Map([['manifest.json', new Uint8Array([1])]]) };
        const journal = new FakeJournal();
        journal.journal = committedJournal();
        const { instance } = service({ journal, rollback, version: FROM });

        const result = await instance.resumeAfterReload();

        expect(result.ok).toBe(false);
        expect(rollback.clears).toBe(0);
        expect(await instance.canRestore()).toBe(true);
    });

    it('restores a saved snapshot and reloads', async () => {
        const rollback = new FakeRollback();
        rollback.snapshot = {
            version: FROM,
            savedAt: 1,
            files: new Map([
                ['manifest.json', new Uint8Array([1])],
                ['background.js', new Uint8Array([2])],
            ]),
        };
        const journal = new FakeJournal();
        journal.journal = committedJournal();
        const { instance, target, reloads } = service({ journal, rollback });

        const result = await instance.restorePrevious();

        expect(result.ok && result.value).toEqual({ kind: 'restored', version: FROM });
        expect(target.committed).toEqual(['background.js', 'manifest.json']);
        expect(reloads.count).toBe(1);
        expect(journal.journal).toBeNull();
        expect(rollback.snapshot).toBeNull();
    });

    it('refuses to restore when nothing was saved', async () => {
        const { instance } = service({ rollback: new FakeRollback() });
        const result = await instance.restorePrevious();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('RESTORE_UNAVAILABLE');
    });

    it('refuses to restore without a rollback cache at all', async () => {
        const { instance } = service({});
        const result = await instance.restorePrevious();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('RESTORE_UNAVAILABLE');
        expect(await instance.canRestore()).toBe(false);
    });
});

import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';
import type { InstallError, InstallJournal, InstallPhase } from '../../contracts/update-install.js';
import { buildInstallPlan, commitOrderOf, PlanError, type InstallPlan } from './install-plan.js';
import type {
    BundleCodecPort,
    InstallOutcome,
    InstallTargetPort,
    JournalPort,
    ReleasePort,
    ReloadPort,
    RestoreOutcome,
    RollbackCachePort,
    RollbackSnapshot,
    TargetInspection,
} from './ports.js';

/**
 * One install run, orchestrated as an explicit phase sequence.
 *
 * Invariants the code relies on:
 * - Nothing is written to the live files before `stage()` succeeds, so a failure
 *   up to that point leaves the installed version untouched.
 * - A rollback snapshot of every file the commit will overwrite is taken before
 *   staging, so a failure *during* the commit can be undone in the same session,
 *   while write permission is still held.
 * - The journal is persisted with `phase: 'committed'` *before* the commit step
 *   starts, so a crash mid-commit can still be explained on the next start.
 * - `manifest.json` is committed last (see `install-plan.ts`), so an interrupted
 *   commit leaves a coherent, older extension instead of a broken one.
 */

/**
 * Refuse to snapshot absurdly large installs. A real `dist/` is a few megabytes;
 * anything past this is not something we want to copy into OPFS on every update.
 */
export const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;

export interface UpdateInstallDeps {
    readonly releases: ReleasePort;
    readonly codec: BundleCodecPort;
    readonly target: InstallTargetPort;
    readonly journal: JournalPort;
    readonly reload: ReloadPort;
    readonly currentVersion: () => string;
    /** Optional: without it the commit is still atomic per file, just not undoable. */
    readonly rollback?: RollbackCachePort;
    readonly now?: () => number;
    readonly onPhase?: (phase: InstallPhase) => void;
}

function failure(code: InstallError['code'], message: string, detail?: string): InstallError {
    return detail === undefined ? { code, message } : { code, message, detail };
}

function planFailure(error: unknown): InstallError {
    if (error instanceof PlanError) {
        return failure('BUNDLE_INVALID', `Rejected bundle path (${error.code})`, error.message);
    }
    return failure('BUNDLE_INVALID', 'Bundle file list could not be planned', String(error));
}

export class UpdateInstallService {
    private running = false;
    private readonly now: () => number;

    constructor(private readonly deps: UpdateInstallDeps) {
        this.now = deps.now ?? (() => Date.now());
    }

    private phase(phase: InstallPhase): void {
        this.deps.onPhase?.(phase);
    }

    async install(targetVersion: string): Promise<Result<InstallOutcome, InstallError>> {
        if (this.running) return err(failure('UNKNOWN', 'An install is already running'));
        this.running = true;
        try {
            return await this.runInstall(targetVersion);
        } catch (error) {
            return err(failure('UNKNOWN', 'Install failed unexpectedly', String(error)));
        } finally {
            this.running = false;
        }
    }

    private preflight(info: TargetInspection): InstallError | null {
        if (info.sentinel === 'missing' || info.sentinel === 'unreadable') {
            return failure(
                'NO_SENTINEL',
                'The selected folder is not a cor3-helper install directory',
                info.sentinelDetail ?? undefined,
            );
        }
        if (info.sentinel === 'mismatch') {
            return failure(
                'WRONG_DIR',
                'The selected folder belongs to a different extension',
                info.sentinelDetail ?? undefined,
            );
        }
        if (info.permission !== 'granted') {
            return failure('PERMISSION_DENIED', 'Write permission for the install folder was not granted');
        }
        if (!info.writable) {
            return failure('DIR_NOT_WRITABLE', 'The install folder is not writable');
        }
        if (!info.atomicMove) {
            return failure(
                'ATOMIC_MOVE_UNSUPPORTED',
                'This browser cannot replace files atomically in the install folder',
            );
        }
        return null;
    }

    private async runInstall(targetVersion: string): Promise<Result<InstallOutcome, InstallError>> {
        const fromVersion = this.deps.currentVersion();
        // Deliberately no version gate here.
        //
        // "Newer" is the normal case, but the other two are legitimate:
        // - equal   → repair: put the published bytes back over a half-broken or
        //             locally modified install.
        // - older   → downgrade. In practice this only happens on a development
        //             machine whose build number is ahead of the release channel,
        //             where refusing it would make the updater untestable. The
        //             target version still comes from the signed release, so a
        //             downgrade installs exactly what was published, never
        //             something arbitrary.
        //
        // The version string itself is validated by `ReleasePort.fetch` before
        // any bytes are requested, which is the check that actually matters.
        // The journal's fromVersion/toVersion already record whether this run was
        // an upgrade, a reinstall or a downgrade.

        this.phase('checking');
        const inspected = await this.deps.target.inspect();
        if (!inspected.ok) return inspected;
        const info = inspected.value;
        const blocked = this.preflight(info);
        if (blocked) return err(blocked);

        this.phase('downloading');
        const payload = await this.deps.releases.fetch(targetVersion);
        if (!payload.ok) return payload;

        this.phase('verifying');
        const decoded = await this.deps.codec.verifyAndDecode(payload.value);
        if (!decoded.ok) return decoded;
        if (decoded.value.checksums.version !== targetVersion) {
            return err(
                failure(
                    'BUNDLE_INVALID',
                    'Signed checksums describe a different version',
                    `checksums=${decoded.value.checksums.version} requested=${targetVersion}`,
                ),
            );
        }

        let plan: InstallPlan;
        try {
            plan = buildInstallPlan(decoded.value.checksums.files, info.currentFiles);
        } catch (error) {
            return err(planFailure(error));
        }

        const stageRequests = plan.files.map((file) => {
            const bytes = decoded.value.contents.get(file.path);
            return bytes === undefined ? null : { path: file.path, bytes };
        });
        if (stageRequests.some((entry) => entry === null)) {
            return err(failure('BUNDLE_INVALID', 'Archive is missing files declared in checksums.json'));
        }

        const journal: InstallJournal = {
            schema: 1,
            fromVersion,
            toVersion: targetVersion,
            phase: 'staging',
            files: plan.files.map((file) => file.path),
            deleteFiles: [...plan.deletePaths],
            startedAt: this.now(),
        };

        // Snapshot before anything touches the live files. Failure here is not
        // fatal: the install is still atomic per file, it just stops being
        // undoable — so it is best effort by design.
        const snapshot = await this.snapshotForRollback(fromVersion, plan);

        try {
            await this.deps.journal.write(journal);
        } catch (error) {
            return err(failure('JOURNAL_WRITE_FAILED', 'Could not record the install journal', String(error)));
        }

        this.phase('staging');
        const staged = await this.deps.target.stage(stageRequests.filter((entry) => entry !== null));
        if (!staged.ok) {
            await this.deps.journal.clear().catch(() => undefined);
            return staged;
        }
        const stagedPaths = staged.value;

        // Mark the journal committed *before* touching the live files: from here
        // on, a crash is recoverable information rather than silent corruption.
        try {
            await this.deps.journal.write({ ...journal, phase: 'committed' });
        } catch (error) {
            await this.deps.target.discard(stagedPaths);
            await this.deps.journal.clear().catch(() => undefined);
            return err(failure('JOURNAL_WRITE_FAILED', 'Could not mark the install journal committed', String(error)));
        }

        this.phase('committing');
        const committed = await this.deps.target.commit(plan.commitOrder);
        if (!committed.ok) {
            await this.deps.target.discard(stagedPaths);
            // A commit can stop halfway: some files already carry the new bytes
            // while others do not. That is the one state the per-file `move()`
            // cannot protect against, so it is undone from the snapshot here —
            // this is the only moment it can happen with write permission still
            // held, which is why the restore lives in this branch.
            if (snapshot) {
                const restored = await this.applySnapshot(snapshot);
                await this.deps.journal.clear().catch(() => undefined);
                if (restored.ok) {
                    return err(
                        failure(
                            'COMMIT_FAILED',
                            'Replacing the files failed; the previous version was restored',
                            `${committed.error.detail ?? committed.error.message} (restored ${snapshot.version})`,
                        ),
                    );
                }
                return err(
                    failure(
                        'ROLLBACK_FAILED',
                        'Replacing the files failed and the previous version could not be restored',
                        `${committed.error.detail ?? committed.error.message}; ${restored.error.detail ?? restored.error.message}`,
                    ),
                );
            }
            return committed;
        }

        if (plan.deletePaths.length > 0) {
            const deleted = await this.deps.target.deleteFiles(plan.deletePaths);
            // A stale file left behind is not fatal: the new version is already
            // installed and the journal stays so the next start can explain it.
            if (!deleted.ok) return deleted;
        }

        this.phase('reloading');
        this.deps.reload.reload();
        return ok('updated');
    }

    /**
     * Copies every file the commit will overwrite or delete into the rollback
     * cache. Returns `null` when no cache is configured, the snapshot is too
     * large, or reading fails — the caller treats that as "not undoable".
     */
    private async snapshotForRollback(version: string, plan: InstallPlan): Promise<RollbackSnapshot | null> {
        const cache = this.deps.rollback;
        if (!cache) return null;

        const paths = [...new Set([...plan.commitOrder, ...plan.deletePaths])];
        const read = await this.deps.target.readFiles(paths);
        if (!read.ok) return null;

        let total = 0;
        for (const bytes of read.value.values()) total += bytes.byteLength;
        if (total === 0 || total > MAX_SNAPSHOT_BYTES) return null;

        const snapshot: RollbackSnapshot = {
            version,
            savedAt: this.now(),
            files: read.value,
        };
        try {
            await cache.save(snapshot);
            return snapshot;
        } catch {
            return null;
        }
    }

    /**
     * Writes a snapshot back over the install directory. The manifest goes last
     * for the same reason it does during an install: a restore interrupted
     * halfway should still leave a coherent extension behind.
     */
    private async applySnapshot(snapshot: RollbackSnapshot): Promise<Result<void, InstallError>> {
        const requests = [...snapshot.files.entries()].map(([path, bytes]) => ({ path, bytes }));
        if (requests.length === 0) {
            return err(failure('ROLLBACK_FAILED', 'The rollback snapshot is empty'));
        }
        const staged = await this.deps.target.stage(requests);
        if (!staged.ok) {
            return err(
                failure(
                    'ROLLBACK_FAILED',
                    'The previous files could not be staged for restore',
                    staged.error.detail ?? staged.error.message,
                ),
            );
        }
        const committed = await this.deps.target.commit(commitOrderOf(requests.map((entry) => entry.path)));
        if (!committed.ok) {
            await this.deps.target.discard(staged.value);
            return err(
                failure(
                    'ROLLBACK_FAILED',
                    'The previous files could not be written back',
                    committed.error.detail ?? committed.error.message,
                ),
            );
        }
        return ok(undefined);
    }

    /**
     * Puts the last snapshot back and reloads. Called from the update page after
     * a handshake mismatch — the page has to ask for write permission first,
     * because a reload always drops it.
     */
    async restorePrevious(): Promise<Result<RestoreOutcome, InstallError>> {
        const cache = this.deps.rollback;
        if (!cache) {
            return err(failure('RESTORE_UNAVAILABLE', 'No rollback cache is configured'));
        }
        let snapshot: RollbackSnapshot | null;
        try {
            snapshot = await cache.load();
        } catch (error) {
            return err(failure('RESTORE_UNAVAILABLE', 'The rollback snapshot could not be read', String(error)));
        }
        if (!snapshot) {
            return err(failure('RESTORE_UNAVAILABLE', 'No rollback snapshot has been saved'));
        }

        this.phase('rollback');
        const restored = await this.applySnapshot(snapshot);
        if (!restored.ok) return restored;

        await this.deps.journal.clear().catch(() => undefined);
        await cache.clear().catch(() => undefined);
        this.deps.reload.reload();
        return ok({ kind: 'restored', version: snapshot.version });
    }

    /**
     * Called by the freshly loaded version. Resolves what the last run did:
     * `updated` when the running version matches the journal, `no-pending` when
     * there is nothing to explain, and a handshake error when the commit landed
     * but the running version disagrees.
     */
    async resumeAfterReload(): Promise<Result<InstallOutcome, InstallError>> {
        const journal = await this.deps.journal.read();
        if (!journal) return ok('no-pending');

        const current = this.deps.currentVersion();
        if (journal.phase === 'staging') {
            // The commit never started, so the previous version is intact.
            await this.deps.journal.clear().catch(() => undefined);
            return ok('no-pending');
        }
        if (current === journal.toVersion) {
            await this.deps.journal.clear().catch(() => undefined);
            // The snapshot has served its purpose; keeping it would only make the
            // next restore offer a version the user has already moved past.
            await this.deps.rollback?.clear().catch(() => undefined);
            return ok('updated');
        }
        // Note: when `fromVersion === toVersion` (a reinstall) this check cannot
        // distinguish a successful commit from a silent no-op, because the
        // running version is the expected one either way. The file-level hashes
        // verified before the commit are what make the reinstall trustworthy.
        // Keep both the journal and the snapshot: together they are the only way
        // to explain and undo what just happened.
        return err(
            failure(
                'HANDSHAKE_MISMATCH',
                'The installed files do not match the running version',
                `expected=${journal.toVersion} running=${current} from=${journal.fromVersion}`,
            ),
        );
    }

    /** Whether a restore is possible right now; drives the page's button. */
    async canRestore(): Promise<boolean> {
        if (!this.deps.rollback) return false;
        try {
            return (await this.deps.rollback.load()) !== null;
        } catch {
            return false;
        }
    }
}

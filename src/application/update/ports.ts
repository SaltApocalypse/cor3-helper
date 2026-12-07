import type { Result } from '../../kernel/result.js';
import type { InstallError, InstallJournal, ReleaseChecksums } from '../../contracts/update-install.js';

/**
 * Ports for the self-update flow. Implementations live in `infrastructure/` so
 * the application layer never touches `chrome`, `window` or `indexedDB`.
 */

export interface ReleasePayload {
    readonly version: string;
    readonly archiveBytes: Uint8Array;
    readonly checksumsBytes: Uint8Array;
    readonly signatureBytes: Uint8Array;
}

export interface ReleasePort {
    fetch(version: string): Promise<Result<ReleasePayload, InstallError>>;
}

export interface DecodedBundle {
    /** Signed manifest; also the authoritative version and file list. */
    readonly checksums: ReleaseChecksums;
    /** File contents keyed by path, already verified against `checksums`. */
    readonly contents: ReadonlyMap<string, Uint8Array>;
}

/**
 * Verification is a separate port because it needs WebCrypto and the release
 * public key, both of which belong to infrastructure.
 */
export interface BundleCodecPort {
    verifyAndDecode(payload: ReleasePayload): Promise<Result<DecodedBundle, InstallError>>;
}

export type SentinelState = 'ok' | 'missing' | 'mismatch' | 'unreadable';

export interface TargetInspection {
    readonly sentinel: SentinelState;
    readonly sentinelDetail: string | null;
    readonly permission: 'granted' | 'prompt' | 'denied' | 'unsupported';
    readonly writable: boolean;
    /** `FileSystemFileHandle.move()` probe result; the commit step needs it. */
    readonly atomicMove: boolean;
    /** Existing files, relative paths, forward slashes. Used for the delete set. */
    readonly currentFiles: readonly string[];
    readonly currentVersion: string | null;
}

export interface StageRequest {
    readonly path: string;
    readonly bytes: Uint8Array;
}

export interface InstallTargetPort {
    inspect(): Promise<Result<TargetInspection, InstallError>>;
    /** Writes `<name>.cor3new` siblings; never touches the live files. */
    stage(files: readonly StageRequest[]): Promise<Result<readonly string[], InstallError>>;
    /** Atomically replaces each staged file, in the given order. */
    commit(paths: readonly string[]): Promise<Result<void, InstallError>>;
    /** Removes staged files after a failure. Best effort, never throws. */
    discard(paths: readonly string[]): Promise<void>;
    deleteFiles(paths: readonly string[]): Promise<Result<void, InstallError>>;
    /**
     * Reads installed files back out. Missing paths are skipped rather than
     * failing, because the caller snapshots "whatever is there now".
     */
    readFiles(paths: readonly string[]): Promise<Result<ReadonlyMap<string, Uint8Array>, InstallError>>;
}

export interface RollbackSnapshot {
    /** Version the snapshot was taken from; restored as-is. */
    readonly version: string;
    readonly savedAt: number;
    readonly files: ReadonlyMap<string, Uint8Array>;
}

/**
 * Local copy of the files a commit is about to overwrite.
 *
 * Deliberately not backed by `chrome.storage`: a full `dist/` is several
 * megabytes and the point is to survive a broken install, so it belongs in the
 * origin private file system next to the running extension.
 */
export interface RollbackCachePort {
    save(snapshot: RollbackSnapshot): Promise<void>;
    load(): Promise<RollbackSnapshot | null>;
    clear(): Promise<void>;
    /** Size on disk, for the diagnostics export. */
    size(): Promise<{ readonly files: number; readonly bytes: number } | null>;
}

export interface JournalPort {
    read(): Promise<InstallJournal | null>;
    write(journal: InstallJournal): Promise<void>;
    clear(): Promise<void>;
}

export interface ReloadPort {
    reload(): void;
}

export type InstallOutcome = 'updated' | 'no-pending';

/** Outcomes of a post-reload restore attempt. */
export type RestoreOutcome = { readonly kind: 'restored'; readonly version: string } | { readonly kind: 'no-snapshot' };

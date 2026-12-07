import { z } from 'zod';

/**
 * Contracts for the FSA self-update flow.
 *
 * Deliberately split from `update-check.ts`: checking is read-only and can run in
 * the background worker, while installing needs a document (user gesture + File
 * System Access) and therefore runs in a full extension page.
 *
 * There is exactly one file list in the whole flow — `checksums.json`. The
 * archive itself carries no manifest, so the signed checksums can never disagree
 * with a second copy of the same information.
 */

export const INSTALL_PHASES = [
    'idle',
    'checking',
    'needs-permission',
    'downloading',
    'verifying',
    'staging',
    'committing',
    'rollback',
    'reloading',
    'handshake',
    'done',
    'failed',
] as const;
export type InstallPhase = (typeof INSTALL_PHASES)[number];

export const INSTALL_ERROR_CODES = [
    'NO_SENTINEL',
    'WRONG_DIR',
    'PERMISSION_DENIED',
    'DIR_NOT_WRITABLE',
    'ATOMIC_MOVE_UNSUPPORTED',
    'DOWNLOAD_FAILED',
    'CHECKSUM_MISMATCH',
    'SIGNATURE_INVALID',
    'BUNDLE_INVALID',
    'VERSION_NOT_NEWER',
    'STAGE_FAILED',
    'COMMIT_FAILED',
    'DELETE_FAILED',
    'JOURNAL_WRITE_FAILED',
    'HANDSHAKE_MISMATCH',
    'ROLLBACK_FAILED',
    'RESTORE_UNAVAILABLE',
    'TARGET_UNAVAILABLE',
    'UNKNOWN',
] as const;
export type InstallErrorCode = (typeof INSTALL_ERROR_CODES)[number];

export const installErrorSchema = z
    .object({
        code: z.enum(INSTALL_ERROR_CODES),
        message: z.string().min(1),
        /** Detail safe to show in a disclosure. Never contains tokens. */
        detail: z.string().optional(),
    })
    .strict();

export type InstallError = z.infer<typeof installErrorSchema>;

const SHA256_HEX = /^[a-f0-9]{64}$/;

export const bundleFileEntrySchema = z
    .object({
        /** Forward-slash separated, relative to the install root. */
        path: z.string().min(1),
        sha256: z.string().regex(SHA256_HEX),
        size: z.number().int().nonnegative(),
    })
    .strict();

export type BundleFileEntry = z.infer<typeof bundleFileEntrySchema>;

/**
 * `checksums.json`: published beside the archive, signed with Ed25519, and the
 * only authoritative file list. The archive lives on the `release` branch rather
 * than as a release asset, so this file is the only place a client learns what
 * the archive should contain.
 */
export const releaseChecksumsSchema = z
    .object({
        schema: z.literal(1),
        version: z.string().min(1),
        archiveSha256: z.string().regex(SHA256_HEX),
        archiveSize: z.number().int().nonnegative(),
        files: z.array(bundleFileEntrySchema).min(1),
    })
    .strict();

export type ReleaseChecksums = z.infer<typeof releaseChecksumsSchema>;

export const JOURNAL_PHASES = ['staging', 'committed'] as const;
export type JournalPhase = (typeof JOURNAL_PHASES)[number];

/**
 * Written before the commit step so a reload that lands in an unexpected state
 * can still be explained afterwards.
 */
export const installJournalSchema = z
    .object({
        schema: z.literal(1),
        fromVersion: z.string().min(1),
        toVersion: z.string().min(1),
        phase: z.enum(JOURNAL_PHASES),
        files: z.array(z.string().min(1)),
        deleteFiles: z.array(z.string().min(1)),
        startedAt: z.number().int().nonnegative(),
    })
    .strict();

export type InstallJournal = z.infer<typeof installJournalSchema>;

/**
 * Index of a rollback snapshot kept in the origin private file system.
 *
 * Only the index is JSON; the file bodies sit beside it as ordinary OPFS files.
 * The snapshot is taken *before* the commit step so a half-replaced install can
 * be put back together without a network round trip.
 */
export const rollbackSnapshotSchema = z
    .object({
        schema: z.literal(1),
        version: z.string().min(1),
        savedAt: z.number().int().nonnegative(),
        files: z
            .array(
                z
                    .object({
                        path: z.string().min(1),
                        size: z.number().int().nonnegative(),
                    })
                    .strict(),
            )
            .min(1),
    })
    .strict();

export type RollbackSnapshotMeta = z.infer<typeof rollbackSnapshotSchema>;

export const installStatusSchema = z
    .object({
        phase: z.enum(INSTALL_PHASES),
        currentVersion: z.string().min(1),
        targetVersion: z.string().nullable(),
        error: installErrorSchema.nullable(),
        updatedAt: z.number().int().nonnegative(),
    })
    .strict();

export type InstallStatus = z.infer<typeof installStatusSchema>;

/** Marker file that proves a directory really is this extension's install root. */
export const INSTALL_SENTINEL_NAME = '.cor3-install-root.json';

export const installSentinelSchema = z
    .object({
        schema: z.literal(1),
        extensionId: z.string().min(1),
        createdAt: z.number().int().nonnegative(),
    })
    .strict();

export type InstallSentinel = z.infer<typeof installSentinelSchema>;

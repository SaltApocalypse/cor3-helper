import type { BundleFileEntry } from '../../contracts/update-install.js';
import { INSTALL_SENTINEL_NAME } from '../../contracts/update-install.js';

/**
 * Pure planning for an install: validate every path, decide the commit order and
 * compute which existing files become stale.
 *
 * Path safety is structural — the File System Access API never accepts a path
 * string, so every write walks segment by segment. This module is the single
 * place that decides what a legal segment is, which keeps the adapter dumb.
 */

export const MAX_SEGMENTS = 8;
export const MAX_SEGMENT_LENGTH = 64;
export const MANIFEST_PATH = 'manifest.json';

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export type PlanErrorCode =
    | 'EMPTY'
    | 'TRAVERSAL'
    | 'ILLEGAL_CHAR'
    | 'ILLEGAL_FORMAT'
    | 'RESERVED_NAME'
    | 'TRAILING_DOT_OR_SPACE'
    | 'TOO_LONG'
    | 'TOO_DEEP'
    | 'DUPLICATE'
    | 'SENTINEL_COLLISION'
    | 'MISSING_MANIFEST';

export class PlanError extends Error {
    constructor(
        readonly code: PlanErrorCode,
        message: string,
    ) {
        super(message);
        this.name = 'PlanError';
    }
}

export interface PlannedFile {
    readonly path: string;
    readonly segments: readonly string[];
    readonly sha256: string;
    readonly size: number;
}

export interface InstallPlan {
    readonly files: readonly PlannedFile[];
    /** Every path except `manifest.json` first, `manifest.json` last. */
    readonly commitOrder: readonly string[];
    readonly deletePaths: readonly string[];
}

export function assertSegment(segment: string): string {
    if (segment.length === 0) throw new PlanError('EMPTY', 'empty path segment');
    if (segment.length > MAX_SEGMENT_LENGTH) {
        throw new PlanError('TOO_LONG', `segment length ${segment.length} > ${MAX_SEGMENT_LENGTH}`);
    }
    if (segment === '.' || segment === '..') {
        throw new PlanError('TRAVERSAL', `traversal segment rejected: ${segment}`);
    }
    if (/[\\/:*?"<>|]/.test(segment)) {
        throw new PlanError('ILLEGAL_CHAR', `illegal character in segment: ${segment}`);
    }
    if (!SEGMENT.test(segment)) throw new PlanError('ILLEGAL_FORMAT', `segment not in allowlist: ${segment}`);
    if (RESERVED.test(segment)) throw new PlanError('RESERVED_NAME', `windows reserved name: ${segment}`);
    if (/[. ]$/.test(segment))
        throw new PlanError('TRAILING_DOT_OR_SPACE', `segment ends with dot or space: ${segment}`);
    return segment;
}

/** Splits a bundle path into validated segments. Absolute paths never pass. */
export function splitBundlePath(path: string): readonly string[] {
    if (path.length === 0) throw new PlanError('EMPTY', 'empty path');
    if (path.startsWith('/') || path.startsWith('\\')) {
        throw new PlanError('TRAVERSAL', `absolute path rejected: ${path}`);
    }
    if (/^[A-Za-z]:/.test(path)) throw new PlanError('TRAVERSAL', `drive-qualified path rejected: ${path}`);
    const segments = path.split('/');
    if (segments.length > MAX_SEGMENTS) {
        throw new PlanError('TOO_DEEP', `path depth ${segments.length} > ${MAX_SEGMENTS}`);
    }
    for (const segment of segments) assertSegment(segment);
    return segments;
}

/**
 * Commit order is stable and puts the manifest last: if the process dies
 * mid-commit, the previously installed manifest still points at a coherent
 * extension, so the user keeps a working (older) version instead of a broken one.
 *
 * Exported because restoring a rollback snapshot has to honour the same rule —
 * a restore that writes the manifest first would be able to break the install it
 * is trying to repair.
 */
export function commitOrderOf(paths: readonly string[]): readonly string[] {
    const regular = paths
        .filter((path) => path !== MANIFEST_PATH)
        .sort((left, right) => {
            const depth = left.split('/').length - right.split('/').length;
            return depth !== 0 ? depth : left.localeCompare(right);
        });
    return paths.includes(MANIFEST_PATH) ? [...regular, MANIFEST_PATH] : regular;
}

export function buildInstallPlan(entries: readonly BundleFileEntry[], currentFiles: readonly string[]): InstallPlan {
    const files: PlannedFile[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
        const segments = splitBundlePath(entry.path);
        const normalized = segments.join('/');
        if (normalized === INSTALL_SENTINEL_NAME) {
            throw new PlanError('SENTINEL_COLLISION', `bundle must not overwrite ${INSTALL_SENTINEL_NAME}`);
        }
        // Windows file systems are case-insensitive, so two entries that differ
        // only by case would silently overwrite each other.
        const key = normalized.toLowerCase();
        if (seen.has(key)) throw new PlanError('DUPLICATE', `duplicate bundle path: ${normalized}`);
        seen.add(key);
        files.push({ path: normalized, segments, sha256: entry.sha256, size: entry.size });
    }
    if (!seen.has(MANIFEST_PATH)) {
        throw new PlanError('MISSING_MANIFEST', `bundle must contain ${MANIFEST_PATH}`);
    }

    const keep = new Set(seen);
    const deletePaths = currentFiles
        .map((path) => path.replaceAll('\\', '/'))
        .filter((path) => path.length > 0)
        .filter((path) => !path.endsWith('.cor3new'))
        .filter((path) => path !== INSTALL_SENTINEL_NAME)
        .filter((path) => !keep.has(path.toLowerCase()))
        .sort();

    return {
        files,
        commitOrder: commitOrderOf(files.map((file) => file.path)),
        deletePaths,
    };
}

import { rollbackSnapshotSchema, type RollbackSnapshotMeta } from '../../contracts/update-install.js';
import type { RollbackCachePort, RollbackSnapshot } from '../../application/update/ports.js';

/**
 * Rollback snapshots in the origin private file system.
 *
 * OPFS rather than `chrome.storage`: a full `dist/` is several megabytes, the
 * quota there is small and shared with settings, and the whole point of the
 * snapshot is to survive an install that went wrong — so it lives in the same
 * storage bucket as the extension's own origin and needs no permission at all.
 *
 * Layout:
 *   cor3-rollback/index.json        version + file list (this module's only JSON)
 *   cor3-rollback/files/<path>      raw file bodies, same tree as the install
 *
 * Bodies are stored raw instead of base64 inside the JSON so the snapshot stays
 * the same size as the install and a restore can stream straight back.
 */

const ROOT_DIR = 'cor3-rollback';
const FILES_DIR = 'files';
const INDEX_FILE = 'index.json';

/**
 * `navigator.storage.getDirectory()` is the OPFS entry point and is missing from
 * this TypeScript DOM lib, so it is reached through a narrow local shape.
 */
type StorageWithDirectory = {
    getDirectory?: () => Promise<FileSystemDirectoryHandle>;
};

/**
 * Probed once and cached. When OPFS is unavailable every method degrades to
 * "no snapshot" instead of throwing at the call site, because a missing rollback
 * cache must never be the reason an update fails.
 */
let rootPromise: Promise<FileSystemDirectoryHandle> | null = null;

function root(): Promise<FileSystemDirectoryHandle> {
    if (rootPromise) return rootPromise;
    const storage = (navigator as Navigator & { storage?: StorageWithDirectory }).storage;
    const getDirectory = storage?.getDirectory;
    if (typeof getDirectory !== 'function') {
        return Promise.reject(new Error('The origin private file system is unavailable in this browser'));
    }
    rootPromise = getDirectory.call(storage);
    return rootPromise;
}

function segmentsOf(path: string): string[] {
    return path.split('/').filter((segment) => segment.length > 0);
}

async function resolveDir(
    base: FileSystemDirectoryHandle,
    segments: readonly string[],
    create: boolean,
): Promise<FileSystemDirectoryHandle> {
    let dir = base;
    for (const segment of segments) dir = await dir.getDirectoryHandle(segment, { create });
    return dir;
}

async function writeFile(base: FileSystemDirectoryHandle, path: string, bytes: Uint8Array): Promise<void> {
    const segments = segmentsOf(path);
    const name = segments[segments.length - 1];
    if (!name) throw new Error(`invalid snapshot path: ${path}`);
    const dir = await resolveDir(base, segments.slice(0, -1), true);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    // `Uint8Array<ArrayBufferLike>` does not satisfy `FileSystemWriteChunkType`
    // under TypeScript 7's stricter typed-array variance.
    await writable.write(bytes as unknown as FileSystemWriteChunkType);
    await writable.close();
}

async function readFile(base: FileSystemDirectoryHandle, path: string): Promise<Uint8Array | null> {
    const segments = segmentsOf(path);
    const name = segments[segments.length - 1];
    if (!name) return null;
    try {
        const dir = await resolveDir(base, segments.slice(0, -1), false);
        const file = await (await dir.getFileHandle(name)).getFile();
        return new Uint8Array(await file.arrayBuffer());
    } catch {
        return null;
    }
}

export class OpfsRollbackCache implements RollbackCachePort {
    /** Reads only `index.json`; callers that need the bodies use `load()`. */
    private async readIndex(): Promise<{ dir: FileSystemDirectoryHandle; meta: RollbackSnapshotMeta } | null> {
        let dir: FileSystemDirectoryHandle;
        try {
            dir = await root().then((base) => base.getDirectoryHandle(ROOT_DIR, { create: false }));
        } catch {
            return null;
        }
        const indexBytes = await readFile(dir, INDEX_FILE);
        if (!indexBytes) return null;
        const parsed = rollbackSnapshotSchema.safeParse(
            (() => {
                try {
                    return JSON.parse(new TextDecoder().decode(indexBytes));
                } catch {
                    return null;
                }
            })(),
        );
        return parsed.success ? { dir, meta: parsed.data } : null;
    }

    async save(snapshot: RollbackSnapshot): Promise<void> {
        // Rewrite from scratch: merging with a previous snapshot could restore a
        // mixture of two versions, which is worse than having no snapshot.
        await this.clear();
        const dir = await root().then((base) => base.getDirectoryHandle(ROOT_DIR, { create: true }));
        const filesDir = await dir.getDirectoryHandle(FILES_DIR, { create: true });

        const entries: Array<{ path: string; size: number }> = [];
        for (const [path, bytes] of snapshot.files) {
            await writeFile(filesDir, path, bytes);
            entries.push({ path, size: bytes.byteLength });
        }
        if (entries.length === 0) throw new Error('refusing to save an empty rollback snapshot');

        const index = {
            schema: 1 as const,
            version: snapshot.version,
            savedAt: snapshot.savedAt,
            files: entries,
        };
        // Round-trip through the schema so a malformed snapshot is caught while
        // writing instead of on the restore path, where it would be fatal.
        rollbackSnapshotSchema.parse(index);
        await writeFile(dir, INDEX_FILE, new TextEncoder().encode(JSON.stringify(index)));
    }

    async load(): Promise<RollbackSnapshot | null> {
        const index = await this.readIndex();
        if (!index) return null;

        const filesDir = await index.dir.getDirectoryHandle(FILES_DIR, { create: false }).catch(() => null);
        if (!filesDir) return null;

        const files = new Map<string, Uint8Array>();
        for (const entry of index.meta.files) {
            const bytes = await readFile(filesDir, entry.path);
            if (!bytes) continue;
            files.set(entry.path, bytes);
        }
        if (files.size === 0) return null;

        return { version: index.meta.version, savedAt: index.meta.savedAt, files };
    }

    async clear(): Promise<void> {
        try {
            const base = await root();
            await base.removeEntry(ROOT_DIR, { recursive: true });
        } catch {
            /* nothing stored, or OPFS is missing */
        }
    }

    /**
     * Sizes come from the index, so the diagnostics export does not pull several
     * megabytes of file bodies into memory just to report a byte count.
     */
    async size(): Promise<{ files: number; bytes: number } | null> {
        const index = await this.readIndex().catch(() => null);
        if (!index) return null;
        let bytes = 0;
        for (const entry of index.meta.files) bytes += entry.size;
        return { files: index.meta.files.length, bytes };
    }
}

import { INSTALL_SENTINEL_NAME, installSentinelSchema, type InstallError } from '../../contracts/update-install.js';
import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';
import { splitBundlePath } from '../../application/update/install-plan.js';
import type {
    InstallTargetPort,
    SentinelState,
    StageRequest,
    TargetInspection,
} from '../../application/update/ports.js';
import { asWriteChunk } from '../update/bytes.js';
import type { InstallHandleStore } from './install-handle-store.js';

/**
 * File System Access adapter for the install directory.
 *
 * All writes go through `getDirectoryHandle` segment walks — the API has no path
 * strings, so traversal is blocked structurally, and `splitBundlePath` has
 * already rejected anything suspicious before we get here.
 */

const STAGED_SUFFIX = '.cor3new';
const PROBE_PREFIX = '.cor3-probe-';

type MaybeMovable = {
    move?: (newParentOrName: FileSystemDirectoryHandle | string, newName?: string) => Promise<void>;
};

/**
 * `queryPermission` / `requestPermission` are part of the File System Access spec
 * but are not in the DOM lib shipped with this TypeScript version, so they are
 * reached through a narrow local shape instead of `any`.
 */
type PermissionCapable = {
    queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
    requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
};

async function readPermission(handle: FileSystemDirectoryHandle): Promise<TargetInspection['permission']> {
    const query = (handle as FileSystemDirectoryHandle & PermissionCapable).queryPermission;
    if (typeof query !== 'function') return 'unsupported';
    try {
        return await query.call(handle, { mode: 'readwrite' });
    } catch {
        return 'denied';
    }
}

/**
 * Must be called from a real user gesture: the browser refuses to re-grant write
 * access to a stored handle otherwise. Returns `'unsupported'` where the API is
 * missing so the caller can fall back to the manual instructions.
 */
export async function requestWritePermission(
    handle: FileSystemDirectoryHandle,
): Promise<PermissionState | 'unsupported'> {
    const request = (handle as FileSystemDirectoryHandle & PermissionCapable).requestPermission;
    if (typeof request !== 'function') return 'unsupported';
    try {
        return await request.call(handle, { mode: 'readwrite' });
    } catch {
        return 'denied';
    }
}

function failure(code: InstallError['code'], message: string, detail?: string): InstallError {
    return detail === undefined ? { code, message } : { code, message, detail };
}

const textEncoder = new TextEncoder();

function randomToken(): string {
    return Math.random().toString(36).slice(2, 10);
}

export class FsaInstallTarget implements InstallTargetPort {
    constructor(
        private readonly handles: InstallHandleStore,
        private readonly extensionId: string,
    ) {}

    private async root(): Promise<Result<FileSystemDirectoryHandle, InstallError>> {
        const handle = await this.handles.get();
        if (!handle) {
            return err(
                failure(
                    'TARGET_UNAVAILABLE',
                    'No install folder has been authorised yet',
                    'Call showDirectoryPicker() from a user gesture first',
                ),
            );
        }
        return ok(handle);
    }

    private async resolveDir(
        root: FileSystemDirectoryHandle,
        segments: readonly string[],
        create: boolean,
    ): Promise<FileSystemDirectoryHandle> {
        let dir = root;
        for (const segment of segments) dir = await dir.getDirectoryHandle(segment, { create });
        return dir;
    }

    private async parentOf(
        root: FileSystemDirectoryHandle,
        path: string,
        create: boolean,
    ): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
        const segments = splitBundlePath(path);
        const name = segments[segments.length - 1] ?? '';
        const dir = segments.length === 1 ? root : await this.resolveDir(root, segments.slice(0, -1), create);
        return { dir, name };
    }

    private async listFiles(dir: FileSystemDirectoryHandle, prefix: string, out: string[]): Promise<void> {
        for await (const [name, entry] of dir.entries()) {
            const path = prefix.length > 0 ? `${prefix}/${name}` : name;
            if (entry.kind === 'directory') {
                await this.listFiles(entry as FileSystemDirectoryHandle, path, out);
            } else {
                out.push(path);
            }
        }
    }

    private async readSentinel(
        root: FileSystemDirectoryHandle,
    ): Promise<{ state: SentinelState; detail: string | null }> {
        try {
            const handle = await root.getFileHandle(INSTALL_SENTINEL_NAME);
            const text = await (await handle.getFile()).text();
            const parsed = installSentinelSchema.safeParse(JSON.parse(text));
            if (!parsed.success) return { state: 'unreadable', detail: 'Sentinel file has an unexpected shape' };
            if (parsed.data.extensionId !== this.extensionId) {
                return {
                    state: 'mismatch',
                    detail: `Sentinel belongs to ${parsed.data.extensionId}, running ${this.extensionId}`,
                };
            }
            return { state: 'ok', detail: null };
        } catch (error) {
            if (error instanceof DOMException && error.name === 'NotFoundError') {
                return { state: 'missing', detail: `No ${INSTALL_SENTINEL_NAME} in the selected folder` };
            }
            return { state: 'unreadable', detail: String(error) };
        }
    }

    private async probeWritable(root: FileSystemDirectoryHandle): Promise<boolean> {
        const name = `${PROBE_PREFIX}${randomToken()}`;
        try {
            await root.getDirectoryHandle(name, { create: true });
            await root.removeEntry(name);
            return true;
        } catch {
            return false;
        }
    }

    /**
     * `move()` is what makes an atomic replace possible. Chrome exposes it for the
     * origin private file system and, as measured in the precheck, for user-picked
     * local directories as well — but that is not guaranteed across versions, so it
     * is probed instead of assumed.
     */
    private async probeAtomicMove(root: FileSystemDirectoryHandle): Promise<boolean> {
        const token = randomToken();
        const source = `${PROBE_PREFIX}${token}.a`;
        const target = `${PROBE_PREFIX}${token}.b`;
        try {
            const handle = await root.getFileHandle(source, { create: true });
            const writable = await handle.createWritable();
            await writable.close();
            const move = (handle as FileSystemFileHandle & MaybeMovable).move;
            if (typeof move !== 'function') return false;
            await move.call(handle, target);
            return true;
        } catch {
            return false;
        } finally {
            for (const name of [source, target]) {
                await root.removeEntry(name).catch(() => undefined);
            }
        }
    }

    private async readInstalledVersion(root: FileSystemDirectoryHandle): Promise<string | null> {
        try {
            const handle = await root.getFileHandle('manifest.json');
            const text = await (await handle.getFile()).text();
            const parsed: unknown = JSON.parse(text);
            if (parsed && typeof parsed === 'object') {
                const record = parsed as { version_name?: unknown; version?: unknown };
                if (typeof record.version_name === 'string') return record.version_name;
                if (typeof record.version === 'string') return record.version;
            }
            return null;
        } catch {
            return null;
        }
    }

    /** Current write permission, without probing anything on disk. */
    async permissionState(): Promise<TargetInspection['permission'] | 'no-handle'> {
        const handle = await this.handles.get().catch(() => null);
        if (!handle) return 'no-handle';
        return readPermission(handle);
    }

    async inspect(): Promise<Result<TargetInspection, InstallError>> {
        const rootResult = await this.root();
        if (!rootResult.ok) return rootResult;
        const root = rootResult.value;

        const permission = await readPermission(root);
        const sentinel = await this.readSentinel(root);
        const writable = permission === 'granted' ? await this.probeWritable(root) : false;
        const atomicMove = writable ? await this.probeAtomicMove(root) : false;

        const currentFiles: string[] = [];
        try {
            await this.listFiles(root, '', currentFiles);
        } catch {
            /* an unreadable tree surfaces later as a staging failure */
        }

        return ok({
            sentinel: sentinel.state,
            sentinelDetail: sentinel.detail,
            permission,
            writable,
            atomicMove,
            currentFiles,
            currentVersion: await this.readInstalledVersion(root),
        });
    }

    async stage(files: readonly StageRequest[]): Promise<Result<readonly string[], InstallError>> {
        const rootResult = await this.root();
        if (!rootResult.ok) return rootResult;
        const root = rootResult.value;
        const staged: string[] = [];
        try {
            for (const file of files) {
                const { dir, name } = await this.parentOf(root, file.path, true);
                const handle = await dir.getFileHandle(`${name}${STAGED_SUFFIX}`, { create: true });
                const writable = await handle.createWritable();
                await writable.write(asWriteChunk(file.bytes));
                await writable.close();
                staged.push(file.path);
            }
            return ok(staged);
        } catch (error) {
            await this.discard(staged);
            return err(failure('STAGE_FAILED', 'Could not stage the new files', String(error)));
        }
    }

    async commit(paths: readonly string[]): Promise<Result<void, InstallError>> {
        const rootResult = await this.root();
        if (!rootResult.ok) return rootResult;
        const root = rootResult.value;
        try {
            for (const path of paths) {
                const { dir, name } = await this.parentOf(root, path, false);
                const stagedHandle = await dir.getFileHandle(`${name}${STAGED_SUFFIX}`);
                const move = (stagedHandle as FileSystemFileHandle & MaybeMovable).move;
                if (typeof move !== 'function') {
                    return err(failure('ATOMIC_MOVE_UNSUPPORTED', 'FileSystemFileHandle.move() is unavailable'));
                }
                await move.call(stagedHandle, name);
            }
            return ok(undefined);
        } catch (error) {
            return err(failure('COMMIT_FAILED', 'Could not replace the installed files', String(error)));
        }
    }

    async discard(paths: readonly string[]): Promise<void> {
        const handle = await this.handles.get().catch(() => null);
        if (!handle) return;
        for (const path of paths) {
            try {
                const { dir, name } = await this.parentOf(handle, path, false);
                await dir.removeEntry(`${name}${STAGED_SUFFIX}`);
            } catch {
                /* best effort */
            }
        }
    }

    /**
     * Reads installed files back out for the rollback snapshot. A path that no
     * longer exists is skipped instead of failing: the caller is snapshotting
     * "whatever is there right now", and a file the user deleted by hand is not
     * an error.
     */
    async readFiles(paths: readonly string[]): Promise<Result<ReadonlyMap<string, Uint8Array>, InstallError>> {
        const rootResult = await this.root();
        if (!rootResult.ok) return rootResult;
        const root = rootResult.value;
        const files = new Map<string, Uint8Array>();
        try {
            for (const path of paths) {
                try {
                    const { dir, name } = await this.parentOf(root, path, false);
                    const file = await (await dir.getFileHandle(name)).getFile();
                    files.set(path, new Uint8Array(await file.arrayBuffer()));
                } catch (error) {
                    if (error instanceof DOMException && error.name === 'NotFoundError') continue;
                    throw error;
                }
            }
            return ok(files);
        } catch (error) {
            return err(failure('UNKNOWN', 'Could not read the installed files', String(error)));
        }
    }

    async deleteFiles(paths: readonly string[]): Promise<Result<void, InstallError>> {
        const rootResult = await this.root();
        if (!rootResult.ok) return rootResult;
        const root = rootResult.value;
        for (const path of paths) {
            try {
                const { dir, name } = await this.parentOf(root, path, false);
                await dir.removeEntry(name, { recursive: true });
            } catch (error) {
                if (error instanceof DOMException && error.name === 'NotFoundError') continue;
                return err(failure('DELETE_FAILED', `Could not remove ${path}`, String(error)));
            }
        }
        return ok(undefined);
    }

    /** Writes the sentinel that marks this folder as an install root. */
    async writeSentinel(): Promise<Result<void, InstallError>> {
        const rootResult = await this.root();
        if (!rootResult.ok) return rootResult;
        try {
            const handle = await rootResult.value.getFileHandle(INSTALL_SENTINEL_NAME, { create: true });
            const writable = await handle.createWritable();
            await writable.write(
                asWriteChunk(
                    textEncoder.encode(
                        JSON.stringify({
                            schema: 1,
                            extensionId: this.extensionId,
                            createdAt: Date.now(),
                        }),
                    ),
                ),
            );
            await writable.close();
            return ok(undefined);
        } catch (error) {
            return err(failure('STAGE_FAILED', 'Could not write the install sentinel', String(error)));
        }
    }

    /** Reads a file from the install folder; used for first-time folder verification. */
    async readTextFile(path: string): Promise<string | null> {
        const root = await this.handles.get().catch(() => null);
        if (!root) return null;
        try {
            const { dir, name } = await this.parentOf(root, path, false);
            const file = await (await dir.getFileHandle(name)).getFile();
            return new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()));
        } catch {
            return null;
        }
    }
}

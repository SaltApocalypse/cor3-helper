import type { InstallError } from '../../contracts/update-install.js';
import { compareVersions } from '../../kernel/version.js';
import {
    buildDiagnostics,
    diagnosticsFileName,
    type DiagnosticsInspection,
    type DiagnosticsLastCheck,
} from '../../application/update/diagnostics.js';
import { UpdateInstallService } from '../../application/update/update-install-service.js';
import { downloadTextFile } from '../../infrastructure/browser/file-download.js';
import { FsaInstallTarget, requestWritePermission } from '../../infrastructure/browser/fsa-install-target.js';
import { InstallHandleStore } from '../../infrastructure/browser/install-handle-store.js';
import { OpfsRollbackCache } from '../../infrastructure/browser/opfs-rollback-cache.js';
import { InstallJournalStore } from '../../infrastructure/storage/install-journal-store.js';
import { ChromeStorageArea } from '../../infrastructure/storage/storage-area.js';
import { UpdateCheckStore } from '../../infrastructure/storage/update-check-store.js';
import { WebCryptoBundleCodec } from '../../infrastructure/update/bundle-codec.js';
import { RawReleaseFetcher } from '../../infrastructure/update/release-fetcher.js';
import type { InstallMode, UpdateViewState, WriteAccess } from '../../ui/pages/UpdatePage.js';

/**
 * Stateful controller for `update.html`.
 *
 * Lives in `contexts/` because it wires infrastructure adapters to the
 * application service; the page itself stays a dumb Preact component so the
 * "UI does not touch browser APIs" rule still holds.
 */

/** Only a folder whose manifest declares this name may be bootstrapped. */
const EXPECTED_EXTENSION_NAME = 'COR3 Helper 2.0';
const GAME_TAB_MATCHES = ['https://cor3.gg/*', 'https://os.cor3.gg/*'];

function installError(code: InstallError['code'], message: string, detail?: string): InstallError {
    return detail === undefined ? { code, message } : { code, message, detail };
}

function currentVersionName(): string {
    const manifest = chrome.runtime.getManifest() as { version_name?: string; version: string };
    return manifest.version_name ?? manifest.version;
}

export class UpdateController {
    private state: UpdateViewState = {
        phase: 'idle',
        folderName: null,
        targetVersion: null,
        error: null,
        handshake: 'unknown',
        busy: false,
        restorable: false,
        installMode: 'none',
        writeAccess: 'unknown',
    };
    private readonly listeners = new Set<(state: UpdateViewState) => void>();
    private readonly handles = new InstallHandleStore();
    private readonly target = new FsaInstallTarget(this.handles, chrome.runtime.id);
    private readonly journal = new InstallJournalStore(new ChromeStorageArea(chrome.storage.local));
    private readonly updateStore = new UpdateCheckStore(new ChromeStorageArea(chrome.storage.local));
    private readonly rollback = new OpfsRollbackCache();
    private readonly service = new UpdateInstallService({
        releases: new RawReleaseFetcher(),
        codec: new WebCryptoBundleCodec(),
        target: this.target,
        journal: this.journal,
        rollback: this.rollback,
        reload: { reload: () => chrome.runtime.reload() },
        currentVersion: currentVersionName,
        onPhase: (phase) => this.patch({ phase }),
    });

    getState(): UpdateViewState {
        return this.state;
    }

    currentVersion(): string {
        return currentVersionName();
    }

    subscribe(listener: (state: UpdateViewState) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private patch(partial: Partial<UpdateViewState>): void {
        this.state = { ...this.state, ...partial };
        for (const listener of this.listeners) listener(this.state);
    }

    private fail(error: InstallError): void {
        this.patch({ error, phase: 'failed', busy: false });
    }

    /**
     * Decides what the install button would do. Lives here rather than in the
     * page because version comparison is application logic and the UI layer is
     * not allowed to compare versions.
     *
     * Only `none` means "nothing to install", and that happens solely when no
     * target version is known yet. A target that is equal to or older than the
     * running build is still installable: equal is a repair, older is a
     * downgrade — which in practice only occurs on a development machine whose
     * build number is ahead of the release channel.
     */
    private modeFor(targetVersion: string | null): InstallMode {
        if (!targetVersion) return 'none';
        return compareVersions(targetVersion, currentVersionName()) > 0 ? 'update' : 'reinstall';
    }

    /** Runs on every page load: explains what the last install did, if anything. */
    async init(): Promise<void> {
        const handle = await this.handles.get().catch(() => null);
        const targetVersion = await this.readTargetVersion();
        const writeAccess = await this.readWriteAccess();
        this.patch({
            folderName: handle?.name ?? null,
            targetVersion,
            installMode: this.modeFor(targetVersion),
            writeAccess,
        });

        const resumed = await this.service.resumeAfterReload();
        if (!resumed.ok) {
            if (resumed.error.code === 'HANDSHAKE_MISMATCH') {
                // A snapshot is only useful here if the journal survived, so ask
                // the service rather than guessing from the presence of the cache.
                this.patch({ handshake: 'mismatch', restorable: await this.service.canRestore() });
                return;
            }
            this.fail(resumed.error);
            return;
        }
        if (resumed.value === 'updated') {
            this.patch({ handshake: 'updated' });
            await this.refreshGameTabs();
            return;
        }
        this.patch({ handshake: 'none' });
    }

    private async readWriteAccess(): Promise<WriteAccess> {
        try {
            const permission = await this.target.permissionState();
            return permission === 'no-handle' ? 'no-handle' : permission;
        } catch {
            return 'unknown';
        }
    }

    private async readTargetVersion(): Promise<string | null> {
        const read = await this.updateStore.read().catch(() => null);
        if (!read || read.status !== 'ok') return null;
        return read.value.lastSuccess?.latestVersion ?? read.value.latestVersion ?? null;
    }

    /** Must be triggered by a click: `showDirectoryPicker` needs user activation. */
    async pickFolder(): Promise<void> {
        this.patch({ busy: true, error: null });
        const picker = window.showDirectoryPicker;
        if (typeof picker !== 'function') {
            this.fail(
                installError(
                    'ATOMIC_MOVE_UNSUPPORTED',
                    'This browser does not support choosing an install folder',
                    'window.showDirectoryPicker is unavailable',
                ),
            );
            return;
        }
        try {
            const handle = await picker.call(window, { id: 'cor3-install-root', mode: 'readwrite' });
            await this.handles.set(handle);
            const inspection = await this.target.inspect();
            if (!inspection.ok) {
                this.fail(inspection.error);
                return;
            }
            if (inspection.value.sentinel === 'missing') {
                const name = await this.readManifestName();
                if (name !== EXPECTED_EXTENSION_NAME) {
                    this.fail(
                        installError(
                            'NO_SENTINEL',
                            'The selected folder is not a cor3-helper install directory',
                            `manifest.json name=${name ?? 'missing'}`,
                        ),
                    );
                    return;
                }
                // First-time bootstrap: the folder is proven to be ours by its
                // manifest, so the sentinel can be written safely.
                const written = await this.target.writeSentinel();
                if (!written.ok) {
                    this.fail(written.error);
                    return;
                }
            }
            this.patch({
                folderName: handle.name,
                busy: false,
                error: null,
                writeAccess: await this.readWriteAccess(),
            });
        } catch (error) {
            this.patch({ busy: false });
            if (error instanceof DOMException && error.name === 'AbortError') return;
            this.fail(installError('PERMISSION_DENIED', 'The folder could not be selected', String(error)));
        }
    }

    private async readManifestName(): Promise<string | null> {
        const text = await this.target.readTextFile('manifest.json');
        if (!text) return null;
        try {
            const parsed: unknown = JSON.parse(text);
            if (parsed && typeof parsed === 'object' && typeof (parsed as { name?: unknown }).name === 'string') {
                return (parsed as { name: string }).name;
            }
            return null;
        } catch {
            return null;
        }
    }

    /** Must be triggered by a click: `requestPermission` needs user activation. */
    async grant(): Promise<void> {
        const handle = await this.handles.get().catch(() => null);
        if (!handle) {
            this.fail(installError('TARGET_UNAVAILABLE', 'No install folder has been chosen yet'));
            return;
        }
        const permission = await requestWritePermission(handle);
        if (permission !== 'granted') {
            this.patch({ writeAccess: permission === 'unsupported' ? 'unsupported' : 'denied' });
            this.fail(
                installError(
                    'PERMISSION_DENIED',
                    'Write permission for the install folder was not granted',
                    `requestPermission=${permission}`,
                ),
            );
            return;
        }
        this.patch({ error: null, writeAccess: 'granted' });
    }

    async install(): Promise<void> {
        const target = this.state.targetVersion;
        if (!target || this.state.installMode === 'none') {
            this.fail(
                installError('VERSION_NOT_NEWER', 'No installable release is known yet; run an update check first'),
            );
            return;
        }
        this.patch({ busy: true, phase: 'checking', error: null });
        const result = await this.service.install(target);
        if (!result.ok) {
            this.fail(result.error);
            return;
        }
        // The page is destroyed by the reload that follows; nothing to render.
        this.patch({ phase: 'reloading', busy: true });
    }

    /**
     * Puts the previous version back after a handshake mismatch.
     *
     * Must be triggered by a click: a reload always drops write permission, so
     * this cannot run automatically even though it is a recovery path.
     */
    async restore(): Promise<void> {
        const handle = await this.handles.get().catch(() => null);
        if (!handle) {
            this.fail(installError('RESTORE_UNAVAILABLE', 'No install folder has been chosen yet'));
            return;
        }
        this.patch({ busy: true, error: null });
        const permission = await requestWritePermission(handle);
        if (permission !== 'granted') {
            this.patch({ writeAccess: permission === 'unsupported' ? 'unsupported' : 'denied' });
            this.fail(
                installError(
                    'PERMISSION_DENIED',
                    'Write permission is needed to restore the previous version',
                    `requestPermission=${permission}`,
                ),
            );
            return;
        }
        this.patch({ writeAccess: 'granted' });
        const result = await this.service.restorePrevious();
        if (!result.ok) {
            this.fail(result.error);
            return;
        }
        this.patch({ phase: 'reloading', busy: true });
    }

    async recheck(): Promise<void> {
        const targetVersion = await this.readTargetVersion();
        this.patch({
            targetVersion,
            installMode: this.modeFor(targetVersion),
            error: null,
        });
    }

    /**
     * Builds and downloads a support report. Everything here is read-only, so it
     * is safe to run while the install folder is in an unknown state — which is
     * exactly when it is most useful.
     */
    async exportDiagnostics(): Promise<void> {
        const generatedAt = Date.now();
        const version = currentVersionName();
        const [inspection, journal, rollback, check] = await Promise.all([
            this.target.inspect().catch(() => null),
            this.journal.read().catch(() => null),
            this.rollback.size().catch(() => null),
            this.updateStore.read().catch(() => null),
        ]);

        const inspectionSummary: DiagnosticsInspection | null = inspection?.ok
            ? {
                  sentinel: inspection.value.sentinel,
                  permission: inspection.value.permission,
                  writable: inspection.value.writable,
                  atomicMove: inspection.value.atomicMove,
                  currentVersion: inspection.value.currentVersion,
                  fileCount: inspection.value.currentFiles.length,
              }
            : null;

        const lastCheck: DiagnosticsLastCheck | null =
            check?.status === 'ok'
                ? {
                      status: check.value.status,
                      latestVersion: check.value.latestVersion ?? null,
                      checkedAt: check.value.checkedAt,
                      errorCode: check.value.error?.code ?? null,
                  }
                : null;

        const text = buildDiagnostics({
            generatedAt,
            extensionVersion: version,
            userAgent: navigator.userAgent,
            language: document.documentElement.lang || 'unknown',
            folderName: this.state.folderName,
            targetVersion: this.state.targetVersion,
            phase: this.state.phase,
            handshake: this.state.handshake,
            lastError: this.state.error,
            journal,
            inspection: inspectionSummary,
            rollback,
            lastCheck,
        });
        downloadTextFile(diagnosticsFileName(version, generatedAt), text);
    }

    /** Existing game tabs keep the old content script until they are reloaded. */
    private async refreshGameTabs(): Promise<void> {
        try {
            const tabs = await chrome.tabs.query({ url: GAME_TAB_MATCHES });
            for (const tab of tabs) {
                if (typeof tab.id === 'number') await chrome.tabs.reload(tab.id);
            }
        } catch {
            /* refreshing is a convenience, never a reason to fail the update */
        }
    }
}

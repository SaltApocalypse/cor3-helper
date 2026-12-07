import type { InstallError, InstallPhase } from '../../contracts/update-install.js';
import { t, translate, type UiLanguage } from '../i18n.js';

/**
 * What pressing the install button would do, decided by the controller because
 * comparing versions is application logic and the UI layer must not do it.
 *
 * - `update`    target is newer than the running build
 * - `reinstall` target is equal to or older than it — a repair or a downgrade
 * - `none`      no target version is known yet
 */
export type InstallMode = 'update' | 'reinstall' | 'none';

/** Write permission on the install folder, as last observed. */
export type WriteAccess = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported' | 'no-handle';

export interface UpdateViewState {
    readonly phase: InstallPhase;
    readonly folderName: string | null;
    readonly targetVersion: string | null;
    readonly error: InstallError | null;
    readonly handshake: 'unknown' | 'updated' | 'none' | 'mismatch';
    readonly busy: boolean;
    /** A rollback snapshot exists, so the mismatch can be undone from here. */
    readonly restorable: boolean;
    readonly installMode: InstallMode;
    readonly writeAccess: WriteAccess;
}

export interface UpdatePageProps {
    readonly language: UiLanguage;
    readonly currentVersion: string;
    readonly state: UpdateViewState;
    readonly onPickFolder: () => void;
    readonly onGrant: () => void;
    readonly onInstall: () => void;
    readonly onRecheck: () => void;
    readonly onRestore: () => void;
    readonly onExportDiagnostics: () => void;
}

const PHASE_LABEL: Partial<Record<InstallPhase, string>> = {
    checking: 'Checking the install folder…',
    downloading: 'Downloading the update…',
    verifying: 'Verifying the release signature…',
    staging: 'Preparing the new files…',
    committing: 'Replacing the installed files…',
    rollback: 'Restoring the previous version…',
    reloading: 'Reloading the extension…',
};

const ERROR_LABEL: Record<InstallError['code'], string> = {
    NO_SENTINEL: 'This folder is not a cor3-helper install folder.',
    WRONG_DIR: 'This folder belongs to a different extension.',
    PERMISSION_DENIED: 'Write permission was not granted.',
    DIR_NOT_WRITABLE: 'The folder is not writable. Move the extension to a user folder such as %LOCALAPPDATA%.',
    ATOMIC_MOVE_UNSUPPORTED: 'This browser cannot replace files safely in that folder.',
    DOWNLOAD_FAILED: 'The update could not be downloaded.',
    CHECKSUM_MISMATCH: 'The download was corrupted and was discarded.',
    SIGNATURE_INVALID: 'The update signature is invalid, so nothing was installed.',
    BUNDLE_INVALID: 'The update package is malformed.',
    VERSION_NOT_NEWER: 'That version is not newer than the installed one.',
    STAGE_FAILED: 'The new files could not be prepared. Nothing was changed.',
    COMMIT_FAILED: 'Replacing the files failed. The previous version is still installed.',
    DELETE_FAILED: 'Some stale files could not be removed.',
    JOURNAL_WRITE_FAILED: 'The install state could not be recorded, so the update was cancelled.',
    HANDSHAKE_MISMATCH: 'The installed files do not match the running version.',
    ROLLBACK_FAILED: 'Replacing the files failed and the previous version could not be restored.',
    RESTORE_UNAVAILABLE: 'There is no saved copy of the previous version to restore.',
    TARGET_UNAVAILABLE: 'No install folder has been chosen yet.',
    UNKNOWN: 'The update failed for an unexpected reason.',
};

/**
 * Errors worth another attempt. A malformed bundle or a rejected signature will
 * fail identically every time, so those deliberately do not offer a retry.
 */
const RETRYABLE: ReadonlySet<InstallError['code']> = new Set<InstallError['code']>([
    'DOWNLOAD_FAILED',
    'STAGE_FAILED',
    'COMMIT_FAILED',
    'DELETE_FAILED',
    'JOURNAL_WRITE_FAILED',
    'TARGET_UNAVAILABLE',
    'UNKNOWN',
]);

type TagTone = 'ok' | 'warn' | 'error' | 'none';
interface Tag {
    readonly label: string;
    readonly tone: TagTone;
}

/** Card header: step title on the left, its current state on the right. */
function StepHeader({
    language,
    title,
    tag,
}: {
    readonly language: UiLanguage;
    readonly title: string;
    readonly tag: Tag;
}) {
    return (
        <div class="v2-card-header">
            <h2>{translate(language, title)}</h2>
            <span class={tag.tone === 'none' ? 'v2-tag' : `v2-tag v2-tag-${tag.tone}`}>
                {translate(language, tag.label)}
            </span>
        </div>
    );
}

export function UpdatePage({
    language,
    currentVersion,
    state,
    onPickFolder,
    onGrant,
    onInstall,
    onRecheck,
    onRestore,
    onExportDiagnostics,
}: UpdatePageProps) {
    const busy =
        state.busy ||
        state.phase === 'downloading' ||
        state.phase === 'verifying' ||
        state.phase === 'staging' ||
        state.phase === 'committing' ||
        state.phase === 'rollback' ||
        state.phase === 'reloading';
    const needsFolder = state.folderName === null;
    const phaseLabel = PHASE_LABEL[state.phase];
    const canRetry = state.error !== null && RETRYABLE.has(state.error.code);
    const installable = state.installMode !== 'none';

    const folderTag: Tag = needsFolder ? { label: 'Not chosen', tone: 'none' } : { label: 'Selected', tone: 'ok' };

    const permissionTag: Tag = (() => {
        switch (state.writeAccess) {
            case 'granted':
                return { label: 'Granted', tone: 'ok' };
            case 'denied':
                return { label: 'Denied', tone: 'error' };
            case 'unsupported':
                return { label: 'Unsupported', tone: 'error' };
            case 'no-handle':
                return { label: 'No folder', tone: 'none' };
            default:
                return { label: 'Pending', tone: 'warn' };
        }
    })();

    const installTag: Tag = installable
        ? { label: state.installMode === 'reinstall' ? 'Reinstall' : 'Ready', tone: 'warn' }
        : { label: 'Nothing to install', tone: 'none' };

    return (
        <main class="upd-page">
            <div class="v2-window-shell">
                <header class="upd-head">
                    <h1>{translate(language, 'Extension update')}</h1>
                    <p>
                        {translate(
                            language,
                            'Updates come from the release channel and can fail for network reasons. If the download fails, check your connection or update manually. Browser restrictions also mean write access must be granted every time.',
                        )}
                    </p>
                    <p class="upd-caution">
                        {translate(
                            language,
                            'Downloading updates from the internet carries risk, so make sure you know what you are doing when you use this feature. The project verifies the downloaded files, but that is not a guarantee of complete safety.',
                        )}
                    </p>
                </header>

                <section class="v2-card upd-card">
                    <dl class="upd-meta">
                        <dt>{translate(language, 'Installed')}</dt>
                        <dd>{currentVersion}</dd>
                        <dt>{translate(language, 'Available version')}</dt>
                        <dd>{state.targetVersion ?? translate(language, 'Unknown')}</dd>
                        <dt>{translate(language, 'Install folder')}</dt>
                        <dd>{state.folderName ?? translate(language, 'Not chosen')}</dd>
                    </dl>
                </section>

                <section class="v2-card upd-card">
                    <StepHeader language={language} title="Step 1 · Choose the install folder" tag={folderTag} />
                    <p class="upd-hint">
                        {translate(
                            language,
                            'Pick the folder this extension was loaded from. It contains manifest.json.',
                        )}
                    </p>
                    <div class="upd-actions">
                        <button type="button" class="upd-btn" disabled={busy} onClick={onPickFolder}>
                            {state.folderName
                                ? translate(language, 'Reselect the install folder')
                                : translate(language, 'Choose folder')}
                        </button>
                    </div>
                </section>

                <section class="v2-card upd-card">
                    <StepHeader language={language} title="Step 2 · Confirm write permission" tag={permissionTag} />
                    <p class="upd-hint">
                        {translate(
                            language,
                            'The browser drops write access every time the extension reloads, so this is asked again for each update.',
                        )}
                    </p>
                    <div class="upd-actions">
                        <button type="button" class="upd-btn" disabled={busy || needsFolder} onClick={onGrant}>
                            {translate(language, 'Grant write access')}
                        </button>
                    </div>
                    {state.writeAccess === 'granted' ? (
                        <p class="upd-ok" role="status">
                            {translate(language, 'Write access granted.')}
                        </p>
                    ) : null}
                    {state.writeAccess === 'prompt' || state.writeAccess === 'denied' ? (
                        <p class="upd-muted">{translate(language, 'Write access has not been granted yet.')}</p>
                    ) : null}
                </section>

                <section class="v2-card upd-card">
                    <StepHeader language={language} title="Step 3 · Install" tag={installTag} />
                    <p class="upd-hint">
                        {translate(
                            language,
                            'Files are staged first and only replaced once every check passes. A failure leaves the current version untouched.',
                        )}
                    </p>
                    <div class="upd-actions">
                        <button
                            type="button"
                            class="upd-btn upd-btn--primary"
                            disabled={busy || needsFolder || !installable}
                            onClick={onInstall}
                        >
                            {translate(
                                language,
                                state.installMode === 'reinstall' ? 'Reinstall the current version' : 'Update now',
                            )}
                        </button>
                        <button type="button" class="upd-btn upd-btn--ghost" disabled={busy} onClick={onRecheck}>
                            {translate(language, 'Check again')}
                        </button>
                    </div>
                    {!installable ? (
                        <p class="upd-muted">
                            {translate(language, 'No installable version is known yet. Run an update check first.')}
                        </p>
                    ) : null}
                    {state.installMode === 'reinstall' ? (
                        <p class="upd-muted">
                            {translate(
                                language,
                                'This reinstalls the published copy of this version, replacing the files currently on disk.',
                            )}
                        </p>
                    ) : null}
                </section>

                <section class="v2-card upd-card upd-status" data-phase={state.phase}>
                    {phaseLabel ? <p class="upd-phase">{translate(language, phaseLabel)}</p> : null}
                    {state.error ? (
                        <p class="upd-error" role="alert">
                            <strong>{translate(language, ERROR_LABEL[state.error.code])}</strong>
                            {state.error.detail ? <span class="upd-detail">{state.error.detail}</span> : null}
                        </p>
                    ) : null}
                    {canRetry ? (
                        <div class="upd-actions">
                            <button type="button" class="upd-btn" disabled={busy} onClick={onInstall}>
                                {translate(language, 'Try again')}
                            </button>
                        </div>
                    ) : null}
                    {state.handshake === 'updated' ? (
                        <p class="upd-ok">
                            {translate(
                                language,
                                'The update was applied. Game tabs were reloaded to pick up the new content script.',
                            )}
                        </p>
                    ) : null}
                    {state.handshake === 'none' ? (
                        <p class="upd-muted">{translate(language, 'No update was pending.')}</p>
                    ) : null}
                    {state.handshake === 'mismatch' ? (
                        <>
                            <p class="upd-error">
                                {translate(language, 'The installed files do not match the running version.')}
                            </p>
                            {state.restorable ? (
                                <>
                                    <p class="upd-hint">
                                        {translate(
                                            language,
                                            'A copy of the previous version was saved before the update, so it can be put back. The browser will ask for write access again.',
                                        )}
                                    </p>
                                    <div class="upd-actions">
                                        <button
                                            type="button"
                                            class="upd-btn upd-btn--primary"
                                            disabled={busy}
                                            onClick={onRestore}
                                        >
                                            {translate(language, 'Restore the previous version')}
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <p class="upd-hint">
                                    {translate(
                                        language,
                                        'No saved copy is available. Reinstall the release manually from the release page.',
                                    )}
                                </p>
                            )}
                        </>
                    ) : null}
                    <p class="upd-muted">{t(language, 'settings.about.currentVersion', { version: currentVersion })}</p>
                    <div class="upd-actions">
                        <button
                            type="button"
                            class="upd-btn upd-btn--ghost"
                            disabled={busy}
                            onClick={onExportDiagnostics}
                        >
                            {translate(language, 'Export diagnostics')}
                        </button>
                    </div>
                </section>
            </div>
        </main>
    );
}

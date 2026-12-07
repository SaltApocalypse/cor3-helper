import { render } from 'preact';
import { detectBrowserLanguage } from '../../ui/i18n.js';
import { UpdatePage } from '../../ui/pages/UpdatePage.js';
import { UpdateController } from './controller.js';

/**
 * Composition root for `update.html`.
 *
 * A dedicated full tab (not the side panel, not the service worker) because the
 * folder picker and the permission prompt both need a focused document with real
 * user activation — measured in the precheck, the side panel loses focus and the
 * picker call fails.
 */

const root = document.getElementById('app');
const language = detectBrowserLanguage();
const controller = new UpdateController();

function draw(): void {
    if (!root) return;
    render(
        <UpdatePage
            language={language}
            currentVersion={controller.currentVersion()}
            state={controller.getState()}
            onPickFolder={() => void controller.pickFolder()}
            onGrant={() => void controller.grant()}
            onInstall={() => void controller.install()}
            onRecheck={() => void controller.recheck()}
            onRestore={() => void controller.restore()}
            onExportDiagnostics={() => void controller.exportDiagnostics()}
        />,
        root,
    );
}

controller.subscribe(draw);
draw();
void controller.init();

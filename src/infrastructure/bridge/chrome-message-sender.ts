import type { BridgeEnvelope } from '../../contracts/bridge.js';

const GAME_ORIGINS = new Set(['https://cor3.gg', 'https://os.cor3.gg']);
const DEVTOOLS_COMMANDS = new Set([
    'devtools.snapshot',
    'devtools.wsLogs',
    'devtools.clearLogs',
    'devtools.clearBridgeLogs',
    'devtools.clearWsLogs',
    'devtools.wsSend',
    'loadout.dump',
]);

function parseUrl(value: string | undefined): URL | null {
    return value && URL.canParse(value) ? new URL(value) : null;
}

export function extensionPageContext(sender: chrome.runtime.MessageSender | undefined, extensionId: string): 'popup' | 'devtools' | null {
    if (sender?.id !== extensionId) return null;
    const url = parseUrl(sender.url);
    if (!url || url.protocol !== 'chrome-extension:' || url.host !== extensionId) return null;
    if (sender.origin !== undefined && sender.origin !== `chrome-extension://${extensionId}`) return null;
    switch (url.pathname) {
        case '/popup.html':
        case '/sidepanel.html':
            return 'popup';
        case '/devtools-panel.html':
            return 'devtools';
        default:
            return null;
    }
}

export function acceptsBackgroundRequest(sender: chrome.runtime.MessageSender, extensionId: string, request: Pick<BridgeEnvelope, 'source' | 'type' | 'replyTo'>): boolean {
    const context = extensionPageContext(sender, extensionId);
    if (context === null || context !== request.source || request.replyTo !== undefined) return false;
    if (context === 'devtools') return DEVTOOLS_COMMANDS.has(request.type);
    return !request.type.startsWith('devtools.') || request.type === 'devtools.logs';
}

export function gameContentTab(sender: chrome.runtime.MessageSender, extensionId: string): number | null {
    const tabId = sender.tab?.id;
    if (sender.id !== extensionId || sender.frameId !== 0 || typeof tabId !== 'number' || tabId < 0) return null;
    const origin = parseUrl(sender.url)?.origin;
    if (!origin || !GAME_ORIGINS.has(origin)) return null;
    if (sender.origin !== undefined && sender.origin !== origin) return null;
    if (sender.tab?.url && parseUrl(sender.tab.url)?.origin !== origin) return null;
    return tabId;
}

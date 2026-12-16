import { describe, expect, it } from 'vitest';
import { acceptsBackgroundRequest, extensionPageContext, gameContentTab } from './chrome-message-sender.js';

const id = 'abcdefghijklmnopabcdefghijklmnop';
const extensionOrigin = `chrome-extension://${id}`;

describe('Chrome background sender policy', () => {
    it('accepts the launcher, side panel and standalone window', () => {
        for (const path of ['popup.html', 'sidepanel.html', 'sidepanel.html?mode=window']) {
            const sender = { id, url: `${extensionOrigin}/${path}`, origin: extensionOrigin };
            expect(acceptsBackgroundRequest(sender, id, { source: 'popup', type: 'settings.get' })).toBe(true);
            expect(acceptsBackgroundRequest(sender, id, { source: 'popup', type: 'devtools.logs' })).toBe(true);
            expect(acceptsBackgroundRequest(sender, id, { source: 'popup', type: 'devtools.snapshot' })).toBe(false);
        }
    });

    it('allows diagnostics from the DevTools panel', () => {
        const sender = { id, url: `${extensionOrigin}/devtools-panel.html` };
        expect(acceptsBackgroundRequest(sender, id, { source: 'devtools', type: 'devtools.snapshot' })).toBe(true);
        expect(acceptsBackgroundRequest(sender, id, { source: 'devtools', type: 'settings.get' })).toBe(false);
    });

    it('recognizes only the expected extension context', () => {
        expect(extensionPageContext(undefined, id)).toBeNull();
        expect(extensionPageContext({ id, url: `${extensionOrigin}/devtools-log-viewer.html` }, id)).toBeNull();
        expect(extensionPageContext({ id, url: `${extensionOrigin}/sidepanel.html`, origin: 'null' }, id)).toBeNull();
    });

    it('accepts notifications from the top frame of either game origin', () => {
        for (const origin of ['https://cor3.gg', 'https://os.cor3.gg']) {
            const sender = { id, frameId: 0, origin, url: `${origin}/game`, tab: { id: 13, url: origin } as chrome.tabs.Tab };
            expect(gameContentTab(sender, id)).toBe(13);
            expect(gameContentTab({ ...sender, frameId: 1 }, id)).toBeNull();
            expect(gameContentTab({ ...sender, tab: { ...sender.tab, url: 'https://example.org/' } }, id)).toBeNull();
            expect(extensionPageContext(sender, id)).toBeNull();
        }
    });
});

import type { TabMessagePort } from './chrome-tab-auth-adapter.js';
import { encodeTabRequest, tabDocumentSchema, tabResponseSchema } from '../../contracts/tab.js';

const GAME_TAB_URLS = ['https://cor3.gg/*', 'https://os.cor3.gg/*'];

type GamePage = { tabId: number; documentInstance: string; unavailable: boolean };

const PAGE_CHANGED = { code: 'GAME_PAGE_CHANGED', message: 'The game page changed during the operation' };

export class ChromeTabsMessagePort implements TabMessagePort {
    private operation: { page: GamePage | null } | null = null;

    private async findSingleTab(): Promise<number | null> {
        const tabs = await chrome.tabs.query({ url: GAME_TAB_URLS });
        return tabs.length === 1 ? tabs[0]?.id ?? null : null;
    }

    async findCor3Tab(): Promise<number | null> {
        if (!this.operation) return this.findSingleTab();
        const page = this.operation.page;
        return page && !page.unavailable ? page.tabId : null;
    }

    async runInGamePage<T>(run: () => Promise<T>): Promise<T> {
        const tabId = await this.findSingleTab();
        let page: GamePage | null = null;
        if (tabId !== null) {
            const response = await this.sendToFrame(tabId, { type: 'V2_GAME_DOCUMENT' }).catch(() => null);
            const result = response as { ok?: unknown; value?: unknown } | null;
            const document = tabDocumentSchema.safeParse(result?.value);
            if (result?.ok === true && document.success) {
                page = { tabId, documentInstance: document.data, unavailable: false };
            }
        }
        this.operation = { page };
        try {
            return await run();
        } finally {
            this.operation = null;
        }
    }

    invalidateTab(tabId: number): void {
        const page = this.operation?.page;
        if (page?.tabId === tabId) page.unavailable = true;
    }

    gamePageUnavailable(): boolean {
        return this.operation !== null && (!this.operation.page || this.operation.page.unavailable);
    }

    async acceptsGameNotice(tabId: number, documentInstance?: string, readiness = false): Promise<boolean> {
        const page = this.operation?.page;
        if (this.operation && !readiness) {
            return !!page && !page.unavailable && page.tabId === tabId && page.documentInstance === documentInstance;
        }
        return await this.findSingleTab() === tabId;
    }

    async send(tabId: number, message: unknown): Promise<unknown> {
        if (!this.operation) return this.sendToFrame(tabId, message);
        const page = this.operation.page;
        if (!page || page.unavailable || page.tabId !== tabId) return { ok: false, error: PAGE_CHANGED };
        try {
            const result = await this.sendToFrame(tabId, message, page.documentInstance);
            if ((result as { error?: { code?: unknown } } | null)?.error?.code === PAGE_CHANGED.code) page.unavailable = true;
            return result;
        } catch (error) {
            page.unavailable = true;
            throw error;
        }
    }

    private async sendToFrame(tabId: number, message: unknown, documentInstance?: string): Promise<unknown> {
        const envelope = encodeTabRequest(message, documentInstance);
        if (!envelope) throw new Error('Invalid tab request');
        const raw: unknown = await chrome.tabs.sendMessage(tabId, envelope, { frameId: 0 });
        const response = tabResponseSchema.safeParse(raw);
        if (!response.success || response.data.requestId !== envelope.requestId) {
            throw new Error('Game page response was not confirmed');
        }
        return response.data.response;
    }

    async reload(tabId: number): Promise<void> {
        this.invalidateTab(tabId);
        await chrome.tabs.reload(tabId);
    }
}

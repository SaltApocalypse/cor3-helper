import { afterEach, expect, it, vi } from 'vitest';
import { ChromeTabsMessagePort } from './chrome-tabs-message-port.js';
import { encodeTabResponse, type TabRequestEnvelope } from '../../contracts/tab.js';

afterEach(() => vi.unstubAllGlobals());

const firstDocument = '00000000-0000-4000-8000-000000000001';
const nextDocument = '00000000-0000-4000-8000-000000000002';

it('keeps a run on its original document when the same tab reloads', async () => {
    let current = firstDocument;
    const dispatched: string[] = [];
    const sendMessage = vi.fn(async (_tabId: number, envelope: TabRequestEnvelope) => {
        if (envelope.type === 'V2_GAME_DOCUMENT') return encodeTabResponse(envelope.requestId, { ok: true, value: current });
        if (envelope.documentInstance !== current) {
            return encodeTabResponse(envelope.requestId, { ok: false, error: { code: 'GAME_PAGE_CHANGED' } });
        }
        dispatched.push(envelope.type);
        return encodeTabResponse(envelope.requestId, { ok: true });
    });
    vi.stubGlobal('chrome', { tabs: { query: async () => [{ id: 1 }], sendMessage } });
    const port = new ChromeTabsMessagePort();
    await port.runInGamePage(async () => {
        expect(await port.findCor3Tab()).toBe(1);
        await port.send(1, { type: 'V2_JOB_TAKE' });
        current = nextDocument;
        expect(await port.acceptsGameNotice(1, nextDocument)).toBe(false);
        expect(await port.send(1, { type: 'V2_JOB_COMPLETE' })).toMatchObject({ ok: false, error: { code: 'GAME_PAGE_CHANGED' } });
        expect(port.gamePageUnavailable()).toBe(true);
        expect(await port.findCor3Tab()).toBeNull();
    });
    expect(dispatched).toEqual(['V2_JOB_TAKE']);
    await port.runInGamePage(async () => {
        expect(await port.findCor3Tab()).toBe(1);
        expect(await port.acceptsGameNotice(1, nextDocument)).toBe(true);
        port.invalidateTab(1);
        expect(port.gamePageUnavailable()).toBe(true);
        expect(await port.send(1, { type: 'V2_JOB_COMPLETE' })).toMatchObject({ ok: false, error: { code: 'GAME_PAGE_CHANGED' } });
    });
});

it('does not adopt a newly opened tab midway through an operation that started without a page', async () => {
    const query = vi.fn<() => Promise<{ id: number }[]>>().mockResolvedValueOnce([]).mockResolvedValue([{ id: 1 }]);
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', { tabs: { query, sendMessage } });
    const port = new ChromeTabsMessagePort();
    await port.runInGamePage(async () => {
        expect(await port.findCor3Tab()).toBeNull();
        expect(await port.send(1, { type: 'V2_JOB_TAKE' })).toMatchObject({ ok: false });
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(await port.findCor3Tab()).toBe(1);
});

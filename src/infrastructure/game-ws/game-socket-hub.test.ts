import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameSocketHub, gameError, interpretJobCommandResponse, parseGameFrame, collectDecisionObjects, collectExpeditionObjects, isMinigameSocketUrl, looksLikeExpeditionData, looksLikeSpecialistState, parseOutgoingMarketRequest, pickActiveSocket, readDecryptMinigameStart, stashSortingTableState } from './game-socket-hub.js';

describe('decrypt minigame replies', () => {
    it('accepts a verified deadline and keeps the start credentials out of the result', () => {
        const until = new Date(90_000).toISOString();
        expect(readDecryptMinigameStart({ lockExpiresAt: until, fileId: 'file' }, 'file', 10_000))
            .toMatchObject({ error: { code: 'MINIGAME_LOCKED', lockExpiresAt: 90_000 } });
        expect(readDecryptMinigameStart({ lockExpiresAt: until, fileId: 'other' }, 'file', 10_000)).toBeNull();
        expect(readDecryptMinigameStart({ lockExpiresAt: until }, 'file', 90_000)).toBeNull();
        expect(readDecryptMinigameStart({ token: 'test-token', lockExpiresAt: until }, 'file', 10_000))
            .toEqual({ data: undefined, error: undefined });
    });

    it('waits past a desktop acknowledgement and matches cooldown only on the sending socket', async () => {
        vi.stubGlobal('window', { clearTimeout: vi.fn(), postMessage: vi.fn() });
        try {
            const hub = new GameSocketHub() as unknown as {
                active: object;
                pendingRequests: Map<string, unknown>;
                handleIncoming(raw: string, socket: object): Promise<void>;
            };
            const socket = {};
            hub.active = socket;
            const resolve = vi.fn();
            const until = Date.now() + 9000;
            const frame = (name: string, action: string, data: unknown) =>
                '42' + JSON.stringify([name, { event: { name, action }, data }]);
            hub.pendingRequests.set('desktop:decrypt.file', { timer: 1, socket, decrypt: { fileId: 'file' }, resolve });
            await hub.handleIncoming(frame('desktop', 'decrypt.file', {}), socket);
            await hub.handleIncoming(frame('minigames', 'start.minigame', { lockExpiresAt: until }), {});
            expect(resolve).not.toHaveBeenCalled();
            await hub.handleIncoming(frame('minigames', 'start.minigame', { fileId: 'file', lockExpiresAt: until }), socket);
            expect(resolve).toHaveBeenCalledOnce();
            expect(resolve).toHaveBeenCalledWith(expect.objectContaining({
                error: expect.objectContaining({ code: 'MINIGAME_LOCKED', lockExpiresAt: until }),
            }));
            await hub.handleIncoming(frame('minigames', 'start.minigame', { lockExpiresAt: until }), socket);
            expect(resolve).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe('isMinigameSocketUrl', () => {
    it('excludes minigame sockets from active selection', () => {
        expect(isMinigameSocketUrl('wss://cor3.gg/ice-wall-break')).toBe(true);
        expect(isMinigameSocketUrl('wss://cor3.gg/minigame/socket')).toBe(true);
        expect(isMinigameSocketUrl('wss://cor3.gg/socket.io/?EIO=4')).toBe(false);
    });
});

describe('pickActiveSocket', () => {
    const socket = (url: string, minigame: boolean, lastActivityAt: number, readyState = 1) => ({
        url,
        minigame,
        lastActivityAt,
        readyState,
    });

    it('ignores minigame sockets even when they are the newest', () => {
        const selected = pickActiveSocket([
            socket('wss://cor3.gg/socket.io/', false, 100),
            socket('wss://cor3.gg/ice-wall-break', true, 900),
        ]);
        expect(selected?.url).toBe('wss://cor3.gg/socket.io/');
    });

    it('falls back to the game socket after the minigame socket closes', () => {
        const selected = pickActiveSocket([socket('wss://cor3.gg/socket.io/', false, 100)]);
        expect(selected?.url).toBe('wss://cor3.gg/socket.io/');
    });

    it('picks the most recently active open game socket', () => {
        const selected = pickActiveSocket([
            socket('wss://cor3.gg/a', false, 100),
            socket('wss://cor3.gg/b', false, 500),
            socket('wss://cor3.gg/c', false, 900, 3),
        ]);
        expect(selected?.url).toBe('wss://cor3.gg/b');
    });

    it('returns null when only minigame or closed sockets exist', () => {
        expect(pickActiveSocket([
            socket('wss://cor3.gg/ice-wall-break', true, 900),
            socket('wss://cor3.gg/socket.io/', false, 100, 3),
        ])).toBeNull();
    });
});

describe('stashSortingTableState', () => {
    it('treats a non-zero table height or items as open', () => {
        expect(stashSortingTableState({ sortingTable: { height: 5, items: [{ id: 'a' }] } })).toEqual({ open: true, items: 1 });
        expect(stashSortingTableState({ sortingTable: { height: 5, items: [] } })).toEqual({ open: true, items: 0 });
        expect(stashSortingTableState({ sortingTable: { height: 0, items: [{ id: 'a' }] } })).toEqual({ open: true, items: 1 });
    });

    it('reads the nested stash payload and closed tables', () => {
        expect(stashSortingTableState({ stash: { sortingTable: { height: 0, items: [{ id: 'a' }] } } })).toEqual({ open: true, items: 1 });
        expect(stashSortingTableState({ sortingTable: { height: 0, items: [] } })).toEqual({ open: false, items: 0 });
        expect(stashSortingTableState(null)).toEqual({ open: false, items: 0 });
    });
});

describe('looksLikeExpeditionData', () => {
    it('accepts active expedition payloads', () => {
        expect(looksLikeExpeditionData([])).toBe(true);
        expect(looksLikeExpeditionData({ expeditions: [] })).toBe(true);
        expect(looksLikeExpeditionData({ active: [] })).toBe(true);
        expect(looksLikeExpeditionData([{ id: 'exp-1', status: 'IN_PROGRESS', locationName: 'Skylift Remains' }])).toBe(true);
        expect(looksLikeExpeditionData({ id: 'exp-1', status: 'IN_PROGRESS', locationName: 'Skylift Remains' })).toBe(true);
    });

    it('rejects mercenary and decision payloads', () => {
        expect(looksLikeExpeditionData([{ id: 'merc-1', status: 'AVAILABLE', price: 100 }])).toBe(false);
        expect(looksLikeExpeditionData({ decisions: [{ id: 'msg-1' }] })).toBe(false);
        expect(looksLikeExpeditionData(null)).toBe(false);
    });
});


describe('looksLikeSpecialistState', () => {
    it('accepts specialist state pushes with empty or null lists', () => {
        expect(looksLikeSpecialistState({ specialists: [] })).toBe(true);
        expect(looksLikeSpecialistState({ specialists: null })).toBe(true);
        expect(looksLikeSpecialistState({ specialists: [{ id: 'engineer-1' }] })).toBe(true);
    });

    it('rejects unrelated payloads', () => {
        expect(looksLikeSpecialistState(null)).toBe(false);
        expect(looksLikeSpecialistState({ data: { specialists: [] } })).toBe(false);
    });
});

describe('expedition event extraction', () => {
    it('captures expedition objects that carry decision messages', () => {
        const expeditions = collectExpeditionObjects({
            expeditions: [{
                id: 'exp-1',
                status: 'IN_PROGRESS',
                locationName: 'Skylift Remains',
                messages: [{ id: 'msg-1', options: [{ id: 'opt-1' }] }],
            }],
        });
        expect(expeditions).toHaveLength(1);
        expect(expeditions[0]?.id).toBe('exp-1');
    });

    it('captures explicit decision arrays from event payloads', () => {
        expect(collectDecisionObjects({ decisions: [{ id: 'msg-1' }] })).toHaveLength(1);
    });

    it('captures a single decision object or a nested event decision', () => {
        expect(collectDecisionObjects({ id: 'msg-1', expeditionId: 'exp-1', options: [{ id: 'a' }] })).toHaveLength(1);
        expect(collectDecisionObjects({
            expeditionId: 'exp-1',
            messageId: 'msg-2',
            event: { id: 'event-2', options: [{ id: 'b' }] },
        })).toHaveLength(1);
    });
});

describe('parseOutgoingMarketRequest', () => {
    it('captures manual market refresh frames', () => {
        expect(parseOutgoingMarketRequest('42' + JSON.stringify([
            'event',
            { event: { name: 'market', action: 'get.jobs' }, data: { marketId: 'usol-market' } },
        ]))).toEqual({ action: 'get.jobs', marketId: 'usol-market' });
    });

    it('ignores other events and malformed frames', () => {
        expect(parseOutgoingMarketRequest('42' + JSON.stringify([
            'event',
            { event: { name: 'market', action: 'take.job' }, data: { marketId: 'usol-market' } },
        ]))).toBeNull();
        expect(parseOutgoingMarketRequest('42not-json')).toBeNull();
        expect(parseOutgoingMarketRequest('40{"token":"x"}')).toBeNull();
    });
});

describe('gameError provenance', () => {
    it('marks a server error without a string code as an unconfirmed fallback', () => {
        const result = gameError({ message: 'job-conditions-not-met' }, 'GAME_JOB_FAILED');
        expect(result).toMatchObject({
            code: 'GAME_JOB_FAILED',
            message: 'job-conditions-not-met',
            unconfirmed: true,
        });
    });

    it('marks non-object and structurally invalid errors as unconfirmed fallbacks', () => {
        for (const error of ['rate-limited', [], true, 1, {}, { code: null, message: 'x' }, { code: 123, message: 'x' }]) {
            expect(gameError(error, 'GAME_JOB_FAILED')).toMatchObject({
                code: 'GAME_JOB_FAILED',
                unconfirmed: true,
            });
        }
        expect(gameError('rate-limited', 'GAME_JOB_FAILED')).toMatchObject({
            code: 'GAME_JOB_FAILED',
            message: 'rate-limited',
            unconfirmed: true,
        });
    });

    it('preserves a server-provided string code and optional retry metadata', () => {
        expect(gameError({ code: 'GAME_JOB_FAILED', message: 'rejected', retryAt: 42, lockExpiresAt: 7 }, 'FALLBACK'))
            .toEqual({ code: 'GAME_JOB_FAILED', message: 'rejected', retryAt: 42, lockExpiresAt: 7 });
    });
});

describe('parseGameFrame', () => {
    const frame = (payload: unknown, eventName: unknown = 'market') => `42${JSON.stringify([eventName, payload])}`;

    it('parses a matching protocol frame and exposes action/data/error', () => {
        const parsed = parseGameFrame(frame({ event: { action: 'job.complete' }, data: { jobId: 'job-1' } }));
        expect(parsed).toMatchObject({
            eventName: 'market',
            action: 'job.complete',
            data: { jobId: 'job-1' },
            error: undefined,
        });
    });

    it('rejects unparseable, truncated, or non-protocol frames', () => {
        for (const text of [
            '',
            '40{"token":"x"}',
            '42not-json',
            frame(undefined),
            frame(null),
            frame('payload'),
            frame([]),
        ]) {
            expect(parseGameFrame(text)).toBeNull();
        }
        expect(parseGameFrame(`42${JSON.stringify([])}`)).toBeNull();
        expect(parseGameFrame(`42${JSON.stringify(['market'])}`)).toBeNull();
        expect(parseGameFrame(`42${JSON.stringify([42, { event: { action: 'job.complete' } }])}`)).toBeNull();
    });

    it('keeps a frame with no action for push handlers, but no command can match it', () => {
        const parsed = parseGameFrame(frame({ data: { files: [] } }));
        expect(parsed).toMatchObject({ eventName: 'market', action: undefined, data: { files: [] } });
        expect(parsed?.action).toBeUndefined();
        expect(parseGameFrame(frame({ event: { action: 123 } }))?.action).toBeUndefined();
    });

    it('exposes a different action for an unrelated frame', () => {
        const parsed = parseGameFrame(frame({ event: { action: 'get.jobs' }, data: {} }));
        expect(parsed?.action).toBe('get.jobs');
        expect(parsed?.action).not.toBe('job.complete');
    });
});

describe('interpretJobCommandResponse', () => {
    it('classifies frame-level fallback errors as unconfirmed', () => {
        const frames = [
            { message: 'job-conditions-not-met' },
            { message: 'market-not-reachable' },
            { message: 'rate-limited' },
            {},
            { code: null, message: 'x' },
            { code: 123, message: 'x' },
            'rate-limited',
            [],
            true,
        ];
        for (const error of frames) {
            const result = interpretJobCommandResponse({ data: { jobId: 'job-1' }, error });
            expect(result.ok).toBe(false);
            if (!result.ok) {
                expect(result.error.code).toBe('GAME_JOB_FAILED');
                expect(result.error.unconfirmed).toBe(true);
            }
        }
    });

    it('keeps a server-provided GAME_JOB_FAILED code without local unconfirmed', () => {
        const result = interpretJobCommandResponse({
            data: undefined,
            error: { code: 'GAME_JOB_FAILED', message: 'rejected' },
        });
        expect(result).toMatchObject({ ok: false, error: { code: 'GAME_JOB_FAILED', message: 'rejected' } });
        if (!result.ok) expect(result.error.unconfirmed).toBeUndefined();
    });

    it('accepts empty ACKs for matching responses without an error', () => {
        for (const data of [undefined, null, {}, [], '', 0, false]) {
            expect(interpretJobCommandResponse({ data, error: undefined }))
                .toEqual({ ok: true, value: data });
        }
        expect(interpretJobCommandResponse({ data: undefined, error: null }))
            .toEqual({ ok: true, value: undefined });
    });

    it('accepts non-empty payloads without assuming field semantics', () => {
        for (const data of [{ jobId: 'job-1' }, 'ok', 1, true, [1]]) {
            expect(interpretJobCommandResponse({ data, error: undefined }))
                .toEqual({ ok: true, value: data });
        }
    });

    it('rejects a matching response with a truthy error', () => {
        const result = interpretJobCommandResponse({
            data: { jobId: 'job-1' },
            error: { code: 'GAME_JOB_FAILED', message: 'rejected' },
        });
        expect(result).toMatchObject({ ok: false, error: { code: 'GAME_JOB_FAILED', message: 'rejected' } });
    });
});

describe('game socket room membership', () => {
    function fakeSocket() {
        const handlers = new Map<string, Array<() => void>>();
        const sent = vi.fn();
        return {
            readyState: 1,
            send: sent,
            sent,
            addEventListener: (type: string, handler: () => void) => {
                handlers.set(type, [...(handlers.get(type) ?? []), handler]);
            },
            fire: (type: string) => {
                for (const handler of handlers.get(type) ?? []) handler();
            },
        };
    }

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('forgets room membership when the active socket changes', () => {
        vi.stubGlobal('window', { postMessage: () => undefined });
        const hub = new GameSocketHub();
        const internals = hub as unknown as {
            track(ws: WebSocket, url: string): void;
            joinedRooms: Set<string>;
        };
        const first = fakeSocket();
        internals.track(first as unknown as WebSocket, 'wss://cor3.gg/socket.io/?EIO=4');
        first.fire('open');
        internals.joinedRooms.add('specialists');

        first.fire('close');
        expect(internals.joinedRooms.size).toBe(0);

        const second = fakeSocket();
        internals.track(second as unknown as WebSocket, 'wss://cor3.gg/socket.io/?EIO=4');
        second.fire('open');

        // The second socket never joined the room, so the hub must not believe it did.
        expect(internals.joinedRooms.size).toBe(0);
    });

    it('distinguishes sent and queued requests and ignores late replies from the former connection', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('WebSocket', { OPEN: 1, CLOSED: 3 });
        vi.stubGlobal('window', { setTimeout, clearTimeout, postMessage: vi.fn() });
        const hub = new GameSocketHub() as unknown as {
            track(ws: object, url: string): void;
            request(event: string, action: string, data: unknown, timeout: number): Promise<unknown>;
            handleIncoming(raw: string, socket: object): Promise<void>;
        };
        const first = fakeSocket();
        const second = fakeSocket();
        const url = 'wss://cor3.gg/socket.io/?EIO=4';
        hub.track(first, url);
        first.fire('open');
        const sent = hub.request('market', 'job.complete', { jobId: 'first' }, 10_000);
        const queued = hub.request('market', 'job.take', { jobId: 'queued' }, 10_000);
        const waitingForSameAction = hub.request('market', 'job.complete', { jobId: 'waiting' }, 10_000);
        await vi.advanceTimersByTimeAsync(0);
        expect(first.sent).toHaveBeenCalledOnce();
        hub.track(second, url);
        first.readyState = 3;
        first.fire('close');
        await expect(sent).resolves.toMatchObject({ error: { code: 'GAME_DISCONNECTED', unconfirmed: true } });
        await expect(queued).resolves.toMatchObject({ error: { code: 'GAME_NOT_SENT' } });
        await expect(waitingForSameAction).resolves.toMatchObject({ error: { code: 'GAME_NOT_SENT' } });
        expect(second.sent).not.toHaveBeenCalled();

        const next = hub.request('market', 'job.complete', { jobId: 'current' }, 10_000);
        const outcome = vi.fn();
        void next.then(outcome);
        await vi.advanceTimersByTimeAsync(800);
        expect(second.sent).toHaveBeenCalledOnce();
        const reply = (jobId: string) => '42' + JSON.stringify(['market', { event: { name: 'market', action: 'job.complete' }, data: { jobId } }]);
        await hub.handleIncoming(reply('current'), first);
        await hub.handleIncoming(reply('other'), second);
        expect(outcome).not.toHaveBeenCalled();
        await hub.handleIncoming(reply('current'), second);
        await expect(next).resolves.toMatchObject({ data: { jobId: 'current' } });
    });
});

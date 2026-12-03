import { describe, expect, it, vi } from 'vitest';
import { asServerId } from '../../kernel/ids.js';
import { err, ok } from '../../kernel/result.js';
import { ChromeTabServerAccessAdapter } from './chrome-tab-server-access-adapter.js';

const serverId = asServerId('server-1');

function accessResponse() {
    return ok({ activeAccesses: [{ id: 'access-1' }] });
}

describe('ChromeTabServerAccessAdapter', () => {
    it('uses an existing access grant without touching the loadout', async () => {
        const calls: string[] = [];
        const loadout = { ensure: vi.fn() };
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                calls.push(type);
                if (type === 'V2_LOGIN_STATUS') return accessResponse();
                return ok(undefined);
            },
        }, async () => undefined, loadout);

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(result.ok).toBe(true);
        expect(loadout.ensure).not.toHaveBeenCalled();
        expect(calls).toEqual(['V2_LOGIN_STATUS', 'V2_LOGIN_WITH_ACCESS']);
    });

    it('tries the current loadout before equipping a HACK plan', async () => {
        let hacked = false;
        const loadout = { ensure: vi.fn() };
        const calls: string[] = [];
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                calls.push(type);
                if (type === 'V2_LOGIN_STATUS') {
                    return hacked ? accessResponse() : ok({ activeAccesses: [] });
                }
                if (type === 'V2_HACK_START') {
                    hacked = true;
                    return ok({ autoHacked: true });
                }
                return ok(undefined);
            },
        }, async () => undefined, loadout);

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(result.ok).toBe(true);
        expect(loadout.ensure).not.toHaveBeenCalled();
        expect(calls.filter((type) => type === 'V2_HACK_START')).toHaveLength(1);
    });

    it('swaps the loadout only after a retryable hack error', async () => {
        let hacked = false;
        let hackCalls = 0;
        const loadout = { ensure: vi.fn(async () => ok({})) };
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') {
                    return hacked ? accessResponse() : ok({ activeAccesses: [] });
                }
                if (type === 'V2_HACK_START') {
                    hackCalls += 1;
                    if (hackCalls === 1) return err({ code: 'GAME_HACK_FAILED', message: 'sai-no-hack-software' });
                    hacked = true;
                    return ok({ autoHacked: true });
                }
                return ok(undefined);
            },
        }, async () => undefined, loadout);

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(result.ok).toBe(true);
        expect(loadout.ensure).toHaveBeenCalledTimes(1);
        expect(hackCalls).toBe(2);
    });

    it('returns LOADOUT_NO_PLAN when the retry cannot find HACK software', async () => {
        const loadout = {
            ensure: vi.fn(async () => err({ code: 'NO_PLAN', message: 'NO_SOFTWARE' })),
        };
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') return ok({ activeAccesses: [] });
                if (type === 'V2_HACK_START') return err({ code: 'sai-no-hack-software', message: 'no hack software' });
                return ok(undefined);
            },
        }, async () => undefined, loadout);

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(result).toEqual({ ok: false, error: { code: 'LOADOUT_NO_PLAN', message: 'NO_SOFTWARE' } });
        expect(loadout.ensure).toHaveBeenCalledTimes(1);
    });

    it('gives ICE Wall two minutes and stops if the room stays open', async () => {
        const solve = vi.fn(async () => ok({ kind: 'ice-wall', solved: false, message: 'ICE Wall incomplete (1/3 rounds)' }));
        const waitForClose = vi.fn(async () => ok(false));
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') return ok({ activeAccesses: [] });
                if (type === 'V2_HACK_START') return ok({ autoHacked: false });
                return ok(undefined);
            },
        }, async () => undefined, undefined, {
            solve,
            state: async () => ok({ kind: 'ice-wall', open: true }),
            waitForClose,
        });

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(solve).toHaveBeenCalledWith(120_000);
        expect(waitForClose).toHaveBeenCalledTimes(1);
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.code).toBe('MINIGAME_LOCKED');
            expect(result.error.stage).toBe('minigame');
            expect(result.error.lockExpiresAt).toBeGreaterThan(Date.now());
        }
    });

    it('uses the shorter budget for a non-ICE minigame and continues after it closes', async () => {
        const solve = vi.fn(async () => ok({ kind: 'config-hack', solved: true }));
        let hacked = false;
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') return hacked ? accessResponse() : ok({ activeAccesses: [] });
                if (type === 'V2_HACK_START') {
                    hacked = true;
                    return ok({ autoHacked: false });
                }
                return ok(undefined);
            },
        }, async () => undefined, undefined, {
            solve,
            state: async () => ok({ kind: 'config-hack', open: true }),
            waitForClose: async () => ok(true),
        });

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(solve).toHaveBeenCalledWith(60_000);
        expect(result.ok).toBe(true);
    });

    it('inspects access and defence rate without hacking', async () => {
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') return ok({ activeAccesses: [], serverDefenceRate: 25 });
                return ok(undefined);
            },
        });

        const result = await adapter.inspect('server-1');

        expect(result).toEqual({ ok: true, value: { hasAccess: false, defenceRate: 25 } });
    });

    it('retries the hack loadout for sai-hack-not-available', async () => {
        let hacked = false;
        let hackCalls = 0;
        const loadout = { ensure: vi.fn(async () => ok({})) };
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') return hacked ? accessResponse() : ok({ activeAccesses: [] });
                if (type === 'V2_HACK_START') {
                    hackCalls += 1;
                    if (hackCalls === 1) return err({ code: 'GAME_HACK_FAILED', message: 'sai-hack-not-available' });
                    hacked = true;
                    return ok({ autoHacked: true });
                }
                return ok(undefined);
            },
        }, async () => undefined, loadout);

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(result.ok).toBe(true);
        expect(loadout.ensure).toHaveBeenCalledTimes(1);
        expect(hackCalls).toBe(2);
    });

    it('plans with an unknown requirement when the defence rate is missing', async () => {
        let hacked = false;
        let hackCalls = 0;
        const loadout = { ensure: vi.fn(async () => ok({})) };
        const adapter = new ChromeTabServerAccessAdapter({
            findCor3Tab: async () => 1,
            send: async (_tab, message) => {
                const type = (message as { type: string }).type;
                if (type === 'V2_LOGIN_STATUS') return hacked ? accessResponse() : ok({ activeAccesses: [], serverDefenceRate: 0 });
                if (type === 'V2_HACK_START') {
                    hackCalls += 1;
                    if (hackCalls === 1) return err({ code: 'sai-hack-impossible', message: 'not enough power' });
                    hacked = true;
                    return ok({ autoHacked: true });
                }
                return ok(undefined);
            },
        }, async () => undefined, loadout);

        const result = await adapter.ensureAccess(serverId, { serverTypeName: 'URM7-M' });

        expect(result.ok).toBe(true);
        expect(loadout.ensure).toHaveBeenCalledWith(expect.objectContaining({
            ability: 'HACK',
            target: 'URM7-M',
            requiredPower: 0,
            requirement: 'unknown',
        }));
    });
});

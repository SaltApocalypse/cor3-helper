import { describe, expect, it, vi } from 'vitest';
import { registerLoadoutHandlers } from './loadout.js';

function setup() {
    const handlers = new Map<string, (payload: unknown) => Promise<unknown>>();
    const server = {
        register: (type: string, _schema: unknown, handler: (payload: unknown) => Promise<unknown>) => handlers.set(type, handler),
    };
    const ensure = vi.fn(async (request: { requiredPower: number }) => ({
        ok: true as const,
        value: {
            ability: 'HACK' as const,
            target: 'D4RK T4',
            power: request.requiredPower === 0 ? 20 : 14,
            requiredPower: request.requiredPower,
            feasible: request.requiredPower === 0 || request.requiredPower <= 20,
            software: { name: 'Porter-triX lr8' },
            hardware: {
                cpu: { name: 'UNO 6.651' },
                gpu: { name: 'Force Industry 22C' },
                ram: { name: 'X-Vault 6-54 Spec' },
                psu: { name: 'IP-Feichang K3S6' },
            },
            policyId: 'max-psu-power',
            policyVersion: 3,
        },
    }));
    const core = {
        server,
        logger: { info: vi.fn(), warn: vi.fn() },
        appVersion: () => 'test',
    };
    const game = { loadout: { ensure }, loadoutAdapter: {} };
    registerLoadoutHandlers(server as never, { core, game } as never);
    return { handler: handlers.get('loadout.apply')!, ensure };
}

describe('loadout.apply maximize semantics', () => {
    it('treats a zero requirement as max power', async () => {
        const made = setup();

        const result = await made.handler({ ability: 'HACK', target: 'D4RK T4', requiredPower: 0, strategy: 'best' });

        expect(result).toMatchObject({ ok: true });
        expect(made.ensure).toHaveBeenCalledWith(expect.objectContaining({ requiredPower: 0, maximize: true }));
    });

    it('keeps the requirement mode when a positive power is given', async () => {
        const made = setup();

        await made.handler({ ability: 'HACK', target: 'D4RK T4', requiredPower: 15, strategy: 'best' });

        expect(made.ensure).toHaveBeenCalledWith(expect.objectContaining({ requiredPower: 15, maximize: false }));
    });

    it('does not maximize the weakest strategy', async () => {
        const made = setup();

        await made.handler({ ability: 'HACK', target: 'D4RK T4', requiredPower: 0, strategy: 'weakest' });

        expect(made.ensure).toHaveBeenCalledWith(expect.objectContaining({ requiredPower: 0, maximize: false }));
    });

    it('honors an explicit maximize flag over the zero default', async () => {
        const made = setup();

        await made.handler({ ability: 'HACK', target: 'D4RK T4', requiredPower: 15, strategy: 'best', maximize: true });

        expect(made.ensure).toHaveBeenCalledWith(expect.objectContaining({ requiredPower: 15, maximize: true }));
    });
});

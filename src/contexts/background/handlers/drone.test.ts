import { describe, expect, it, vi } from 'vitest';
import { registerDroneHandlers } from './drone.js';
import type { DroneMissionEvent, DroneState } from '../../../domains/drone/model.js';

/**
 * The pending decision is push-only on current game builds: `get.options` never
 * carries it. `drone.view` must merge the pushed event into the view, otherwise
 * the panel reports "no event" while the background sees one.
 */

function droneState(overrides: Partial<DroneState> = {}): DroneState {
    return {
        drone: {
            id: 'drone-1',
            name: 'Drone',
            durability: 100,
            maxDurability: 100,
            battery: 80,
            maxBattery: 100,
            repairing: false,
            destroyed: false,
            repairSecondsRemaining: null,
        },
        battery: 80,
        maxBattery: 100,
        activeMissionId: 'mission-1',
        missions: [],
        archived: [],
        event: null,
        ...overrides,
    };
}

function decision(overrides: Partial<DroneMissionEvent> = {}): DroneMissionEvent {
    return {
        missionId: '',
        eventId: 'event-1',
        type: 'DECISION',
        riskScore: null,
        options: [{ id: 'option-1', label: 'Go', lootDelta: 1, riskDelta: 0, risk: null, requiredModuleId: null }],
        ...overrides,
    };
}

function setup(options: {
    readonly state?: DroneState;
    readonly pushed?: DroneMissionEvent | null;
    readonly pushedError?: { readonly code: string; readonly message: string };
    readonly fromCache?: boolean;
} = {}) {
    const handlers = new Map<string, (payload: unknown) => Promise<unknown>>();
    const server = {
        register: (type: string, _schema: unknown, handler: (payload: unknown) => Promise<unknown>) => handlers.set(type, handler),
    };
    const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const viewDetailed = vi.fn(async () => ({
        ok: true as const,
        value: { state: options.state ?? droneState(), fromCache: options.fromCache === true },
    }));
    const pushedEvent = vi.fn(async () => options.pushedError
        ? { ok: false as const, error: options.pushedError }
        : { ok: true as const, value: options.pushed ?? null });
    const core = {
        server,
        logger,
        helperModeEnabled: async () => false,
        helperModeError: { code: 'HELPER_MODE' as const, message: 'Helper Mode' },
        settings: { get: async () => ({}) },
        stores: { featureAvailability: { set: vi.fn(async () => undefined) } },
    };
    const game = {
        droneService: { viewDetailed, pushedEvent, launch: vi.fn(), repair: vi.fn(), resolve: vi.fn() },
        droneAuto: { runOnce: vi.fn() },
    };
    const automation = {
        drone: { markViewSeen: vi.fn(), status: vi.fn(), enable: vi.fn(), disable: vi.fn() },
    };
    registerDroneHandlers(server as never, { core, game, automation } as never);
    return {
        view: handlers.get('drone.view')!,
        viewDetailed,
        pushedEvent,
        logger,
        featureAvailability: core.stores.featureAvailability,
    };
}

describe('drone.view merges the pushed decision', () => {
    it('adds the pushed event when the options payload has none', async () => {
        const made = setup({ pushed: decision({ eventId: 'pushed-1' }) });

        const result = await made.view({}) as { ok: true; value: DroneState };

        expect(result.ok).toBe(true);
        expect(result.value.event?.eventId).toBe('pushed-1');
        expect(made.logger.info).toHaveBeenCalledWith(
            'drone',
            'Drone view loaded',
            expect.objectContaining({ hasEvent: true, fromCache: false }),
        );
    });

    it('keeps the decision carried by the options payload', async () => {
        const made = setup({
            state: droneState({ event: decision({ eventId: 'from-options' }) }),
            pushed: decision({ eventId: 'pushed-1' }),
        });

        const result = await made.view({}) as { ok: true; value: DroneState };

        expect(result.value.event?.eventId).toBe('from-options');
    });

    it('backfills the mission id from the active mission', async () => {
        const made = setup({
            state: droneState({ activeMissionId: 'mission-42' }),
            pushed: decision({ missionId: '' }),
        });

        const result = await made.view({}) as { ok: true; value: DroneState };

        expect(result.value.event?.missionId).toBe('mission-42');
    });

    it('still returns the view when the pushed event cannot be read', async () => {
        const made = setup({ pushedError: { code: 'NO_COR3_TAB', message: 'No cor3.gg tab found' } });

        const result = await made.view({}) as { ok: true; value: DroneState };

        expect(result.ok).toBe(true);
        expect(result.value.event).toBeNull();
        expect(made.logger.info).toHaveBeenCalledWith(
            'drone',
            'Drone view loaded',
            expect.objectContaining({ hasEvent: false }),
        );
    });

    it('flags a cached view instead of reporting a fresh read', async () => {
        const made = setup({ fromCache: true });

        await made.view({});

        expect(made.logger.warn).toHaveBeenCalledWith(
            'drone',
            'Drone view served from cache after a failed read',
            expect.objectContaining({ hasDrone: true }),
        );
        expect(made.logger.info).toHaveBeenCalledWith(
            'drone',
            'Drone view loaded',
            expect.objectContaining({ fromCache: true }),
        );
    });

    it('marks the feature unavailable only when the read fails', async () => {
        const made = setup({ pushed: decision() });

        await made.view({});

        expect(made.featureAvailability.set).toHaveBeenCalledWith({ droneExpedition: true });
    });
});

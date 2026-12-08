import { describe, expect, it, vi } from 'vitest';
import { registerDroneHandlers } from './background/handlers/drone.js';
import { DroneService, type DronePort } from '../application/drone/service.js';
import { DroneAutoService } from '../application/drone/auto.js';
import type { DroneMissionEvent, DroneState } from '../domains/drone/model.js';

/**
 * Contract test: the drone panel and Auto Drone must agree on what is pending.
 *
 * They read the same game state through two different paths — the panel through
 * `drone.view` (`get.options`), the background through `latestEvent` (the
 * `drone-missions/event` push). When those paths diverge, the panel shows "no
 * event" while the background sees one, and the user cannot act on a decision
 * the automation refuses to answer. This test pins the parity.
 */

function optionsPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        drone: {
            id: 'drone-1',
            name: 'Drone',
            durability: 100,
            maxDurability: 100,
            isRepairing: false,
            isDestroyed: false,
            battery: { current: 90, max: 100 },
        },
        battery: { current: 90, max: 100 },
        activeMissionId: 'mission-1',
        locations: [{
            id: 'location-1',
            name: 'Surface',
            baseRisk: 10,
            missions: [{ id: 'row-1', name: 'Survey', batteryCost: 20, missionConfigId: 'config-1', durationSeconds: 600 }],
        }],
        ...overrides,
    };
}

/** A port whose push and options payloads can be made to disagree on purpose. */
function fakePort(options: {
    readonly pushed?: unknown;
    readonly optionsPayload?: Record<string, unknown>;
}): DronePort & { readonly resolved: Array<{ eventId: string; optionId: string }> } {
    const resolved: Array<{ eventId: string; optionId: string }> = [];
    const port: DronePort = {
        getOptions: async () => ({ ok: true, value: options.optionsPayload ?? optionsPayload() }),
        getArchived: async () => ({ ok: true, value: { items: [] } }),
        getLatestEvent: async () => ({ ok: true, value: options.pushed ?? null }),
        getCompleted: async () => ({ ok: true, value: null }),
        launch: async () => ({ ok: true, value: undefined }),
        resolve: async (eventId, optionId) => {
            resolved.push({ eventId, optionId });
            return { ok: true, value: undefined };
        },
        repair: async () => ({ ok: true, value: undefined }),
    };
    return Object.assign(port, { resolved });
}

function viewHandler(service: DroneService) {
    const handlers = new Map<string, (payload: unknown) => Promise<unknown>>();
    const server = {
        register: (type: string, _schema: unknown, handler: (payload: unknown) => Promise<unknown>) => handlers.set(type, handler),
    };
    const core = {
        server,
        logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
        helperModeEnabled: async () => false,
        helperModeError: { code: 'HELPER_MODE' as const, message: 'Helper Mode' },
        settings: { get: async () => ({}) },
        stores: { featureAvailability: { set: vi.fn(async () => undefined) } },
    };
    const game = {
        droneService: service,
        droneAuto: { runOnce: vi.fn() },
    };
    const automation = { drone: { markViewSeen: vi.fn(), status: vi.fn(), enable: vi.fn(), disable: vi.fn() } };
    registerDroneHandlers(server as never, { core, game, automation } as never);
    return handlers.get('drone.view')!;
}

async function pageAndBackground(options: {
    readonly pushed?: unknown;
    readonly optionsPayload?: Record<string, unknown>;
}): Promise<{ page: DroneState; background: DroneMissionEvent | null }> {
    const port = fakePort(options);
    const service = new DroneService(port);
    const view = await viewHandler(service)({}) as { ok: true; value: DroneState };
    const latest = await service.latestEvent();
    expect(view.ok).toBe(true);
    expect(latest.ok).toBe(true);
    return { page: view.value, background: latest.ok ? latest.value : null };
}

describe('drone page/background event parity', () => {
    it('agrees when only the push carries the decision', async () => {
        const { page, background } = await pageAndBackground({ pushed: { missionId: 'mission-1', event: {
            eventId: 'event-1',
            type: 'DECISION',
            options: [{ id: 'option-1', label: 'Inspect', lootDelta: 10, riskDelta: 0 }],
        } } });

        expect(page.event?.eventId).toBe('event-1');
        expect(background?.eventId).toBe(page.event?.eventId);
        expect(background?.options.length).toBe(page.event?.options.length);
    });

    it('agrees when only the options payload carries the decision', async () => {
        const { page, background } = await pageAndBackground({
            optionsPayload: optionsPayload({
                event: { eventId: 'event-2', type: 'HAZARD', options: [{ id: 'option-9', label: 'Retreat', lootDelta: -1, riskDelta: -3 }] },
            }),
        });

        expect(page.event?.eventId).toBe('event-2');
        expect(background?.eventId).toBe(page.event?.eventId);
    });

    it('agrees that nothing is pending when neither source has an event', async () => {
        const { page, background } = await pageAndBackground({});

        expect(page.event).toBeNull();
        expect(background).toBeNull();
    });

    it('resolves the same event the panel displays', async () => {
        const port = fakePort({ pushed: { missionId: 'mission-1', event: {
            eventId: 'event-1',
            type: 'DECISION',
            options: [{ id: 'option-1', label: 'Inspect', lootDelta: 10, riskDelta: 0 }],
        } } });
        const service = new DroneService(port);
        const view = await viewHandler(service)({}) as { ok: true; value: DroneState };
        const event = view.value.event;
        expect(event).not.toBeNull();

        const auto = new DroneAutoService(service);
        const result = await auto.runOnce({ decisionPolicy: 'loot' } as never, { decisionsOnly: true });

        expect(result.ok && result.value.status).toBe('launched');
        expect(port.resolved).toEqual([{ eventId: event!.eventId, optionId: 'option-1' }]);
    });
});

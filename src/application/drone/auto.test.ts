import { describe, expect, it } from 'vitest';
import type { DroneMission } from '../../domains/drone/model.js';
import { DroneAutoService, type DroneAutomationSettings } from './auto.js';
import { DroneService, type DronePort } from './service.js';

function mission(overrides: Partial<DroneMission> = {}): DroneMission {
    return {
        id: 'mission-row-id',
        name: 'Surface Exploration',
        batteryCost: 30,
        locationConfigId: 'location-id',
        locationName: 'The Surface of Mars',
        missionConfigId: 'mission-config-id',
        risk: 25,
        durationSeconds: 1200,
        ...overrides,
    };
}

function fakePort(options: {
    readonly missions?: readonly DroneMission[];
    readonly durability?: number;
    readonly maxDurability?: number;
    readonly battery?: number;
} = {}): DronePort & { readonly launches: string[]; readonly repairs: number[] } {
    const launches: string[] = [];
    const repairs: number[] = [];
    const durability = options.durability ?? 100;
    const maxDurability = options.maxDurability ?? 100;
    const battery = options.battery ?? 100;
    return {
        launches,
        repairs,
        getOptions: async () => ({
            ok: true,
            value: {
                drone: {
                    id: 'drone', name: 'Drone', durability, maxDurability,
                    isRepairing: false, isDestroyed: false, repairSecondsRemaining: null,
                    battery: { current: battery, max: 100 },
                },
                battery: { current: battery, max: 100 },
                activeMissionId: null,
                locations: [{
                    id: 'location-id',
                    name: 'The Surface of Mars',
                    baseRisk: 25,
                    missions: options.missions ?? [mission()],
                }],
            },
        }),
        getArchived: async () => ({ ok: true, value: { items: [] } }),
        getLatestEvent: async () => ({ ok: true, value: null }),
        getCompleted: async () => ({ ok: true, value: null }),
        launch: async (locationConfigId, missionConfigId) => {
            launches.push(`${locationConfigId}:${missionConfigId}`);
            return { ok: true, value: undefined };
        },
        resolve: async () => ({ ok: true, value: undefined }),
        repair: async (targetDurability) => {
            repairs.push(targetDurability);
            return { ok: true, value: undefined };
        },
    };
}

const settings: DroneAutomationSettings = {
    repairEnabled: false,
    repairThreshold: 60,
    repairTarget: 100,
    repairOnCharge: false,
    decisionPolicy: 'off',
    locationId: null,
    goalId: null,
    targetLocationConfigId: 'location-id',
    targetMissionConfigId: 'mission-config-id',
};

describe('DroneAutoService events', () => {
    it('passes the event mission id when resolving a decision', async () => {
        const port = fakePort();
        let resolved: { eventId: string; optionId: string; missionId?: string } | null = null;
        port.getLatestEvent = async () => ({
            ok: true,
            value: {
                missionId: '019f36e2-c220-7a04-9a73-a71e708ff23f',
                event: {
                    eventId: '019f36e9-f0dd-7c3e-8ab8-9b0c6aa9c151',
                    type: 'DECISION',
                    isResolvable: true,
                    options: [{ id: 'option-1', label: 'Inspect', lootDelta: 10, riskDelta: 0 }],
                },
            },
        });
        port.resolve = async (eventId, optionId, missionId) => {
            resolved = { eventId, optionId, ...(missionId ? { missionId } : {}) };
            return { ok: true, value: undefined };
        };
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({ ...settings, decisionPolicy: 'loot' });
        expect(result.ok && result.value.status).toBe('launched');
        expect(resolved).toEqual({
            eventId: '019f36e9-f0dd-7c3e-8ab8-9b0c6aa9c151',
            optionId: 'option-1',
            missionId: '019f36e2-c220-7a04-9a73-a71e708ff23f',
        });
    });
});

describe('DroneAutoService decision dedupe', () => {
    function eventPort(missionId: string): DronePort & { readonly resolves: string[] } {
        const resolves: string[] = [];
        const port = fakePort();
        port.getLatestEvent = async () => ({
            ok: true,
            value: {
                missionId,
                event: {
                    eventId: 'event-1',
                    type: 'DECISION',
                    isResolvable: true,
                    options: [{ id: 'option-1', label: 'Inspect', lootDelta: 10, riskDelta: 0 }],
                },
            },
        });
        port.resolve = async (eventId) => {
            resolves.push(eventId);
            return { ok: true, value: undefined };
        };
        return Object.assign(port, { resolves });
    }

    it('skips an event key that was already resolved for the same mission', async () => {
        const port = eventPort('mission-1');
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({
            ...settings,
            decisionPolicy: 'loot',
            resolvedEventKeys: new Set(['mission-1:event-1']),
        }, { decisionsOnly: true });
        expect(result.ok && result.value.status).toBe('idle');
        expect(port.resolves).toEqual([]);
    });

    it('resolves the same event id again in a different mission', async () => {
        const port = eventPort('mission-2');
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({
            ...settings,
            decisionPolicy: 'loot',
            resolvedEventKeys: new Set(['mission-1:event-1']),
        }, { decisionsOnly: true });
        expect(result.ok && result.value.status).toBe('launched');
        expect(port.resolves).toEqual(['event-1']);
        expect(result.ok && result.value.eventKey).toBe('mission-2:event-1');
    });
});

describe('DroneAutoService fixed target', () => {
    it('launches the configured location and mission config IDs', async () => {
        const port = fakePort();
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce(settings);
        expect(result.ok && result.value.status).toBe('launched');
        expect(port.launches).toEqual(['location-id:mission-config-id']);
    });

    it('does not launch a different mission when the configured target is missing', async () => {
        const port = fakePort({ missions: [mission({ id: 'other-row', missionConfigId: 'other-config' })] });
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce(settings);
        expect(result.ok && result.value.status).toBe('blocked');
        expect(port.launches).toEqual([]);
    });
});

describe('DroneAutoService repair target', () => {
    it('repairs when durability equals the threshold and uses the configured target', async () => {
        const port = fakePort({ durability: 60 });
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({ ...settings, repairEnabled: true, repairThreshold: 60, repairTarget: 80 });
        expect(result.ok && result.value.status).toBe('repaired');
        expect(port.repairs).toEqual([80]);
        expect(result.ok && result.value.message).toBe('Repairing to 80');
        expect(port.launches).toEqual([]);
    });

    it('defaults to full durability when no target is configured', async () => {
        const port = fakePort({ durability: 40 });
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({
            repairEnabled: true,
            repairThreshold: 60,
            repairOnCharge: false,
            decisionPolicy: 'off',
            locationId: null,
            goalId: null,
            targetLocationConfigId: 'location-id',
            targetMissionConfigId: 'mission-config-id',
        });
        expect(port.repairs).toEqual([100]);
        expect(result.ok && result.value.status).toBe('repaired');
    });

    it('does not repair when durability is already at or above the target', async () => {
        const port = fakePort({ durability: 70 });
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({ ...settings, repairEnabled: true, repairThreshold: 60, repairTarget: 70 });
        expect(port.repairs).toEqual([]);
        expect(result.ok && result.value.status).toBe('launched');
    });

    it('clamps the target to the drone max durability', async () => {
        const port = fakePort({ durability: 40, maxDurability: 80 });
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({ ...settings, repairEnabled: true, repairThreshold: 60, repairTarget: 100 });
        expect(port.repairs).toEqual([80]);
        expect(result.ok && result.value.message).toBe('Repairing to 80');
    });

    it('uses the configured target for the charging repair path', async () => {
        const port = fakePort({ durability: 90, battery: 10 });
        const service = new DroneAutoService(new DroneService(port));
        const result = await service.runOnce({ ...settings, repairEnabled: true, repairThreshold: 60, repairTarget: 95, repairOnCharge: true });
        expect(port.repairs).toEqual([95]);
        expect(result.ok && result.value.status).toBe('repaired');
    });
});

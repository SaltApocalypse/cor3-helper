import { z } from 'zod';

export const rawDroneBatterySchema = z.object({
    current: z.number().nullable().optional(),
    max: z.number().nullable().optional(),
    restoreSeconds: z.number().nullable().optional(),
}).passthrough();

export const rawDroneSchema = z.object({
    id: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    durability: z.number().nullable().optional(),
    maxDurability: z.number().nullable().optional(),
    isRepairing: z.boolean().nullable().optional(),
    isDestroyed: z.boolean().nullable().optional(),
    repairSecondsRemaining: z.number().nullable().optional(),
    battery: rawDroneBatterySchema.nullable().optional(),
}).passthrough();

export const rawDroneMissionSchema = z.object({
    id: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    batteryCost: z.number().nullable().optional(),
    locationConfigId: z.string().nullable().optional(),
    missionConfigId: z.string().nullable().optional(),
    durationSeconds: z.number().nullable().optional(),
}).passthrough();
export const rawDroneLocationSchema = z.object({
    id: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    baseRisk: z.number().nullable().optional(),
    missions: z.array(rawDroneMissionSchema).nullable().optional(),
}).passthrough();

export const rawDroneOptionsSchema = z.object({
    drone: rawDroneSchema.nullable().optional(),
    missions: z.array(rawDroneMissionSchema).nullable().optional(),
    availableMissions: z.array(rawDroneMissionSchema).nullable().optional(),
    locations: z.array(rawDroneLocationSchema).nullable().optional(),
    battery: rawDroneBatterySchema.nullable().optional(),
    activeMissionId: z.string().nullable().optional(),
    /** Some builds attach the pending decision to the options payload. */
    event: z.unknown().optional(),
    events: z.array(z.unknown()).optional(),
    decision: z.unknown().optional(),
    activeMission: z.object({
        id: z.string().nullable().optional(),
        name: z.string().nullable().optional(),
        status: z.string().nullable().optional(),
        drone: rawDroneSchema.nullable().optional(),
        event: z.unknown().optional(),
        events: z.array(z.unknown()).optional(),
        decision: z.unknown().optional(),
    }).passthrough().nullable().optional(),
}).passthrough();

const rawDroneArchivedLootSchema = z.object({
    name: z.string().optional(),
    itemName: z.string().optional(),
    quantity: z.number().optional(),
    tier: z.string().optional(),
    rarity: z.string().optional(),
    tierName: z.string().optional(),
    tierId: z.string().optional(),
    imageUrl: z.string().optional(),
    image: z.string().optional(),
    isCollected: z.boolean().optional(),
    isDeleted: z.boolean().optional(),
    item: z.record(z.string(), z.unknown()).nullable().optional(),
}).passthrough();

export const rawDroneArchivedSchema = z.object({
    items: z.array(z.object({
        id: z.string().optional(),
        name: z.string().optional(),
        outcome: z.string().optional(),
        status: z.string().optional(),
        location: z.object({ name: z.string().optional() }).passthrough().nullable().optional(),
        locationName: z.string().optional(),
        mission: z.object({ name: z.string().optional() }).passthrough().nullable().optional(),
        missionName: z.string().optional(),
        finalRisk: z.number().optional(),
        damageDealt: z.number().optional(),
        completedAt: z.string().optional(),
        endTime: z.string().optional(),
        startTime: z.string().optional(),
        loot: z.array(rawDroneArchivedLootSchema).nullable().optional(),
    }).passthrough()).optional(),
}).passthrough();

export const rawDroneEventOptionSchema = z.object({
    id: z.string().optional(),
    label: z.string().optional(),
    lootDelta: z.number().optional(),
    riskDelta: z.number().optional(),
    /** Absolute risk displayed by some game builds. */
    risk: z.number().optional(),
    effect: z.object({ lootDelta: z.number().optional(), riskDelta: z.number().optional() }).passthrough().optional(),
    requiredModuleId: z.string().optional(),
}).passthrough();

export const rawDroneEventSchema = z.object({
    missionId: z.string().optional(),
    eventId: z.string().optional(),
    type: z.string().optional(),
    riskScore: z.number().optional(),
    risk: z.number().optional(),
    event: z.object({
        eventId: z.string().optional(),
        missionId: z.string().optional(),
        type: z.string().optional(),
        isResolvable: z.boolean().optional(),
        isResolved: z.boolean().optional(),
        riskScore: z.number().optional(),
        risk: z.number().optional(),
        options: z.array(rawDroneEventOptionSchema).optional(),
    }).passthrough().optional(),
    options: z.array(rawDroneEventOptionSchema).optional(),
    mission: z.object({ id: z.string().optional(), missionId: z.string().optional() }).passthrough().optional(),
}).passthrough();

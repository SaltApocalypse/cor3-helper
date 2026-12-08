import { z } from 'zod';

/**
 * Schemas for the per-coordinator `payload` of `AutomationStateStore`.
 *
 * The store keeps `payload` as an untyped record, so every consumer used to
 * re-parse it with hand-written `typeof` guards. Declaring the shape here keeps
 * the writer and the readers in sync and makes a stale payload fail loudly
 * instead of silently disabling a feature.
 */

/** Last-run summary shared by the background coordinators. */
export const automationLastSchema = z.object({
    at: z.number(),
    status: z.string(),
    message: z.string(),
}).passthrough();

/**
 * A drone decision that was resolved recently.
 *
 * `key` is `missionId:eventId`, never `eventId` alone: the game reuses the same
 * event id for every occurrence of an event definition.
 */
export const droneResolvedEventSchema = z.object({
    key: z.string().min(1),
    at: z.number(),
}).strict();

export const autoDronePayloadSchema = z.object({
    resolvedEvents: z.array(droneResolvedEventSchema).default([]),
    last: automationLastSchema.nullable().default(null),
    activeMissionId: z.string().nullable().default(null),
}).passthrough();

export type AutoDronePayload = z.infer<typeof autoDronePayloadSchema>;

export const autoExpeditionPayloadSchema = z.object({
    /** Expedition ids whose container was opened recently, with the timestamp. */
    opened: z.record(z.string(), z.number()).default({}),
    activeIds: z.array(z.string()).default([]),
}).passthrough();

export type AutoExpeditionPayload = z.infer<typeof autoExpeditionPayloadSchema>;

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

/** Auto Daily's last-run summary. */
export const autoDailyLastSchema = z.object({
    at: z.number(),
    solved: z.boolean(),
    puzzle: z.string(),
    message: z.string(),
}).passthrough();

export const autoDailyPayloadSchema = z.object({
    last: autoDailyLastSchema.nullable().default(null),
}).passthrough();

/** Auto Mail's last-run summary. */
export const autoMailLastSchema = z.object({
    at: z.number(),
    claimed: z.number(),
    failed: z.number(),
    stashFull: z.boolean(),
    error: z.string().nullable().default(null),
}).passthrough();

export const autoMailPayloadSchema = z.object({
    last: autoMailLastSchema.nullable().default(null),
}).passthrough();

/** Stash renewal (warehouse expansion) state. */
export const stashRenewNoticeSchema = z.object({
    at: z.number(),
    reason: z.string(),
    kind: z.enum(['failure', 'grace-ended']),
}).passthrough();

export const stashRenewLastSchema = z.object({
    at: z.number(),
    status: z.enum(['scheduled', 'renewed', 'failed', 'waiting', 'expired']),
    message: z.string(),
}).passthrough();

export const stashRenewPayloadSchema = z.object({
    notice: stashRenewNoticeSchema.nullable().default(null),
    last: stashRenewLastSchema.nullable().default(null),
    failureAttempt: z.number().default(0),
    graceNoticeSent: z.boolean().default(false),
}).passthrough();

/** Valuable seller cumulative statistics. */
export const valuableStatsSchema = z.object({
    downloadedFiles: z.number().default(0),
    downloadedLogs: z.number().default(0),
    soldItems: z.number().default(0),
    credits: z.number().default(0),
    reputation: z.number().default(0),
    forcedServers: z.number().default(0),
    lastSearchAt: z.number().nullable().default(null),
    lastSellAt: z.number().nullable().default(null),
    lastForceAt: z.number().nullable().default(null),
}).passthrough();

export type ValuableStatsPayload = z.infer<typeof valuableStatsSchema>;

/** Auto Expedition's last-run summary. */
export const expeditionLastSchema = z.object({
    at: z.number(),
    decisions: z.number(),
    launched: z.boolean(),
    error: z.string().nullable().default(null),
    message: z.string().optional(),
    paid: z.number().optional(),
    selectedMerc: z.string().nullable().optional(),
    marketKey: z.string().nullable().optional(),
}).passthrough();

export const expeditionDecisionOptionSchema = z.object({
    id: z.string(),
    label: z.string(),
    successChance: z.number().nullable().default(null),
    risk: z.number().nullable().default(null),
    loot: z.number().nullable().default(null),
    lootModifier: z.number().default(0),
    riskModifier: z.number().default(0),
    requiredModuleId: z.string().nullable().default(null),
}).passthrough();

export const expeditionDecisionStateSchema = z.object({
    id: z.string(),
    expeditionId: z.string(),
    message: z.string().default(''),
    riskScore: z.number().nullable().default(null),
    lootScore: z.number().nullable().default(null),
    deadline: z.string().nullable().default(null),
    firstSeenAt: z.number(),
    autoRespondAt: z.number().nullable().default(null),
    options: z.array(expeditionDecisionOptionSchema).default([]),
    mode: z.enum(['simple', 'score']).default('simple'),
    policy: z.string().default('off'),
    lootWeight: z.number().default(0),
    riskWeight: z.number().default(0),
    chosenOptionId: z.string().nullable().default(null),
    resolvedAt: z.number().nullable().default(null),
    resolvedBy: z.enum(['manual', 'auto']).nullable().default(null),
}).passthrough();

export const expeditionNoticeSchema = z.object({
    at: z.number(),
    reason: z.string(),
}).passthrough();

export const expeditionPauseNoticeSchema = expeditionNoticeSchema.extend({
    nextAt: z.number(),
    attempt: z.number(),
}).passthrough();

/** Payload written while an expedition launch is being prepared. */
export const expeditionPreparationSchema = z.object({
    mercenaryName: z.string().default('Mercenary'),
    marketKey: z.string().default('core'),
    marketLabel: z.string().default('CORE'),
    totalCost: z.number().default(0),
    riskScore: z.number().default(0),
    insurance: z.boolean().default(false),
    insuranceCost: z.number().nullable().default(null),
    locationName: z.string().default('Unknown location'),
}).passthrough();

/**
 * The whole `auto-expedition` payload: the last run, the decision being tracked
 * and the pause notice share one state entry.
 */
export const autoExpeditionPayloadSchema = z.object({
    /** Expedition ids whose container was opened recently, with the timestamp. */
    opened: z.record(z.string(), z.number()).default({}),
    activeIds: z.array(z.string()).default([]),
    last: expeditionLastSchema.nullable().default(null),
    decision: expeditionDecisionStateSchema.nullable().default(null),
    pause: expeditionPauseNoticeSchema.nullable().default(null),
}).passthrough();

export type AutoExpeditionPayload = z.infer<typeof autoExpeditionPayloadSchema>;

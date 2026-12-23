import { z } from 'zod';
import { JOB_TYPES } from '../kernel/job-types.js';

export const DECISION_POLICIES = ['off', 'veterans', 'loot', 'risk'] as const;
export const MERC_DECISION_MODES = ['simple', 'score'] as const;
export const MERC_SELECTION_MODES = ['market', 'market-highest', 'global'] as const;
export const MERC_MARKET_KEYS = ['core', 'usol', 'usol-elite'] as const;

/**
 * All persisted 2.0 values are wrapped so migrations can identify their shape.
 * Version numbers are monotonic and handled by a repository migration.
 */
export const storageEnvelopeSchema = <T extends z.ZodTypeAny>(data: T) =>
    z.object({
        schemaVersion: z.number().int().positive(),
        writtenAt: z.number().int().nonnegative(),
        data,
    }).strict();

export type StorageEnvelope<T> = {
    readonly schemaVersion: number;
    readonly writtenAt: number;
    readonly data: T;
};

const helperModeAutomationSchema = z.object({
    autoJobsEnabled: z.boolean(),
    autoFinishEnabled: z.boolean(),
    autoDismissFailedJobsEnabled: z.boolean(),
    autoJobServerRecoveryEnabled: z.boolean().default(false),
    autoDecryptEnabled: z.boolean(),
    autoIceWallEnabled: z.boolean(),
    autoSimpleDecryptEnabled: z.boolean(),
    autoDroneEnabled: z.boolean(),
    autoExpeditionEnabled: z.boolean(),
    /** Older Helper Mode snapshots predate the independent decision switch. */
    mercDecisionAutoEnabled: z.boolean().default(false),
    autoStashRenewEnabled: z.boolean(),
    mailAutoClaimEnabled: z.boolean(),
    dailyHackEnabled: z.boolean(),
}).strict();

export type HelperModeAutomationSnapshot = z.infer<typeof helperModeAutomationSchema>;

export const settingsV1Schema = z.object({
    uiLanguage: z.enum(['en', 'zh']).default('en'),
    languageInitialized: z.boolean().default(false),
    helperMode: z.boolean().default(true),
    /**
     * Set once the user has typed the acknowledgement phrase to disable Helper
     * Mode. Afterwards the switch toggles without another confirmation.
     */
    helperModeConsent: z.boolean().default(false),
    helperModeSaved: helperModeAutomationSchema.nullable().default(null),
    developerMode: z.boolean().default(true),
    /** Enables the hidden mercenary-expedition easter egg. */
    mysteryEggEnabled: z.boolean().default(false),
    autoJobsEnabled: z.boolean().default(false),
    autoFinishEnabled: z.boolean().default(false),
    autoJobsIntervalMinutes: z.number().int().min(5).max(1440).default(60),
    autoCompleteJobTypes: z.array(z.enum(JOB_TYPES)).default([...JOB_TYPES]),
    autoDismissFailedJobsEnabled: z.boolean().default(false),
    autoJobServerRecoveryEnabled: z.boolean().default(false),
    autoDecryptEnabled: z.boolean().default(false),
    autoIceWallEnabled: z.boolean().default(false),
    autoSimpleDecryptEnabled: z.boolean().default(false),
    panelOpenState: z.record(z.string(), z.boolean()).default({}),
    /** Persisted top-level card order per page, for drag-to-reorder panels. */
    panelOrderState: z.record(z.string(), z.array(z.string().min(1).max(64)).max(64)).default({}),
    autoDroneEnabled: z.boolean().default(false),
    autoDroneIntervalMinutes: z.number().int().min(1).max(1440).default(5),
    droneRepairEnabled: z.boolean().default(false),
    droneRepairThreshold: z.number().int().min(0).max(100).default(60),
    /** Target durability for an automatic repair; must stay above the threshold. */
    droneRepairTarget: z.number().int().min(1).max(100).default(100),
    droneRepairOnCharge: z.boolean().default(false),
    droneDecisionPolicy: z.enum(DECISION_POLICIES).default('off'),
    droneDecisionMode: z.enum(MERC_DECISION_MODES).default('simple'),
    /** Independent master switch for auto-responding to drone mission events. */
    droneDecisionAutoEnabled: z.boolean().default(false),
    /** v1 drone auto-decide defaults: loot 3, risk -2. */
    droneDecisionScoreLoot: z.number().int().min(-100).max(100).default(3),
    droneDecisionScoreRisk: z.number().int().min(-100).max(100).default(-2),
    droneLocationId: z.string().nullable().default(null),
    droneGoalId: z.string().nullable().default(null),
    droneAutoSendEnabled: z.boolean().default(true),
    autoExpeditionEnabled: z.boolean().default(false),
    /** Automatically renew the current warehouse expansion during its grace period. */
    autoStashRenewEnabled: z.boolean().default(false),
    autoExpeditionIntervalMinutes: z.number().int().min(5).max(1440).default(30),
    mercAutoSelectEnabled: z.boolean().default(false),
    mercSelectionMode: z.enum(MERC_SELECTION_MODES).default('market'),
    mercMaxPriceEnabled: z.boolean().default(false),
    mercMaxPrice: z.number().int().nonnegative().nullable().default(15000),
    mercMinCreditsEnabled: z.boolean().default(false),
    mercMinCredits: z.number().int().min(0).max(350000).default(50000),
    mercMarketOrder: z.array(z.enum(MERC_MARKET_KEYS)).default(['core', 'usol', 'usol-elite']),
    mercInsuranceEnabled: z.boolean().default(false),
    mercDecisionPolicy: z.enum(DECISION_POLICIES).default('off'),
    mercDecisionMode: z.enum(MERC_DECISION_MODES).default('simple'),
    /** Independent master switch for auto-responding to in-mission decisions. */
    mercDecisionAutoEnabled: z.boolean().default(false),
    /** v1 auto-choose defaults: loot 1, risk -5. */
    mercDecisionScoreLoot: z.number().int().min(-100).max(100).default(1),
    mercDecisionScoreRisk: z.number().int().min(-100).max(100).default(-5),
    mercAutoPayEnabled: z.boolean().default(true),
    mercLocationId: z.string().nullable().default(null),
    mercGoalId: z.string().nullable().default(null),
    mailAutoClaimEnabled: z.boolean().default(false),
    mailAutoClaimIntervalMinutes: z.number().int().min(1).max(1440).default(45),
    dailyHackEnabled: z.boolean().default(false),
    dailyHackIntervalMinutes: z.number().int().min(5).max(1440).default(240),
    disableNetworkFog: z.boolean().default(false),
    disableBackground: z.boolean().default(false),
    moveNotificationsLeft: z.boolean().default(false),
    antiAfkEnabled: z.boolean().default(false),
    saiFileHighlightEnabled: z.boolean().default(false),
    /** Enables the valuable-seller server-maintenance panel and force operation. */
    valuableForceMaintenanceEnabled: z.boolean().default(false),
}).strip();

/**
 * Patch fields must stay optional without defaults. `.partial()` keeps the
 * field defaults, which would make every patch silently reset every setting.
 */
const settingsPatchShape = Object.fromEntries(
    Object.entries(settingsV1Schema.shape).map(([key, schema]) => {
        const patchField = schema as z.ZodTypeAny & { removeDefault?: () => z.ZodTypeAny };
        return [key, (patchField.removeDefault?.() ?? patchField).optional()];
    }),
);

export const settingsPatchSchema = z.object(settingsPatchShape).strict();

export const panelLayoutChangeSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('open'), key: z.string().min(1).max(64), open: z.boolean() }).strict(),
    z.object({ kind: z.literal('order'), key: z.string().min(1).max(64), ids: z.array(z.string().min(1).max(64)).max(64) }).strict(),
    z.object({ kind: z.literal('resetOrder') }).strict(),
]);
export type PanelLayoutChange = z.infer<typeof panelLayoutChangeSchema>;

/**
 * Keeps the automatic repair target strictly above its trigger threshold.
 * Used for legacy stored settings and imports; explicit setting patches are
 * rejected instead of silently normalized.
 */
export function normalizeDroneRepairTarget(
    threshold: number,
    target: number,
): { readonly droneRepairThreshold: number; readonly droneRepairTarget: number } {
    const safeThreshold = Math.max(0, Math.min(100, Math.floor(threshold)));
    const safeTarget = Math.max(1, Math.min(100, Math.floor(target)));
    if (safeTarget > safeThreshold) {
        return { droneRepairThreshold: safeThreshold, droneRepairTarget: safeTarget };
    }
    if (safeThreshold >= 100) {
        return { droneRepairThreshold: 99, droneRepairTarget: 100 };
    }
    return { droneRepairThreshold: safeThreshold, droneRepairTarget: safeThreshold + 1 };
}

export type SettingsV1 = z.infer<typeof settingsV1Schema>;
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const authStatusSchema = z.object({
    authenticated: z.boolean(),
    source: z.enum(['content', 'none']),
    expiresAt: z.number().int().nonnegative().optional(),
}).strict();

export type AuthStatus = z.infer<typeof authStatusSchema>;

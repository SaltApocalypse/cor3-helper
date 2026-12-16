import type { Result } from '../../kernel/result.js';
import { ok } from '../../kernel/result.js';
import {
    bestDroneMission,
    canLaunch,
    chooseDroneEventOption,
    chooseScoredDroneEventOption,
    isDroneRateLimited,
    type DroneDecisionPolicy,
    type DroneDecisionWeights,
    type DroneMission,
    type DroneMissionEvent,
} from '../../domains/drone/model.js';
import type { DroneService } from './service.js';

export interface DroneAutomationSettings {
    readonly repairEnabled: boolean;
    readonly repairThreshold: number;
    /** Durability to repair to; defaults to 100 (full). */
    readonly repairTarget?: number;
    readonly repairOnCharge: boolean;
    readonly decisionPolicy: DroneDecisionPolicy;
    readonly decisionAutoEnabled?: boolean;
    readonly decisionMode?: 'simple' | 'score';
    readonly decisionWeights?: DroneDecisionWeights;
    readonly locationId: string | null;
    readonly goalId: string | null;
    readonly targetLocationConfigId?: string | null;
    readonly targetMissionConfigId?: string | null;
    /**
     * Event keys (`missionId:eventId`) already resolved inside the current
     * dedupe window. Keys are scoped by mission because the game reuses an
     * eventId for every occurrence of the same event definition.
     */
    readonly resolvedEventKeys?: ReadonlySet<string>;
}

/**
 * Dedupe key for a resolved drone decision.
 *
 * `eventId` alone is not unique: the game derives it from the event definition,
 * so the same id comes back for later missions and later occurrences. Scoping by
 * mission keeps the key stable within one mission without blocking the next one.
 */
export function droneEventKey(event: Pick<DroneMissionEvent, 'missionId' | 'eventId'>): string {
    return `${event.missionId}:${event.eventId}`;
}

export const DEFAULT_DRONE_AUTOMATION_SETTINGS: DroneAutomationSettings = {
    repairEnabled: false,
    repairThreshold: 60,
    repairTarget: 100,
    repairOnCharge: false,
    decisionPolicy: 'off',
    decisionAutoEnabled: true,
    decisionMode: 'simple',
    decisionWeights: { loot: 3, risk: -2 },
    locationId: null,
    goalId: null,
    targetLocationConfigId: null,
    targetMissionConfigId: null,
};

export type DroneBlockedReason = 'no-drone' | 'destroyed' | 'repairing' | 'active-mission' | 'no-mission';

export interface DroneAutomationResult {
    readonly status: 'launched' | 'repaired' | 'idle' | 'blocked' | 'completed' | 'rate-limited' | 'insufficient-credits';
    readonly message: string;
    readonly missionId: string | null;
    readonly retryAfterMs?: number;
    readonly blockedReason?: DroneBlockedReason;
    readonly eventId?: string;
    /** `missionId:eventId` key of the resolved decision, when one was resolved. */
    readonly eventKey?: string;
}

export class DroneAutoService {
    constructor(
        private readonly drone: DroneService,
        private readonly trace?: (message: string, data?: unknown) => void,
    ) {}

    async runOnce(
        settings: DroneAutomationSettings = DEFAULT_DRONE_AUTOMATION_SETTINGS,
        options: { readonly decisionsOnly?: boolean } = {},
    ): Promise<Result<DroneAutomationResult, { readonly code: string; readonly message: string }>> {
        if (options.decisionsOnly !== true) {
            const completed = await this.drone.completedMission();
            if (completed.ok && completed.value) {
                this.trace?.('Drone completed mission detected', { missionId: completed.value.missionId, loot: completed.value.lootCount });
                return ok({
                    status: 'completed',
                    message: `Mission ${completed.value.missionId} completed; loot is waiting in the mailbox`,
                    missionId: completed.value.missionId,
                });
            }
        }
        const event = await this.drone.latestEvent();
        this.trace?.('Drone event check', {
            hasEvent: event.ok ? event.value !== null : false,
            eventType: event.ok ? event.value?.type ?? null : null,
            eventId: event.ok ? event.value?.eventId ?? null : null,
            options: event.ok ? event.value?.options.length ?? 0 : 0,
            policy: settings.decisionPolicy,
        });
        const decisionAutoEnabled = settings.decisionAutoEnabled !== false
            && ((settings.decisionMode ?? 'simple') === 'score' || settings.decisionPolicy !== 'off');
        const eventKey = event.ok && event.value ? droneEventKey(event.value) : null;
        if (decisionAutoEnabled && event.ok && event.value && eventKey !== null && !settings.resolvedEventKeys?.has(eventKey)) {
            const option = (settings.decisionMode ?? 'simple') === 'score'
                ? chooseScoredDroneEventOption(event.value, settings.decisionWeights ?? { loot: 3, risk: -2 })
                : chooseDroneEventOption(event.value, settings.decisionPolicy);
            this.trace?.('Drone event option selected', { eventId: event.value.eventId, eventKey, option: option?.id ?? null, label: option?.label ?? null });
            if (option) {
                let missionId = event.value.missionId;
                if (!missionId) {
                    const view = await this.drone.view();
                    if (view.ok) missionId = view.value.activeMissionId ?? '';
                }
                const resolved = await this.drone.resolve(event.value.eventId, option.id, missionId || undefined);
                return resolved.ok
                    ? {
                        ok: true,
                        value: {
                            status: 'launched',
                            message: `Resolved ${event.value.type}: ${option.label}`,
                            missionId: event.value.missionId,
                            eventId: event.value.eventId,
                            eventKey,
                        },
                    }
                    : { ok: false, error: resolved.error };
            }
        }
        if (options.decisionsOnly === true) {
            return ok({ status: 'idle', message: 'No pending drone decision', missionId: null });
        }
        const view = await this.drone.view();
        if (!view.ok) return view;
        const state = view.value;
        this.trace?.('Drone state', {
            hasDrone: state.drone !== null,
            durability: state.drone?.durability ?? null,
            battery: state.battery,
            activeMissionId: state.activeMissionId,
            missions: state.missions.length,
        });
        if (!state.drone) return ok({ status: 'blocked', message: 'No drone found', missionId: null, blockedReason: 'no-drone' });
        if (state.drone.destroyed) return ok({ status: 'blocked', message: 'Drone is destroyed', missionId: null, blockedReason: 'destroyed' });
        if (state.drone.repairing) return ok({
            status: 'blocked',
            message: 'Drone is under maintenance',
            missionId: null,
            blockedReason: 'repairing',
            ...(state.drone.repairSecondsRemaining !== null ? { retryAfterMs: state.drone.repairSecondsRemaining * 1000 } : {}),
        });
        if (state.activeMissionId) return ok({ status: 'blocked', message: 'A drone mission is already active', missionId: state.activeMissionId, blockedReason: 'active-mission' });

        if (settings.repairEnabled) {
            const threshold = Math.max(0, Math.min(100, settings.repairThreshold));
            const configuredTarget = Math.max(1, Math.min(100, Math.floor(settings.repairTarget ?? 100)));
            const targetDurability = Math.min(state.drone.maxDurability, Math.max(threshold + 1, configuredTarget));
            const needsDurabilityRepair = state.drone.durability <= threshold && state.drone.durability < targetDurability;
            // The game does not expose a separate charging flag; charging and
            // idle are both non-mission states. `repairOnCharge` therefore
            // applies to any low-battery idle drone with missing durability.
            const needsLowBatteryRepair = settings.repairOnCharge
                && state.battery < 30
                && state.drone.durability < targetDurability;
            if ((needsDurabilityRepair || needsLowBatteryRepair) && state.drone.durability < targetDurability) {
                const repaired = await this.drone.repair(targetDurability);
                if (repaired.ok) {
                    return ok({ status: 'repaired', message: `Repairing to ${targetDurability}`, missionId: null });
                }
                if (/insufficient|not-enough|no-credits|credits/i.test(repaired.error.message)) {
                    return ok({ status: 'insufficient-credits', message: `Repair failed: ${repaired.error.message}`, missionId: null });
                }
                if (isDroneRateLimited(repaired.error.message)) {
                    return ok({ status: 'rate-limited', message: repaired.error.message, missionId: null, retryAfterMs: 60_000 });
                }
                return { ok: false, error: repaired.error };
            }
        }

        const targetLocation = settings.targetLocationConfigId ?? null;
        const targetMission = settings.targetMissionConfigId ?? null;
        let mission: DroneMission | null;
        if (targetLocation !== null || targetMission !== null) {
            mission = state.missions.find((entry) =>
                (targetLocation === null || entry.locationConfigId === targetLocation)
                && (targetMission === null || entry.missionConfigId === targetMission || entry.id === targetMission)) ?? null;
            if (!mission) {
                return ok({
                    status: 'blocked',
                    message: 'Configured drone mission is not available in the current game data',
                    missionId: null,
                    blockedReason: 'no-mission',
                });
            }
            if (!canLaunch(state, mission)) {
                return ok({
                    status: 'blocked',
                    message: 'Configured drone mission is not launchable (battery or drone state)',
                    missionId: mission.id,
                    blockedReason: 'no-mission',
                });
            }
        } else {
            mission = bestDroneMission(state, settings.locationId, settings.goalId);
        }
        if (!mission) return ok({ status: 'idle', message: 'No launchable mission', missionId: null, blockedReason: 'no-mission' });
        const launched = await this.drone.launch(mission.locationConfigId, mission.missionConfigId);
        if (launched.ok) return ok({ status: 'launched', message: `Launched ${mission.name}`, missionId: mission.id });
        if (isDroneRateLimited(launched.error.message)) {
            return ok({ status: 'rate-limited', message: launched.error.message, missionId: null, retryAfterMs: 60_000 });
        }
        return { ok: false, error: launched.error };
    }
}

import { DRONE_EXPEDITION_PROFILE, MERC_EXPEDITION_PROFILES, mercProfileKeyForMarket } from '../../domains/expeditions/profiles.js';
import { isExpeditionLive, isExpeditionReady, type ActiveExpedition, type ExpeditionOverview } from '../../domains/expeditions/model.js';
import { droneChargeSecondsForMission, type DroneMission, type DroneState } from '../../domains/drone/model.js';

export { DRONE_EXPEDITION_PROFILE, MERC_EXPEDITION_PROFILES, mercProfileKeyForMarket };

export interface ExpeditionPartition {
    readonly active: readonly ExpeditionOverview['active'][number][];
    /** Ready-but-unpaid expeditions shown in the active stage list. */
    readonly completed: readonly ExpeditionOverview['active'][number][];
    /** Archived expeditions, shown in the collapsible history section. */
    readonly history: readonly ExpeditionOverview['active'][number][];
}

export function partitionExpeditions(overview: ExpeditionOverview | null): ExpeditionPartition {
    const unique = (entries: readonly ExpeditionOverview['active'][number][]) =>
        [...new Map(entries.map((entry) => [entry.id, entry])).values()];
    const active = unique(overview?.active ?? []);
    const archived = unique(overview?.archived ?? []);
    const completedAt = (entry: ExpeditionOverview['active'][number]) =>
        entry.completedAt ? Date.parse(entry.completedAt) : Number.NaN;
    const completed = active.filter((entry) => isExpeditionReady(entry) && entry.containerOpenedAt === null);
    const completedIds = new Set(completed.map((entry) => entry.id));
    const live = active.filter((entry) => isExpeditionLive(entry));
    // Terminal/unknown rows can arrive in the active room on game builds that
    // keep a completed slot object around. They are history, never "Active
    // Expedition".
    const activeIds = new Set([...live.map((entry) => entry.id), ...completedIds]);
    const historyById = new Map<string, ActiveExpedition>();
    for (const entry of archived) {
        if (!activeIds.has(entry.id)) historyById.set(entry.id, entry);
    }
    for (const entry of active) {
        if (isExpeditionLive(entry) || completedIds.has(entry.id)) continue;
        historyById.set(entry.id, entry);
    }
    return {
        active: live,
        completed,
        history: [...historyById.values()].sort((left, right) => {
            const leftAt = completedAt(left);
            const rightAt = completedAt(right);
            return (Number.isFinite(rightAt) ? rightAt : 0) - (Number.isFinite(leftAt) ? leftAt : 0);
        }),
    };
}

export interface DroneCardState {
    readonly activeMission: DroneMission | null;
    readonly targetMission: DroneMission | null;
    readonly chargeSeconds: number | null;
    readonly nextAvailableAt: number | null;
    readonly needsCharge: boolean;
    readonly phase: 'destroyed' | 'maintenance' | 'working' | 'charging' | 'ready' | 'none';
}

export function buildDroneCardState(drone: DroneState | null, now: number): DroneCardState {
    const activeMission = drone?.activeMissionId
        ? drone.missions.find((mission) => mission.id === drone.activeMissionId) ?? null
        : null;
    const targetMission = drone?.missions.find((mission) =>
        mission.locationConfigId === DRONE_EXPEDITION_PROFILE.locationConfigId
        && (mission.missionConfigId === DRONE_EXPEDITION_PROFILE.missionConfigId || mission.id === DRONE_EXPEDITION_PROFILE.missionConfigId)) ?? null;
    const chargeSeconds = drone && targetMission ? droneChargeSecondsForMission(drone, targetMission) : null;
    const needsCharge = Boolean(drone?.drone
        && !drone.drone.repairing
        && !drone.activeMissionId
        && targetMission
        && drone.battery < targetMission.batteryCost);
    const basePhase: DroneCardState['phase'] = drone?.drone?.destroyed
        ? 'destroyed'
        : drone?.drone?.repairing
            ? 'maintenance'
            : drone?.activeMissionId
                ? 'working'
                : drone?.drone ? 'ready' : 'none';
    return {
        activeMission,
        targetMission,
        chargeSeconds,
        nextAvailableAt: chargeSeconds !== null ? now + chargeSeconds * 1000 : null,
        needsCharge,
        phase: basePhase === 'ready' && needsCharge ? 'charging' : basePhase,
    };
}

/** UI refresh cadence: keep the active/decision view responsive, slow down idle scans. */
export const EXPEDITION_ACTIVE_REFRESH_MS = 15_000;
export const EXPEDITION_IDLE_REFRESH_MS = 60_000;

export interface ExpeditionRefreshInput {
    readonly activeCount: number;
    readonly decisionCount: number;
    readonly preparation: boolean;
    readonly running: boolean;
    readonly enabled: boolean;
    readonly paused: boolean;
    readonly nextActionAt?: number | null;
    readonly now?: number;
}

export function expeditionRefreshDelayMs(input: ExpeditionRefreshInput): number {
    if (input.preparation || input.running || input.activeCount > 0 || input.decisionCount > 0) {
        return EXPEDITION_ACTIVE_REFRESH_MS;
    }
    if (!input.enabled) return EXPEDITION_IDLE_REFRESH_MS;
    if (input.paused) {
        const now = input.now ?? Date.now();
        const until = typeof input.nextActionAt === 'number' && Number.isFinite(input.nextActionAt)
            ? input.nextActionAt - now
            : Number.POSITIVE_INFINITY;
        return Math.min(EXPEDITION_IDLE_REFRESH_MS, Math.max(5_000, until));
    }
    return EXPEDITION_IDLE_REFRESH_MS;
}

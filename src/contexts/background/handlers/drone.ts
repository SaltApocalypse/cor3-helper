import { z } from 'zod';
import { ok } from '../../../kernel/result.js';
import { DRONE_EXPEDITION_PROFILE } from '../../../domains/expeditions/profiles.js';
import type { CoreRuntime } from '../composition/core.js';
import type { GameRuntime } from '../composition/game.js';
import type { AutomationRuntime } from '../composition/automation.js';
import { readWithRetry } from '../automation/delay.js';

export interface DroneHandlerDeps {
    readonly core: CoreRuntime;
    readonly game: GameRuntime;
    readonly automation: AutomationRuntime;
}

export function registerDroneHandlers(server: CoreRuntime['server'], deps: DroneHandlerDeps): void {
    const { core, game, automation } = deps;
    server.register('drone.autoRun', z.object({}).strict(), async () => {
        if (await core.helperModeEnabled()) return { ok: false, error: core.helperModeError };
        // "Run once" must behave like one automatic cycle: use the user's saved
        // settings and the same fixed expedition target. With the defaults it
        // repaired nothing, resolved nothing and launched a different mission.
        const current = await core.settings.get();
        const result = await game.droneAuto.runOnce({
            repairEnabled: current.droneRepairEnabled,
            repairThreshold: current.droneRepairThreshold,
            repairTarget: current.droneRepairTarget,
            repairOnCharge: current.droneRepairOnCharge,
            decisionPolicy: current.droneDecisionPolicy,
            decisionAutoEnabled: current.droneDecisionAutoEnabled,
            decisionMode: current.droneDecisionMode,
            decisionWeights: { loot: current.droneDecisionScoreLoot, risk: current.droneDecisionScoreRisk },
            locationId: current.droneLocationId,
            goalId: current.droneGoalId,
            targetLocationConfigId: DRONE_EXPEDITION_PROFILE.locationConfigId,
            targetMissionConfigId: DRONE_EXPEDITION_PROFILE.missionConfigId,
        });
        return result.ok ? ok(result.value) : { ok: false, error: { code: result.error.code, message: result.error.message } };
    });
    server.register('drone.view', z.object({}).strict(), async () => {
        const result = await readWithRetry(() => game.droneService.viewDetailed(), 3);
        if (result.ok) {
            automation.drone.markViewSeen();
            const state = result.value.state;
            // The pending decision is push-only on current game builds: it never
            // appears in the `get.options` payload. Merge the pushed event so the
            // panel and the background agree on what is pending. A decision the
            // options payload already carries wins, because that read is live.
            let event = state.event ?? null;
            if (event === null) {
                const pushed = await game.droneService.pushedEvent();
                if (pushed.ok && pushed.value) event = pushed.value;
            }
            // Some pushes omit missionId; the resolve call needs it, and the
            // active mission is the only mission a pending decision can belong to.
            if (event !== null && event.missionId.length === 0 && state.activeMissionId) {
                event = { ...event, missionId: state.activeMissionId };
            }
            const merged = { ...state, event };
            if (result.value.fromCache) {
                core.logger.warn('drone', 'Drone view served from cache after a failed read', {
                    hasDrone: merged.drone !== null,
                    activeMissionId: merged.activeMissionId,
                });
            }
            core.logger.info('drone', 'Drone view loaded', {
                hasDrone: merged.drone !== null,
                missions: merged.missions.length,
                activeMissionId: merged.activeMissionId,
                hasEvent: event !== null,
                fromCache: result.value.fromCache,
            });
            await core.stores.featureAvailability.set({ droneExpedition: merged.drone !== null });
            return ok(merged);
        }
        core.logger.warn('drone', 'Drone view failed', { code: result.error.code, message: result.error.message });
        if (/locked|unlock|not.*available|not.*unlocked/i.test(result.error.message)) {
            await core.stores.featureAvailability.set({ droneExpedition: false });
        }
        return { ok: false, error: { code: result.error.code, message: result.error.message } };
    });
    server.register('drone.launch', z.object({
        locationConfigId: z.string().min(1),
        missionConfigId: z.string().min(1),
    }).strict(), async ({ locationConfigId, missionConfigId }) => {
        const result = await game.droneService.launch(locationConfigId, missionConfigId);
        return result.ok ? ok(undefined) : { ok: false, error: { code: result.error.code, message: result.error.message } };
    });
    server.register('drone.repair', z.object({ targetDurability: z.number().nonnegative() }).strict(), async ({ targetDurability }) => {
        const result = await game.droneService.repair(targetDurability);
        return result.ok ? ok(undefined) : { ok: false, error: { code: result.error.code, message: result.error.message } };
    });
    server.register('drone.resolve', z.object({
        eventId: z.string().min(1),
        optionId: z.string().min(1),
        missionId: z.string().optional(),
    }).strict(), async ({ eventId, optionId, missionId }) => {
        const result = await game.droneService.resolve(eventId, optionId, missionId);
        return result.ok ? ok(undefined) : { ok: false, error: { code: result.error.code, message: result.error.message } };
    });
    server.register('drone.autoStatus', z.object({}).strict(), async () => ok(await automation.drone.status()));
    server.register('drone.autoEnable', z.object({ intervalMinutes: z.number().int().min(1).max(1440).optional() }).strict(), async ({ intervalMinutes }) => {
        if (await core.helperModeEnabled()) return { ok: false, error: core.helperModeError };
        return ok(await automation.drone.enable(intervalMinutes));
    });
    server.register('drone.autoDisable', z.object({}).strict(), async () => {
        return ok(await automation.drone.disable());
    });
}

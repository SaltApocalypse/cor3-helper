import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';
import type { DroneCompletedMission, DroneMissionEvent, DroneState } from '../../domains/drone/model.js';
import { mapDroneCompleted, mapDroneEvent, mapDroneState } from './map.js';

export interface DronePort {
    getOptions(): Promise<Result<unknown, { readonly code: string; readonly message: string }>>;
    getArchived(): Promise<Result<unknown, { readonly code: string; readonly message: string }>>;
    getLatestEvent(): Promise<Result<unknown, { readonly code: string; readonly message: string }>>;
    getCompleted(): Promise<Result<unknown, { readonly code: string; readonly message: string }>>;
    launch(locationConfigId: string, missionConfigId: string): Promise<Result<void, { readonly code: string; readonly message: string }>>;
    resolve(eventId: string, optionId: string, missionId?: string): Promise<Result<void, { readonly code: string; readonly message: string }>>;
    repair(targetDurability: number): Promise<Result<void, { readonly code: string; readonly message: string }>>;
}

export interface DroneViewCache {
    get(): Promise<DroneState | null>;
    set(value: DroneState): Promise<void>;
}

export interface DroneView {
    readonly state: DroneState;
    /**
     * True when the live `get.options` read failed and the last cached state was
     * served instead. Callers must not report this as a successful refresh.
     */
    readonly fromCache: boolean;
}

export class DroneService {
    constructor(
        private readonly drone: DronePort,
        private readonly cache?: DroneViewCache,
    ) {}

    async view(): Promise<Result<DroneState, { readonly code: string; readonly message: string }>> {
        const detailed = await this.viewDetailed();
        return detailed.ok ? ok(detailed.value.state) : detailed;
    }

    async viewDetailed(): Promise<Result<DroneView, { readonly code: string; readonly message: string }>> {
        const options = await this.drone.getOptions();
        if (!options.ok) {
            const cached = await this.cache?.get();
            return cached ? ok({ state: cached, fromCache: true }) : options;
        }
        const archived = await this.drone.getArchived();
        const state = mapDroneState(options.value, archived.ok ? archived.value : {});
        if (!state) {
            const cached = await this.cache?.get();
            return cached
                ? ok({ state: cached, fromCache: true })
                : err({ code: 'DRONE_INVALID', message: 'Drone payload failed schema validation' });
        }
        // The options payload may already carry the pending decision. The
        // socket push is still captured in lastDroneEvent; no synthetic
        // get.event request is sent because the game treats it as unknown.
        if (state.drone) {
            try { await this.cache?.set(state); } catch { /* cache is best effort */ }
        }
        return ok({ state, fromCache: false });
    }

    /**
     * The pending decision as last pushed by the game, without falling back to a
     * `get.options` read. Pages call this to merge the push-only decision into
     * their view; the background uses {@link latestEvent} instead.
     */
    async pushedEvent(): Promise<Result<DroneMissionEvent | null, { readonly code: string; readonly message: string }>> {
        const raw = await this.drone.getLatestEvent();
        if (!raw.ok) return raw;
        return ok(mapDroneEvent(raw.value));
    }

    async latestEvent(): Promise<Result<DroneMissionEvent | null, { readonly code: string; readonly message: string }>> {
        const pushed = await this.pushedEvent();
        if (!pushed.ok) return pushed;
        if (pushed.value) return ok(pushed.value);
        const view = await this.view();
        return view.ok ? ok(view.value.event ?? null) : view;
    }

    async completedMission(): Promise<Result<DroneCompletedMission | null, { readonly code: string; readonly message: string }>> {
        const raw = await this.drone.getCompleted();
        return raw.ok ? ok(mapDroneCompleted(raw.value)) : raw;
    }

    async launch(locationConfigId: string, missionConfigId: string): Promise<Result<void, { readonly code: string; readonly message: string }>> {
        return this.drone.launch(locationConfigId, missionConfigId);
    }

    async repair(targetDurability: number): Promise<Result<void, { readonly code: string; readonly message: string }>> {
        return this.drone.repair(targetDurability);
    }

    async resolve(eventId: string, optionId: string, missionId?: string): Promise<Result<void, { readonly code: string; readonly message: string }>> {
        return this.drone.resolve(eventId, optionId, missionId);
    }
}

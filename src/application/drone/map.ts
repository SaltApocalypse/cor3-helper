import { rawDroneArchivedSchema, rawDroneEventSchema, rawDroneOptionsSchema } from '../../contracts/drone.js';
import type { DroneLootItem, DroneMission, DroneState } from '../../domains/drone/model.js';

function normalizeDroneOptions(value: unknown): unknown {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as { drone?: unknown; data?: unknown; options?: unknown; durability?: unknown; maxDurability?: unknown; activeMission?: unknown };
        if (Array.isArray(entry.drone)) return { ...value, drone: entry.drone[0] ?? null };
        if (Array.isArray(entry.activeMission)) return { ...value, activeMission: entry.activeMission[0] ?? null };
        if (entry.drone && typeof entry.drone === 'object') return value;
        if (entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data)) return normalizeDroneOptions(entry.data);
        if (entry.options && typeof entry.options === 'object' && !Array.isArray(entry.options)) return normalizeDroneOptions(entry.options);
        if (typeof entry.durability === 'number' || typeof entry.maxDurability === 'number') return { ...value, drone: value };
        return value;
    }
    if (Array.isArray(value)) {
        // Some game builds return a bare mission/location list for get.options.
        const first = value[0] as Record<string, unknown> | undefined;
        if (first && (typeof first.missionConfigId === 'string' || typeof first.batteryCost === 'number')) {
            return { missions: value };
        }
        return { locations: value };
    }
    // A locked/not-yet-unlocked drone feature can return null. Treat it as an
    // empty payload so the UI can mark the feature unavailable instead of
    // surfacing a schema validation error.
    return {};
}

function droneTierValue(value: unknown): string | null {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as { name?: unknown; id?: unknown };
        if (typeof entry.name === 'string' && entry.name.trim().length > 0) return entry.name.trim();
        if (typeof entry.id === 'string' && entry.id.trim().length > 0) return entry.id.trim();
    }
    return null;
}

function droneImageValue(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Real archived drone loot has appeared both as `{ tier }` and as an item
 * nested one level deeper (for example `{ item: { itemConfig: { tier } } }`).
 * Search only tier-like keys so the item name is never mistaken for a rarity.
 */
function findDroneTier(value: unknown, depth = 0): string | null {
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return null;
    const entry = value as Record<string, unknown>;
    for (const key of ['tier', 'rarity', 'tierName', 'tierId']) {
        const found = droneTierValue(entry[key]);
        if (found !== null) return found;
    }
    for (const key of ['item', 'itemConfig', 'details', 'config', 'metadata']) {
        const found = findDroneTier(entry[key], depth + 1);
        if (found !== null) return found;
    }
    return null;
}

function mapDroneLoot(raw: unknown): DroneLootItem[] {
    const list = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)
            ? (raw as { items: unknown[] }).items
            : [];
    const items: DroneLootItem[] = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const slot = entry as Record<string, unknown>;
        const nested = slot.item && typeof slot.item === 'object' && !Array.isArray(slot.item)
            ? slot.item as Record<string, unknown>
            : slot;
        const name = typeof nested.name === 'string'
            ? nested.name
            : typeof nested.itemName === 'string'
                ? nested.itemName
                : typeof slot.name === 'string' ? slot.name : '';
        if (name.length === 0) continue;
        items.push({
            name,
            quantity: typeof nested.quantity === 'number' ? nested.quantity : typeof slot.quantity === 'number' ? slot.quantity : 1,
            tier: droneTierValue(nested.tier)
                ?? droneTierValue(nested.rarity)
                ?? droneTierValue(nested.tierName)
                ?? droneTierValue(nested.tierId)
                ?? droneTierValue(slot.tier)
                ?? droneTierValue(slot.rarity)
                ?? droneTierValue(slot.tierName)
                ?? droneTierValue(slot.tierId)
                ?? findDroneTier(slot),
            imageUrl: droneImageValue(nested.imageUrl)
                ?? droneImageValue((nested as { image?: unknown }).image)
                ?? droneImageValue(slot.imageUrl)
                ?? droneImageValue((slot as { image?: unknown }).image),
            isCollected: typeof slot.isCollected === 'boolean' ? slot.isCollected : typeof nested.isCollected === 'boolean' ? nested.isCollected : null,
            isDeleted: typeof slot.isDeleted === 'boolean' ? slot.isDeleted : typeof nested.isDeleted === 'boolean' ? nested.isDeleted : null,
        });
    }
    return items;
}

export function mapDroneState(optionsRaw: unknown, archivedRaw: unknown): DroneState | null {
    const parsed = rawDroneOptionsSchema.safeParse(normalizeDroneOptions(optionsRaw));
    if (!parsed.success) return null;
    const archived = rawDroneArchivedSchema.safeParse(archivedRaw);
    const drone = parsed.data.drone;
    const rawMissions = [
        ...(parsed.data.missions ?? []),
        ...(parsed.data.availableMissions ?? []),
        ...(parsed.data.locations ?? []).flatMap((location) =>
            (location.missions ?? []).map((mission) => ({
                ...mission,
                locationConfigId: mission.locationConfigId ?? location.id,
                risk: location.baseRisk,
            })),
        ),
    ];
    const locationNames = new Map((parsed.data.locations ?? []).map((location) => [location.id ?? '', location.name ?? location.id ?? 'Location']));
    const missions = rawMissions.map((mission) => ({
        id: mission.id ?? '',
        name: mission.name ?? mission.id ?? 'Mission',
        batteryCost: mission.batteryCost ?? 0,
        locationConfigId: mission.locationConfigId ?? '',
        locationName: locationNames.get(mission.locationConfigId ?? '') ?? 'Location',
        missionConfigId: mission.missionConfigId ?? mission.id ?? '',
        risk: typeof (mission as { risk?: unknown }).risk === 'number' ? (mission as { risk: number }).risk : 0,
        durationSeconds: mission.durationSeconds ?? 0,
    })).filter((mission) => mission.id.length > 0) satisfies DroneMission[];
    const activeMissionId = parsed.data.activeMissionId ?? parsed.data.activeMission?.id ?? null;
    const activeDrone = drone ?? parsed.data.activeMission?.drone ?? null;
    const batterySource = parsed.data.battery ?? activeDrone?.battery;
    const activeMission = parsed.data.activeMission;
    const firstEvent = (value: unknown): unknown => Array.isArray(value) ? value[0] : value;
    const pendingEvent = mapDroneEvent(
        firstEvent(parsed.data.event)
        ?? firstEvent(parsed.data.events)
        ?? parsed.data.decision
        ?? firstEvent(activeMission?.event)
        ?? firstEvent(activeMission?.events)
        ?? activeMission?.decision
        // Some builds put eventId/options directly on the active mission.
        ?? activeMission,
    );
    const event = pendingEvent && activeMissionId && pendingEvent.missionId.length === 0
        ? { ...pendingEvent, missionId: activeMissionId }
        : pendingEvent;
    return {
        drone: activeDrone ? {
            id: activeDrone.id ?? '',
            name: activeDrone.name ?? 'Drone',
            durability: activeDrone.durability ?? 0,
            maxDurability: activeDrone.maxDurability ?? 0,
            battery: batterySource?.current ?? 0,
            maxBattery: batterySource?.max ?? 0,
            repairing: activeDrone.isRepairing === true,
            destroyed: activeDrone.isDestroyed === true,
            repairSecondsRemaining: activeDrone.repairSecondsRemaining ?? null,
        } : null,
        battery: batterySource?.current ?? 0,
        maxBattery: batterySource?.max ?? 0,
        batteryRestoreSeconds: batterySource?.restoreSeconds ?? null,
        activeMissionId,
        event,
        missions,
        archived: (archived.success ? archived.data.items ?? [] : []).map((item) => {
            const raw = item as Record<string, unknown>;
            // The game has used `loot`, `containerData` and `container` for
            // archived rewards across builds. Accept all of them so the
            // history never drops the tier-bearing item payloads.
            const loot = raw.loot ?? raw.containerData ?? raw.container ?? raw.rewards ?? raw.items;
            return {
                id: item.id ?? '',
                name: item.name ?? item.missionName ?? item.mission?.name ?? item.id ?? 'Mission',
                outcome: item.outcome ?? item.status ?? null,
                locationName: item.locationName ?? item.location?.name ?? null,
                finalRisk: item.finalRisk ?? null,
                damageDealt: item.damageDealt ?? null,
                completedAt: item.completedAt ?? item.endTime ?? item.startTime ?? null,
                loot: mapDroneLoot(loot),
            };
        }),
    };
}

import type { DroneMissionEvent } from '../../domains/drone/model.js';

function normalizeDroneEvent(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const entry = raw as { event?: unknown; data?: unknown; result?: unknown; options?: unknown };
    if ((entry.event !== undefined && entry.event !== null) || entry.options !== undefined) return raw;
    if (entry.data && typeof entry.data === 'object') return normalizeDroneEvent(entry.data);
    if (entry.result && typeof entry.result === 'object') return normalizeDroneEvent(entry.result);
    return raw;
}

export function mapDroneEvent(raw: unknown): DroneMissionEvent | null {
    const parsed = rawDroneEventSchema.safeParse(normalizeDroneEvent(raw));
    if (!parsed.success) return null;
    const event = parsed.data.event;
    const options = event?.options ?? parsed.data.options ?? [];
    if (event && event.isResolvable === false) return null;
    if (event && event.isResolved === true) return null;
    const mappedOptions = options.map((option) => ({
        id: option.id ?? '',
        label: option.label ?? option.id ?? 'Option',
        lootDelta: option.lootDelta ?? option.effect?.lootDelta ?? 0,
        riskDelta: option.riskDelta ?? option.effect?.riskDelta ?? 0,
        risk: option.risk ?? null,
        requiredModuleId: option.requiredModuleId ?? null,
    })).filter((option) => option.id.length > 0);
    const derivedRisk = mappedOptions
        .map((option) => option.risk !== null ? option.risk - option.riskDelta : null)
        .find((value): value is number => value !== null);
    const eventId = event?.eventId ?? parsed.data.eventId ?? '';
    // An empty get.event reply is not a pending decision. Returning a blank
    // event made the UI show an empty panel and the auto-drone think it had
    // something to resolve.
    if (eventId.length === 0 && mappedOptions.length === 0) return null;
    return {
        missionId: parsed.data.missionId
            ?? event?.missionId
            ?? parsed.data.mission?.missionId
            ?? parsed.data.mission?.id
            ?? '',
        eventId,
        type: event?.type ?? parsed.data.type ?? 'EVENT',
        riskScore: parsed.data.riskScore ?? parsed.data.risk ?? event?.riskScore ?? event?.risk ?? derivedRisk ?? null,
        options: mappedOptions,
    };
}


export function mapDroneCompleted(raw: unknown): import('../../domains/drone/model.js').DroneCompletedMission | null {
    if (!raw || typeof raw !== 'object') return null;
    const entry = raw as { missionId?: unknown; loot?: unknown };
    if (typeof entry.missionId !== 'string' || entry.missionId.length === 0) return null;
    return {
        missionId: entry.missionId,
        lootCount: Array.isArray(entry.loot) ? entry.loot.length : 0,
    };
}

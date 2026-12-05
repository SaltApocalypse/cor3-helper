import { describe, expect, it } from 'vitest';
import { mapDroneEvent, mapDroneState } from './map.js';

describe('mapDroneState', () => {
    it('treats a null options payload as an unavailable drone', () => {
        const state = mapDroneState(null, {});
        expect(state).not.toBeNull();
        expect(state?.drone).toBeNull();
        expect(state?.missions).toEqual([]);
    });

    it('captures the battery restore time for charge countdowns', () => {
        const state = mapDroneState({
            drone: { id: 'd1', name: 'Drone', durability: 80, maxDurability: 100 },
            battery: { current: 40, max: 100, restoreSeconds: 300 },
            missions: [],
        }, {});
        expect(state?.battery).toBe(40);
        expect(state?.batteryRestoreSeconds).toBe(300);
    });

    it('maps archived missions with outcome, stats and loot', () => {
        const state = mapDroneState({ drone: null, missions: [], battery: { current: 0, max: 100 } }, {
            items: [{
                id: 'a1',
                name: 'Survey',
                outcome: 'FULL_SUCCESS',
                location: { name: 'Surface' },
                finalRisk: 12,
                damageDealt: 3,
                completedAt: '2026-11-28T10:00:00.000Z',
                loot: [
                    { item: { name: 'Alloy', quantity: 2, tier: 'RARE', imageUrl: 'https://example.test/alloy.png' }, isCollected: true },
                    { name: 'Scrap' },
                ],
            }],
        });
        expect(state?.archived).toHaveLength(1);
        expect(state?.archived[0]).toMatchObject({
            id: 'a1',
            name: 'Survey',
            outcome: 'FULL_SUCCESS',
            locationName: 'Surface',
            finalRisk: 12,
            damageDealt: 3,
            completedAt: '2026-11-28T10:00:00.000Z',
        });
        expect(state?.archived[0]?.loot).toEqual([
            { name: 'Alloy', quantity: 2, tier: 'RARE', imageUrl: 'https://example.test/alloy.png', isCollected: true, isDeleted: null },
            { name: 'Scrap', quantity: 1, tier: null, imageUrl: null, isCollected: null, isDeleted: null },
        ]);
    });

    it('normalizes rarity/tier fallbacks in archived drone loot', () => {
        const state = mapDroneState({ drone: null, missions: [] }, {
            items: [{
                id: 'a2',
                loot: [
                    { item: { name: 'Alloy', rarity: 'RARE' } },
                    { name: 'Scrap', tier: 'EPIC', image: 'https://example.test/scrap.png' },
                    { item: { name: 'Core', tier: { name: 'LEGENDARY' } } },
                    { item: { name: 'Nested', itemConfig: { tier: 'SUPERRARE' } } },
                ],
            }],
        });
        expect(state?.archived[0]?.loot).toEqual([
            expect.objectContaining({ name: 'Alloy', tier: 'RARE' }),
            expect.objectContaining({ name: 'Scrap', tier: 'EPIC', imageUrl: 'https://example.test/scrap.png' }),
            expect.objectContaining({ name: 'Core', tier: 'LEGENDARY' }),
            expect.objectContaining({ name: 'Nested', tier: 'SUPERRARE' }),
        ]);
    });

    it('reads archived rewards from containerData and item wrappers', () => {
        const state = mapDroneState({ drone: null, missions: [] }, {
            items: [{
                id: 'a3',
                containerData: { items: [{ item: { name: 'Chip', rarity: 'EPIC' } }] },
            }],
        });
        expect(state?.archived[0]?.loot).toEqual([
            expect.objectContaining({ name: 'Chip', tier: 'EPIC' }),
        ]);
    });

    it('accepts a bare mission array payload', () => {
        const state = mapDroneState([
            {
                id: 'm1',
                name: 'Survey',
                batteryCost: 10,
                locationConfigId: 'l1',
                missionConfigId: 'mc1',
            },
        ], {});
        expect(state?.missions).toHaveLength(1);
        expect(state?.missions[0]?.id).toBe('m1');
    });
});

describe('mapDroneState pending event', () => {
    it('maps a decision attached to the active mission in get.options', () => {
        const state = mapDroneState({
            drone: { id: 'd1', name: 'Drone', durability: 100, maxDurability: 100 },
            battery: { current: 80, max: 100 },
            activeMissionId: 'mission-1',
            activeMission: {
                id: 'mission-1',
                event: {
                    eventId: 'event-1',
                    type: 'CHOICE',
                    options: [{ id: 'option-1', label: 'Go', lootDelta: 1, riskDelta: -1 }],
                },
            },
        }, {});
        expect(state?.event).toMatchObject({ eventId: 'event-1', missionId: 'mission-1' });
        expect(state?.event?.options[0]).toMatchObject({ id: 'option-1', label: 'Go' });
    });
});

describe('mapDroneEvent', () => {
    it('treats an empty get.event reply as no decision', () => {
        expect(mapDroneEvent({})).toBeNull();
        expect(mapDroneEvent(null)).toBeNull();
    });

    it('unwraps a data envelope around an event', () => {
        const event = mapDroneEvent({
            data: {
                event: {
                    eventId: 'event-1',
                    missionId: 'mission-1',
                    type: 'CHOICE',
                    options: [{ id: 'option-1', label: 'Go', lootDelta: 1, riskDelta: -1 }],
                },
            },
        });
        expect(event).toMatchObject({
            eventId: 'event-1',
            missionId: 'mission-1',
            type: 'CHOICE',
        });
        expect(event?.options[0]).toMatchObject({ id: 'option-1', label: 'Go' });
    });
});

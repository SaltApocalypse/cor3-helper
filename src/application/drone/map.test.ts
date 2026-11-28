import { describe, expect, it } from 'vitest';
import { mapDroneState } from './map.js';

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

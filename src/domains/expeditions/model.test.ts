import { describe, expect, it } from 'vitest';
import { isExpeditionFailedOrExpired, isExpeditionLive, isExpeditionReady, occupiesExpeditionSlot, type ActiveExpedition } from './model.js';

function expedition(overrides: Partial<ActiveExpedition> = {}): ActiveExpedition {
    return {
        id: 'exp-1',
        status: 'RUNNING',
        outcome: null,
        locationName: 'Location',
        mercenaryName: null,
        totalCost: null,
        riskScore: null,
        lootScore: null,
        hasInsurance: null,
        endsAt: null,
        containerOpenedAt: null,
        completedAt: null,
        loot: [],
        ...overrides,
    };
}

describe('expedition slot occupancy', () => {
    it('treats a running expedition as occupying the slot', () => {
        expect(occupiesExpeditionSlot(expedition())).toBe(true);
    });

    it('keeps a completed but unclaimed expedition in the slot', () => {
        const completed = expedition({ status: 'COMPLETED' });
        expect(isExpeditionReady(completed)).toBe(true);
        expect(occupiesExpeditionSlot(completed)).toBe(true);
    });

    it('frees the slot once the container was collected', () => {
        expect(occupiesExpeditionSlot(expedition({ status: 'COMPLETED', containerOpenedAt: '2026-11-28T10:00:00.000Z' }))).toBe(false);
    });

    it('does not let failed or expired rows occupy the slot', () => {
        expect(occupiesExpeditionSlot(expedition({ status: 'FAILED' }))).toBe(false);
        expect(occupiesExpeditionSlot(expedition({ status: 'EXPIRED' }))).toBe(false);
        expect(isExpeditionFailedOrExpired(expedition({ status: 'FAILED' }))).toBe(true);
        expect(isExpeditionFailedOrExpired(expedition({ status: 'COMPLETED' }))).toBe(false);
    });

    it('treats FAILURE, DEATH, IDLE and UNKNOWN as finished, not live', () => {
        for (const status of ['FAILURE', 'DEATH', 'LOST', 'ABANDONED', 'IDLE', 'UNKNOWN']) {
            const entry = expedition({ status });
            expect(isExpeditionFailedOrExpired(entry)).toBe(true);
            expect(isExpeditionLive(entry)).toBe(false);
            expect(occupiesExpeditionSlot(entry)).toBe(false);
        }
    });

    it('recognises explicit live statuses only', () => {
        expect(isExpeditionLive(expedition({ status: 'RUNNING' }))).toBe(true);
        expect(isExpeditionLive(expedition({ status: 'RUNNING_EVENT' }))).toBe(true);
        expect(isExpeditionLive(expedition({ status: 'IN_PROGRESS' }))).toBe(true);
        expect(isExpeditionLive(expedition({ status: 'DECISION_PENDING' }))).toBe(true);
        expect(isExpeditionLive(expedition({ status: 'COMPLETED' }))).toBe(false);
    });

    it('keeps an expedition with a pending in-mission event in the slot', () => {
        const event = expedition({ status: 'EVENT' });
        expect(isExpeditionLive(event)).toBe(true);
        expect(occupiesExpeditionSlot(event)).toBe(true);
    });
});

import { describe, expect, it } from 'vitest';
import { expeditionRefreshDelayMs, EXPEDITION_ACTIVE_REFRESH_MS, EXPEDITION_IDLE_REFRESH_MS, partitionExpeditions } from './view.js';
import type { ActiveExpedition, ExpeditionOverview } from '../../domains/expeditions/model.js';

function expedition(id: string, status: string, overrides: Partial<ActiveExpedition> = {}): ActiveExpedition {
    return {
        id,
        status,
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

function overview(active: ActiveExpedition[], archived: ActiveExpedition[]): ExpeditionOverview {
    return { active, archived, mercenaries: [], locations: [], decisions: [] };
}

describe('partitionExpeditions', () => {
    it('keeps an unpaid completed expedition in the active completed list', () => {
        const result = partitionExpeditions(overview([expedition('exp-1', 'COMPLETED')], []));
        expect(result.completed.map((entry) => entry.id)).toEqual(['exp-1']);
        expect(result.history).toEqual([]);
    });

    it('moves archived expeditions into history', () => {
        const result = partitionExpeditions(overview([], [expedition('exp-2', 'COMPLETED')]));
        expect(result.completed).toEqual([]);
        expect(result.history.map((entry) => entry.id)).toEqual(['exp-2']);
    });

    it('does not duplicate an archived expedition that is still active', () => {
        const result = partitionExpeditions(overview([expedition('exp-3', 'IN_PROGRESS')], [expedition('exp-3', 'COMPLETED')]));
        expect(result.active.map((entry) => entry.id)).toEqual(['exp-3']);
        expect(result.history).toEqual([]);
    });

    it('never shows finished or unknown rows as the active expedition', () => {
        const result = partitionExpeditions(overview([
            expedition('failed', 'FAILURE'),
            expedition('dead', 'DEATH'),
            expedition('unknown', 'UNKNOWN'),
            expedition('live', 'IN_PROGRESS'),
        ], []));
        expect(result.active.map((entry) => entry.id)).toEqual(['live']);
        expect(result.history.map((entry) => entry.id).sort()).toEqual(['dead', 'failed', 'unknown']);
    });

    it('shows an expedition waiting on an in-mission event as active', () => {
        const result = partitionExpeditions(overview([expedition('event', 'EVENT')], []));
        expect(result.active.map((entry) => entry.id)).toEqual(['event']);
        expect(result.completed).toEqual([]);
        expect(result.history).toEqual([]);
    });

    it('sorts history by completion time descending', () => {
        const result = partitionExpeditions(overview([], [
            expedition('old', 'COMPLETED', { completedAt: '2026-11-20T10:00:00.000Z' }),
            expedition('new', 'COMPLETED', { completedAt: '2026-11-27T10:00:00.000Z' }),
        ]));
        expect(result.history.map((entry) => entry.id)).toEqual(['new', 'old']);
    });
});

describe('expeditionRefreshDelayMs', () => {
    const base = {
        activeCount: 0,
        decisionCount: 0,
        preparation: false,
        running: false,
        enabled: true,
        paused: false,
    } as const;

    it('keeps active and decision views at 15 seconds', () => {
        expect(expeditionRefreshDelayMs({ ...base, activeCount: 1 })).toBe(EXPEDITION_ACTIVE_REFRESH_MS);
        expect(expeditionRefreshDelayMs({ ...base, decisionCount: 1 })).toBe(EXPEDITION_ACTIVE_REFRESH_MS);
        expect(expeditionRefreshDelayMs({ ...base, preparation: true })).toBe(EXPEDITION_ACTIVE_REFRESH_MS);
        expect(expeditionRefreshDelayMs({ ...base, running: true })).toBe(EXPEDITION_ACTIVE_REFRESH_MS);
    });

    it('slows idle scans to 60 seconds', () => {
        expect(expeditionRefreshDelayMs(base)).toBe(EXPEDITION_IDLE_REFRESH_MS);
    });

    it('uses the next paused retry when it is sooner than the idle cadence', () => {
        const now = 1_000_000;
        expect(expeditionRefreshDelayMs({ ...base, paused: true, nextActionAt: now + 10_000, now })).toBe(10_000);
        expect(expeditionRefreshDelayMs({ ...base, paused: true, nextActionAt: now + 20 * 60_000, now })).toBe(EXPEDITION_IDLE_REFRESH_MS);
    });
});

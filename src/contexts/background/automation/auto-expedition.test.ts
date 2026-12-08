import { describe, expect, it, vi } from 'vitest';
import { settingsV1Schema } from '../../../contracts/storage.js';
import { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import { MemoryStorageArea } from '../../../infrastructure/storage/storage-area.js';
import { AutoExpeditionCoordinator } from './auto-expedition.js';
import { AUTO_EXPEDITION_RETRY_ALARM } from './alarm-ids.js';
import type { AutoExpeditionDeps } from './expedition-types.js';

const NOW = 1_000_000;

function settings(enabled = true, patch: Record<string, unknown> = {}) {
    return {
        ...settingsV1Schema.parse({}),
        helperMode: false,
        autoExpeditionEnabled: enabled,
        ...patch,
    };
}

function logger() {
    return {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
    };
}

function makeCoordinator(
    enabled = true,
    patch: Record<string, unknown> = {},
    service: Record<string, unknown> = {},
    log: Record<string, unknown> = {},
) {
    const state = new AutomationStateStore(new MemoryStorageArea(), () => NOW);
    const alarms: Array<{ alarm: string; when?: number }> = [];
    const deps = {
        settings: {
            get: async () => settings(enabled, patch),
            update: async (next: object) => ({ ...settings(enabled, patch), ...next }),
        },
        scheduler: {
            create: (alarm: string, timing: { when?: number }) => {
                alarms.push({ alarm, ...(timing.when !== undefined ? { when: timing.when } : {}) });
            },
            clear: async () => undefined,
            get: async () => null,
        },
        logger: { ...logger(), ...log },
        clock: { now: () => NOW },
        events: { publish: () => undefined },
        state,
        service,
    } as unknown as AutoExpeditionDeps;
    return { coordinator: new AutoExpeditionCoordinator(deps), alarms, state };
}

describe('AutoExpeditionCoordinator decision nudge', () => {
    it('runs a forced check when a decision is seen', async () => {
        const { coordinator, alarms } = makeCoordinator(true, { mercDecisionAutoEnabled: true, mercDecisionPolicy: 'loot' });
        const run = vi.spyOn(coordinator, 'run').mockResolvedValue(undefined);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(run).toHaveBeenCalledWith({ force: true });
        expect(alarms).toEqual([]);
    });

    it('does nothing while Auto Expedition is disabled and the switch is off', async () => {
        const { coordinator, alarms } = makeCoordinator(false, {
            mercDecisionAutoEnabled: false,
            mercDecisionPolicy: 'loot',
        });
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(alarms).toEqual([]);
    });

    it('still nudges decisions when Auto Expedition is off but the switch is on', async () => {
        const { coordinator } = makeCoordinator(false, {
            mercDecisionAutoEnabled: true,
            mercDecisionPolicy: 'loot',
        });
        const run = vi.spyOn(coordinator, 'run').mockResolvedValue(undefined);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(run).toHaveBeenCalledWith({ force: true });
    });

    it('deduplicates repeated polls of the same decision', async () => {
        const { coordinator } = makeCoordinator(true, { mercDecisionAutoEnabled: true, mercDecisionPolicy: 'loot' });
        const run = vi.spyOn(coordinator, 'run').mockResolvedValue(undefined);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('honours the manual-response window already stored for the decision', async () => {
        const { coordinator, alarms, state } = makeCoordinator(true, { mercDecisionAutoEnabled: true, mercDecisionPolicy: 'loot' });
        await state.set('auto-expedition', {
            payload: {
                decision: {
                    id: 'm1',
                    expeditionId: 'e1',
                    options: [],
                    firstSeenAt: NOW,
                    autoRespondAt: NOW + 25_000,
                    chosenOptionId: null,
                    resolvedAt: null,
                },
            },
        });
        coordinator.restore(await state.get('auto-expedition'));
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(alarms).toEqual([{ alarm: AUTO_EXPEDITION_RETRY_ALARM, when: NOW + 25_000 }]);
    });
});

describe('AutoExpeditionCoordinator decision-only cycle', () => {
    it('polls decisions when Auto Expedition is off and the switch is on', async () => {
        const { coordinator, alarms, state } = makeCoordinator(false, {
            mercDecisionAutoEnabled: true,
            mercDecisionPolicy: 'loot',
        }, {
            overview: async () => ({
                ok: true as const,
                value: { decisions: [], active: [], archived: [], mercenaries: [], locations: [] },
            }),
        });
        await coordinator.run();
        expect(alarms).toContainEqual({ alarm: AUTO_EXPEDITION_RETRY_ALARM, when: NOW + 60_000 });
        expect((await state.get('auto-expedition')).payload.last).toMatchObject({
            launched: false,
            message: 'No pending in-mission decisions',
        });
    });
});

describe('AutoExpeditionCoordinator stale lease', () => {
    it('retries shortly instead of waiting for the next interval when the lease is busy', async () => {
        const { coordinator, alarms, state } = makeCoordinator();
        await state.acquireLease('auto-expedition', 'old-worker', 10 * 60_000);
        await coordinator.run();
        expect(alarms).toEqual([{ alarm: AUTO_EXPEDITION_RETRY_ALARM, when: NOW + 60_000 }]);
    });

    it('releases a lease left by a previous worker', async () => {
        const { coordinator, state } = makeCoordinator();
        await state.acquireLease('auto-expedition', 'old-worker', 10 * 60_000);
        await coordinator.releaseLeakedLease();
        expect((await state.get('auto-expedition')).leaseOwner).toBeNull();
    });
});

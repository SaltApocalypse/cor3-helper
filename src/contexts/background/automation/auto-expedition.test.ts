import { describe, expect, it, vi } from 'vitest';
import { settingsV1Schema } from '../../../contracts/storage.js';
import { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import { MemoryStorageArea } from '../../../infrastructure/storage/storage-area.js';
import { AutoExpeditionCoordinator } from './auto-expedition.js';
import { AUTO_EXPEDITION_RETRY_ALARM } from './alarm-ids.js';
import type { AutoExpeditionDeps } from './expedition-types.js';

const NOW = 1_000_000;

function settings(enabled = true) {
    return {
        ...settingsV1Schema.parse({}),
        helperMode: false,
        autoExpeditionEnabled: enabled,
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

function makeCoordinator(enabled = true) {
    const state = new AutomationStateStore(new MemoryStorageArea(), () => NOW);
    const alarms: Array<{ alarm: string; when?: number }> = [];
    const deps = {
        settings: {
            get: async () => settings(enabled),
            update: async (patch: object) => ({ ...settings(enabled), ...patch }),
        },
        scheduler: {
            create: (alarm: string, timing: { when?: number }) => {
                alarms.push({ alarm, ...(timing.when !== undefined ? { when: timing.when } : {}) });
            },
            clear: async () => undefined,
            get: async () => null,
        },
        logger: logger(),
        clock: { now: () => NOW },
        events: { publish: () => undefined },
        state,
    } as unknown as AutoExpeditionDeps;
    return { coordinator: new AutoExpeditionCoordinator(deps), alarms, state };
}

describe('AutoExpeditionCoordinator decision nudge', () => {
    it('runs a forced check when a decision is seen', async () => {
        const { coordinator, alarms } = makeCoordinator();
        const run = vi.spyOn(coordinator, 'run').mockResolvedValue(undefined);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(run).toHaveBeenCalledWith({ force: true });
        expect(alarms).toEqual([]);
    });

    it('does nothing while Auto Expedition is disabled', async () => {
        const { coordinator, alarms } = makeCoordinator(false);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(alarms).toEqual([]);
    });

    it('deduplicates repeated polls of the same decision', async () => {
        const { coordinator } = makeCoordinator();
        const run = vi.spyOn(coordinator, 'run').mockResolvedValue(undefined);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        await coordinator.onDecisionsSeen([{ id: 'm1', expeditionId: 'e1' }]);
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('honours the manual-response window already stored for the decision', async () => {
        const { coordinator, alarms, state } = makeCoordinator();
        await state.set('auto-expedition', {
            payload: {
                decision: {
                    id: 'm1',
                    expeditionId: 'e1',
                    options: [],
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

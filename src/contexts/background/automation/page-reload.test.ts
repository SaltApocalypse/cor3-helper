import { describe, expect, it, vi } from 'vitest';
import type { AlarmTiming } from '../../../application/automation/ports.js';
import { PageReloadCoordinator, syncAutoPageReloadAlarm, type PageReloadDeps } from './page-reload.js';
import { AUTO_PAGE_RELOAD_ALARM } from './alarm-ids.js';
import { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import { MemoryStorageArea } from '../../../infrastructure/storage/storage-area.js';
import { settingsV1Schema } from '../../../contracts/storage.js';

function makeCoordinator(
    overrides: Partial<Parameters<typeof settingsV1Schema.parse>[0]> = {},
    now = { value: 1_000_000 },
) {
    const settings = settingsV1Schema.parse({
        helperMode: false,
        autoJobsEnabled: true,
        autoFinishEnabled: true,
        ...overrides,
    });
    const state = new AutomationStateStore(new MemoryStorageArea(), () => now.value);
    const autoJobs = {
        isRunning: vi.fn(() => true),
        cancel: vi.fn(),
        resetAfterPageReload: vi.fn(),
        ensureInfo: vi.fn(async () => undefined),
    };
    const autoFinish = {
        isRunning: vi.fn(() => true),
        cancel: vi.fn(async () => undefined),
        runExclusive: vi.fn(async () => ({ ok: true })),
    };
    const tabs = {
        findCor3Tab: vi.fn<() => Promise<number | null>>(async () => 7),
        reload: vi.fn<(tabId: number) => Promise<void>>(async () => undefined),
    };
    const events = { publish: vi.fn() };
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const deps: PageReloadDeps = {
        tabs,
        settings: { get: async () => settings, update: async () => settings },
        state,
        autoJobs,
        autoFinish,
        logger,
        events,
        clock: { now: () => now.value },
    };
    return { coordinator: new PageReloadCoordinator(deps), deps, now, tabs, autoJobs, autoFinish, events };
}

describe('PageReloadCoordinator', () => {
    it('reloads only automation runs and resumes with a full refresh', async () => {
        const made = makeCoordinator();
        expect(await made.coordinator.request('awaiting secure channel', 'ice-wall')).toBe(true);
        expect(made.autoJobs.cancel).toHaveBeenCalled();
        expect(made.autoFinish.cancel).toHaveBeenCalled();
        expect(made.tabs.reload).toHaveBeenCalledWith(7);

        await made.coordinator.handleGameReady(7);
        expect(made.autoJobs.resetAfterPageReload).toHaveBeenCalled();
        expect(made.autoJobs.ensureInfo).toHaveBeenCalledWith('reload-ready', true, 7, true);
    });

    it('ignores readiness from a different tab while a reload is pending', async () => {
        const made = makeCoordinator();
        await made.coordinator.request('stuck', 'ice-wall');
        await made.coordinator.handleGameReady(8);
        expect(made.autoJobs.resetAfterPageReload).not.toHaveBeenCalled();
    });

    it('allows at most two reloads per ten-minute window', async () => {
        const made = makeCoordinator();
        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(true);
        await made.coordinator.handleGameReady(7);
        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(true);
        await made.coordinator.handleGameReady(7);
        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(false);

        made.now.value += 10 * 60_000 + 1;
        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(true);
    });

    it('reloads on schedule even when job automation is idle and resumes on game ready', async () => {
        const made = makeCoordinator({ autoPageReloadEnabled: true, autoPageReloadIntervalMinutes: 15 });
        made.autoJobs.isRunning.mockReturnValue(false);
        made.autoFinish.isRunning.mockReturnValue(false);

        expect(await made.coordinator.runScheduled()).toBe(true);
        expect(made.autoJobs.cancel).toHaveBeenCalled();
        expect(made.autoFinish.cancel).toHaveBeenCalled();
        expect(made.tabs.reload).toHaveBeenCalledWith(7);
        expect(made.events.publish).toHaveBeenCalledWith('game.reload.scheduled', {
            tabId: 7,
            intervalMinutes: 15,
        });

        await made.coordinator.handleGameReady(7);
        expect(made.autoJobs.resetAfterPageReload).toHaveBeenCalled();
        expect(made.autoJobs.ensureInfo).toHaveBeenCalledWith('reload-ready', true, 7, true);
    });

    it('reloads on schedule in Helper Mode without resuming automation on game ready', async () => {
        const made = makeCoordinator({
            helperMode: true,
            autoJobsEnabled: true,
            autoFinishEnabled: true,
            autoPageReloadEnabled: true,
        });

        expect(await made.coordinator.runScheduled()).toBe(true);
        expect(made.tabs.reload).toHaveBeenCalledWith(7);

        await made.coordinator.handleGameReady(7);
        expect(made.autoJobs.ensureInfo).not.toHaveBeenCalled();
        expect(made.autoFinish.runExclusive).not.toHaveBeenCalled();
    });

    it('skips scheduled reload when disabled or when no COR3 tab is open', async () => {
        const disabled = makeCoordinator({ autoPageReloadEnabled: false });
        expect(await disabled.coordinator.runScheduled()).toBe(false);
        expect(disabled.tabs.reload).not.toHaveBeenCalled();

        const noTab = makeCoordinator({ autoPageReloadEnabled: true });
        noTab.tabs.findCor3Tab.mockResolvedValue(null);
        expect(await noTab.coordinator.runScheduled()).toBe(false);
        expect(noTab.tabs.reload).not.toHaveBeenCalled();
    });

    it('does not consume the emergency stuck-minigame reload budget during scheduled reloads', async () => {
        const made = makeCoordinator({ autoPageReloadEnabled: true });

        expect(await made.coordinator.runScheduled()).toBe(true);
        await made.coordinator.handleGameReady(7);
        expect(await made.coordinator.runScheduled()).toBe(true);
        await made.coordinator.handleGameReady(7);

        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(true);
        await made.coordinator.handleGameReady(7);
        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(true);
        await made.coordinator.handleGameReady(7);
        expect(await made.coordinator.request('stuck', 'ice-wall')).toBe(false);
    });
});

describe('syncAutoPageReloadAlarm', () => {
    it('creates, preserves, and clears the QoL page reload alarm', async () => {
        const alarms = new Map<string, AlarmTiming>();
        const scheduler = {
            create: vi.fn((alarm: string, timing: AlarmTiming) => {
                alarms.set(alarm, timing);
            }),
            clear: vi.fn(async (alarm: string) => {
                alarms.delete(alarm);
            }),
            get: vi.fn(async (alarm: string) => (alarms.has(alarm) ? { scheduledTime: 123 } : null)),
        };

        await syncAutoPageReloadAlarm(scheduler, { autoPageReloadEnabled: true, autoPageReloadIntervalMinutes: 20 });
        expect(scheduler.clear).toHaveBeenCalledWith(AUTO_PAGE_RELOAD_ALARM);
        expect(scheduler.create).toHaveBeenCalledWith(AUTO_PAGE_RELOAD_ALARM, {
            delayInMinutes: 20,
            periodInMinutes: 20,
        });

        scheduler.create.mockClear();
        scheduler.clear.mockClear();
        await syncAutoPageReloadAlarm(
            scheduler,
            { autoPageReloadEnabled: true, autoPageReloadIntervalMinutes: 30 },
            { preserveExisting: true },
        );
        expect(scheduler.create).not.toHaveBeenCalled();
        expect(scheduler.clear).not.toHaveBeenCalled();

        await syncAutoPageReloadAlarm(scheduler, { autoPageReloadEnabled: false, autoPageReloadIntervalMinutes: 30 });
        expect(scheduler.clear).toHaveBeenCalledWith(AUTO_PAGE_RELOAD_ALARM);
        expect(alarms.has(AUTO_PAGE_RELOAD_ALARM)).toBe(false);
    });
});

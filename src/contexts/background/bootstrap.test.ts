import { afterEach, expect, it, vi } from 'vitest';
import { createBackgroundReady } from './bootstrap.js';
import { registerAlarmRouter } from './alarms.js';
import { AUTO_FINISH_RETRY_ALARM } from './automation/alarm-ids.js';
import type { AutomationRuntime } from './composition/automation.js';

afterEach(() => vi.unstubAllGlobals());

it('holds an alarm and simultaneous callers behind the same recovery', async () => {
    let release!: () => void;
    const restore = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const ready = createBackgroundReady(restore);
    const runDue = vi.fn(async () => undefined);
    const register = vi.fn();
    vi.stubGlobal('chrome', { alarms: { onAlarm: { addListener: register } } });
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    registerAlarmRouter({ autoFinish: { runDue } } as unknown as AutomationRuntime, logger, ready);

    register.mock.calls[0]![0]({ name: AUTO_FINISH_RETRY_ALARM });
    const first = ready();
    expect(ready()).toBe(first);
    await Promise.resolve();
    expect(restore).toHaveBeenCalledOnce();
    expect(runDue).not.toHaveBeenCalled();
    release();
    await first;
    expect(runDue).toHaveBeenCalledOnce();
});

it('allows a later event to retry failed recovery', async () => {
    const restore = vi.fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error('storage unavailable'))
        .mockResolvedValue(undefined);
    const ready = createBackgroundReady(restore);
    await expect(ready()).rejects.toThrow('storage unavailable');
    await expect(ready()).resolves.toBeUndefined();
    expect(restore).toHaveBeenCalledTimes(2);
});

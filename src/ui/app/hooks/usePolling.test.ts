import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPolling } from './usePolling.js';

class Visibility extends EventTarget {
    visibilityState: DocumentVisibilityState = 'visible';

    setVisible(visible: boolean): void {
        this.visibilityState = visible ? 'visible' : 'hidden';
        this.dispatchEvent(new Event('visibilitychange'));
    }
}

afterEach(() => vi.useRealTimers());

describe('polling scheduler', () => {
    it('coalesces visibility events and leaves only one scheduled tick', async () => {
        vi.useFakeTimers();
        const visibility = new Visibility();
        let finish!: (delay: number) => void;
        const task = vi.fn()
            .mockImplementationOnce(() => new Promise<number>((resolve) => { finish = resolve; }))
            .mockResolvedValue(100);
        const stop = startPolling(task, { immediate: true, intervalMs: 100, visibility, inFlight: { current: null } });
        await vi.advanceTimersByTimeAsync(0);
        visibility.setVisible(false);
        visibility.setVisible(true);
        visibility.setVisible(false);
        visibility.setVisible(true);
        await vi.advanceTimersByTimeAsync(500);
        expect(task).toHaveBeenCalledTimes(1);
        finish(100);
        await vi.advanceTimersByTimeAsync(100);
        expect(task).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(1);
        stop();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('waits for a previous effect before starting a new request', async () => {
        vi.useFakeTimers();
        let finish!: (delay: number) => void;
        const task = vi.fn()
            .mockImplementationOnce(() => new Promise<number>((resolve) => { finish = resolve; }))
            .mockResolvedValue(null);
        const options = { immediate: true, intervalMs: 100, inFlight: { current: null } };
        const first = startPolling(task, options);
        await vi.advanceTimersByTimeAsync(0);
        first();
        const second = startPolling(task, options);
        await vi.advanceTimersByTimeAsync(100);
        expect(task).toHaveBeenCalledTimes(1);
        finish(100);
        await vi.advanceTimersByTimeAsync(500);
        expect(task).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
        second();
    });

    it('pauses a hidden document and continues after a rejected request', async () => {
        vi.useFakeTimers();
        const visibility = new Visibility();
        visibility.setVisible(false);
        const task = vi.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValue(100);
        const stop = startPolling(task, { immediate: true, intervalMs: 100, visibility, inFlight: { current: null } });
        await vi.advanceTimersByTimeAsync(100);
        expect(task).not.toHaveBeenCalled();
        visibility.setVisible(true);
        await vi.advanceTimersByTimeAsync(100);
        expect(task).toHaveBeenCalledTimes(2);
        stop();
    });
});

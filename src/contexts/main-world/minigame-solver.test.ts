import { describe, expect, it } from 'vitest';
import { cancelAppliesTo, shouldPreemptMinigameSession, yieldToTask } from './minigame-solver.js';

describe('minigame session priority', () => {
    it('lets a market task preempt the background auto solver', () => {
        expect(shouldPreemptMinigameSession('bridge', 'auto')).toBe(true);
    });

    it('does not preempt another market task or the auto tick', () => {
        expect(shouldPreemptMinigameSession('bridge', 'bridge')).toBe(false);
        expect(shouldPreemptMinigameSession('auto', 'auto')).toBe(false);
        expect(shouldPreemptMinigameSession('auto', 'bridge')).toBe(false);
    });
});

describe('minigame cancel scoping', () => {
    it('does nothing when no run is active', () => {
        expect(cancelAppliesTo(null, 'req-1')).toBe(false);
        expect(cancelAppliesTo(null)).toBe(false);
    });

    it('cancels the run that was asked for', () => {
        expect(cancelAppliesTo({ requestId: 'req-1' }, 'req-1')).toBe(true);
    });

    it('does not cancel a run that replaced the timed-out request', () => {
        // A bridge timeout arrives after a newer run already owns the page.
        // Aborting it would kill a healthy solve, which is exactly what the
        // page-level cancel used to do.
        expect(cancelAppliesTo({ requestId: 'req-2' }, 'req-1')).toBe(false);
    });

    it('cancels unconditionally when the caller has no request id', () => {
        expect(cancelAppliesTo({ requestId: 'req-2' })).toBe(true);
        // The auto tick owns no bridge request id; an explicit cancel from the
        // background must still stop it.
        expect(cancelAppliesTo({}, 'req-1')).toBe(true);
    });
});

describe('minigame task yield', () => {
    it('yields a macrotask instead of resolving synchronously', async () => {
        let settled = false;
        const pending = yieldToTask().then(() => {
            settled = true;
        });
        expect(settled).toBe(false);
        await pending;
        expect(settled).toBe(true);
    });

    it('keeps thousands of yields cheap', async () => {
        // The DOM-wait loops yield this often while a field re-renders. If this
        // ever went through setTimeout, a background tab would clamp each yield
        // to about a second.
        const started = Date.now();
        for (let index = 0; index < 2_000; index++) await yieldToTask();
        expect(Date.now() - started).toBeLessThan(1_000);
    });
});

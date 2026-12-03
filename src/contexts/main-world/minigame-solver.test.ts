import { describe, expect, it } from 'vitest';
import { shouldPreemptMinigameSession } from './minigame-solver.js';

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

import { describe, expect, it } from 'vitest';
import { PushSnapshot } from './push-snapshot.js';

describe('PushSnapshot', () => {
    it('keeps the last value and reports its age', () => {
        let now = 1_000;
        const snapshot = new PushSnapshot<{ id: string }>(() => now);

        expect(snapshot.get()).toBeNull();
        expect(snapshot.ageMs()).toBeNull();

        snapshot.set({ id: 'a' });
        now = 4_500;

        expect(snapshot.get()).toEqual({ id: 'a' });
        expect(snapshot.ageMs()).toBe(3_500);
    });

    it('treats an explicit null as "nothing pushed"', () => {
        const snapshot = new PushSnapshot<string>(() => 10);
        snapshot.set('value');
        snapshot.set(null);

        expect(snapshot.get()).toBeNull();
        expect(snapshot.ageMs()).toBeNull();
    });

    it('clears without losing the ability to receive the next value', () => {
        let now = 1;
        const snapshot = new PushSnapshot<number>(() => now);
        snapshot.set(7);
        snapshot.clear();
        now = 9;
        snapshot.set(8);

        expect(snapshot.get()).toBe(8);
        expect(snapshot.ageMs()).toBe(0);
    });
});

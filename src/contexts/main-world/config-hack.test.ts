import { describe, expect, it } from 'vitest';
import {
    ConfigHackModelError,
    ConfigHackSolver,
    MAX_CONFIG_HACK_COMBOS,
    TERMINAL_HACK_MODEL,
    parseConfigHackLog,
} from './config-hack.js';

const FIELDS = [
    ['v1.0', 'v1.1', 'v2.0'],
    ['GET', 'PUT', 'POST'],
    ['LTE', 'Fiber', 'Sat'],
    ['RSA', 'AES', 'DES'],
];

const hamming = (left: readonly string[], right: readonly string[]): number =>
    left.reduce((count, value, index) => count + (value === right[index] ? 0 : 1), 0);

describe('parseConfigHackLog', () => {
    it('parses the older one-line Input/Result form', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            'Attempts: 6',
            'Input: v1.0 GET LTE RSA Result: Mismatched 2',
        ]);
        expect(state.fields).toEqual(FIELDS);
        expect(state.attempts).toEqual([{ values: ['v1.0', 'GET', 'LTE', 'RSA'], mismatched: 2 }]);
        expect(state.limit).toBe(6);
    });

    it('parses the newer prompt + Mismatched form', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            'Attempts: 2 / 6',
            '> v1.1 PUT Fiber AES',
            'Mismatched: 1',
        ]);
        expect(state.attempts).toEqual([{ values: ['v1.1', 'PUT', 'Fiber', 'AES'], mismatched: 1 }]);
        expect(state.limit).toBe(6);
    });

    it('does not double-count the echoed input after a prompt', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            '> v1.0 GET LTE RSA',
            'Mismatched 2',
            'Input: v1.0 GET LTE RSA / Result: / Mismatched 2',
        ]);
        expect(state.attempts).toHaveLength(1);
    });

    it('records an echo when the prompt has no separate result line', () => {
        const state = parseConfigHackLog([
            '> v1.0 GET LTE RSA',
            'Input: v1.0 GET LTE RSA / Result: / Mismatched 2',
        ]);
        expect(state.attempts).toEqual([{ values: ['v1.0', 'GET', 'LTE', 'RSA'], mismatched: 2 }]);
    });

    it('parses a one-line form with separators and a colon', () => {
        const state = parseConfigHackLog([
            'Input: v2.0 POST Sat DES / Result: / Mismatched: 3',
            'attempts left == 4',
        ]);
        expect(state.attempts).toEqual([{ values: ['v2.0', 'POST', 'Sat', 'DES'], mismatched: 3 }]);
        expect(state.attemptsLeft).toBe(4);
    });

    it('treats Attempts: N as remaining and derives the total from parsed attempts', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            '> v1.0 GET LTE RSA',
            'Mismatched 2',
            'Attempts: 4',
        ]);
        expect(state.attemptsLeft).toBe(4);
        expect(state.limit).toBe(5);
    });

    it('keeps the explicit total when the game prints remaining / total', () => {
        const state = parseConfigHackLog(['Attempts: 2 / 6']);
        expect(state.attemptsLeft).toBe(2);
        expect(state.limit).toBe(6);
    });

    it('records Matched as zero mismatches', () => {
        const state = parseConfigHackLog(['> v1.1 PUT Fiber RSA', 'Matched']);
        expect(state.attempts).toEqual([{ values: ['v1.1', 'PUT', 'Fiber', 'RSA'], mismatched: 0 }]);
    });

    it('drops a field line that is rendered twice in a row', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
        ]);
        expect(state.fields).toHaveLength(4);
        expect(state.duplicateFields).toBe(1);
    });
});

describe('TERMINAL_HACK_MODEL', () => {
    it('describes the 4 x 3 field model the game actually uses', () => {
        expect(TERMINAL_HACK_MODEL).toHaveLength(4);
        expect(TERMINAL_HACK_MODEL.map((field) => field.length)).toEqual([3, 3, 3, 3]);
        expect(new ConfigHackSolver(TERMINAL_HACK_MODEL).size).toBe(81);
    });
});

describe('ConfigHackSolver', () => {
    const solver = new ConfigHackSolver(FIELDS);
    const combo = (index: number): readonly string[] => solver.combos[index] ?? [];

    it('encodes every field combination', () => {
        expect(solver.encode(['v2.0', 'POST', 'Sat', 'DES'])).toBeGreaterThanOrEqual(0);
        expect(solver.encode(['v9', 'POST', 'Sat', 'DES'])).toBe(-1);
        expect(solver.size).toBe(81);
    });

    it('splits the full candidate set into the same 1/8/24/32/16 buckets for any guess', () => {
        // A property of the model, not of the planner: with four fields of
        // three options, every guess leaves C(4,d) * 2^d candidates at distance d.
        for (const index of [0, 40, 80]) {
            const guess = combo(index);
            const buckets = [0, 0, 0, 0, 0];
            for (const candidate of solver.combos) {
                const distance = hamming(guess, candidate);
                buckets[distance] = (buckets[distance] ?? 0) + 1;
            }
            expect(buckets).toEqual([1, 8, 24, 32, 16]);
        }
    });

    it('solves every possible answer within the six-attempt limit', () => {
        const histogram = [0, 0, 0, 0, 0, 0, 0];
        let worst = 0;
        let picksOutsideCandidates = 0;

        for (const answer of solver.combos) {
            const history: { guess: number; mismatched: number }[] = [];
            let used = 0;
            let solved = false;
            for (let attempt = 0; attempt < 6; attempt++) {
                const solution = solver.solve(history, 6);
                if (!solution.move) break;
                if (!solution.candidates.includes(solution.move.guess)) picksOutsideCandidates += 1;
                const guess = solution.move.guess;
                const mismatched = hamming(combo(guess), answer);
                used += 1;
                if (mismatched === 0) {
                    solved = true;
                    break;
                }
                history.push({ guess, mismatched });
            }
            expect(solved, `answer ${answer.join(' ')}`).toBe(true);
            histogram[used] = (histogram[used] ?? 0) + 1;
            worst = Math.max(worst, used);
        }

        // Greedy is worst-case optimal for this game: four attempts are
        // provably impossible, and five are always enough.
        expect(worst).toBe(5);
        expect(histogram.reduce((sum, count) => sum + count, 0)).toBe(81);
        expect(histogram[1]).toBe(1);
        expect(histogram[6]).toBe(0);
        // Restricting guesses to the remaining candidates makes some answers
        // unsolvable, so the planner must keep probing eliminated guesses.
        expect(picksOutsideCandidates).toBeGreaterThan(0);
    });

    it('plans full games far faster than the old exponential search', () => {
        const started = performance.now();
        for (let repeat = 0; repeat < 5; repeat++) {
            for (const answer of solver.combos) {
                const history: { guess: number; mismatched: number }[] = [];
                for (let attempt = 0; attempt < 6; attempt++) {
                    const solution = solver.solve(history, 6);
                    if (!solution.move) break;
                    const mismatched = hamming(combo(solution.move.guess), answer);
                    if (mismatched === 0) break;
                    history.push({ guess: solution.move.guess, mismatched });
                }
            }
        }
        // Five full sweeps of all 81 answers. The exponential planner needed
        // seconds for a single sweep, so this bound catches a regression.
        expect(performance.now() - started).toBeLessThan(2_000);
    });

    it('uses the game attempts-left value to cap the plan', () => {
        const solution = solver.solve([], 2);
        expect(solution.left).toBe(2);
        expect(solution.move).not.toBeNull();
    });

    it('ignores a mismatch that cannot exist in the model', () => {
        const solution = solver.solve([{ guess: 0, mismatched: 9 }], 6);
        expect(solution.candidates).toHaveLength(81);
    });

    it('reports an empty candidate set instead of guessing', () => {
        const solution = solver.solve([
            { guess: 0, mismatched: 0 },
            { guess: 1, mismatched: 2 },
        ], 6);
        expect(solution.candidates).toHaveLength(0);
        expect(solution.move).toBeNull();
        expect(solution.planner).toBeNull();
    });

    it('keeps the exact search cheap on the realistic worst case', () => {
        // Four attempts left with the full 81 candidates is the heaviest state
        // the exact planner is allowed to touch. It runs on the game's main
        // thread, so it must stay in the low milliseconds.
        const started = performance.now();
        const solution = solver.solve([], 4);
        expect(performance.now() - started).toBeLessThan(250);
        expect(solution.move).not.toBeNull();
    });

    it('falls back to greedy when the candidate set is too large to search exactly', () => {
        const largeFields = Array.from({ length: 5 }, () => ['a', 'b', 'c', 'd', 'e']);
        const largeSolver = new ConfigHackSolver(largeFields);
        const started = performance.now();
        const solution = largeSolver.solve([], 4);
        expect(performance.now() - started).toBeLessThan(100);
        expect(solution.planner).toBe('greedy');
        expect(solution.move).not.toBeNull();
    });
});

describe('ConfigHackSolver model guards', () => {
    it('rejects an empty field model', () => {
        expect(() => new ConfigHackSolver([])).toThrow(ConfigHackModelError);
        expect(() => new ConfigHackSolver([['a', 'b'], []])).toThrow(ConfigHackModelError);
    });

    it('rejects a model whose combination count exceeds the cap', () => {
        const huge = Array.from({ length: 6 }, () => ['a', 'b', 'c', 'd', 'e']);
        expect(() => new ConfigHackSolver(huge)).toThrow(ConfigHackModelError);
        expect(6 ** 5).toBeGreaterThan(MAX_CONFIG_HACK_COMBOS);
    });

    it('collapses duplicate options inside a field', () => {
        const duplicated = new ConfigHackSolver([['a', 'a', 'b'], ['c', 'd']]);
        expect(duplicated.size).toBe(4);
    });
});
